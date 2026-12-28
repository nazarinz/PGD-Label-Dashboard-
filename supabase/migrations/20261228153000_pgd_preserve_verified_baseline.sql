create schema pgd_versions;
revoke all on schema pgd_versions from public, anon, authenticated, service_role;
create table pgd_versions.orders (
  revision integer primary key, items jsonb compression lz4 not null check(jsonb_typeof(items)='array')
);
create table pgd_versions.snapshots (
  revision integer primary key, orders_at integer not null references pgd_versions.orders,
  details jsonb compression lz4 not null, kind text not null,
  recorded_at timestamptz not null default clock_timestamp(),
  actor uuid, restored_from integer, previous_revision integer,
  report_day date, filename text, summary jsonb
);
alter table pgd_versions.orders enable row level security;
alter table pgd_versions.snapshots enable row level security;
revoke all on all tables in schema pgd_versions from public, anon, authenticated, service_role;
do $$
declare s public.pgd_dashboard_snapshot%rowtype;
begin
  select * into strict s from public.pgd_dashboard_snapshot where id for update nowait;
  insert into pgd_versions.orders values(s.revision,s.payload->'orders');
  insert into pgd_versions.snapshots(revision,orders_at,details,kind,actor)
    values(s.revision,s.revision,s.payload-'orders','baseline',s.updated_by);
  if not exists(select from pgd_versions.snapshots v join pgd_versions.orders o on o.revision=v.orders_at
    where v.revision=s.revision and (v.details||jsonb_build_object('orders',o.items))=s.payload)
    then raise exception 'Backup verification failed'; end if;
end $$;
