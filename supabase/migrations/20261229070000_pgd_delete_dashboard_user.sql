-- Hard-delete a managed login in one transaction; preserve production and upload history.
-- Archived import chunks are private and retain their original author ID.
create table pgd_operations.deleted_user_import_parts
  (like public.pgd_tracking_import_parts including all);
alter table pgd_operations.deleted_user_import_parts enable row level security;
revoke all on table pgd_operations.deleted_user_import_parts from public, anon, authenticated;

create function pgd_operations.delete_dashboard_user(p_email text) returns void
language plpgsql security definer set search_path='' as $$
declare
  target_email text := lower(trim(p_email));
  target_ids uuid[];
  target_user uuid;
  has_invitation boolean;
begin
  perform public.pgd_require_super_user();
  if target_email is null or target_email='' then
    raise invalid_parameter_value using message='Email pengguna tidak valid.';
  end if;

  -- Lock the invitation before locking Auth, matching invitation-claim ordering.
  perform 1 from public.pgd_dashboard_invitations where email=target_email for update;
  has_invitation := found;
  select array_agg(id) into target_ids
    from (select id from auth.users where lower(email)=target_email for update) locked_users;
  if coalesce(cardinality(target_ids),0)>1 then
    raise invalid_parameter_value using message='Email memiliki lebih dari satu akun login. Hubungi administrator.';
  end if;
  target_user := target_ids[1];
  perform 1 from public.pgd_dashboard_members where user_id=target_user for update;
  if target_user=auth.uid() or exists (
    select 1 from public.pgd_dashboard_members
    where user_id=target_user and role='super_user'
  ) then
    raise insufficient_privilege using message='Akun Super User tidak dapat dihapus.';
  end if;
  if not has_invitation and not exists (
    select 1 from public.pgd_dashboard_members where user_id=target_user
  ) then
    raise invalid_parameter_value using message='Pengguna tidak ditemukan. Muat ulang daftar pengguna.';
  end if;

  -- Never delete uploaded Storage objects merely to remove a login.
  if exists (select 1 from storage.objects where owner_id=target_user::text or owner=target_user) then
    raise invalid_parameter_value using message='Akun memiliki file di Storage. Pindahkan kepemilikan file dahulu agar data tidak hilang.';
  end if;

  perform 1 from public.pgd_tracking_import_parts where user_id=target_user for update;
  insert into pgd_operations.deleted_user_import_parts
    (user_id,batch_id,part_no,orders,created_at)
  select user_id,batch_id,part_no,orders,created_at
    from public.pgd_tracking_import_parts where user_id=target_user;

  delete from public.pgd_dashboard_invitations where email=target_email;
  delete from auth.users where id=target_user;
  -- Auth FK cascades remove membership, sessions, identities and now-archived chunks.
  -- Snapshot payload, order versions and audit records are not modified.
end $$;

revoke all on function pgd_operations.delete_dashboard_user(text) from public, anon, authenticated;
grant execute on function pgd_operations.delete_dashboard_user(text) to authenticated;

create function public.pgd_delete_dashboard_user(p_email text) returns void
language sql security invoker set search_path='' as $$
  select pgd_operations.delete_dashboard_user(p_email)
$$;
revoke all on function public.pgd_delete_dashboard_user(text) from public, anon, authenticated;
grant execute on function public.pgd_delete_dashboard_user(text) to authenticated;
