-- Limit JSON serialization per request. Restricted roles use the existing filtered RPC.
create or replace function public.pgd_dashboard_page(p_start integer, p_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  member public.pgd_dashboard_members%rowtype;
  snap public.pgd_dashboard_snapshot%rowtype;
  items jsonb;
  n integer;
  part jsonb;
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  select * into member from public.pgd_dashboard_members where user_id=auth.uid();
  if member.role is null or member.role not in ('super_user','manager','editor','viewer') then
    if p_start=0 and p_revision is null then return public.pgd_dashboard_access(); end if;
    raise insufficient_privilege;
  end if;
  select * into strict snap from public.pgd_dashboard_snapshot where id;
  if p_start is null or p_start < 0 or (p_start>0 and p_revision is null)
     or (p_revision is not null and snap.revision is distinct from p_revision) then
    raise sqlstate 'PT409' using message='Data berubah saat dimuat. Coba lagi.';
  end if;
  if snap.payload is null then return public.pgd_dashboard_access(); end if;
  items := snap.payload->'orders';
  n := jsonb_array_length(items);
  if p_start>n then raise invalid_parameter_value; end if;
  select coalesce(jsonb_agg(row_data order by pos),'[]'::jsonb) into part
    from (select row_data,pos from jsonb_array_elements(items) with ordinality a(row_data,pos)
          offset p_start limit 1000) page;
  return jsonb_build_object('role',member.role,'printerGroup',member.printer_group,
    'picId',member.pic_id,'revision',snap.revision,'orderCount',n,'start',p_start,
    'payload',case when p_start=0 then snap.payload-'orders' else '{}'::jsonb end
      || jsonb_build_object('orders',part));
end $$;
revoke all on function public.pgd_dashboard_page(integer,integer) from public,anon;
grant execute on function public.pgd_dashboard_page(integer,integer) to authenticated;

