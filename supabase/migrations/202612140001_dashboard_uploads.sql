begin;

create table if not exists public.pgd_dashboard_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('editor', 'viewer'))
);

create table if not exists public.pgd_dashboard_snapshot (
  id boolean primary key default true check (id),
  revision integer not null default 0 check (revision >= 0),
  payload jsonb,
  updated_at timestamptz,
  updated_by uuid references auth.users(id) on delete set null
);

insert into public.pgd_dashboard_snapshot (id) values (true)
on conflict (id) do nothing;

alter table public.pgd_dashboard_members enable row level security;
alter table public.pgd_dashboard_snapshot enable row level security;

revoke all on public.pgd_dashboard_members, public.pgd_dashboard_snapshot
  from public, anon, authenticated;
grant select on public.pgd_dashboard_members, public.pgd_dashboard_snapshot to authenticated;

drop policy if exists pgd_member_read_own on public.pgd_dashboard_members;
create policy pgd_member_read_own on public.pgd_dashboard_members
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists pgd_snapshot_read_member on public.pgd_dashboard_snapshot;
create policy pgd_snapshot_read_member on public.pgd_dashboard_snapshot
  for select to authenticated using (
    exists (select 1 from public.pgd_dashboard_members where user_id = (select auth.uid()))
  );

create or replace function public.pgd_save_dashboard(p_expected_revision integer, p_payload jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  next_revision integer;
begin
  if not exists (
    select 1 from public.pgd_dashboard_members
    where user_id = caller_id and role = 'editor'
  ) then
    raise insufficient_privilege using message = 'Akun tidak memiliki akses unggah dashboard.';
  end if;

  if jsonb_typeof(p_payload) is distinct from 'object'
    or jsonb_typeof(p_payload -> 'orders') is distinct from 'array'
    or jsonb_typeof(p_payload -> 'dailyOutputs') is distinct from 'array'
    or jsonb_typeof(p_payload -> 'printerGroups') is distinct from 'array'
    or jsonb_typeof(p_payload -> 'materials') is distinct from 'array'
    or jsonb_typeof(p_payload -> 'pics') is distinct from 'array'
    or jsonb_typeof(p_payload -> 'uploadHistory') is distinct from 'array'
    or jsonb_typeof(p_payload -> 'adjustments') is distinct from 'object'
    or jsonb_typeof(p_payload -> 'holidays') is distinct from 'array' then
    raise invalid_parameter_value using message = 'Data dashboard tidak valid.';
  end if;

  update public.pgd_dashboard_snapshot
  set payload = p_payload, revision = revision + 1,
      updated_at = now(), updated_by = caller_id
  where id and revision = p_expected_revision
  returning revision into next_revision;

  if next_revision is null then
    raise sqlstate 'PT409' using message = 'Data sudah berubah di sesi lain. Muat ulang halaman sebelum mengimpor lagi.';
  end if;

  return next_revision;
end;
$$;

revoke all on function public.pgd_save_dashboard(integer, jsonb) from public, anon, authenticated;
grant execute on function public.pgd_save_dashboard(integer, jsonb) to authenticated;

commit;
