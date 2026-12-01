import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, describe, it } from 'node:test'
import type { PGlite } from '@electric-sql/pglite'
import { signedCalls } from '../../../src/lib/messagingData.ts'
import {
  answerRequest, applyMigration, asMember, countRoundRequests, createMigratedDatabase, seedMember, seedMessagingMember, sendRequest, signedCall,
} from './testDatabase.ts'

type Job = { job_id: string; lease_token: string; email: string }

const MIGRATION = '20261129234509_registration_reminder.sql'
const DAILY_BUDGET = 20
/** What Supabase Auth writes when someone signs up with Google: the profile starts unfinished. */
const GOOGLE_SIGN_UP = `insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
  values (gen_random_uuid(), $1, '{"full_name":"Awa Test"}', '{"provider":"google"}') returning id`

/**
 * Reminders leave by day only (private.is_reminder_hour). These tests run at any hour, so the claim
 * reads a switch instead of the clock: day, unless a test turns it to night.
 */
const HOUR_SWITCH = `create or replace function private.is_reminder_hour(p_at timestamptz) returns boolean
  language sql stable set search_path = '' as $$ select coalesce(current_setting('test.reminder_hour', true), '') <> 'night' $$`
const setHour = (db: PGlite, hour: 'day' | 'night') => db.query("select set_config('test.reminder_hour', $1, false)", [hour])

const signUpWithGoogle = async (db: PGlite, email: string) => (await db.query<{ id: string }>(GOOGLE_SIGN_UP, [email])).rows[0]!.id
const claimFrom = (db: PGlite, limit: number | null = 10) => asMember(db, null, async () =>
  (await db.query<Job>('select * from public.claim_registration_reminders($1)', [limit])).rows, 'service_role')

