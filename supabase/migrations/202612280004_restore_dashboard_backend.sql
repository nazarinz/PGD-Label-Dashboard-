-- Restore the operational schema used by the PGD dashboard after the original upload migration.
-- This migration contains schema and access rules only. Memberships and production records are project data.
begin;

alter table public.pgd_dashboard_members
  add column if not exists printer_group text,
  add column if not exists pic_id text,
  add column if not exists pic_name text;

alter table public.pgd_dashboard_members drop constraint if exists pgd_dashboard_members_role_check;
alter table public.pgd_dashboard_members add constraint pgd_dashboard_members_role_check
  check (role in ('super_user', 'manager', 'supervisor', 'pic', 'viewer', 'editor'));

create table if not exists public.pgd_dashboard_audit (
  id bigint generated always as identity not null,
  revision integer not null,
  action text not null,
  entity_id text not null,
  actor_id uuid not null,
  actor_email text,
  occurred_at timestamp with time zone default clock_timestamp() not null,
  before_value jsonb,
  after_value jsonb not null,
  constraint pgd_dashboard_audit_pkey PRIMARY KEY (id),
  constraint pgd_dashboard_audit_revision_key UNIQUE (revision)
);

create table if not exists public.pgd_dashboard_invitations (
  email text not null,
  role text not null,
  printer_group text,
  pic_id text,
  pic_name text,
  expires_at timestamp with time zone default (now() + '7 days'::interval) not null,
  claimed_at timestamp with time zone,
  revoked_at timestamp with time zone,
  constraint pgd_dashboard_invitations_pkey PRIMARY KEY (email),
  constraint pgd_dashboard_invitations_role_check CHECK ((role = ANY (ARRAY['manager'::text, 'supervisor'::text, 'pic'::text])))
);

create table if not exists public.pgd_tracking_import_parts (
  user_id uuid not null,
  batch_id uuid not null,
  part_no integer not null,
  orders jsonb not null,
  created_at timestamp with time zone default now() not null,
  constraint pgd_tracking_import_parts_part_no_check CHECK (((part_no >= 0) AND (part_no <= 999))),
  constraint pgd_tracking_import_parts_pkey PRIMARY KEY (user_id, batch_id, part_no),
  constraint pgd_tracking_import_parts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);

alter table public.pgd_dashboard_audit enable row level security;
revoke all on public.pgd_dashboard_audit from public, anon, authenticated;
grant select on public.pgd_dashboard_audit to authenticated;
alter table public.pgd_dashboard_invitations enable row level security;
revoke all on public.pgd_dashboard_invitations from public, anon, authenticated;
alter table public.pgd_dashboard_members enable row level security;
revoke all on public.pgd_dashboard_members from public, anon, authenticated;
grant select on public.pgd_dashboard_members to authenticated;
alter table public.pgd_dashboard_snapshot enable row level security;
revoke all on public.pgd_dashboard_snapshot from public, anon, authenticated;
alter table public.pgd_tracking_import_parts enable row level security;
revoke all on public.pgd_tracking_import_parts from public, anon, authenticated;

drop policy if exists pgd_audit_read_editor on public.pgd_dashboard_audit;
create policy pgd_audit_read_editor on public.pgd_dashboard_audit for select to authenticated using (
  exists (select 1 from public.pgd_dashboard_members where user_id = (select auth.uid())
    and role in ('super_user','manager'))
);

