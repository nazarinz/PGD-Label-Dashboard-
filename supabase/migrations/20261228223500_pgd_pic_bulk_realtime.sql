-- Additive migration: no existing dashboard payloads or report history are changed.
create schema pgd_operations;
revoke all on schema pgd_operations from public, anon, authenticated;
grant usage on schema pgd_operations to authenticated;

-- Only authenticated members can observe a lightweight revision signal (never the payload).
create table public.pgd_dashboard_revision (
  id boolean primary key default true check(id),
  revision integer not null check(revision >= 0)
);
alter table public.pgd_dashboard_revision enable row level security;
revoke all on public.pgd_dashboard_revision from public, anon, authenticated;
grant select on public.pgd_dashboard_revision to authenticated;
create policy pgd_revision_read_member on public.pgd_dashboard_revision for select to authenticated
  using (exists(select 1 from public.pgd_dashboard_members m where m.user_id=(select auth.uid())));
-- Lock snapshot briefly to seed the signal and attach the trigger atomically.
lock table public.pgd_dashboard_snapshot in share row exclusive mode;
insert into public.pgd_dashboard_revision(id,revision)
select id,revision from public.pgd_dashboard_snapshot where id;
create function pgd_operations.signal_revision() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.pgd_dashboard_revision(id,revision) values(new.id,new.revision)
  on conflict(id) do update set revision=excluded.revision;
  return new;
end $$;
revoke all on function pgd_operations.signal_revision() from public, anon, authenticated;
create trigger pgd_signal_revision after insert or update of revision on public.pgd_dashboard_snapshot
for each row execute function pgd_operations.signal_revision();
alter publication supabase_realtime add table public.pgd_dashboard_revision;

-- One atomic batch uses one revision and one audit row per order.
-- Preserve all existing audit rows while allowing multiple distinct entity IDs in a revision.
alter table public.pgd_dashboard_audit
  add constraint pgd_dashboard_audit_revision_entity_key unique(revision,entity_id);
alter table public.pgd_dashboard_audit drop constraint pgd_dashboard_audit_revision_key;

-- Full remaining-order completion only: never take another PIC's work or mark another group's labels.
create function pgd_operations.can_complete(o jsonb, pic text, grp text) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(o->>'printerGroup'=grp
    and jsonb_typeof(o->'labelBreakdown')='array'
    and o->>'csReady'='Y' and o->>'status' in ('Antre','Proses Cetak')
    and (o->>'qtyPrs')::numeric > (o->>'printedPrs')::numeric
    and (o->>'printedPrs')::numeric >= 0
    and (nullif(o->>'assignedPicId','') is null or o->>'assignedPicId'=pic)
    and not exists(select 1 from jsonb_array_elements(o->'labelBreakdown') l
      where l->>'status'='Not ready' and
        (l->>'printerGroup' is distinct from grp or
          (nullif(l->>'assignedPicId','') is not null and l->>'assignedPicId'<>pic))),false)
$$;
revoke all on function pgd_operations.can_complete(jsonb,text,text) from public, anon, authenticated;

