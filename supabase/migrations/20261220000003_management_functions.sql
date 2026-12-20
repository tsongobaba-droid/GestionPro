-- =====================================================================
-- CACAO PROFIT — Migration 8 (Prompt 3) : fonctions de gestion.
-- Toutes les écritures sensibles passent par ces fonctions, qui
-- revérifient les permissions côté serveur.
-- Règles anti-élévation de privilèges :
--   R1. On ne gère que des membres dont les droits sont inclus dans les siens.
--   R2. On n'attribue (rôle, permission, invitation) que des droits que l'on possède.
--   R3. Personne ne modifie son propre accès (rôle, statut, permissions).
--   R4. Le rôle Propriétaire n'est ni modifiable ni supprimable ; il reste
--       toujours au moins un propriétaire actif.
-- =====================================================================

-- Les écritures directes sur les rôles et les membres sont retirées :
-- uniquement via les fonctions ci-dessous.
drop policy if exists roles_insert on public.roles;
drop policy if exists roles_update on public.roles;
drop policy if exists roles_delete on public.roles;
drop policy if exists role_permissions_write on public.role_permissions;
drop policy if exists company_users_insert on public.company_users;
drop policy if exists company_users_update on public.company_users;
revoke insert, update, delete on public.roles, public.role_permissions, public.company_users from authenticated;

