-- Only import boundaries and explicit restores create versions. Share unchanged order arrays.
create function pgd_versions.capture() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  item jsonb := new.payload->'uploadHistory'->0;
  restoring int := nullif(current_setting('pgd.restore_revision',true),'')::int;
  kind_name text;
  prior_orders int;
  new_orders int;
  report_date date;
begin
  if restoring is null and old.payload->'uploadHistory'->0->>'id' is not distinct from item->>'id' then
    return new;
  end if;
  if new.revision <> old.revision+1 then raise exception 'Unexpected revision'; end if;
  if restoring is not null then
    kind_name := 'restore';
    item := null;
  else
    kind_name := case when item->>'id' like 'upl-daily-%' then 'daily'
      when item->>'id' like 'upl-mat-%' then 'weekly'
      when item->>'id' like 'upl-bundle-%' or item->>'kind'='bundle' then 'bundle' else 'tracking' end;
    report_date := coalesce((item->>'reportDay')::date,(clock_timestamp() at time zone 'Asia/Jakarta')::date);
    if exists (select from jsonb_array_elements(old.payload->'uploadHistory') u
      where u->>'id'=item->>'id' or (nullif(item->>'fileSha256','')=u->>'fileSha256')) then
      raise sqlstate 'PT409' using message='File ini sudah diunggah.';
    end if;
    if jsonb_array_length(new.payload->'orders')=0 and jsonb_array_length(old.payload->'orders')>0 then
      raise exception 'Impor kosong dibatalkan.';
    end if;
    if kind_name in ('tracking','bundle') and
      jsonb_array_length(new.payload->'orders') < 0.9 * jsonb_array_length(old.payload->'orders')
      and item->>'reviewed' is distinct from 'true' then
      raise exception 'Penurunan order harus dikonfirmasi.';
    end if;
    if kind_name='weekly' and exists(select from jsonb_array_elements(old.payload->'uploadHistory') u
      where u->>'kind'='weekly' and (u->>'reportDay')::date>report_date) then
      raise exception 'Tanggal stok lebih lama dari stok aktif.';
    end if;
    if kind_name in ('daily','bundle') then
      if exists(select from jsonb_array_elements(new.payload->'dailyOutputs') d
        group by d->>'isoDate' having count(*)>1 or d->>'isoDate' is null) then
        raise exception 'Tanggal output duplikat atau kosong.';
      end if;
      -- Also protect earlier dates from older clients submitting only this month's dates.
      new.payload := jsonb_set(new.payload,'{dailyOutputs}',(
        select coalesce(jsonb_agg(rec order by rec->>'isoDate'),'[]') from (
          select distinct on (d->>'isoDate') d rec from jsonb_array_elements(
            (new.payload->'dailyOutputs') || coalesce(old.payload->'dailyOutputs','[]'::jsonb)
          ) with ordinality a(d,pos) order by d->>'isoDate',pos
        ) merged));
    end if;
  end if;
  if old.payload is not null then
    select v.orders_at into prior_orders from pgd_versions.snapshots v where v.revision=old.revision;
    if prior_orders is null then
      insert into pgd_versions.orders values(old.revision,old.payload->'orders');
      prior_orders := old.revision;
      insert into pgd_versions.snapshots(revision,orders_at,details,kind,actor)
        values(old.revision,prior_orders,old.payload-'orders','before',old.updated_by);
    end if;
  end if;
  if restoring is not null then
    select orders_at into strict new_orders from pgd_versions.snapshots where revision=restoring;
  elsif prior_orders is not null and kind_name in ('weekly','daily')
      and old.payload->'orders'=new.payload->'orders' then
    new_orders := prior_orders;
  else
    new_orders := new.revision;
    insert into pgd_versions.orders values(new_orders,new.payload->'orders');
  end if;
  insert into pgd_versions.snapshots(revision,orders_at,details,kind,actor,restored_from,
    previous_revision,report_day,filename,summary)
  values(new.revision,new_orders,new.payload-'orders',kind_name,auth.uid(),restoring,
    old.revision,report_date,item->>'filename',item->'summary');
  return new;
end $$;
revoke all on function pgd_versions.capture() from public,anon,authenticated;
create trigger pgd_capture_import before update of payload on public.pgd_dashboard_snapshot
  for each row execute function pgd_versions.capture();

create function public.pgd_versions_list(p_before integer default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select from public.pgd_dashboard_members where user_id=auth.uid()
    and role in ('super_user','manager','editor')) then raise insufficient_privilege; end if;
  return (select coalesce(jsonb_agg(to_jsonb(t) order by revision desc),'[]') from
    (select revision,kind,recorded_at,filename,report_day,restored_from,previous_revision,summary
      from pgd_versions.snapshots where p_before is null or revision<p_before order by revision desc limit 20) t);
end $$;

create function public.pgd_restore_version(p_expected_revision integer,p_target integer) returns integer
language plpgsql security definer set search_path='' set default_toast_compression='lz4' as $$
declare restored jsonb; current_rev int;
begin
  if not exists(select from public.pgd_dashboard_members where user_id=auth.uid()
    and role='super_user') then raise insufficient_privilege; end if;
  select revision into strict current_rev from public.pgd_dashboard_snapshot where id for update nowait;
  if current_rev is distinct from p_expected_revision or p_target>=current_rev then
    raise sqlstate 'PT409' using message='Revisi berubah atau versi sudah aktif. Muat ulang halaman.'; end if;
  select v.details||jsonb_build_object('orders',o.items) into strict restored
    from pgd_versions.snapshots v join pgd_versions.orders o on o.revision=v.orders_at where v.revision=p_target;
  perform set_config('pgd.restore_revision',p_target::text,true);
  update public.pgd_dashboard_snapshot set revision=current_rev+1,payload=restored,
    updated_at=now(),updated_by=auth.uid() where id;
  perform set_config('pgd.restore_revision','',true);
  return current_rev+1;