describe('The reminder sent to someone who signed up with Google but never finished their profile', { concurrency: false }, () => {
  let db: PGlite
  let admin: string

  const claim = (limit?: number | null) => claimFrom(db, limit)
  const emails = async () => (await claim()).map((job) => job.email)
  const signUp = (email = 'google@example.test') => signUpWithGoogle(db, email)
  const finish = (job: Job, success = true, token = job.lease_token) => asMember(db, null, () =>
    db.query('select public.finish_registration_reminder($1, $2, $3)', [job.job_id, token, success]), 'service_role')
  const finishProfile = (member: string) => asMember(db, member, () => db.query(`select public.complete_member_profile(
    'Awa', 'Test', 'student', 2027, 'Série D', 'Bobo-Dioulasso', 'Burkina Faso', 'Élève en terminale.', null, false, false, true)`))
  const statuses = async () => (await db.query<{ status: string }>(
    'select status from private.registration_reminder_queue order by status')).rows.map((row) => row.status)
  const hoursLater = (hours: number) => db.exec(`update private.registration_reminder_queue
    set next_attempt_at = next_attempt_at - interval '${hours} hours'`)
  const dueNow = () => db.exec('update private.registration_reminder_queue set next_attempt_at = clock_timestamp()')

  before(async () => {
    db = await createMigratedDatabase()
    await db.exec(HOUR_SWITCH)
  })
  after(async () => { await db?.close() })
  beforeEach(async () => {
    await setHour(db, 'day')
    await db.exec(`truncate auth.users, private.hub_audit, private.registration_reminder_budget cascade;
      update private.hub_maintenance set enabled = false, ends_at = null`)
    admin = await seedMember(db, { email: 'admin@example.test', graduationYear: 2018 })
    await db.query("insert into private.hub_staff (user_id, role, graduation_year) values ($1, 'admin', null)", [admin])
  })

  it('reminds them once, the day after they signed up', async () => {
    const rounds = await countRoundRequests(db)
    await signUp()
    assert.equal(await rounds(), 0, 'signing up wakes no round: nothing is due yet')
    assert.deepEqual(await claim(), [], 'nothing leaves on the day of the sign-up')
    await hoursLater(23)
    assert.deepEqual(await claim(), [], 'nor twenty-three hours later')
    await hoursLater(1)
    const [job, ...others] = await claim()
    assert.equal(job?.email, 'google@example.test')
    assert.deepEqual(others, [])
    assert.deepEqual(await claim(), [], 'nor is it claimed again while its lease runs')
    await finish(job!)
    await dueNow()
    assert.deepEqual(await claim(), [], 'a sent reminder never leaves again')
  })

  it('holds a due reminder back at night in Burkina Faso, and sends it once the day comes', async () => {
    await signUp()
    await dueNow()
    await setHour(db, 'night')
    assert.deepEqual(await claim(), [], 'nothing leaves at night')
    assert.deepEqual(await statuses(), ['pending'], 'the reminder waits, neither dropped nor tried')
    assert.equal((await db.query('select 1 from private.registration_reminder_budget')).rows.length, 0, 'nor counted')
    await setHour(db, 'day')
    assert.deepEqual(await emails(), ['google@example.test'])
  })

  it('never reminds a member whose profile was finished from the start', async () => {
    await seedMember(db, { email: 'email@example.test', graduationYear: 2020 })
    assert.deepEqual(await statuses(), [])
  })

  it('drops the reminder once the member finished their profile', async () => {
    await finishProfile(await signUp())
    await dueNow()
    assert.deepEqual(await claim(), [])
    assert.deepEqual(await statuses(), ['cancelled'])
  })

  it('drops the reminder of an account the team removed, or whose address was never confirmed', async () => {
    const removed = await signUp('removed@example.test')
    await asMember(db, admin, () => db.query('select public.hub_moderate_member($1, false, $2)', [removed, 'Pas élève du lycée, vérifié']))
    const unconfirmed = await signUp('unconfirmed@example.test')
    await db.query('update auth.users set email_confirmed_at = null where id = $1', [unconfirmed])
    await dueNow()
    assert.deepEqual(await claim(), [])
    assert.deepEqual(await statuses(), ['cancelled', 'cancelled'])
  })

  it('forgets the reminder of an account erased before it leaves', async () => {
    await db.query('delete from auth.users where id = $1', [await signUp()])
    assert.deepEqual(await statuses(), [])
  })

  it('counts each reminder once, twenty a day; beyond that, it waits for the next day', async () => {
    const sentToday = async () => (await db.query<{ n: number }>('select first_attempts as n from private.registration_reminder_budget')).rows[0]?.n
    await signUp()
    await signUp('second@example.test')
    await dueNow()
    const jobs = await claim()
    assert.equal(await sentToday(), 2)
    await finish(jobs[0]!, false)
    await dueNow()
    assert.equal((await claim()).length, 1, 'the failed reminder is tried again')
    assert.equal(await sentToday(), 2, 'without counting twice')
    await db.exec(`update private.registration_reminder_budget set first_attempts = ${DAILY_BUDGET - 1}`)
    await signUp('third@example.test')
    await signUp('fourth@example.test')
    await dueNow()
    const leftToday = await emails()
    assert.equal(leftToday.length, 1, 'the twentieth reminder of the day leaves, the twenty-first waits')
    await db.exec('update private.registration_reminder_budget set day = day - 1')
    assert.deepEqual([...leftToday, ...await emails()].sort(), ['fourth@example.test', 'third@example.test'], 'until the next day')
  })

  it('retries a failed delivery later, under a new lease', async () => {
    await signUp()
    await dueNow()
    const [first] = await claim()
    await assert.rejects(finish(first!, true, '00000000-0000-4000-8000-000000000000'), /lease/)
    await assert.rejects(finish(first!, null as unknown as boolean), /result is required/)
    await finish(first!, false)
    assert.deepEqual(await claim(), [], 'waits before retrying')
    await dueNow()
    const [retry] = await claim()
    assert.equal(retry?.job_id, first!.job_id)
    assert.notEqual(retry?.lease_token, first!.lease_token)
    await assert.rejects(finish(first!), /lease/, 'the first lease no longer counts')
    await db.exec('update private.registration_reminder_queue set lease_until = clock_timestamp()')
    await assert.rejects(finish(retry!), /lease/, 'nor does an expired one')
    await finish((await claim())[0]!)
    assert.deepEqual(await statuses(), ['sent'])
  })

  it('gives up after five attempts, whether the sender reported a failure or never answered', async () => {
    await signUp()
    await signUp('silent@example.test')
    await dueNow()
    for (let attempt = 1; attempt <= 5; attempt++) {
      const jobs = await claim()
      assert.equal(jobs.length, 2, `attempt ${attempt}`)
      await finish(jobs.find((job) => job.email === 'google@example.test')!, false)
      await db.exec('update private.registration_reminder_queue set next_attempt_at = clock_timestamp(), lease_until = clock_timestamp()')
    }
    assert.deepEqual(await statuses(), ['failed', 'processing'], 'a reported fifth failure ends at once')
    assert.deepEqual(await claim(), [], 'an unanswered fifth attempt ends with the next round')
    assert.deepEqual(await statuses(), ['failed', 'failed'])
  })

  it('gives up rather than retry once Brevo’s thirty-minute idempotency window nears', async () => {
    const minutesLater = (minutes: number) => db.exec(`update private.registration_reminder_queue
      set first_attempt_at = first_attempt_at - interval '${minutes} minutes', next_attempt_at = clock_timestamp()`)
    await signUp()
    await dueNow()
    await finish((await claim())[0]!, false)
    await minutesLater(20)
    await finish((await claim())[0]!, false)
    await minutesLater(6)
    assert.deepEqual(await claim(), [], 'twenty-six minutes after the first attempt')
    assert.deepEqual(await statuses(), ['failed'])
  })

  it('holds reminders back while the site is under maintenance', async () => {
    await signUp()
    await dueNow()
    await db.exec('update private.hub_maintenance set enabled = true')
    assert.deepEqual(await claim(), [])
    await db.exec('update private.hub_maintenance set enabled = false')
    assert.deepEqual(await emails(), ['google@example.test'])
  })

  it('claims no more than the round asks for, and only for the server', async () => {
    const member = await signUp()
    await signUp('second@example.test')
    await dueNow()
    assert.equal((await claim(1)).length, 1)
    for (const size of [0, 101, null]) await assert.rejects(claim(size), /Invalid batch size/)
    await assert.rejects(asMember(db, member, () => db.query('select * from public.claim_registration_reminders(5)')), /permission denied/)
    await assert.rejects(asMember(db, admin, () => db.query('select * from private.registration_reminder_queue')), /permission denied/)
    await assert.rejects(asMember(db, null, () =>
      db.query('select public.finish_registration_reminder(gen_random_uuid(), gen_random_uuid(), true)'), 'anon'), /permission denied/)
  })
})

