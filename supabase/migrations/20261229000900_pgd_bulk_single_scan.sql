-- Keep large tracking payload extraction bounded even when the batch contains 50 orders.
do $$
declare f text;
  old_join text:=$old$    select i, ord from jsonb_array_elements(p_items) i
    left join lateral (select ord from jsonb_array_elements(data->'orders') ord where ord->>'id'=i->>'id' limit 1) found on true$old$;
begin
  f:=pg_get_functiondef('pgd_operations.submit_print(integer,jsonb)'::regprocedure);
  if strpos(f,old_join)=0 or strpos(f,'data jsonb; updated jsonb;')=0 or
      strpos(f,$old$  for item,o in$old$)=0 then
    raise exception 'Unexpected batch function definition';
  end if;
  f:=replace(f,'data jsonb; updated jsonb;','data jsonb; updated jsonb; orders_data jsonb;');
  f:=replace(f,old_join,$new$    select i, ord from jsonb_array_elements(p_items) i
    left join jsonb_array_elements(orders_data) ord on ord->>'id'=i->>'id'$new$);
  f:=replace(f,$old$  for item,o in$old$,$new$  orders_data:=data->'orders';
  for item,o in$new$);
  f:=replace(f,$old$    item_id:=item->>'id';$old$,$new$    item_id:=item->>'id';
    if changes ? item_id then
      raise invalid_parameter_value using message='ID order muncul lebih dari sekali pada laporan aktif.';
    end if;$new$);
  f:=replace(f,$old$from jsonb_array_elements(data->'orders') with ordinality a(ord,pos)$old$,
    $new$from jsonb_array_elements(orders_data) with ordinality a(ord,pos)$new$);
  execute f;
end $$;
