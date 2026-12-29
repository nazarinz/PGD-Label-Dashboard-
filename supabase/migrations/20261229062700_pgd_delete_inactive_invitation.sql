-- Remove only expired/revoked invitation records; never delete an auth account or member.
create function pgd_operations.delete_inactive_invitation(p_email text) returns void
language plpgsql security definer set search_path='' as $$
declare
  target_email text := lower(trim(p_email));
  invitation public.pgd_dashboard_invitations%rowtype;
begin
  perform public.pgd_require_super_user();
  if target_email is null or target_email='' then
    raise invalid_parameter_value using message='Email pengguna tidak valid.';
  end if;
  select * into invitation from public.pgd_dashboard_invitations
    where email=target_email for update;
  if not found then
    raise invalid_parameter_value using message='Akses tidak ditemukan. Muat ulang daftar pengguna.';
  end if;
  if exists(select 1 from public.pgd_dashboard_members m join auth.users u on u.id=m.user_id
      where lower(u.email)=target_email) then
    raise insufficient_privilege using message='Akses aktif tidak dapat dihapus. Nonaktifkan terlebih dahulu.';
  end if;
  if invitation.revoked_at is null and invitation.expires_at > now() then
    raise invalid_parameter_value using message='Undangan masih berlaku. Nonaktifkan terlebih dahulu.';
  end if;
  delete from public.pgd_dashboard_invitations where email=target_email;
end $$;
revoke all on function pgd_operations.delete_inactive_invitation(text) from public,anon,authenticated;
grant execute on function pgd_operations.delete_inactive_invitation(text) to authenticated;
create function public.pgd_delete_dashboard_invitation(p_email text) returns void
language sql security invoker set search_path='' as $$
  select pgd_operations.delete_inactive_invitation(p_email)
$$;
revoke all on function public.pgd_delete_dashboard_invitation(text) from public,anon,authenticated;
grant execute on function public.pgd_delete_dashboard_invitation(text) to authenticated;
