create or replace function public.pgd_save_tracking_cs_corrections(
  p_expected_revision integer,
  p_corrections jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
set default_toast_compression = 'lz4'
set statement_timeout = '45s'
as $$
declare
  caller_id uuid := auth.uid();
  previous_payload jsonb;
  next_orders jsonb;
  corrected jsonb;
  next_revision integer;
begin
  if not exists (
    select 1 from public.pgd_dashboard_members
    where user_id = caller_id and role in ('super_user','manager')
  ) then raise insufficient_privilege using message = 'Akun tidak memiliki akses koreksi CS.'; end if;
  if jsonb_typeof(p_corrections) is distinct from 'object' or p_corrections = '{}'::jsonb
    or exists (select 1 from jsonb_each_text(p_corrections) where value is null or value not in ('N','Y')) then
    raise invalid_parameter_value using message = 'Daftar koreksi CS tidak valid.';
  end if;

  select payload into previous_payload from public.pgd_dashboard_snapshot
  where id and revision = p_expected_revision for update nowait;
  if previous_payload is null then
    raise sqlstate 'PT409' using message = 'Data berubah. Muat ulang dashboard dan tinjau kembali koreksi.';
  end if;

  with matches as (
    select entry, position, entry->>'id' as order_id, p_corrections->>(entry->>'id') as approval
    from jsonb_array_elements(previous_payload->'orders') with ordinality rows(entry, position)
  )
  select
    jsonb_agg(case when approval is not null and approval is distinct from (entry->>'csReady')
      then entry || jsonb_build_object(
        'csReady', approval,
        'status', case when approval = 'N'
          and entry->>'status' in ('Antre','Proses Cetak')
          and exists (
            select 1 from jsonb_array_elements(entry->'labelBreakdown') label
            where label->>'category'='Special label' and label->>'status'='Not ready'
          ) then 'Hambatan CS'
          when approval = 'Y' and entry->>'status'='Hambatan CS'
          then case when coalesce((entry->>'printedPrs')::numeric,0) > 0 then 'Proses Cetak' else 'Antre' end
          else entry->>'status' end
      ) else entry end order by position),
    jsonb_agg(jsonb_build_object('id', order_id,'before',entry->>'csReady','after',approval) order by position)
      filter(where approval is not null and approval is distinct from (entry->>'csReady'))
  into next_orders, corrected from matches;

  if corrected is null then return p_expected_revision; end if;
  if jsonb_array_length(corrected) <> (select count(*) from jsonb_object_keys(p_corrections))
    or jsonb_array_length(corrected) <> (select count(distinct item->>'id') from jsonb_array_elements(corrected) item) then
    raise invalid_parameter_value using message = 'Sebagian baris koreksi tidak cocok dengan data aktif.';
  end if;

  update public.pgd_dashboard_snapshot
    set payload=jsonb_set(previous_payload,'{orders}',next_orders), revision=revision+1,
        updated_at=now(), updated_by=caller_id
    where id and revision=p_expected_revision returning revision into strict next_revision;

  insert into public.pgd_dashboard_audit
    (revision,action,entity_id,actor_id,actor_email,before_value,after_value)
  values (
    next_revision,'tracking_cs_corrected','tracking',caller_id,
    (select email from auth.users where id=caller_id),
    (select jsonb_agg(jsonb_build_object('id',item->>'id','csReady',item->>'before')) from jsonb_array_elements(corrected) item),
    (select jsonb_agg(jsonb_build_object('id',item->>'id','csReady',item->>'after')) from jsonb_array_elements(corrected) item)
  );
  return next_revision;
end;
$$;

revoke all on function public.pgd_save_tracking_cs_corrections(integer,jsonb) from public, anon, authenticated;
grant execute on function public.pgd_save_tracking_cs_corrections(integer,jsonb) to authenticated;

-- The shared snapshot has the same storage cost for operational saves.
alter function public.pgd_write_snapshot(integer,jsonb) set default_toast_compression to 'lz4';
alter function public.pgd_import_daily_output(integer,jsonb,jsonb) set default_toast_compression to 'lz4';
