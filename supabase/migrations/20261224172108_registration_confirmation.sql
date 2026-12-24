begin;

-- An e-mail sign-up is confirmed by e-mail at once. Someone who signs up with
-- Google got nothing until the next day's reminder, although their profile,
-- filled in on a second page, is still to be sent. They now get an e-mail as
-- soon as the account exists: it confirms the account and leads to that page.
-- The reminder of the next day stays. Like the other e-mails, it names nobody
-- and holds nothing of the profile.

-- One row per account created unfinished: the e-mail it is due, or was sent.
-- The row stays once the e-mail left, so an account gets it once.
create table private.registration_confirmation_queue (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null unique references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'processing', 'sent', 'cancelled', 'failed')),
  next_attempt_at timestamptz not null default clock_timestamp(),
  attempts integer not null default 0 check (attempts between 0 and 5),
  first_attempt_at timestamptz,
  lease_token uuid,
  lease_until timestamptz
);
create index registration_confirmation_queue_due_idx on private.registration_confirmation_queue(next_attempt_at)
  where status in ('pending', 'processing');
alter table private.registration_confirmation_queue enable row level security;
revoke all on private.registration_confirmation_queue from public, anon, authenticated, service_role;

-- Their own daily budget, counted when an e-mail first leaves. The
-- unread-message alerts give up as many below, so the day's total of e-mails
-- stays what it was. An e-mail beyond it waits for the next day.
create table private.registration_confirmation_budget (
  day date primary key,
  first_attempts integer not null default 0 check (first_attempts >= 0)
);
alter table private.registration_confirmation_budget enable row level security;
revoke all on private.registration_confirmation_budget from public, anon, authenticated, service_role;

-- Only a Google sign-up creates an unfinished profile (handle_new_member).
-- Sign-ups left unfinished before this migration get no such e-mail: the
-- reminder already covers them.
create function private.queue_registration_confirmation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.registration_confirmation_queue (member_id) values (new.id) on conflict (member_id) do nothing;
  return null;
end;
$$;
revoke all on function private.queue_registration_confirmation() from public, anon, authenticated, service_role;
create trigger queue_registration_confirmation after insert on public.profiles
for each row when (not new.profile_completed) execute function private.queue_registration_confirmation();

-- The e-mail starts a round at once, as the account-approved e-mail does. A
-- retry, due later, goes with a later round.
create trigger start_registration_confirmation_round after insert on private.registration_confirmation_queue
for each row execute function private.start_notification_round();

-- Claims due e-mails under a lease, like the reminders, at any hour: the
-- person has just signed up. An e-mail is dropped once the profile is
-- finished, the account removed by the team or its address unconfirmed, and
-- fails after five attempts or near Brevo's 30-minute idempotency window.
create function public.claim_registration_confirmations(p_limit integer default 5)
returns table(job_id uuid, lease_token uuid, email text)
language plpgsql security definer set search_path = '' as $$
declare
  job private.registration_confirmation_queue;
  email_address text;
  token uuid;
  claimed integer := 0;
  today date := (clock_timestamp() at time zone 'UTC')::date;
begin
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'Invalid batch size' using errcode = '22023'; end if;
  if private.maintenance_active() then return; end if;
  if not pg_try_advisory_xact_lock(hashtextextended('accounts:registration-confirmation-budget', 0)) then return; end if;
  for job in select q.* from private.registration_confirmation_queue q
    where q.status in ('pending', 'processing') and q.next_attempt_at <= clock_timestamp()
      and (q.lease_until is null or q.lease_until <= clock_timestamp())
    order by q.next_attempt_at, q.id for update skip locked
  loop
    exit when claimed >= p_limit;
    select u.email into email_address from auth.users u join public.profiles p on p.id = u.id
      where u.id = job.member_id and u.email_confirmed_at is not null and not p.profile_completed
        and not exists (select 1 from private.hub_suspensions s where s.user_id = p.id);
    if nullif(email_address, '') is null then
      update private.registration_confirmation_queue q set status = 'cancelled', lease_until = null, lease_token = null where q.id = job.id;
      continue;
    end if;
    if job.attempts >= 5 or job.first_attempt_at <= clock_timestamp() - interval '25 minutes' then
      update private.registration_confirmation_queue q set status = 'failed', lease_until = null, lease_token = null where q.id = job.id;
      continue;
    end if;
    if job.first_attempt_at is null then
      if coalesce((select b.first_attempts from private.registration_confirmation_budget b where b.day = today), 0) >= 20 then continue; end if;
      insert into private.registration_confirmation_budget (day, first_attempts) values (today, 1)
        on conflict (day) do update set first_attempts = private.registration_confirmation_budget.first_attempts + 1;
    end if;
    token := gen_random_uuid();
    update private.registration_confirmation_queue q set status = 'processing', attempts = q.attempts + 1,
      first_attempt_at = coalesce(q.first_attempt_at, clock_timestamp()),
      lease_token = token, lease_until = clock_timestamp() + interval '5 minutes'
      where q.id = job.id;
    job_id := job.id; lease_token := token; email := email_address;
    claimed := claimed + 1;
    return next;
  end loop;
end;
$$;

