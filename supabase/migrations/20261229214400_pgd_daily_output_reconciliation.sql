-- Keep realtime print increments separate from report totals until reconciled.
create function pgd_operations.pending_dashboard_print(p_day jsonb) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select coalesce(p_day->'dashboardPrint',
    case when p_day->>'isPartial'='true' then jsonb_build_object(
      'outputPrs',coalesce(p_day->'outputPrs','0'),
      'byPic',coalesce(p_day->'byPic','{}'),
      'byGroup',coalesce(p_day->'byGroup','{}')) end,
    '{"outputPrs":0,"byPic":{},"byGroup":{}}'::jsonb)
$$;
revoke all on function pgd_operations.pending_dashboard_print(jsonb) from public,anon,authenticated;

-- Preserve the existing authorization, assignment, status, audit and optimistic locking.
do $migration$
declare f text; original text;
begin
  original:=pg_get_functiondef('pgd_operations.submit_print(integer,jsonb)'::regprocedure);
  f:=replace(original,'day_entry jsonb; rev integer; adj jsonb;',
    'day_entry jsonb; rev integer; adj jsonb; live_print jsonb;');
  if f=original then raise exception 'Unexpected submit declaration'; end if;
  original:=f;
  f:=replace(f,'  day_entry:=day_entry||jsonb_build_object(''outputPrs'',',
$insert$  live_print:=pgd_operations.pending_dashboard_print(day_entry);
  day_entry:=day_entry||jsonb_build_object('dashboardPrint',jsonb_build_object(
    'outputPrs',coalesce((live_print->>'outputPrs')::numeric,0)+total,
    'byPic',coalesce(live_print->'byPic','{}')||jsonb_build_object(m.pic_id,coalesce((live_print->'byPic'->>m.pic_id)::numeric,0)+total),
    'byGroup',coalesce(live_print->'byGroup','{}')||jsonb_build_object(m.printer_group,coalesce((live_print->'byGroup'->>m.printer_group)::numeric,0)+total)));
  day_entry:=day_entry||jsonb_build_object('outputPrs',$insert$);
  if f=original then raise exception 'Unexpected submit day calculation'; end if;
  execute f;
end $migration$;

-- Old clients or alternate import routes may not silently overwrite realtime
-- achievement. When report excludes live submits, the exact pending counters
-- must survive and must be represented in the new aggregate.
create function pgd_operations.validate_daily_reconciliation(p_old jsonb,p_new jsonb,p_upload jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare old_day jsonb; new_day jsonb; live jsonb; coverage text;
begin
  coverage:=p_upload->>'dailyPrintCoverage';
  for old_day,new_day in
    select a,b from jsonb_array_elements(coalesce(p_old,'[]')) a
    join jsonb_array_elements(coalesce(p_new,'[]')) b on a->>'isoDate'=b->>'isoDate'
    where a is distinct from b
  loop
    live:=pgd_operations.pending_dashboard_print(old_day);
    if coalesce((live->>'outputPrs')::numeric,0)<=0 then continue; end if;
    if p_upload->>'dailyMergeVersion' is distinct from '2'
       or coverage is null or coverage not in ('true','false') then
      raise invalid_parameter_value using message='Laporan bertabrakan dengan hasil submit dashboard. Muat ulang halaman dan pilih apakah laporan mencakup hasil submit.';
    end if;
    if coverage='false' and (new_day->'dashboardPrint' is distinct from live
      or coalesce((new_day->>'outputPrs')::numeric,0)<(live->>'outputPrs')::numeric
      or exists(select 1 from jsonb_each_text(live->'byPic') p where coalesce((new_day->'byPic'->>p.key)::numeric,0)<p.value::numeric)
      or exists(select 1 from jsonb_each_text(live->'byGroup') g where coalesce((new_day->'byGroup'->>g.key)::numeric,0)<g.value::numeric)) then
      raise invalid_parameter_value using message='Hasil submit dashboard belum dipertahankan. Impor dibatalkan.';
    end if;
    if coverage='true' and (new_day ? 'dashboardPrint'
      or coalesce((new_day->>'outputPrs')::numeric,0)<(live->>'outputPrs')::numeric
      or exists(select 1 from jsonb_each_text(live->'byPic') p where coalesce((new_day->'byPic'->>p.key)::numeric,0)<p.value::numeric)
      or exists(select 1 from jsonb_each_text(live->'byGroup') g where coalesce((new_day->'byGroup'->>g.key)::numeric,0)<g.value::numeric)) then
      raise invalid_parameter_value using message='Hasil submit yang sudah termasuk laporan tidak boleh ditambahkan kembali.';
    end if;
  end loop;
end $$;
revoke all on function pgd_operations.validate_daily_reconciliation(jsonb,jsonb,jsonb) from public,anon,authenticated;

-- Existing version capture already preserves unreported dates and archives
-- previous daily totals. Validate overlap before its existing merge.
do $migration$
declare f text; original text;
begin
  original:=pg_get_functiondef('pgd_versions.capture()'::regprocedure);
  f:=replace(original,'      -- Also protect earlier dates from older clients submitting only this month''s dates.',
$insert$      perform pgd_operations.validate_daily_reconciliation(old.payload->'dailyOutputs',new.payload->'dailyOutputs',item);
      -- Also protect earlier dates from older clients submitting only this month's dates.$insert$);
  if f=original then raise exception 'Unexpected version capture definition'; end if;
  execute f;
end $migration$;