describe('The hours a reminder may leave', () => {
  it('run from 08:00 to 20:00 in Burkina Faso, which keeps UTC all year', async () => {
    const db = await createMigratedDatabase()
    const isReminderHour = async (at: string) =>
      (await db.query<{ open: boolean }>('select private.is_reminder_hour($1::timestamptz) as open', [at])).rows[0]!.open
    try {
      for (const [at, open] of [
        ['2026-12-01 07:59:59+00', false], ['2026-12-01 08:00:00+00', true], ['2026-12-01 19:59:59+00', true],
        ['2026-12-01 20:00:00+00', false], ['2026-12-01 01:00:00+00', false],
        ['2026-12-01 20:30:00+01', true], ['2026-12-01 21:30:00+01', false],
      ] as const) assert.equal(await isReminderHour(at), open, at)
      await assert.rejects(asMember(db, null, () => db.query('select private.is_reminder_hour(now())'), 'service_role'), /permission denied/)
    } finally { await db.close() }
  })
})

describe('Sign-ups left unfinished before the reminder existed', () => {
  it('are reminded too, no sooner than the day after they signed up', async () => {
    const db = await createMigratedDatabase({ before: MIGRATION })
    try {
      const earlier = await signUpWithGoogle(db, 'earlier@example.test')
      await db.query("update public.profiles set created_at = created_at - interval '3 days' where id = $1", [earlier])
      await signUpWithGoogle(db, 'today@example.test')
      await seedMember(db, { email: 'finished@example.test', graduationYear: 2020 })
      await applyMigration(db, MIGRATION)
      assert.deepEqual((await claimFrom(db)).map((job) => job.email), ['earlier@example.test'])
      await db.exec("update private.registration_reminder_queue set next_attempt_at = next_attempt_at - interval '1 day'")
      assert.deepEqual((await claimFrom(db)).map((job) => job.email), ['today@example.test'])
    } finally { await db.close() }
  })
})

describe('Unread-message alerts', () => {
  it('give the reminders their share of the day’s e-mails: 160 alerts a day at most', async () => {
    const db = await createMigratedDatabase({ messaging: true })
    const claimAlerts = () => asMember(db, null, async () =>
      (await db.query('select * from public.messaging_claim_notifications()')).rows, 'service_role')
    try {
      const awa = await seedMessagingMember(db, { email: 'awa@example.test' })
      const fatou = await seedMessagingMember(db, { email: 'fatou@example.test' })
      const conversation = (await sendRequest(db, awa.id, fatou.id, 'contact')).id
      await answerRequest(db, fatou.id, conversation)
      const nonce = randomUUID()
      const text = 'Bonjour Fatou, comment vas-tu ?'
      await signedCall(db, awa, 'messaging_send_message', [conversation, text, nonce], signedCalls.send(conversation, nonce, text))
      await db.query(`update private.messaging_members set last_seen_at = clock_timestamp() - interval '3 minutes' where user_id = $1;`, [fatou.id])
      await db.exec("update private.messaging_email_queue set next_attempt_at = clock_timestamp() - interval '1 minute'")
      await db.query(`insert into private.messaging_email_queue (recipient_id, conversation_id, status, first_attempt_at)
        select $1, $2, 'sent', clock_timestamp() from generate_series(1, 160)`, [fatou.id, conversation])
      assert.deepEqual(await claimAlerts(), [], 'the day already sent 160 alerts')
      await db.exec(`update private.messaging_email_queue set first_attempt_at = first_attempt_at - interval '1 day'
        where id = (select id from private.messaging_email_queue where status = 'sent' limit 1)`)
      assert.equal((await claimAlerts()).length, 1, 'the 160th alert of the day leaves')
    } finally { await db.close() }
  })
})
