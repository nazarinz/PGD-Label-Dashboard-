-- Avoid copying the entire 20 MB snapshot merely to display the current-day PIC totals.
-- Only scoped role responses need server-projected output, because dailyOutputs is hidden for those roles.
do $$
declare f text; original text:=$old$
  if data is not null then
    data:=jsonb_set(data,'{pics}',(select coalesce(jsonb_agg(p || jsonb_build_object(
      'todayOutputPrs',coalesce((select (d->'byPic'->>(p->>'id'))::numeric
        from jsonb_array_elements(data->'dailyOutputs') d where d->>'isoDate'=to_char(timezone('Asia/Jakarta',now()),'YYYY-MM-DD') limit 1),0)
      ) order by pos),'[]') from jsonb_array_elements(data->'pics') with ordinality a(p,pos)));
  end if;
$old$;
begin
  f:=pg_get_functiondef('public.pgd_dashboard_access()'::regprocedure);
  if strpos(f,original)=0 or strpos(f,'  data jsonb;')=0 or
     strpos(f,$marker$    data := (data - 'spares') || jsonb_build_object($marker$)=0 or
     strpos(f,$marker$'pics', (select coalesce(jsonb_agg(p), '[]')$marker$)=0 then
    raise exception 'Unexpected access function definition';
  end if;
  f:=replace(f,original,'');
  f:=replace(f,'  data jsonb;',E'  data jsonb;\n  today_by_pic jsonb;');
  f:=replace(f,$marker$    data := (data - 'spares') || jsonb_build_object($marker$,$new$
    select d->'byPic' into today_by_pic from jsonb_array_elements(data->'dailyOutputs') d
      where d->>'isoDate'=to_char(timezone('Asia/Jakarta',now()),'YYYY-MM-DD') limit 1;
    data := (data - 'spares') || jsonb_build_object($new$);
  f:=replace(f,$marker$'pics', (select coalesce(jsonb_agg(p), '[]')$marker$,$new$'pics', (select coalesce(jsonb_agg(p||jsonb_build_object(
        'todayOutputPrs',coalesce((today_by_pic->>(p->>'id'))::numeric,0))), '[]')$new$);
  execute f;
end $$;
