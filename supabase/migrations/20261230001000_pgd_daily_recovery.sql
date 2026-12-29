-- Private recovery copies only. No writes to operational tables.
create extension if not exists pg_cron;
create schema pgd_recovery;
revoke all on schema pgd_recovery from public,anon,authenticated,service_role;
create table pgd_recovery.daily (
  day_wib date primary key,
  saved_at timestamptz not null default clock_timestamp(),
  revision integer not null,
  payload jsonb compression lz4 not null,
  members jsonb compression lz4 not null,
  invitations jsonb compression lz4 not null,
  audit jsonb compression lz4 not null
);
alter table pgd_recovery.daily enable row level security;
revoke all on pgd_recovery.daily from public,anon,authenticated,service_role;

create function pgd_recovery.capture_daily() returns void
language plpgsql security invoker set search_path='' as $$
declare
  today date := (now() at time zone 'Asia/Jakarta')::date;
  saved pgd_recovery.daily%rowtype;
  src pgd_recovery.daily%rowtype;
begin
  perform pg_advisory_xact_lock(7062129, 14);
  select today,clock_timestamp(),s.revision,s.payload,
    (select coalesce(jsonb_agg(to_jsonb(m) order by m.user_id),'[]') from public.pgd_dashboard_members m),
    (select coalesce(jsonb_agg(to_jsonb(i) order by i.email),'[]') from public.pgd_dashboard_invitations i),
    (select coalesce(jsonb_agg(to_jsonb(a) order by a.id),'[]') from public.pgd_dashboard_audit a)
    into strict src from public.pgd_dashboard_snapshot s where s.id;
  if jsonb_typeof(src.payload->'orders') is distinct from 'array' or
     jsonb_typeof(src.payload->'dailyOutputs') is distinct from 'array' then
    raise exception 'Incomplete dashboard snapshot';
  end if;
  insert into pgd_recovery.daily select src.*
    on conflict(day_wib) do update set saved_at=excluded.saved_at,revision=excluded.revision,
      payload=excluded.payload,members=excluded.members,invitations=excluded.invitations,audit=excluded.audit;
  select * into strict saved from pgd_recovery.daily where day_wib=today;
  if saved is distinct from src then raise exception 'Daily recovery verification failed'; end if;
  -- Rotate only the daily copies created here. Never prune PGD import versions.
  delete from pgd_recovery.daily where day_wib in
    (select day_wib from pgd_recovery.daily order by day_wib desc offset 14);
end $$;
revoke all on function pgd_recovery.capture_daily() from public,anon,authenticated,service_role;
select pgd_recovery.capture_daily();
do $$ begin
  if coalesce(current_setting('cron.timezone',true),'GMT') not in ('UTC','GMT','Etc/UTC') then
    raise exception 'Check cron timezone before scheduling';
  end if;
  if exists (select from cron.job where jobname='pgd-daily-recovery-wib') then raise exception 'Schedule already exists'; end if;
  perform cron.schedule('pgd-daily-recovery-wib','0 16 * * *','select pgd_recovery.capture_daily()');
end $$;
