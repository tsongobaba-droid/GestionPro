-- =====================================================================
-- CACAO PROFIT — Migration 10 (Prompt 3) : contrôle préalable utilisé
-- par la fonction serveur manage-users avant de créer un compte.
-- =====================================================================
create or replace function public.svc_can_create_member(p_actor uuid, p_company uuid, p_role uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.assert_permission(p_actor, p_company, 'users.create');
  if not exists (select 1 from public.roles where id = p_role and company_id = p_company) then
    raise exception 'Rôle introuvable dans cette entreprise.' using errcode = 'P0002';
  end if;
  if not (app.role_permission_codes(p_role) <@ app.member_permissions(p_actor, p_company)) then
    raise exception 'Vous ne pouvez pas attribuer un rôle disposant de droits que vous n''avez pas.' using errcode = '42501';
  end if;
  return true;
end;
$$;

revoke all on function public.svc_can_create_member(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.svc_can_create_member(uuid, uuid, uuid) to service_role;
