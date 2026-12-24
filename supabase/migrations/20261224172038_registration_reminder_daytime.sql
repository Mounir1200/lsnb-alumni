begin;

-- A reminder that arrives in the middle of the night sinks under the
-- morning's e-mails. Reminders left whenever a notification round still had
-- budget, which was often at night in Burkina Faso; they now leave between
-- 08:00 and 20:00 there. A reminder due at night waits for the first round of
-- the day, uncounted. Burkina Faso keeps UTC all year, so the hour is read in
-- UTC.
create function private.is_reminder_hour(p_at timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select extract(hour from p_at at time zone 'UTC') >= 8 and extract(hour from p_at at time zone 'UTC') < 20;
$$;
revoke all on function private.is_reminder_hour(timestamptz) from public, anon, authenticated, service_role;

-- As before (20261129234509_registration_reminder.sql), plus the hour check
-- before any reminder is claimed. Replacing it keeps its grants.
create or replace function public.claim_registration_reminders(p_limit integer default 5)
returns table(job_id uuid, lease_token uuid, email text)
language plpgsql security definer set search_path = '' as $$
declare
  job private.registration_reminder_queue;
  email_address text;
  token uuid;
  claimed integer := 0;
  today date := (clock_timestamp() at time zone 'UTC')::date;
begin
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'Invalid batch size' using errcode = '22023'; end if;
  if private.maintenance_active() then return; end if;
  if not private.is_reminder_hour(clock_timestamp()) then return; end if;
  if not pg_try_advisory_xact_lock(hashtextextended('accounts:registration-reminder-budget', 0)) then return; end if;
  for job in select q.* from private.registration_reminder_queue q
    where q.status in ('pending', 'processing') and q.next_attempt_at <= clock_timestamp()
      and (q.lease_until is null or q.lease_until <= clock_timestamp())
    order by q.next_attempt_at, q.id for update skip locked
  loop
    exit when claimed >= p_limit;
    select u.email into email_address from auth.users u join public.profiles p on p.id = u.id
      where u.id = job.member_id and u.email_confirmed_at is not null and not p.profile_completed
        and not exists (select 1 from private.hub_suspensions s where s.user_id = p.id);
    if nullif(email_address, '') is null then
      update private.registration_reminder_queue q set status = 'cancelled', lease_until = null, lease_token = null where q.id = job.id;
      continue;
    end if;
    if job.attempts >= 5 or job.first_attempt_at <= clock_timestamp() - interval '25 minutes' then
      update private.registration_reminder_queue q set status = 'failed', lease_until = null, lease_token = null where q.id = job.id;
      continue;
    end if;
    if job.first_attempt_at is null then
      if coalesce((select b.first_attempts from private.registration_reminder_budget b where b.day = today), 0) >= 20 then continue; end if;
      insert into private.registration_reminder_budget (day, first_attempts) values (today, 1)
        on conflict (day) do update set first_attempts = private.registration_reminder_budget.first_attempts + 1;
    end if;
    token := gen_random_uuid();
    update private.registration_reminder_queue q set status = 'processing', attempts = q.attempts + 1,
      first_attempt_at = coalesce(q.first_attempt_at, clock_timestamp()),
      lease_token = token, lease_until = clock_timestamp() + interval '5 minutes'
      where q.id = job.id;
    job_id := job.id; lease_token := token; email := email_address;
    claimed := claimed + 1;
    return next;
  end loop;
end;
$$;

notify pgrst, 'reload schema';

commit;
