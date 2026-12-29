-- Track single PIC submissions in the same pending counters as bulk submissions.
do $migration$
declare original text; changed text;
begin
  original:=pg_get_functiondef('public.pgd_apply_dashboard_action(integer,jsonb,text,text)'::regprocedure);
  changed:=replace(original,'  day_entry jsonb;', '  day_entry jsonb; live_print jsonb;');
  if changed=original or strpos(original,'live_print')>0 then raise exception 'Unexpected action declaration'; end if;
  original:=changed;
  changed:=replace(original,$match$        day_entry := day_entry || jsonb_build_object(
          'outputPrs',$match$,$replacement$        live_print := pgd_operations.pending_dashboard_print(day_entry);
        day_entry := day_entry || jsonb_build_object(
          'dashboardPrint', jsonb_build_object(
            'outputPrs', coalesce((live_print->>'outputPrs')::numeric,0)+applied,
            'byGroup', coalesce(live_print->'byGroup','{}') || jsonb_build_object(member.printer_group,coalesce((live_print->'byGroup'->>member.printer_group)::numeric,0)+applied),
            'byPic', coalesce(live_print->'byPic','{}') || jsonb_build_object(member.pic_id,coalesce((live_print->'byPic'->>member.pic_id)::numeric,0)+applied)),
          'outputPrs',$replacement$);
  if changed=original then raise exception 'Unexpected daily calculation'; end if;
  execute changed;
end $migration$;