CREATE OR REPLACE FUNCTION public.pgd_apply_dashboard_action(p_expected_revision integer, p_patch jsonb, p_action text, p_entity_id text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller_id uuid := auth.uid();
  member public.pgd_dashboard_members%rowtype;
  allowed_fields text[];
  owns_order boolean;
  label_before jsonb;
  label_after jsonb;
  day_key text;
  day_entry jsonb;
  applied numeric;
  previous_payload jsonb;
  saved_revision integer;
  collection text;
  identity_field text;
  previous_item jsonb;
  item_index text;
  next_payload jsonb;
  related_changes jsonb;
  next_item jsonb;
begin
  select * into member from public.pgd_dashboard_members where user_id = caller_id for share;
  if not found or member.role = 'viewer' then
    raise insufficient_privilege using message = 'Akun tidak memiliki akses ubah dashboard.';
  end if;
  if (member.role = 'supervisor' and p_action not in ('stock_requested','stock_received','pic_assigned','label_pic_assigned','cs_escalated','cs_approved','blocker_reported'))
    or (member.role = 'pic' and p_action not in ('print_progress','order_completed','label_printed','blocker_reported')) then
    raise insufficient_privilege using message = 'Tindakan berada di luar hak akses Anda.';
  end if;

  case p_action
    when 'stock_requested', 'stock_received' then
      collection := 'materials';
      identity_field := 'code';
    when 'daily_output_recorded' then
      collection := 'dailyOutputs';
      identity_field := 'isoDate';
    when 'pic_assigned', 'label_pic_assigned', 'print_progress', 'order_completed',
         'label_printed', 'cs_escalated', 'cs_approved', 'blocker_reported' then
      collection := 'orders';
      identity_field := 'id';
    else
      raise invalid_parameter_value using message = 'Jenis tindakan dashboard tidak valid.';
  end case;

  select payload into previous_payload
  from public.pgd_dashboard_snapshot
  where id and revision = p_expected_revision
  for update;

  if not found then
    raise sqlstate 'PT409' using message = 'Data sudah berubah di sesi lain. Muat ulang halaman sebelum mengulangi tindakan.';
  end if;

  select entry, (position - 1)::text into previous_item, item_index
  from jsonb_array_elements(previous_payload -> collection) with ordinality as items(entry, position)
  where entry ->> identity_field = p_entity_id;

  if previous_payload is null and p_expected_revision = 0 and collection = 'dailyOutputs' then
    next_payload := p_patch -> 'initial';
  elsif collection = 'dailyOutputs' then
    next_payload := jsonb_set(previous_payload, '{dailyOutputs}', p_patch -> 'dailyOutputs');
  elsif item_index is not null and (p_patch -> 'entity' ->> identity_field) = p_entity_id then
    next_payload := jsonb_set(previous_payload, array[collection, item_index], p_patch -> 'entity');
  end if;

  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into related_changes
  from jsonb_each(p_patch)
  where (p_action in ('print_progress', 'order_completed', 'label_printed')
      and key in ('printerGroups', 'dailyOutputs', 'pics', 'adjustments'))
    or (p_action = 'daily_output_recorded' and key = 'printerGroups')
    or (p_action = 'cs_approved' and key = 'adjustments');

  if member.role in ('super_user','manager') then
    next_payload := next_payload || related_changes;
  end if;
  select entry into next_item from jsonb_array_elements(next_payload -> collection) entry
  where entry ->> identity_field = p_entity_id;

  if next_item is null or (previous_item is null and collection <> 'dailyOutputs') then
    raise invalid_parameter_value using message = 'Data yang ingin diubah tidak ditemukan.';
  end if;
  if previous_item = next_item then
    raise invalid_parameter_value using message = 'Data sudah memiliki nilai yang sama.';
  end if;

  if member.role in ('supervisor', 'pic') then
    if member.role = 'supervisor' then
      if (collection = 'orders' and previous_item->>'printerGroup' is distinct from member.printer_group)
        or (collection = 'materials' and previous_item->>'printerGroup' is distinct from member.printer_group) then
        raise insufficient_privilege using message = 'Data berada di luar grup printer Anda.';
      end if;
      allowed_fields := case p_action
        when 'stock_requested' then array['restockRequested']
        when 'stock_received' then array['stockQty','daysRemaining','restockRequested']
        when 'pic_assigned' then array['assignedPicId','labelBreakdown']
        when 'label_pic_assigned' then array['labelBreakdown']
        when 'cs_escalated' then array['notes']
        when 'cs_approved' then array['csReady','status','notes']
        when 'blocker_reported' then array['csReady','status','notes']
        else array[]::text[] end;
      if p_action = 'pic_assigned' and not exists (
        select 1 from jsonb_array_elements(previous_payload->'pics') p
        where p->>'id' = next_item->>'assignedPicId' and p->>'primaryGroup' = member.printer_group
      ) then raise insufficient_privilege using message = 'Pilih PIC dari grup Anda.'; end if;
    else
      if not exists (select 1 from jsonb_array_elements(previous_payload->'pics') p
        where p->>'id' = member.pic_id and p->>'name' = member.pic_name and p->>'primaryGroup' = member.printer_group
      ) then raise insufficient_privilege using message = 'Profil PIC tidak sesuai dengan laporan aktif.'; end if;
      owns_order := coalesce(previous_item->>'assignedPicId' = member.pic_id and
        previous_item->>'printerGroup' = member.printer_group, false);
      if not owns_order and not exists (
        select 1 from jsonb_array_elements(previous_item->'labelBreakdown') label
        where label->>'assignedPicId' = member.pic_id and label->>'printerGroup' = member.printer_group
      ) then raise insufficient_privilege using message = 'Order belum ditugaskan kepada Anda.'; end if;
      if p_action in ('print_progress', 'order_completed') and not owns_order then
        raise insufficient_privilege using message = 'Selesaikan komponen label yang ditugaskan kepada Anda.';
      end if;
      if p_action in ('print_progress','order_completed','label_printed') and previous_item->>'csReady' = 'N' then
        raise insufficient_privilege using message = 'Order masih menunggu persetujuan CS.';
      end if;
      allowed_fields := case p_action
        when 'blocker_reported' then array['csReady','status','notes']
        when 'print_progress' then array['printedPrs','status']
        when 'order_completed' then array['printedPrs','status','labelBreakdown']
        when 'label_printed' then array['printedPrs','status','labelBreakdown']
        else array[]::text[] end;
      if p_action = 'blocker_reported' and (
        next_item->>'status' not in ('Hambatan CS','Hambatan Material')
        or next_item->>'csReady' is distinct from
          case when next_item->>'status' = 'Hambatan CS' then 'N' else previous_item->>'csReady' end
      ) then raise invalid_parameter_value using message = 'Status kendala tidak valid.'; end if;
    end if;

    if cardinality(allowed_fields) = 0
      or (previous_item - allowed_fields) is distinct from (next_item - allowed_fields) then
      raise insufficient_privilege using message = 'Perubahan memuat kolom di luar hak akses Anda.';
    end if;

    if (previous_item->'labelBreakdown') is distinct from (next_item->'labelBreakdown') then
      if jsonb_array_length(previous_item->'labelBreakdown') is distinct from jsonb_array_length(next_item->'labelBreakdown') then
        raise insufficient_privilege using message = 'Daftar komponen tidak dapat diubah.';
      end if;
      for label_before, label_after in
        select b.entry, a.entry from jsonb_array_elements(previous_item->'labelBreakdown') with ordinality b(entry, i)
        join jsonb_array_elements(next_item->'labelBreakdown') with ordinality a(entry, i) using (i)
        where b.entry is distinct from a.entry
      loop
        if label_before->>'printerGroup' is distinct from member.printer_group then
          raise insufficient_privilege using message = 'Label berada di luar grup printer Anda.';
        end if;
        if member.role = 'supervisor' then
          if (label_before - 'assignedPicId') is distinct from (label_after - 'assignedPicId')
            or not exists (select 1 from jsonb_array_elements(previous_payload->'pics') p
              where p->>'id' = label_after->>'assignedPicId' and p->>'primaryGroup' = member.printer_group) then
            raise insufficient_privilege using message = 'Penugasan label tidak valid.';
          end if;
        elsif (label_before - array['status','printDate']) is distinct from (label_after - array['status','printDate'])
          or label_before->>'status' is distinct from 'Not ready' or label_after->>'status' is distinct from 'Printed'
          or not coalesce(label_before->>'assignedPicId' = member.pic_id
            or (owns_order and nullif(label_before->>'assignedPicId','') is null), false) then
          raise insufficient_privilege using message = 'Komponen label belum ditugaskan kepada Anda.';
        end if;
      end loop;
    end if;

    if collection = 'materials' and (
      (next_item->>'stockQty')::numeric < (previous_item->>'stockQty')::numeric
      or (p_action = 'stock_requested' and next_item->>'restockRequested' is distinct from 'true')
    ) then raise invalid_parameter_value using message = 'Perubahan stok tidak valid.'; end if;

    if member.role = 'pic' and p_action <> 'blocker_reported' then
      applied := (next_item->>'printedPrs')::numeric - (previous_item->>'printedPrs')::numeric;
      if applied is null or applied < 0 or (next_item->>'printedPrs')::numeric > (previous_item->>'qtyPrs')::numeric
        or next_item->>'status' is null or next_item->>'status' not in ('Proses Cetak','Selesai')
        or (next_item->>'status' = 'Selesai' and (next_item->>'printedPrs')::numeric <> (previous_item->>'qtyPrs')::numeric)
        or (p_action = 'label_printed' and (next_item->'labelBreakdown') is not distinct from (previous_item->'labelBreakdown'))
        or (p_action in ('label_printed','order_completed') and next_item->>'status' = 'Selesai' and exists (
          select 1 from jsonb_array_elements(next_item->'labelBreakdown') l where l->>'status' = 'Not ready'
        )) then raise invalid_parameter_value using message = 'Jumlah atau status cetak tidak valid.'; end if;

      if applied > 0 then
        day_key := to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD');
        select d into day_entry from jsonb_array_elements(previous_payload->'dailyOutputs') d where d->>'isoDate' = day_key;
        day_entry := coalesce(day_entry, jsonb_build_object(
          'isoDate', day_key, 'dateLabel', day_key, 'targetPrs', 275000,
          'downtimeMinutes', 0, 'note', '', 'isPartial', true
        ));
        day_entry := day_entry || jsonb_build_object(
          'outputPrs', coalesce((day_entry->>'outputPrs')::numeric, 0) + applied,
          'byGroup', coalesce(day_entry->'byGroup', '{}') || jsonb_build_object(member.printer_group,
            coalesce((day_entry->'byGroup'->>member.printer_group)::numeric,0) + applied),
          'byPic', coalesce(day_entry->'byPic', '{}') || jsonb_build_object(member.pic_id,
            coalesce((day_entry->'byPic'->>member.pic_id)::numeric,0) + applied)
        );
        next_payload := next_payload || jsonb_build_object(
          'dailyOutputs', (select jsonb_agg(d order by d->>'isoDate') from (
            select d from (select d from jsonb_array_elements(previous_payload->'dailyOutputs') d
              where d->>'isoDate' <> day_key union all select day_entry) merged
            order by d->>'isoDate' desc limit 14
          ) recent),
          'printerGroups', (select coalesce(jsonb_agg(case when g->>'id' = member.printer_group
            then g || jsonb_build_object('queuePrs', qty,
              'queueDays', case when qty = 0 then 0 else greatest(1, round(qty / greatest(1,(g->>'dailyCapacityPrs')::numeric))) end)
            else g end order by position), '[]') from jsonb_array_elements(previous_payload->'printerGroups')
            with ordinality groups(g, position) cross join lateral (
              select greatest(0, (g->>'queuePrs')::numeric - applied) as qty
            ) remaining),
          'pics', (select coalesce(jsonb_agg(case when p->>'id' = member.pic_id then p || jsonb_build_object(
            'todayOutputPrs', coalesce((p->>'todayOutputPrs')::numeric,0) + applied
          ) else p end order by position), '[]')
            from jsonb_array_elements(previous_payload->'pics') with ordinality ops(p,position))
        );
      end if;
    elsif p_action = 'cs_approved' and previous_item->>'csReady' = 'N' then
      next_payload := jsonb_set(next_payload, '{adjustments}', previous_payload->'adjustments' || jsonb_build_object(
        'resolvedCsCount', coalesce((previous_payload->'adjustments'->>'resolvedCsCount')::numeric,0)+1,
        'resolvedCsPrs', coalesce((previous_payload->'adjustments'->>'resolvedCsPrs')::numeric,0)+(previous_item->>'qtyPrs')::numeric
      ));
    end if;
  end if;

  saved_revision := public.pgd_write_snapshot(p_expected_revision, next_payload);
  insert into public.pgd_dashboard_audit
    (revision, action, entity_id, actor_id, actor_email, before_value, after_value)
  values (
    saved_revision, p_action, p_entity_id, caller_id,
    (select email from auth.users where id = caller_id), previous_item, next_item
  );

  return saved_revision;
end;
$function$;
revoke all on function public.pgd_apply_dashboard_action(p_expected_revision integer, p_patch jsonb, p_action text, p_entity_id text) from public, anon, authenticated;
grant execute on function public.pgd_apply_dashboard_action(p_expected_revision integer, p_patch jsonb, p_action text, p_entity_id text) to authenticated;

CREATE OR REPLACE FUNCTION public.pgd_dashboard_access()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := auth.uid();
  confirmed_email text;
  member public.pgd_dashboard_members%rowtype;
  invitation public.pgd_dashboard_invitations%rowtype;
  snapshot public.pgd_dashboard_snapshot%rowtype;
  data jsonb;
begin
  if caller is null then raise insufficient_privilege; end if;
  select * into member from public.pgd_dashboard_members where user_id = caller;
  if not found then
    select lower(email) into confirmed_email from auth.users
    where id = caller and email_confirmed_at is not null;
    select * into invitation from public.pgd_dashboard_invitations
    where email = confirmed_email and claimed_at is null and revoked_at is null and expires_at > now()
    for update;
    if found then
      insert into public.pgd_dashboard_members (user_id, role, printer_group, pic_id, pic_name)
      values (caller, invitation.role, invitation.printer_group, invitation.pic_id, invitation.pic_name)
      on conflict (user_id) do nothing;
      update public.pgd_dashboard_invitations set claimed_at = now() where email = confirmed_email;
    end if;
    select * into member from public.pgd_dashboard_members where user_id = caller;
    if not found then
      raise insufficient_privilege using message = 'Akun ini belum diberi akses ke dashboard.';
    end if;
  end if;

  select * into snapshot from public.pgd_dashboard_snapshot where id;
  data := snapshot.payload;
  if member.role = 'pic' and not exists (
    select 1 from jsonb_array_elements(data->'pics') p
    where p->>'id' = member.pic_id and p->>'name' = member.pic_name and p->>'primaryGroup' = member.printer_group
  ) then
    raise insufficient_privilege using message = 'Profil PIC tidak sesuai dengan laporan aktif. Hubungi Super User.';
  end if;
  if member.role in ('pic', 'supervisor') and data is not null then
    data := data || jsonb_build_object(
      'orders', (select coalesce(jsonb_agg(o), '[]') from jsonb_array_elements(data->'orders') o
        where (member.role = 'supervisor' and o->>'printerGroup' = member.printer_group)
          or (member.role = 'pic' and ((o->>'assignedPicId' = member.pic_id and o->>'printerGroup' = member.printer_group)
            or exists (select 1 from jsonb_array_elements(o->'labelBreakdown') label
              where label->>'assignedPicId' = member.pic_id and label->>'printerGroup' = member.printer_group)))),
      'pics', (select coalesce(jsonb_agg(p), '[]') from jsonb_array_elements(data->'pics') p
        where p->>'primaryGroup' = member.printer_group and (member.role = 'supervisor' or p->>'id' = member.pic_id)),
      'printerGroups', (select coalesce(jsonb_agg(g), '[]') from jsonb_array_elements(data->'printerGroups') g
        where member.role = 'supervisor' and g->>'id' = member.printer_group),
      'materials', (select coalesce(jsonb_agg(m), '[]') from jsonb_array_elements(data->'materials') m
        where member.role = 'supervisor' and m->>'printerGroup' = member.printer_group),
      'dailyOutputs', '[]'::jsonb, 'uploadHistory', '[]'::jsonb, 'adjustments', '{}'::jsonb
    );
  end if;
  return jsonb_build_object('role', member.role, 'printerGroup', member.printer_group,
    'picId', member.pic_id, 'revision', snapshot.revision, 'payload', data);
end;
$function$;
revoke all on function public.pgd_dashboard_access() from public, anon, authenticated;
grant execute on function public.pgd_dashboard_access() to authenticated;

CREATE OR REPLACE FUNCTION public.pgd_finish_tracking_import(p_batch_id uuid, p_expected_revision integer, p_part_count integer, p_order_count integer, p_patch jsonb, p_upload jsonb, p_initial jsonb DEFAULT NULL::jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '45s'
 SET default_toast_compression TO 'lz4'
AS $function$
declare
  caller_id uuid := auth.uid();
  current_revision integer;
  current_payload jsonb;
  upload_id text := nullif(p_upload ->> 'id', '');
  file_sha text := nullif(p_upload ->> 'fileSha256', '');
  prior_filename text;
  part_count integer;
  order_count integer;
  final_orders jsonb;
  recovered_digest text;
begin
  if not exists (select 1 from public.pgd_dashboard_members
      where user_id = caller_id and role in ('editor', 'manager', 'super_user')) then
    raise insufficient_privilege using message = 'Akun tidak memiliki akses unggah dashboard.';
  end if;
  if p_batch_id is null or p_part_count is null or p_part_count not between 1 and 1000
    or p_order_count is null or p_order_count < 1
    or jsonb_typeof(p_patch) is distinct from 'object'
    or p_patch - array['printerGroups', 'adjustments'] <> '{}'::jsonb
    or jsonb_typeof(p_patch -> 'printerGroups') is distinct from 'array'
    or jsonb_typeof(p_patch -> 'adjustments') is distinct from 'object'
    or jsonb_typeof(p_upload) is distinct from 'object'
    or upload_id is null or nullif(p_upload ->> 'filename', '') is null
    or p_upload ->> 'status' is distinct from 'Sukses'
    or p_upload ->> 'rowsProcessed' is distinct from p_order_count::text
    or (file_sha is not null and file_sha !~ '^[0-9a-f]{64}$') then
    raise invalid_parameter_value using message = 'Data impor Tracking Report tidak valid.';
  end if;

  select revision, payload into current_revision, current_payload
  from public.pgd_dashboard_snapshot where id for update nowait;

  select entry ->> 'filename' into prior_filename
  from jsonb_array_elements(current_payload -> 'uploadHistory') as entries(entry)
  where entry ->> 'id' = upload_id
    or (file_sha is not null and entry ->> 'fileSha256' = file_sha)
    or (entry -> 'trackingRecoveryBatchIds') ? p_batch_id::text
  limit 1;
  if found then
    raise sqlstate 'PT409' using message = format('File ini sudah diunggah sebagai “%s”.', prior_filename);
  end if;
  if current_revision is distinct from p_expected_revision then
    raise sqlstate 'PT409' using message = 'Data sudah berubah di sesi lain. Muat ulang dashboard sebelum mengimpor lagi.';
  end if;

  if current_payload is null then
    if jsonb_typeof(p_initial -> 'dailyOutputs') is distinct from 'array'
      or jsonb_typeof(p_initial -> 'materials') is distinct from 'array'
      or jsonb_typeof(p_initial -> 'pics') is distinct from 'array'
      or jsonb_typeof(p_initial -> 'holidays') is distinct from 'array' then
      raise invalid_parameter_value using message = 'Data awal dashboard tidak valid.';
    end if;
    current_payload := p_initial || jsonb_build_object('uploadHistory', '[]'::jsonb);
  end if;

  select count(*), coalesce(sum(jsonb_array_length(orders)), 0) into part_count, order_count
  from public.pgd_tracking_import_parts
  where user_id = caller_id and batch_id = p_batch_id and part_no < p_part_count;
  if part_count <> p_part_count or order_count <> p_order_count then
    raise invalid_parameter_value using message = 'Tracking Report belum lengkap. Kirim ulang laporan.';
  end if;

  select ('[' || string_agg(substr(serialized, 2, length(serialized) - 2), ',' order by part_no) || ']')::jsonb
  into final_orders
  from (
    select part.part_no, part.orders::text as serialized
    from public.pgd_tracking_import_parts as part
    where part.user_id = caller_id and part.batch_id = p_batch_id and part.part_no < p_part_count
      and jsonb_array_length(part.orders) > 0
  ) as chunks;

  -- Older staged parts did not store the original Excel file hash.
  if exists (
    select 1 from jsonb_array_elements(current_payload -> 'uploadHistory') as entries(entry)
    where entry ? 'trackingContentSha256' and entry ->> 'rowsProcessed' = p_order_count::text
  ) then
    select encode(sha256(convert_to(coalesce(string_agg(
  encode(sha256(convert_to((e.item - array[
    'referenceDateIso','daysDelta','workingDaysDelta','urgency','assignedPicId','priorityDate','poddDate','deadlineLabelDate','labelBreakdown'
  ] || jsonb_build_object('labelBreakdown', (
    select coalesce(jsonb_agg(l.item - 'assignedPicId' order by l.position),'[]'::jsonb)
    from jsonb_array_elements(e.item->'labelBreakdown') with ordinality l(item,position)
  )))::text,'UTF8')),'hex'),'' order by e.position),''),'UTF8')),'hex') into recovered_digest
    from jsonb_array_elements(final_orders) with ordinality as e(item, position);

    select entry ->> 'filename' into prior_filename
    from jsonb_array_elements(current_payload -> 'uploadHistory') as entries(entry)
    where entry ->> 'trackingContentSha256' = recovered_digest
    limit 1;
    if found then
      raise sqlstate 'PT409' using message = format('File ini sudah diunggah sebagai “%s”.', prior_filename);
    end if;
  end if;

  update public.pgd_dashboard_snapshot
  set payload = current_payload || p_patch || jsonb_build_object('orders', final_orders,
        'uploadHistory', jsonb_build_array(p_upload) || (current_payload -> 'uploadHistory')),
      revision = current_revision + 1, updated_at = now(), updated_by = caller_id
  where id;

  delete from public.pgd_tracking_import_parts where user_id = caller_id and batch_id = p_batch_id;
  return current_revision + 1;
end;
$function$;
revoke all on function public.pgd_finish_tracking_import(p_batch_id uuid, p_expected_revision integer, p_part_count integer, p_order_count integer, p_patch jsonb, p_upload jsonb, p_initial jsonb) from public, anon, authenticated;
grant execute on function public.pgd_finish_tracking_import(p_batch_id uuid, p_expected_revision integer, p_part_count integer, p_order_count integer, p_patch jsonb, p_upload jsonb, p_initial jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.pgd_import_daily_output(p_expected_revision integer, p_patch jsonb, p_upload jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET default_toast_compression TO 'lz4'
AS $function$
declare
  caller_id uuid := auth.uid();
  current_revision integer;
  current_payload jsonb;
  upload_id text := nullif(p_upload ->> 'id', '');
  file_sha text := nullif(p_upload ->> 'fileSha256', '');
  prior_filename text;
begin
  if not exists (
    select 1 from public.pgd_dashboard_members
    where user_id = caller_id and role in ('editor', 'manager', 'super_user')
  ) then
    raise insufficient_privilege using message = 'Akun tidak memiliki akses unggah dashboard.';
  end if;

  if jsonb_typeof(p_patch) is distinct from 'object'
    or p_patch - array['dailyOutputs', 'pics', 'adjustments'] <> '{}'::jsonb
    or jsonb_typeof(p_patch -> 'dailyOutputs') is distinct from 'array'
    or jsonb_typeof(p_patch -> 'pics') is distinct from 'array'
    or jsonb_typeof(p_patch -> 'adjustments') is distinct from 'object'
    or jsonb_typeof(p_upload) is distinct from 'object'
    or upload_id is null or nullif(p_upload ->> 'filename', '') is null
    or p_upload ->> 'status' is distinct from 'Sukses'
    or (file_sha is not null and file_sha !~ '^[0-9a-f]{64}$') then
    raise invalid_parameter_value using message = 'Data impor Output Harian tidak valid.';
  end if;

  select revision, payload into current_revision, current_payload
  from public.pgd_dashboard_snapshot where id for update nowait;

  if current_payload is null then
    raise sqlstate 'PT409' using message = 'Snapshot belum tersedia. Muat ulang dashboard sebelum mengimpor.';
  end if;

  select entry ->> 'filename' into prior_filename
  from jsonb_array_elements(current_payload -> 'uploadHistory') as entries(entry)
  where entry ->> 'id' = upload_id
    or (file_sha is not null and entry ->> 'fileSha256' = file_sha)
  limit 1;

  if found then
    raise sqlstate 'PT409' using message = format('File ini sudah diunggah sebagai “%s”.', prior_filename);
  end if;

  if current_revision is distinct from p_expected_revision then
    raise sqlstate 'PT409' using message = 'Data sudah berubah di sesi lain. Muat ulang halaman sebelum mengimpor lagi.';
  end if;

  update public.pgd_dashboard_snapshot
  set payload = current_payload || p_patch || jsonb_build_object(
        'uploadHistory', jsonb_build_array(p_upload) || (current_payload -> 'uploadHistory')
      ),
      revision = current_revision + 1, updated_at = now(), updated_by = caller_id
  where id;

  return current_revision + 1;
end;
$function$;
revoke all on function public.pgd_import_daily_output(p_expected_revision integer, p_patch jsonb, p_upload jsonb) from public, anon, authenticated;
grant execute on function public.pgd_import_daily_output(p_expected_revision integer, p_patch jsonb, p_upload jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.pgd_list_dashboard_users()
 RETURNS TABLE(email text, role text, printer_group text, pic_id text, pic_name text, status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform public.pgd_require_super_user();
  return query
    select u.email::text, m.role, m.printer_group, m.pic_id, m.pic_name, 'active'::text
    from public.pgd_dashboard_members m join auth.users u on u.id = m.user_id
    union all
    select i.email, i.role, i.printer_group, i.pic_id, i.pic_name,
      case when i.revoked_at is not null then 'revoked'
           when i.expires_at <= now() then 'expired' else 'pending' end
    from public.pgd_dashboard_invitations i
    where not exists (
      select 1 from auth.users u join public.pgd_dashboard_members m on m.user_id = u.id
      where lower(u.email) = i.email
    );
end;
$function$;
revoke all on function public.pgd_list_dashboard_users() from public, anon, authenticated;
grant execute on function public.pgd_list_dashboard_users() to authenticated;

CREATE OR REPLACE FUNCTION public.pgd_manage_invitation(p_email text, p_role text, p_printer_group text DEFAULT NULL::text, p_pic_id text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  target_email text := lower(trim(p_email));
  chosen_pic jsonb;
  target_user uuid;
begin
  perform public.pgd_require_super_user();
  if target_email is null or length(target_email) > 254 or target_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or p_role is null or p_role not in ('manager', 'supervisor', 'pic') then
    raise invalid_parameter_value using message = 'Email atau peran tidak valid.';
  end if;
  if p_role = 'pic' then
    select entry into chosen_pic from public.pgd_dashboard_snapshot s
    cross join lateral jsonb_array_elements(s.payload->'pics') entry
    where entry->>'id' = p_pic_id and entry->>'name' <> '';
    if chosen_pic is null then
      raise invalid_parameter_value using message = 'Pilih profil PIC yang tersedia.';
    end if;
    p_printer_group := chosen_pic->>'primaryGroup';
  else
    p_pic_id := null;
  end if;
  if p_role = 'manager' then
    p_printer_group := null;
  elsif p_printer_group is null or p_printer_group not in ('ADTP', 'Snap 700', 'Snap 500', 'RFID') then
    raise invalid_parameter_value using message = 'Pilih grup printer yang valid.';
  end if;
  select id into target_user from auth.users
  where lower(email) = target_email and email_confirmed_at is not null;
  if exists (select 1 from public.pgd_dashboard_members where user_id = target_user and role = 'super_user') then
    raise insufficient_privilege using message = 'Akun Super User tidak dapat diubah dari menu ini.';
  end if;

  insert into public.pgd_dashboard_invitations as invitation
    (email, role, printer_group, pic_id, pic_name, claimed_at)
  values (target_email, p_role, p_printer_group, p_pic_id, chosen_pic->>'name',
    case when target_user is not null then now() end)
  on conflict (email) do update set role = excluded.role, printer_group = excluded.printer_group,
    pic_id = excluded.pic_id, pic_name = excluded.pic_name,
    expires_at = now() + interval '7 days', revoked_at = null, claimed_at = excluded.claimed_at;

  if target_user is not null then
    insert into public.pgd_dashboard_members (user_id, role, printer_group, pic_id, pic_name)
    values (target_user, p_role, p_printer_group, p_pic_id, chosen_pic->>'name')
    on conflict (user_id) do update set role = excluded.role, printer_group = excluded.printer_group,
      pic_id = excluded.pic_id, pic_name = excluded.pic_name
    where pgd_dashboard_members.role <> 'super_user';
  end if;
end;
$function$;
revoke all on function public.pgd_manage_invitation(p_email text, p_role text, p_printer_group text, p_pic_id text) from public, anon, authenticated;
grant execute on function public.pgd_manage_invitation(p_email text, p_role text, p_printer_group text, p_pic_id text) to authenticated;

CREATE OR REPLACE FUNCTION public.pgd_require_super_user()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists (select 1 from public.pgd_dashboard_members where user_id = auth.uid() and role = 'super_user') then
    raise insufficient_privilege using message = 'Hanya Super User yang dapat mengelola akun.';
  end if;
end;
$function$;
revoke all on function public.pgd_require_super_user() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pgd_revoke_dashboard_access(p_email text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  target_email text := lower(trim(p_email));
begin
  perform public.pgd_require_super_user();
  update public.pgd_dashboard_invitations set revoked_at = now() where email = target_email;
  delete from public.pgd_dashboard_members m using auth.users u
  where m.user_id = u.id and lower(u.email) = target_email and m.role <> 'super_user';
end;
$function$;
revoke all on function public.pgd_revoke_dashboard_access(p_email text) from public, anon, authenticated;
grant execute on function public.pgd_revoke_dashboard_access(p_email text) to authenticated;

CREATE OR REPLACE FUNCTION public.pgd_save_dashboard(p_expected_revision integer, p_payload jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists (select 1 from public.pgd_dashboard_members
    where user_id = auth.uid() and role in ('super_user','manager')) then
    raise insufficient_privilege using message = 'Akun tidak memiliki akses impor.';
  end if;
  return public.pgd_write_snapshot(p_expected_revision, p_payload);
end;
$function$;
revoke all on function public.pgd_save_dashboard(p_expected_revision integer, p_payload jsonb) from public, anon, authenticated;
grant execute on function public.pgd_save_dashboard(p_expected_revision integer, p_payload jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.pgd_stage_tracking_part(p_batch_id uuid, p_part_no integer, p_orders jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller_id uuid := auth.uid();
begin
  if not exists (select 1 from public.pgd_dashboard_members
      where user_id = caller_id and role in ('editor', 'manager', 'super_user')) then
    raise insufficient_privilege using message = 'Akun tidak memiliki akses unggah dashboard.';
  end if;
  if jsonb_typeof(p_orders) is distinct from 'array' or p_batch_id is null
    or p_part_no is null or p_part_no not between 0 and 999 then
    raise invalid_parameter_value using message = 'Bagian Tracking Report tidak valid.';
  end if;
  if jsonb_array_length(p_orders) not between 1 and 250 then
    raise invalid_parameter_value using message = 'Jumlah baris pada bagian Tracking Report tidak valid.';
  end if;

  if p_part_no = 0 then
    delete from public.pgd_tracking_import_parts
      where user_id = caller_id and batch_id <> p_batch_id and created_at < now() - interval '1 day';
  end if;

  insert into public.pgd_tracking_import_parts (user_id, batch_id, part_no, orders)
  values (caller_id, p_batch_id, p_part_no, p_orders)
  on conflict (user_id, batch_id, part_no) do nothing;

  if not found and not exists (
    select 1 from public.pgd_tracking_import_parts
    where user_id = caller_id and batch_id = p_batch_id and part_no = p_part_no and orders = p_orders
  ) then
    raise invalid_parameter_value using message = 'Bagian Tracking Report berbeda dari percobaan sebelumnya.';
  end if;
  return p_part_no;
end;
$function$;
revoke all on function public.pgd_stage_tracking_part(p_batch_id uuid, p_part_no integer, p_orders jsonb) from public, anon, authenticated;
grant execute on function public.pgd_stage_tracking_part(p_batch_id uuid, p_part_no integer, p_orders jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.pgd_write_snapshot(p_expected_revision integer, p_payload jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET default_toast_compression TO 'lz4'
AS $function$
declare
  caller_id uuid := auth.uid();
  next_revision integer;
begin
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
$function$;
revoke all on function public.pgd_write_snapshot(p_expected_revision integer, p_payload jsonb) from public, anon, authenticated;

commit;