-- ---------------------------------------------------------------------
-- Contrôles communs
-- ---------------------------------------------------------------------
create or replace function app.assert_can_manage_member(p_actor uuid, p_company uuid, p_target uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor = p_target then
    raise exception 'Vous ne pouvez pas modifier votre propre accès.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.company_users where company_id = p_company and user_id = p_target) then
    raise exception 'Utilisateur introuvable dans cette entreprise.' using errcode = 'P0002';
  end if;
  if not (app.member_permissions(p_target, p_company, true) <@ app.member_permissions(p_actor, p_company)) then
    raise exception 'Cet utilisateur dispose de droits supérieurs aux vôtres.' using errcode = '42501';
  end if;
end;
$$;

create or replace function app.assert_valid_permissions(p_codes text[])
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_unknown text;
begin
  select c into v_unknown from unnest(coalesce(p_codes, '{}')) c
  where not exists (select 1 from public.permissions p where p.code = c) limit 1;
  if v_unknown is not null then
    raise exception 'Permission inconnue : %', v_unknown using errcode = '22023';
  end if;
end;
$$;

-- Reste-t-il un autre propriétaire actif que p_user ?
create or replace function app.other_active_owner(p_company uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_users cu
    where cu.company_id = p_company and cu.user_id <> p_user and cu.status = 'active'
      and app.is_owner_role(cu.role_id));
$$;

-- ---------------------------------------------------------------------
-- Entreprise : informations (Prompt 3 §2)
-- ---------------------------------------------------------------------
create or replace function public.update_company(
  p_company uuid, p_name text, p_phone text, p_email text, p_address text, p_city text,
  p_country text, p_manager_name text, p_default_currency public.currency_code
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.assert_permission(auth.uid(), p_company, 'company.update');
  if coalesce(char_length(btrim(p_name)), 0) < 2 then
    raise exception 'Le nom de l''entreprise est obligatoire.' using errcode = '22023';
  end if;
  update public.companies set
    name = btrim(p_name),
    phone = nullif(btrim(p_phone), ''),
    email = lower(nullif(btrim(p_email), '')),
    address = nullif(btrim(p_address), ''),
    city = nullif(btrim(p_city), ''),
    country = upper(coalesce(nullif(btrim(p_country), ''), country)),
    manager_name = nullif(btrim(p_manager_name), ''),
    default_currency = coalesce(p_default_currency, default_currency)
  where id = p_company;
end;
$$;

-- ---------------------------------------------------------------------
-- Membres : liste, modification, rôle, statut, permissions individuelles
-- ---------------------------------------------------------------------
create or replace function public.company_members(p_company uuid)
returns table (
  user_id uuid, full_name text, phone text, email text, login_identifier text, job_title text,
  role_id uuid, role_code text, role_name text, is_owner boolean, status public.member_status,
  status_reason text, joined_at timestamptz, last_login_at timestamptz,
  granted_permissions text[], denied_permissions text[],
  primary_zone text, zones_count int, depots_count int
)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.assert_permission(auth.uid(), p_company, 'users.read');
  return query
  select cu.user_id, p.full_name, p.phone,
         case when u.email like '%@tel.cacaoprofit.invalid' then null else u.email::text end,
         case when u.email like '%@tel.cacaoprofit.invalid' then '+' || split_part(u.email, '@', 1)
              else u.email::text end,
         cu.job_title, r.id, r.code, r.name, app.is_owner_role(r.id), cu.status, cu.status_reason,
         cu.created_at,
         greatest(u.last_sign_in_at,
                  (select max(a.created_at) from public.audit_logs a
                   where a.company_id = p_company and a.actor_id = cu.user_id and a.action = 'login')),
         cu.granted_permissions, cu.denied_permissions,
         (select z.name from public.user_zones uz join public.zones z on z.id = uz.zone_id
          where uz.company_id = p_company and uz.user_id = cu.user_id and uz.status = 'active' and uz.is_primary
          limit 1),
         (select count(*)::int from public.user_zones uz
          where uz.company_id = p_company and uz.user_id = cu.user_id and uz.status = 'active'),
         (select count(*)::int from public.user_depots ud
          where ud.company_id = p_company and ud.user_id = cu.user_id and ud.status = 'active')
  from public.company_users cu
  join public.roles r on r.id = cu.role_id
  left join public.profiles p on p.id = cu.user_id
  left join auth.users u on u.id = cu.user_id
  where cu.company_id = p_company
  order by cu.status, p.full_name nulls last;
end;
$$;

create or replace function public.update_member(
  p_company uuid, p_user uuid, p_full_name text, p_phone text, p_job_title text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
begin
  perform app.assert_permission(v_actor, p_company, 'users.update');
  if p_user <> v_actor then
    perform app.assert_can_manage_member(v_actor, p_company, p_user);
  end if;
  update public.company_users set job_title = nullif(btrim(p_job_title), '')
  where company_id = p_company and user_id = p_user;
  if not found then
    raise exception 'Utilisateur introuvable dans cette entreprise.' using errcode = 'P0002';
  end if;
  update public.profiles set full_name = nullif(btrim(p_full_name), ''), phone = nullif(btrim(p_phone), '')
  where id = p_user;
end;
$$;

create or replace function public.set_member_role(p_company uuid, p_user uuid, p_role uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_current uuid;
begin
  perform app.assert_permission(v_actor, p_company, 'users.update');
  perform app.assert_can_manage_member(v_actor, p_company, p_user);
  if not exists (select 1 from public.roles where id = p_role and company_id = p_company) then
    raise exception 'Rôle introuvable dans cette entreprise.' using errcode = 'P0002';
  end if;
  if not (app.role_permission_codes(p_role) <@ app.member_permissions(v_actor, p_company)) then
    raise exception 'Vous ne pouvez pas attribuer un rôle disposant de droits que vous n''avez pas.' using errcode = '42501';
  end if;
  select role_id into v_current from public.company_users where company_id = p_company and user_id = p_user;
  if app.is_owner_role(v_current) and not app.is_owner_role(p_role)
     and not app.other_active_owner(p_company, p_user) then
    raise exception 'L''entreprise doit conserver au moins un propriétaire actif.' using errcode = '42501';
  end if;
  update public.company_users set role_id = p_role where company_id = p_company and user_id = p_user;
end;
$$;

-- Désactivation : l'accès est coupé, les opérations passées sont conservées.
create or replace function public.set_member_status(
  p_company uuid, p_user uuid, p_status public.member_status, p_reason text default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_role uuid;
begin
  perform app.assert_permission(v_actor, p_company, 'users.deactivate');
  perform app.assert_can_manage_member(v_actor, p_company, p_user);
  if p_status not in ('active', 'suspended') then
    raise exception 'Statut non pris en charge.' using errcode = '22023';
  end if;
  if p_status = 'suspended' and coalesce(btrim(p_reason), '') = '' then
    raise exception 'Le motif de désactivation est obligatoire.' using errcode = '22023';
  end if;
  select role_id into v_role from public.company_users where company_id = p_company and user_id = p_user;
  if p_status = 'suspended' and app.is_owner_role(v_role) and not app.other_active_owner(p_company, p_user) then
    raise exception 'L''entreprise doit conserver au moins un propriétaire actif.' using errcode = '42501';
  end if;
  perform set_config('app.audit_reason', coalesce(btrim(p_reason), ''), true);
  update public.company_users
     set status = p_status, status_reason = nullif(btrim(p_reason), ''),
         status_changed_at = now(), status_changed_by = v_actor
   where company_id = p_company and user_id = p_user;
end;
$$;

create or replace function public.set_member_permissions(
  p_company uuid, p_user uuid, p_granted text[], p_denied text[]
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_role uuid;
  v_granted text[] := coalesce((select array_agg(distinct c order by c) from unnest(p_granted) c), '{}');
  v_denied text[] := coalesce((select array_agg(distinct c order by c) from unnest(p_denied) c), '{}');
begin
  perform app.assert_permission(v_actor, p_company, 'permissions.manage');
  perform app.assert_can_manage_member(v_actor, p_company, p_user);
  perform app.assert_valid_permissions(v_granted || v_denied);
  select role_id into v_role from public.company_users where company_id = p_company and user_id = p_user;
  if app.is_owner_role(v_role) then
    raise exception 'Les permissions d''un propriétaire ne sont pas modifiables.' using errcode = '42501';
  end if;
  if not (v_granted <@ app.member_permissions(v_actor, p_company)) then
    raise exception 'Vous ne pouvez pas accorder une permission que vous n''avez pas.' using errcode = '42501';
  end if;
  update public.company_users set granted_permissions = v_granted, denied_permissions = v_denied
  where company_id = p_company and user_id = p_user;
end;
$$;

-- ---------------------------------------------------------------------
-- Rôles personnalisés (Prompt 3 §6)
-- ---------------------------------------------------------------------
create or replace function public.save_role(
  p_company uuid, p_role uuid, p_name text, p_description text, p_permissions text[]
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_role uuid := p_role;
  v_actor_perms text[];
  v_perms text[] := (select array_agg(distinct c order by c) from unnest(p_permissions) c);
begin
  perform app.assert_permission(v_actor, p_company, 'roles.manage');
  v_actor_perms := app.member_permissions(v_actor, p_company);
  if coalesce(char_length(btrim(p_name)), 0) < 2 then
    raise exception 'Le nom du rôle est obligatoire.' using errcode = '22023';
  end if;
  if exists (select 1 from public.roles where company_id = p_company and lower(name) = lower(btrim(p_name))
             and id is distinct from p_role) then
    raise exception 'Un rôle porte déjà ce nom.' using errcode = '23505';
  end if;

  if v_role is null then
    insert into public.roles (company_id, code, name, description, is_system)
    values (p_company, 'perso_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
            btrim(p_name), nullif(btrim(p_description), ''), false)
    returning id into v_role;
  else
    if not exists (select 1 from public.roles where id = v_role and company_id = p_company) then
      raise exception 'Rôle introuvable dans cette entreprise.' using errcode = 'P0002';
    end if;
    if app.is_owner_role(v_role) then
      raise exception 'Le rôle Propriétaire ne peut pas être modifié.' using errcode = '42501';
    end if;
    if exists (select 1 from public.company_users where company_id = p_company and user_id = v_actor and role_id = v_role) then
      raise exception 'Vous ne pouvez pas modifier votre propre rôle.' using errcode = '42501';
    end if;
    if not (app.role_permission_codes(v_role) <@ v_actor_perms) then
      raise exception 'Ce rôle dispose de droits supérieurs aux vôtres.' using errcode = '42501';
    end if;
    update public.roles set name = btrim(p_name), description = nullif(btrim(p_description), '') where id = v_role;
  end if;

  if p_permissions is not null then
    perform app.assert_permission(v_actor, p_company, 'permissions.manage');
    perform app.assert_valid_permissions(v_perms);
    if not (coalesce(v_perms, '{}') <@ v_actor_perms) then
      raise exception 'Vous ne pouvez pas accorder une permission que vous n''avez pas.' using errcode = '42501';
    end if;
    delete from public.role_permissions
     where role_id = v_role and not (permission_code = any (coalesce(v_perms, '{}')));
    insert into public.role_permissions (role_id, permission_code)
    select v_role, c from unnest(coalesce(v_perms, '{}')) c
    on conflict do nothing;
  end if;
  return v_role;
end;
$$;

create or replace function public.delete_role(p_role uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
  v_system boolean;
  v_count int;
begin
  select company_id, is_system into v_company, v_system from public.roles where id = p_role;
  if v_company is null then
    raise exception 'Rôle introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_company, 'roles.manage');
  if v_system then
    raise exception 'Les rôles de départ ne peuvent pas être supprimés (ils restent modifiables).' using errcode = '42501';
  end if;
  select count(*) into v_count from public.company_users where role_id = p_role;
  if v_count > 0 then
    raise exception 'Ce rôle est attribué à % utilisateur(s) : changez d''abord leur rôle.', v_count using errcode = '23503';
  end if;
  if exists (select 1 from public.company_invitations where role_id = p_role and status = 'pending') then
    raise exception 'Ce rôle est utilisé par une invitation en attente.' using errcode = '23503';
  end if;
  delete from public.roles where id = p_role;
end;
$$;

-- ---------------------------------------------------------------------
-- Invitations
-- ---------------------------------------------------------------------
create or replace function public.invite_member(p_company uuid, p_login_email text, p_role uuid, p_job_title text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_email text := lower(btrim(p_login_email));
  v_id uuid;
begin
  perform app.assert_permission(v_actor, p_company, 'users.create');
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Adresse e-mail ou numéro de téléphone invalide.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.roles where id = p_role and company_id = p_company) then
    raise exception 'Rôle introuvable dans cette entreprise.' using errcode = 'P0002';
  end if;
  if not (app.role_permission_codes(p_role) <@ app.member_permissions(v_actor, p_company)) then
    raise exception 'Vous ne pouvez pas attribuer un rôle disposant de droits que vous n''avez pas.' using errcode = '42501';
  end if;
  if exists (select 1 from public.company_users cu join auth.users u on u.id = cu.user_id
             where cu.company_id = p_company and lower(u.email) = v_email and cu.status = 'active') then
    raise exception 'Cette personne est déjà membre de l''entreprise.' using errcode = '23505';
  end if;
  update public.company_invitations set status = 'cancelled', responded_at = now()
   where company_id = p_company and login_email = v_email and status = 'pending';
  insert into public.company_invitations (company_id, login_email, role_id, job_title, invited_by)
  values (p_company, v_email, p_role, nullif(btrim(p_job_title), ''), v_actor)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.cancel_invitation(p_invitation uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.company_invitations where id = p_invitation and status = 'pending';
  if v_company is null then
    raise exception 'Invitation introuvable ou déjà traitée.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_company, 'users.create');
  update public.company_invitations set status = 'cancelled', responded_at = now() where id = p_invitation;
end;
$$;

create or replace function public.my_invitations()
returns table (id uuid, company_id uuid, company_name text, role_name text, job_title text,
               invited_by_name text, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, c.id, c.name, r.name, i.job_title, p.full_name, i.expires_at
  from public.company_invitations i
  join public.companies c on c.id = i.company_id and c.deleted_at is null
  join public.roles r on r.id = i.role_id
  left join public.profiles p on p.id = i.invited_by
  where i.status = 'pending' and i.expires_at > now() and i.login_email = app.my_login_email()
  order by i.created_at desc;
$$;

create or replace function public.respond_invitation(p_invitation uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_inv public.company_invitations;
begin
  select * into v_inv from public.company_invitations
  where id = p_invitation and status = 'pending' and expires_at > now() and login_email = app.my_login_email();
  if not found then
    raise exception 'Invitation introuvable, expirée ou destinée à un autre compte.' using errcode = 'P0002';
  end if;
  if p_accept then
    insert into public.company_users (company_id, user_id, role_id, status, job_title, invited_by)
    values (v_inv.company_id, v_user, v_inv.role_id, 'active', v_inv.job_title, v_inv.invited_by)
    on conflict (company_id, user_id) do update
      set role_id = excluded.role_id, status = 'active', job_title = excluded.job_title,
          granted_permissions = '{}', denied_permissions = '{}',
          status_reason = null, status_changed_at = now(), status_changed_by = v_inv.invited_by;
  end if;
  update public.company_invitations
     set status = case when p_accept then 'accepted' else 'declined' end, responded_at = now()
   where id = p_invitation;
end;
$$;

-- ---------------------------------------------------------------------
-- Fonctions réservées à la fonction serveur « manage-users » (clé secrète)
-- ---------------------------------------------------------------------
create or replace function public.svc_add_member(
  p_actor uuid, p_company uuid, p_user uuid, p_role uuid, p_job_title text, p_full_name text, p_phone text
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.assert_permission(p_actor, p_company, 'users.create');
  if not exists (select 1 from public.roles where id = p_role and company_id = p_company) then
    raise exception 'Rôle introuvable dans cette entreprise.' using errcode = 'P0002';
  end if;
  if not (app.role_permission_codes(p_role) <@ app.member_permissions(p_actor, p_company)) then
    raise exception 'Vous ne pouvez pas attribuer un rôle disposant de droits que vous n''avez pas.' using errcode = '42501';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', p_actor)::text, true);
  insert into public.company_users (company_id, user_id, role_id, status, job_title, invited_by)
  values (p_company, p_user, p_role, 'active', nullif(btrim(p_job_title), ''), p_actor);
  update public.profiles
     set full_name = coalesce(nullif(btrim(p_full_name), ''), full_name),
         phone = coalesce(nullif(btrim(p_phone), ''), phone)
   where id = p_user;
end;
$$;

-- Réinitialisation de l'accès par un responsable : uniquement pour un compte
-- qui n'appartient à AUCUNE autre entreprise (sinon : réinitialisation par e-mail).
create or replace function public.svc_assert_can_reset(p_actor uuid, p_company uuid, p_user uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.assert_permission(p_actor, p_company, 'users.update');
  perform app.assert_can_manage_member(p_actor, p_company, p_user);
  if exists (select 1 from public.company_users where user_id = p_user and company_id <> p_company) then
    raise exception 'Ce compte appartient aussi à une autre entreprise : il doit réinitialiser son mot de passe lui-même.'
      using errcode = '42501';
  end if;
end;
$$;

create or replace function public.svc_record_reset(p_actor uuid, p_company uuid, p_user uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_logs (company_id, table_name, record_id, action, actor_id, reason)
  values (p_company, 'access_reset', p_user::text, 'update', p_actor, 'Réinitialisation de l''accès');
$$;

-- ---------------------------------------------------------------------
-- Affectations aux zones et aux dépôts (Prompt 3 §8 et §9)
-- ---------------------------------------------------------------------
create or replace function public.assign_zone(
  p_company uuid, p_user uuid, p_zone uuid, p_primary boolean default false, p_supervisor uuid default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_id uuid;
begin
  perform app.assert_permission(v_actor, p_company, 'zones.manage');
  if not exists (select 1 from public.company_users where company_id = p_company and user_id = p_user and status = 'active') then
    raise exception 'Utilisateur inactif ou introuvable.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.zones where id = p_zone and company_id = p_company and status = 'active') then
    raise exception 'Zone inactive ou introuvable.' using errcode = 'P0002';
  end if;
  if p_supervisor is not null and (p_supervisor = p_user or not exists (
       select 1 from public.company_users where company_id = p_company and user_id = p_supervisor and status = 'active')) then
    raise exception 'Responsable de supervision invalide.' using errcode = '22023';
  end if;
  if p_primary then
    update public.user_zones set is_primary = false
     where company_id = p_company and user_id = p_user and status = 'active' and is_primary and zone_id <> p_zone;
  end if;
  update public.user_zones set is_primary = p_primary, supervisor_id = p_supervisor
   where company_id = p_company and user_id = p_user and zone_id = p_zone and status = 'active'
  returning id into v_id;
  if v_id is null then
    insert into public.user_zones (company_id, user_id, zone_id, is_primary, supervisor_id, assigned_by)
    values (p_company, p_user, p_zone, p_primary, p_supervisor, v_actor)
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

create or replace function public.end_zone_assignment(p_assignment uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.user_zones where id = p_assignment and status = 'active';
  if v_company is null then
    raise exception 'Affectation introuvable ou déjà terminée.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_company, 'zones.manage');
  update public.user_zones
     set status = 'ended', is_primary = false, ended_at = now(), ended_by = auth.uid(), end_reason = nullif(btrim(p_reason), '')
   where id = p_assignment;
end;
$$;

create or replace function public.assign_depot(
  p_company uuid, p_user uuid, p_depot uuid, p_primary boolean default false, p_permissions text[] default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_id uuid;
  v_bad text;
begin
  perform app.assert_permission(v_actor, p_company, 'depots.manage');
  if not exists (select 1 from public.company_users where company_id = p_company and user_id = p_user and status = 'active') then
    raise exception 'Utilisateur inactif ou introuvable.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.depots where id = p_depot and company_id = p_company and status = 'active') then
    raise exception 'Dépôt inactif ou introuvable.' using errcode = 'P0002';
  end if;
  -- Permissions spécifiques au dépôt : uniquement des permissions de stock.
  select c into v_bad from unnest(coalesce(p_permissions, '{}')) c
  where not exists (select 1 from public.permissions where code = c and module = 'stocks') limit 1;
  if v_bad is not null then
    raise exception 'Permission de dépôt invalide : %', v_bad using errcode = '22023';
  end if;
  if p_primary then
    update public.user_depots set is_primary = false
     where company_id = p_company and user_id = p_user and status = 'active' and is_primary and depot_id <> p_depot;
  end if;
  update public.user_depots set is_primary = p_primary, permissions = p_permissions
   where company_id = p_company and user_id = p_user and depot_id = p_depot and status = 'active'
  returning id into v_id;
  if v_id is null then
    insert into public.user_depots (company_id, user_id, depot_id, is_primary, permissions, assigned_by)
    values (p_company, p_user, p_depot, p_primary, p_permissions, v_actor)
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

create or replace function public.end_depot_assignment(p_assignment uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.user_depots where id = p_assignment and status = 'active';
  if v_company is null then
    raise exception 'Affectation introuvable ou déjà terminée.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_company, 'depots.manage');
  update public.user_depots
     set status = 'ended', is_primary = false, ended_at = now(), ended_by = auth.uid(), end_reason = nullif(btrim(p_reason), '')
   where id = p_assignment;
end;
$$;

-- ---------------------------------------------------------------------
-- Budgets des acheteurs (Prompt 3 §10)
-- ---------------------------------------------------------------------
-- Niveau d'alerte : ok | low (presque épuisé) | exhausted (épuisé) | exceeded (dépassé)
create or replace function app.budget_alert(p_amount numeric, p_used numeric, p_threshold numeric)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_used > p_amount then 'exceeded'
    when p_used = p_amount then 'exhausted'
    when (p_amount - p_used) <= p_amount * p_threshold / 100 then 'low'
    else 'ok'
  end;
$$;

create or replace function public.allocate_budget(
  p_company uuid, p_buyer uuid, p_amount numeric, p_currency public.currency_code, p_reason text,
  p_threshold numeric default 20, p_allocated_on date default current_date
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform app.assert_permission(auth.uid(), p_company, 'budgets.manage');
  if not exists (select 1 from public.company_users where company_id = p_company and user_id = p_buyer and status = 'active') then
    raise exception 'Acheteur inactif ou introuvable.' using errcode = 'P0002';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Montant invalide (positif, 2 décimales maximum).' using errcode = '22023';
  end if;
  insert into public.buyer_budgets (company_id, buyer_id, amount, currency, alert_threshold_pct,
                                    allocated_on, allocated_by, reason)
  values (p_company, p_buyer, p_amount, p_currency, coalesce(p_threshold, 20),
          coalesce(p_allocated_on, current_date), auth.uid(), btrim(p_reason))
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.close_budget(p_budget uuid, p_status public.budget_status, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_b public.buyer_budgets;
begin
  select * into v_b from public.buyer_budgets where id = p_budget and status = 'active';
  if not found then
    raise exception 'Budget introuvable ou déjà clôturé.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_b.company_id, 'budgets.manage');
  if p_status not in ('closed', 'cancelled') then
    raise exception 'Statut invalide.' using errcode = '22023';
  end if;
  if p_status = 'cancelled' and v_b.used_amount > 0 then
    raise exception 'Un budget déjà utilisé ne peut pas être annulé : clôturez-le.' using errcode = '22023';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Le motif est obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.buyer_budgets
     set status = p_status, closed_at = now(), closed_by = auth.uid(), close_reason = btrim(p_reason)
   where id = p_budget;
end;
$$;

-- Synthèse par acheteur et devise, avec alertes. Portée : tous (budgets.read),
-- ses acheteurs (superviseur) ou soi-même.
create or replace function public.buyer_budget_summary(p_company uuid)
returns table (buyer_id uuid, buyer_name text, currency public.currency_code,
               allocated numeric, used numeric, remaining numeric, alert text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_all boolean;
begin
  if not app.is_member(p_company) then
    raise exception 'Accès refusé à cette entreprise.' using errcode = '42501';
  end if;
  v_all := app.has_permission(p_company, 'budgets.read');
  return query
  with scope as (
    select cu.user_id
    from public.company_users cu
    where cu.company_id = p_company and cu.status = 'active'
      and (v_all or cu.user_id = auth.uid() or app.supervises(p_company, cu.user_id))
  ),
  totals as (
    select b.buyer_id, b.currency, sum(b.amount) as allocated, sum(b.used_amount) as used,
           max(b.alert_threshold_pct) as threshold
    from public.buyer_budgets b
    where b.company_id = p_company and b.status = 'active' and b.buyer_id in (select user_id from scope)
    group by b.buyer_id, b.currency
  )
  select t.buyer_id, p.full_name, t.currency, t.allocated, t.used, t.allocated - t.used,
         app.budget_alert(t.allocated, t.used, t.threshold)
  from totals t left join public.profiles p on p.id = t.buyer_id
  union all
  -- Acheteurs sans budget actif : une nouvelle allocation est nécessaire.
  select s.user_id, p.full_name, null::public.currency_code, 0::numeric, 0::numeric, 0::numeric, 'needs_allocation'
  from scope s left join public.profiles p on p.id = s.user_id
  where 'purchases.create' = any (app.member_permissions(s.user_id, p_company))
    and not exists (select 1 from totals t where t.buyer_id = s.user_id)
  order by 2 nulls last, 3 nulls last;
end;
$$;

-- ---------------------------------------------------------------------
-- Prix autorisés et approbations exceptionnelles (Prompt 3 §11)
-- ---------------------------------------------------------------------
create or replace function public.create_price_rule(
  p_company uuid, p_currency public.currency_code, p_indicative numeric, p_max numeric,
  p_zone uuid default null, p_user uuid default null, p_role uuid default null,
  p_valid_from date default current_date, p_valid_to date default null, p_note text default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform app.assert_permission(auth.uid(), p_company, 'prices.manage');
  insert into public.price_rules (company_id, zone_id, user_id, role_id, currency, indicative_price, max_price,
                                  valid_from, valid_to, note, created_by)
  values (p_company, p_zone, p_user, p_role, p_currency, p_indicative, p_max,
          coalesce(p_valid_from, current_date), p_valid_to, nullif(btrim(p_note), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.cancel_price_rule(p_rule uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.price_rules where id = p_rule and cancelled_at is null;
  if v_company is null then
    raise exception 'Règle introuvable ou déjà annulée.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_company, 'prices.manage');
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Le motif est obligatoire.' using errcode = '22023';
  end if;
  update public.price_rules set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = btrim(p_reason)
  where id = p_rule;
end;
$$;

-- Règle applicable : la plus précise (utilisateur > rôle > tous ; zone > toutes), puis la plus récente.
create or replace function app.applicable_price_rule(
  p_company uuid, p_user uuid, p_zone uuid, p_currency public.currency_code, p_date date
)
returns public.price_rules language sql stable security definer set search_path = '' as $$
  select pr.*
  from public.price_rules pr
  left join public.company_users cu on cu.company_id = pr.company_id and cu.user_id = p_user
  where pr.company_id = p_company and pr.currency = p_currency and pr.cancelled_at is null
    and pr.valid_from <= p_date and (pr.valid_to is null or pr.valid_to >= p_date)
    and (pr.zone_id is null or pr.zone_id = p_zone)
    and (pr.user_id is null or pr.user_id = p_user)
    and (pr.role_id is null or pr.role_id = cu.role_id)
  order by (pr.user_id is not null) desc, (pr.role_id is not null) desc, (pr.zone_id is not null) desc,
           pr.valid_from desc, pr.created_at desc
  limit 1;
$$;

-- Contrôle d'un prix d'achat : ok | above_indicative | above_max (+ politique de l'entreprise).
create or replace function public.check_purchase_price(
  p_company uuid, p_currency public.currency_code, p_price numeric, p_zone uuid default null,
  p_date date default current_date
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_rule public.price_rules;
  v_policy text;
begin
  if not app.is_member(p_company) then
    raise exception 'Accès refusé à cette entreprise.' using errcode = '42501';
  end if;
  select max_price_policy into v_policy from public.company_settings where company_id = p_company;
  v_rule := app.applicable_price_rule(p_company, auth.uid(), p_zone, p_currency, coalesce(p_date, current_date));
  if v_rule.id is null then
    return jsonb_build_object('level', 'no_rule', 'policy', v_policy);
  end if;
  return jsonb_build_object(
    'level', case when p_price > v_rule.max_price then 'above_max'
                  when p_price > v_rule.indicative_price then 'above_indicative' else 'ok' end,
    'rule_id', v_rule.id, 'indicative_price', v_rule.indicative_price::text,
    'max_price', v_rule.max_price::text, 'policy', v_policy);
end;
$$;

create or replace function public.decide_price_approval(p_approval uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_a public.price_approvals;
begin
  select * into v_a from public.price_approvals where id = p_approval;
  if not found or v_a.status <> 'pending' then
    raise exception 'Demande introuvable ou déjà traitée.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_a.company_id, 'prices.approve');
  if v_a.requested_by = auth.uid() then
    raise exception 'Vous ne pouvez pas approuver votre propre demande.' using errcode = '42501';
  end if;
  if not p_approve and coalesce(btrim(p_reason), '') = '' then
    raise exception 'Le motif du refus est obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', coalesce(btrim(p_reason), ''), true);
  update public.price_approvals
     set status = case when p_approve then 'approved'::public.approval_status else 'rejected'::public.approval_status end,
         decided_by = auth.uid(), decided_at = now(), decision_reason = nullif(btrim(p_reason), '')
   where id = p_approval;
end;
$$;

-- ---------------------------------------------------------------------
-- Activités des utilisateurs (Prompt 3 §12)
-- ---------------------------------------------------------------------
-- Enregistre une connexion (au plus une toutes les 30 minutes par entreprise).
create or replace function public.record_login(p_company uuid, p_device text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_member(p_company) then
    return;
  end if;
  if exists (select 1 from public.audit_logs where company_id = p_company and actor_id = auth.uid()
             and action = 'login' and created_at > now() - interval '30 minutes') then
    return;
  end if;
  insert into public.audit_logs (company_id, table_name, record_id, action, actor_id, device_id)
  values (p_company, 'sessions', auth.uid()::text, 'login', auth.uid(), nullif(p_device, ''));
end;
$$;

create or replace function public.member_activity(p_company uuid, p_user uuid default null, p_limit int default 100)
returns table (id bigint, created_at timestamptz, actor_id uuid, actor_name text, table_name text,
               action text, record_id text, changed_fields text[], reason text, device_id text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is distinct from auth.uid() or p_user is null then
    perform app.assert_permission(auth.uid(), p_company, 'audit.read');
  elsif not app.is_member(p_company) then
    raise exception 'Accès refusé à cette entreprise.' using errcode = '42501';
  end if;
  return query
  select a.id, a.created_at, a.actor_id, p.full_name, a.table_name, a.action, a.record_id,
         a.changed_fields, a.reason, a.device_id
  from public.audit_logs a left join public.profiles p on p.id = a.actor_id
  where a.company_id = p_company and (p_user is null or a.actor_id = p_user)
  order by a.created_at desc, a.id desc
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

-- ---------------------------------------------------------------------
-- Administration KING TECH SOLUTIONS (jamais accessible à un client)
-- ---------------------------------------------------------------------
create or replace function public.admin_set_company_status(p_company uuid, p_status public.company_status, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Fonction réservée à l''administration KING TECH SOLUTIONS.' using errcode = '42501';
  end if;
  perform set_config('app.audit_reason', coalesce(btrim(p_reason), ''), true);
  update public.companies set status = p_status where id = p_company;
end;
$$;

create or replace function public.admin_set_subscription(
  p_company uuid, p_plan text, p_status public.subscription_status, p_period_end timestamptz
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Fonction réservée à l''administration KING TECH SOLUTIONS.' using errcode = '42501';
  end if;
  update public.company_subscriptions
     set plan_code = p_plan, status = p_status, current_period_end = p_period_end, updated_by = auth.uid()
   where company_id = p_company;
end;
$$;

-- ---------------------------------------------------------------------
-- Synchronisation : aiguillage des types d'opérations (extensible par prompt)
-- ---------------------------------------------------------------------
create or replace function app.op_price_approval_request(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_price numeric := (p_payload ->> 'requested_price')::numeric;
  v_currency public.currency_code := (p_payload ->> 'currency')::public.currency_code;
  v_zone uuid := nullif(p_payload ->> 'zone_id', '')::uuid;
  v_rule public.price_rules;
begin
  perform app.assert_permission(auth.uid(), p_company, 'purchases.create');
  if v_zone is not null and not app.can_access_zone(p_company, v_zone) then
    raise exception 'Zone non autorisée.' using errcode = '42501';
  end if;
  -- Le prix maximal est recalculé par le serveur : la valeur du téléphone n'est pas retenue.
  v_rule := app.applicable_price_rule(p_company, auth.uid(), v_zone, v_currency,
                                      coalesce((p_payload ->> 'client_created_at')::date, current_date));
  if v_rule.id is null then
    raise exception 'Aucun prix maximal défini : approbation inutile.' using errcode = '22023';
  end if;
  if v_price <= v_rule.max_price then
    raise exception 'Prix dans la limite autorisée : approbation inutile.' using errcode = '22023';
  end if;
  insert into public.price_approvals (id, company_id, requested_by, zone_id, rule_id, currency, requested_price,
                                      max_price, quantity_kg, justification, context, client_created_at)
  values ((p_payload ->> 'id')::uuid, p_company, auth.uid(), v_zone, v_rule.id, v_currency, v_price,
          v_rule.max_price, nullif(p_payload ->> 'quantity_kg', '')::numeric,
          btrim(p_payload ->> 'justification'), coalesce(p_payload -> 'context', '{}'::jsonb),
          (p_payload ->> 'client_created_at')::timestamptz);
  return 'Demande d''approbation transmise.';
end;
$$;

create or replace function app.apply_op(p_type text, p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
begin
  case p_type
    when 'exchange_rate.create' then return app.op_exchange_rate_create(p_company, p_payload);
    when 'price_approval.request' then return app.op_price_approval_request(p_company, p_payload);
    else raise exception 'Type d''opération inconnu : %', p_type using errcode = '22023';
  end case;
end;
$$;

-- sync_push : identique à la migration 3, l'aiguillage passe par app.apply_op.
create or replace function public.sync_push(p_ops jsonb, p_device_id text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_op jsonb;
  v_id uuid;
  v_company uuid;
  v_type text;
  v_deps uuid[];
  v_existing public.sync_operations;
  v_status public.sync_status;
  v_message text;
  v_results jsonb := '[]'::jsonb;
  v_missing int;
begin
  if v_user is null then
    raise exception 'Authentification requise.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_ops) <> 'array' then
    raise exception 'Format invalide : tableau d''opérations attendu.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_ops) > 200 then
    raise exception 'Lot trop volumineux (200 opérations maximum).' using errcode = '22023';
  end if;
  if p_device_id is not null and exists (
    select 1 from public.user_devices where id::text = p_device_id and revoked_at is not null
  ) then
    raise exception 'Cet appareil a été révoqué.' using errcode = '42501';
  end if;
  perform set_config('app.device_id', coalesce(p_device_id, ''), true);

  for v_op in select * from jsonb_array_elements(p_ops) loop
    v_status := null;
    v_message := null;
    begin
      v_id := (v_op ->> 'id')::uuid;
      v_company := (v_op ->> 'company_id')::uuid;
      v_type := v_op ->> 'type';
      v_deps := coalesce(
        (select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(v_op -> 'depends_on', '[]'))),
        '{}');
    exception when others then
      v_results := v_results || jsonb_build_object('id', v_op ->> 'id', 'status', 'rejected',
                                                   'message', 'Opération mal formée.');
      continue;
    end;

    select * into v_existing from public.sync_operations where id = v_id;
    if found then
      if v_existing.user_id <> v_user then
        v_results := v_results || jsonb_build_object('id', v_id, 'status', 'rejected',
                                                     'message', 'Identifiant d''opération déjà utilisé.');
      elsif v_existing.status = 'applied' then
        v_results := v_results || jsonb_build_object('id', v_id, 'status', 'duplicate', 'message', v_existing.message);
      else
        v_results := v_results || jsonb_build_object('id', v_id, 'status', v_existing.status, 'message', v_existing.message);
      end if;
      continue;
    end if;

    -- Compte désactivé ou entreprise étrangère : refus, sans trace dans l'entreprise.
    if not app.is_member(v_company) then
      v_results := v_results || jsonb_build_object('id', v_id, 'status', 'rejected',
                                                   'message', 'Accès refusé à cette entreprise.');
      continue;
    end if;

    select count(*) into v_missing
    from unnest(v_deps) d
    where not exists (select 1 from public.sync_operations s where s.id = d and s.status = 'applied');
    if v_missing > 0 then
      v_status := 'conflict';
      v_message := 'Dépendance non synchronisée.';
    else
      begin
        v_message := app.apply_op(v_type, v_company, coalesce(v_op -> 'payload', '{}'));
        v_status := 'applied';
      exception
        when sqlstate 'CP409' then
          v_status := 'conflict';
          v_message := sqlerrm;
        when others then
          v_status := 'rejected';
          v_message := sqlerrm;
      end;
    end if;

    insert into public.sync_operations (id, company_id, user_id, device_id, op_type, payload,
                                        depends_on, client_created_at, status, message)
    values (v_id, v_company, v_user, p_device_id, coalesce(v_type, '?'), coalesce(v_op -> 'payload', '{}'),
            v_deps, coalesce((v_op ->> 'created_at')::timestamptz, now()), v_status, v_message);

    v_results := v_results || jsonb_build_object('id', v_id, 'status', v_status, 'message', v_message);
  end loop;

  return v_results;
end;
$$;

-- ---------------------------------------------------------------------
-- Droits d'exécution
-- ---------------------------------------------------------------------
revoke all on function app.assert_can_manage_member(uuid, uuid, uuid), app.assert_valid_permissions(text[]),
  app.other_active_owner(uuid, uuid), app.budget_alert(numeric, numeric, numeric),
  app.applicable_price_rule(uuid, uuid, uuid, public.currency_code, date),
  app.op_price_approval_request(uuid, jsonb), app.apply_op(text, uuid, jsonb) from public;
grant execute on function app.budget_alert(numeric, numeric, numeric) to authenticated, service_role;

do $$
declare
  f text;
begin
  -- Fonctions appelables par l'application (utilisateur connecté).
  foreach f in array array[
    'public.update_company(uuid, text, text, text, text, text, text, text, public.currency_code)',
    'public.company_members(uuid)',
    'public.update_member(uuid, uuid, text, text, text)',
    'public.set_member_role(uuid, uuid, uuid)',
    'public.set_member_status(uuid, uuid, public.member_status, text)',
    'public.set_member_permissions(uuid, uuid, text[], text[])',
    'public.save_role(uuid, uuid, text, text, text[])',
    'public.delete_role(uuid)',
    'public.invite_member(uuid, text, uuid, text)',
    'public.cancel_invitation(uuid)',
    'public.my_invitations()',
    'public.respond_invitation(uuid, boolean)',
    'public.assign_zone(uuid, uuid, uuid, boolean, uuid)',
    'public.end_zone_assignment(uuid, text)',
    'public.assign_depot(uuid, uuid, uuid, boolean, text[])',
    'public.end_depot_assignment(uuid, text)',
    'public.allocate_budget(uuid, uuid, numeric, public.currency_code, text, numeric, date)',
    'public.close_budget(uuid, public.budget_status, text)',
    'public.buyer_budget_summary(uuid)',
    'public.create_price_rule(uuid, public.currency_code, numeric, numeric, uuid, uuid, uuid, date, date, text)',
    'public.cancel_price_rule(uuid, text)',
    'public.check_purchase_price(uuid, public.currency_code, numeric, uuid, date)',
    'public.decide_price_approval(uuid, boolean, text)',
    'public.record_login(uuid, text)',
    'public.member_activity(uuid, uuid, int)',
    'public.admin_set_company_status(uuid, public.company_status, text)',
    'public.admin_set_subscription(uuid, text, public.subscription_status, timestamptz)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;

  -- Fonctions réservées à la fonction serveur (clé secrète).
  foreach f in array array[
    'public.svc_add_member(uuid, uuid, uuid, uuid, text, text, text)',
    'public.svc_assert_can_reset(uuid, uuid, uuid)',
    'public.svc_record_reset(uuid, uuid, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