create function public.finish_registration_confirmation(p_job_id uuid, p_lease_token uuid, p_success boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare job private.registration_confirmation_queue;
begin
  if p_success is null then raise exception 'Delivery result is required' using errcode = '22023'; end if;
  select * into job from private.registration_confirmation_queue where id = p_job_id for update;
  if not found or job.status <> 'processing' or job.lease_token is distinct from p_lease_token
    or job.lease_until <= clock_timestamp() then
    raise exception 'Notification lease is no longer valid' using errcode = '42501';
  end if;
  update private.registration_confirmation_queue set
    status = case when p_success then 'sent' when job.attempts >= 5 then 'failed' else 'pending' end,
    next_attempt_at = clock_timestamp() + make_interval(mins => least(60, (2 ^ job.attempts)::integer)),
    lease_until = null, lease_token = null
    where id = job.id;
end;
$$;

revoke all on function public.claim_registration_confirmations(integer), public.finish_registration_confirmation(uuid, uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.claim_registration_confirmations(integer), public.finish_registration_confirmation(uuid, uuid, boolean)
  to service_role;

-- As before (20261129234509_registration_reminder.sql), with a smaller daily
-- budget for unread-message alerts: they give up the confirmations' share.
-- The rest of the function is unchanged; replacing it keeps its grants.
create or replace function public.messaging_claim_notifications(p_limit integer default 20)
returns table(job_id uuid,lease_token uuid,recipient_id uuid,conversation_id uuid,email text,unread_count bigint)
language plpgsql security definer set search_path = '' as $$
declare job private.messaging_email_queue; member private.messaging_members;
  unread bigint; latest bigint; email_address text; token uuid; claimed integer := 0;
begin
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'Invalid batch size' using errcode='22023'; end if;
  if private.maintenance_active() then return; end if;
  -- Serialize budget reservations; never consume a paid email tier automatically.
  if not pg_try_advisory_xact_lock(hashtextextended('messaging:email-budget',0)) then return; end if;
  for job in select q.* from private.messaging_email_queue q
    where q.status in ('pending','processing') and q.next_attempt_at<=clock_timestamp()
      and (q.lease_until is null or q.lease_until<=clock_timestamp())
    order by q.next_attempt_at,q.id for update skip locked
  loop
    exit when claimed>=p_limit;
    select * into member from private.messaging_members mm where mm.user_id=job.recipient_id for update skip locked;
    if not found then continue; end if;
    select u.email into email_address from auth.users u join public.profiles p on p.id=u.id
      where u.id=job.recipient_id and p.is_active and p.profile_completed
        and not exists(select 1 from private.hub_suspensions s where s.user_id=p.id);
    select count(*),max(m.sequence) into unread,latest from public.conversation_messages m
      where m.conversation_id=job.conversation_id and m.recipient_id=job.recipient_id and m.read_at is null;
    if unread=0 or not member.email_enabled or nullif(email_address,'') is null then
      update private.messaging_email_queue q set status='cancelled',finished_at=clock_timestamp(),lease_until=null
        where q.id=job.id;
      update private.messaging_members set delivery_lease_until=null,delivery_job_id=null
        where user_id=job.recipient_id and delivery_job_id=job.id;
      continue;
    end if;
    -- Brevo retains idempotency keys for 30 minutes. Expire ambiguous attempts
    -- before that window, rather than risking a duplicate after a delayed run.
    if job.attempts>=5 or job.first_attempt_at<=clock_timestamp()-interval '25 minutes' then
      update private.messaging_email_queue q set status='failed',finished_at=clock_timestamp(),lease_until=null where q.id=job.id;
      update private.messaging_members set delivery_lease_until=null,delivery_job_id=null
        where user_id=job.recipient_id and delivery_job_id=job.id;
      continue;
    end if;
    if member.last_seen_at>clock_timestamp()-interval '2 minutes'
      or member.last_emailed_at>clock_timestamp()-interval '1 hour'
      or member.delivery_lease_until>clock_timestamp() then continue; end if;
    if job.first_attempt_at is null and (select count(*) from private.messaging_email_queue q
      where q.first_attempt_at >= date_trunc('day',clock_timestamp() at time zone 'UTC') at time zone 'UTC')>=140 then
      continue;
    end if;
    token := gen_random_uuid();
    update private.messaging_email_queue q set status='processing',attempts=q.attempts+1,first_attempt_at=coalesce(q.first_attempt_at,clock_timestamp()),
      lease_token=token,lease_until=clock_timestamp()+interval '5 minutes',
      through_sequence=coalesce(q.through_sequence,latest),notification_unread_count=coalesce(q.notification_unread_count,unread) where q.id=job.id;
    update private.messaging_members set delivery_lease_until=clock_timestamp()+interval '5 minutes',delivery_job_id=job.id
      where user_id=job.recipient_id;
    job_id:=job.id; lease_token:=token; recipient_id:=job.recipient_id;
    conversation_id:=job.conversation_id; email:=email_address; unread_count:=coalesce(job.notification_unread_count,unread);
    claimed:=claimed+1; return next;
  end loop;
end;
$$;

notify pgrst, 'reload schema';

commit;