end $$;

-- A small stock update must not send the complete tracking data through the API.
create function public.pgd_import_stock(p_expected_revision integer,p_patch jsonb,p_upload jsonb) returns integer
language plpgsql security definer set search_path='' set default_toast_compression='lz4' as $$
declare current_rev int;
begin
  if not exists(select from public.pgd_dashboard_members where user_id=auth.uid()
    and role in ('super_user','manager')) then raise insufficient_privilege; end if;
  if jsonb_typeof(p_patch) is distinct from 'object' or p_patch-array['materials','pics','printerGroups','spares']<>'{}'
    or jsonb_typeof(p_patch->'materials') is distinct from 'array'
    or jsonb_array_length(p_patch->'materials')=0
    or jsonb_typeof(p_patch->'pics') is distinct from 'array'
    or jsonb_typeof(p_patch->'printerGroups') is distinct from 'array'
    or jsonb_typeof(p_patch->'spares') is distinct from 'array'
    or p_upload->>'kind' is distinct from 'weekly' or coalesce(p_upload->>'id','') not like 'upl-mat-%'
    or coalesce(p_upload->>'fileSha256','') !~ '^[a-f0-9]{64}$'
    or (p_upload->>'reportDay') is null or (p_upload->>'reportDay')::date>(now() at time zone 'Asia/Jakarta')::date
  then raise exception 'Periksa isi dan tanggal laporan mingguan.'; end if;
  update public.pgd_dashboard_snapshot set payload=payload||p_patch||jsonb_build_object(
      'uploadHistory', jsonb_build_array(p_upload)||(payload->'uploadHistory')),
      revision=revision+1,updated_at=now(),updated_by=auth.uid()
    where id and revision=p_expected_revision and payload is not null returning revision into current_rev;
  if current_rev is null then raise sqlstate 'PT409' using message='Muat ulang dashboard sebelum mengimpor.'; end if;
  return current_rev;
end $$;

create function public.pgd_version_stock(p_revision integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select from public.pgd_dashboard_members where user_id=auth.uid()
    and role in ('super_user','manager','editor')) then raise insufficient_privilege; end if;
  return (select jsonb_build_object('materials',details->'materials','spares',coalesce(details->'spares','[]'))
    from pgd_versions.snapshots where revision=p_revision);
end $$;
revoke all on function public.pgd_versions_list(integer), public.pgd_version_stock(integer),
  public.pgd_restore_version(integer,integer), public.pgd_import_stock(integer,jsonb,jsonb)
  from public,anon,authenticated;
grant execute on function public.pgd_versions_list(integer), public.pgd_version_stock(integer),
  public.pgd_restore_version(integer,integer), public.pgd_import_stock(integer,jsonb,jsonb) to authenticated;

-- Only expose status deltas to members who can upload reports.
create function public.pgd_order_changes(p_revision integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare a int; b int;
begin
  if not exists(select from public.pgd_dashboard_members where user_id=auth.uid()
    and role in ('super_user','manager','editor')) then raise insufficient_privilege; end if;
  select prev.orders_at,cur.orders_at into strict a,b from pgd_versions.snapshots cur
    join pgd_versions.snapshots prev on prev.revision=cur.previous_revision where cur.revision=p_revision;
  return (
    with states as (
      select revision, upper(trim(o->>'poNumber')) po, upper(trim(o->>'soNumber')) so,
        upper(trim(coalesce(o->>'articleNo',''))) article, o->>'status' status,
        o->>'printedPrs' qty, o->>'csReady' cs
      from pgd_versions.orders cross join lateral jsonb_array_elements(items) o
      where revision in (a,b)
    ), paired as (
      select po,so,article,max(status) filter(where revision=a) old_status,
        max(status) filter(where revision=b) new_status,
        max(qty) filter(where revision=a) old_qty,max(qty) filter(where revision=b) new_qty,
        max(cs) filter(where revision=a) old_cs,max(cs) filter(where revision=b) new_cs
      from states group by po,so,article
    )
    select coalesce(jsonb_agg(to_jsonb(t) order by new_status nulls first,po),'[]'::jsonb)
    from paired t where (old_status,old_qty,old_cs) is distinct from (new_status,new_qty,new_cs)
  );
end $$;
revoke all on function public.pgd_order_changes(integer) from public,anon,authenticated;
grant execute on function public.pgd_order_changes(integer) to authenticated;

-- Keep the existing access checks, remove the rolling deletion from PIC writes.
do $$
declare f text;
begin
  f := pg_get_functiondef('public.pgd_apply_dashboard_action(integer,jsonb,text,text)'::regprocedure);
  if position('order by d->>''isoDate'' desc limit 14' in f)=0 then raise exception 'Review PIC function before migration'; end if;
  execute replace(f,'order by d->>''isoDate'' desc limit 14','order by d->>''isoDate'' desc');
  f := pg_get_functiondef('public.pgd_dashboard_access()'::regprocedure);
  if position('data := data || jsonb_build_object(' in f)=0 then raise exception 'Review access function before migration'; end if;
  execute replace(f,'data := data || jsonb_build_object(','data := (data - ''spares'') || jsonb_build_object(');
end $$;
notify pgrst,'reload schema';