create function pgd_operations.search_additional(p_query text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare m public.pgd_dashboard_members%rowtype; data jsonb;
begin
  select * into m from public.pgd_dashboard_members where user_id=auth.uid() and role='pic';
  if not found then raise insufficient_privilege using message='Hanya akun PIC yang dapat mencari Additional Print.'; end if;
  if length(trim(coalesce(p_query,''))) not between 3 and 100 then
    raise invalid_parameter_value using message='Masukkan nomor PO atau SO lengkap.';
  end if;
  select payload into data from public.pgd_dashboard_snapshot where id;
  if not exists(select 1 from jsonb_array_elements(data->'pics') p where p->>'id'=m.pic_id
      and p->>'name'=m.pic_name and p->>'primaryGroup'=m.printer_group) then
    raise insufficient_privilege using message='Profil PIC tidak sesuai laporan aktif.';
  end if;
  return coalesce((select jsonb_agg(row_data) from (
    select jsonb_build_object('id',o->>'id','poNumber',o->>'poNumber','soNumber',o->>'soNumber',
      'articleNo',o->>'articleNo','remaining',(o->>'qtyPrs')::numeric-(o->>'printedPrs')::numeric,
      'additional',true) row_data
    from jsonb_array_elements(data->'orders') o
    where (upper(o->>'poNumber')=upper(trim(p_query)) or upper(o->>'soNumber')=upper(trim(p_query)))
      and nullif(o->>'assignedPicId','') is null
      and pgd_operations.can_complete(o,m.pic_id,m.printer_group)
    order by o->>'poNumber',o->>'soNumber',o->>'id' limit 50
  ) rows),'[]'::jsonb);
end $$;
revoke all on function pgd_operations.search_additional(text) from public, anon, authenticated;
grant execute on function pgd_operations.search_additional(text) to authenticated;
create function public.pgd_search_additional_print(p_query text) returns jsonb
language sql stable security invoker set search_path='' as $$
  select pgd_operations.search_additional(p_query)
$$;
revoke all on function public.pgd_search_additional_print(text) from public, anon, authenticated;
grant execute on function public.pgd_search_additional_print(text) to authenticated;

create function pgd_operations.submit_print(p_expected_revision integer,p_items jsonb) returns jsonb
language plpgsql security definer set search_path='' set default_toast_compression='lz4' as $$
declare
  m public.pgd_dashboard_members%rowtype; data jsonb; updated jsonb;
  o jsonb; result jsonb; item jsonb; changes jsonb:='{}'; previous_items jsonb:='{}';
  extra_ids text[]:='{}'; item_id text; remaining numeric; total numeric:=0;
  urgent_count integer:=0; urgent_prs numeric:=0; completed_count integer:=0;
  day_key text:=to_char(timezone('Asia/Jakarta',now()),'YYYY-MM-DD');
  day_entry jsonb; rev integer; adj jsonb;
begin
  select * into m from public.pgd_dashboard_members where user_id=auth.uid() and role='pic' for share;
  if not found then raise insufficient_privilege using message='Hanya akun PIC yang dapat submit print.'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise invalid_parameter_value using message='Daftar print tidak valid.'; end if;
  if jsonb_array_length(p_items) not between 1 and 50 then
    raise invalid_parameter_value using message='Pilih 1 sampai 50 order per submit.';
  end if;
  if exists(select from jsonb_array_elements(p_items) i where
    jsonb_typeof(i) is distinct from 'object' or nullif(i->>'id','') is null or
    jsonb_typeof(i->'remaining') is distinct from 'number' or jsonb_typeof(i->'additional') is distinct from 'boolean')
    or (select count(distinct i->>'id') from jsonb_array_elements(p_items) i)<>jsonb_array_length(p_items) then
    raise invalid_parameter_value using message='Order duplikat atau input tidak valid.';
  end if;
  select payload into data from public.pgd_dashboard_snapshot where id and revision=p_expected_revision for update;
  if not found then raise sqlstate 'PT409' using message='Data sudah berubah. Tunggu sinkronisasi dan periksa pilihan sebelum submit ulang.'; end if;
  if not exists(select 1 from jsonb_array_elements(data->'pics') p where p->>'id'=m.pic_id
      and p->>'name'=m.pic_name and p->>'primaryGroup'=m.printer_group) then
    raise insufficient_privilege using message='Profil PIC tidak sesuai laporan aktif.';
  end if;
  for item,o in
    select i, ord from jsonb_array_elements(p_items) i
    left join lateral (select ord from jsonb_array_elements(data->'orders') ord where ord->>'id'=i->>'id' limit 1) found on true
  loop
    item_id:=item->>'id';
    if o is null or not pgd_operations.can_complete(o,m.pic_id,m.printer_group)
       or ((item->>'additional')::boolean and nullif(o->>'assignedPicId','') is not null)
       or (not (item->>'additional')::boolean and o->>'assignedPicId' is distinct from m.pic_id) then
      raise insufficient_privilege using message='Satu atau lebih order tidak dapat dicetak oleh PIC ini. Periksa penugasan, grup, status CS dan label.';
    end if;
    remaining:=(o->>'qtyPrs')::numeric-(o->>'printedPrs')::numeric;
    if remaining<>(item->>'remaining')::numeric then
      raise sqlstate 'PT409' using message='Sisa quantity telah berubah. Periksa pilihan sebelum submit ulang.';
    end if;
    result:=o||jsonb_build_object('assignedPicId',m.pic_id,'printedPrs',(o->>'qtyPrs')::numeric,'status','Selesai',
      'labelBreakdown',(select coalesce(jsonb_agg(case when l->>'status'='Not ready'
        then l||jsonb_build_object('assignedPicId',m.pic_id,'status','Printed','printDate',to_char(timezone('Asia/Jakarta',now()),'FMMM/FMDD/YYYY'))
        else l end order by pos),'[]') from jsonb_array_elements(o->'labelBreakdown') with ordinality a(l,pos)));
    changes:=changes||jsonb_build_object(item_id,result);
    previous_items:=previous_items||jsonb_build_object(item_id,o);
    if (item->>'additional')::boolean then extra_ids:=array_append(extra_ids,item_id); end if;
    total:=total+remaining; completed_count:=completed_count+1;
    if o->>'urgency' in ('lewat-podd','kritis') then
      urgent_count:=urgent_count+1; urgent_prs:=urgent_prs+(o->>'qtyPrs')::numeric;
    end if;
  end loop;
  select d into day_entry from jsonb_array_elements(data->'dailyOutputs') d where d->>'isoDate'=day_key;
  day_entry:=coalesce(day_entry,jsonb_build_object('isoDate',day_key,'dateLabel',day_key,'targetPrs',275000,
    'downtimeMinutes',0,'note','','isPartial',true));
  day_entry:=day_entry||jsonb_build_object('outputPrs',coalesce((day_entry->>'outputPrs')::numeric,0)+total,
    'byGroup',coalesce(day_entry->'byGroup','{}')||jsonb_build_object(m.printer_group,coalesce((day_entry->'byGroup'->>m.printer_group)::numeric,0)+total),
    'byPic',coalesce(day_entry->'byPic','{}')||jsonb_build_object(m.pic_id,coalesce((day_entry->'byPic'->>m.pic_id)::numeric,0)+total));
  adj:=coalesce(data->'adjustments','{}');
  updated:=data||jsonb_build_object(
    'orders',(select jsonb_agg(coalesce(changes->(ord->>'id'),ord) order by pos)
      from jsonb_array_elements(data->'orders') with ordinality a(ord,pos)),
    'dailyOutputs',(select jsonb_agg(d order by d->>'isoDate') from
      (select d from jsonb_array_elements(data->'dailyOutputs') d where d->>'isoDate'<>day_key union all select day_entry) dates),
    'pics',(select coalesce(jsonb_agg(case when p->>'id'=m.pic_id then p||jsonb_build_object(
       'todayOutputPrs',(day_entry->'byPic'->>m.pic_id)::numeric) else p end order by pos),'[]')
       from jsonb_array_elements(data->'pics') with ordinality a(p,pos)),
    'printerGroups',(select coalesce(jsonb_agg(case when g->>'id'=m.printer_group then g||jsonb_build_object(
       'queuePrs',qty,'queueDays',case when qty=0 then 0 else greatest(1,round(qty/greatest(1,(g->>'dailyCapacityPrs')::numeric))) end)
       else g end order by pos),'[]') from jsonb_array_elements(data->'printerGroups') with ordinality a(g,pos)
       cross join lateral (select greatest(0,(g->>'queuePrs')::numeric-total) qty) remaining_queue),
    'adjustments',adj||jsonb_build_object('addedTodayOutputPrs',coalesce((adj->>'addedTodayOutputPrs')::numeric,0)+total,
       'resolvedUrgentCount',coalesce((adj->>'resolvedUrgentCount')::numeric,0)+urgent_count,
       'resolvedUrgentPrs',coalesce((adj->>'resolvedUrgentPrs')::numeric,0)+urgent_prs));
  rev:=public.pgd_write_snapshot(p_expected_revision,updated);
  insert into public.pgd_dashboard_audit(revision,action,entity_id,actor_id,actor_email,before_value,after_value)
    select rev,case when key=any(extra_ids) then 'additional_print' else 'bulk_print' end,key,auth.uid(),
      (select email from auth.users where id=auth.uid()),previous_items->key,value from jsonb_each(changes);
  return jsonb_build_object('revision',rev,'outputPrs',total,'completed',completed_count,'additional',cardinality(extra_ids));
end $$;
revoke all on function pgd_operations.submit_print(integer,jsonb) from public, anon, authenticated;
grant execute on function pgd_operations.submit_print(integer,jsonb) to authenticated;
create function public.pgd_submit_print_batch(p_expected_revision integer,p_items jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select pgd_operations.submit_print(p_expected_revision,p_items)
$$;
revoke all on function public.pgd_submit_print_batch(integer,jsonb) from public, anon, authenticated;
grant execute on function public.pgd_submit_print_batch(integer,jsonb) to authenticated;

-- Correct the existing single-print path to use the WIB daily total instead of accumulating yesterday's PIC counter.
do $$
declare f text; old_part text:='coalesce((p->>''todayOutputPrs'')::numeric,0) + applied';
begin
  f:=pg_get_functiondef('public.pgd_apply_dashboard_action(integer,jsonb,text,text)'::regprocedure);
  if strpos(f,old_part)=0 then raise exception 'Unexpected single print function definition'; end if;
  execute replace(f,old_part,'(day_entry->''byPic''->>member.pic_id)::numeric');
end $$;
-- Read today's actual output from the authoritative daily record, even when the imported report is from an earlier date.
do $$
declare f text; marker text:='  if member.role = ''pic'' and not exists (';
begin
  f:=pg_get_functiondef('public.pgd_dashboard_access()'::regprocedure);
  if strpos(f,marker)=0 then raise exception 'Unexpected access function definition'; end if;
  execute replace(f,marker,$body$
  if data is not null then
    data:=jsonb_set(data,'{pics}',(select coalesce(jsonb_agg(p || jsonb_build_object(
      'todayOutputPrs',coalesce((select (d->'byPic'->>(p->>'id'))::numeric
        from jsonb_array_elements(data->'dailyOutputs') d where d->>'isoDate'=to_char(timezone('Asia/Jakarta',now()),'YYYY-MM-DD') limit 1),0)
      ) order by pos),'[]') from jsonb_array_elements(data->'pics') with ordinality a(p,pos)));
  end if;
$body$||marker);
end $$;
