-- =====================================================================
-- CACAO PROFIT — Migration 2 : isolation multi-entreprises (RLS),
-- permissions de base, rôles système et création d'entreprise.
-- L'entreprise autorisée est TOUJOURS déduite de auth.uid() et des
-- appartenances enregistrées, jamais d'un company_id fourni par le client.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Catalogue de permissions (socle ; complété par les prompts suivants)
-- ---------------------------------------------------------------------
insert into public.permissions (code, module, description) values
  ('company.update',        'entreprise',   'Modifier les informations de l''entreprise'),
  ('company.settings',      'entreprise',   'Modifier les paramètres de l''entreprise'),
  ('users.manage',          'utilisateurs', 'Inviter, suspendre ou révoquer des utilisateurs'),
  ('roles.manage',          'utilisateurs', 'Créer et modifier les rôles et leurs permissions'),
  ('devices.manage',        'securite',     'Consulter et révoquer les appareils des utilisateurs'),
  ('audit.read',            'securite',     'Consulter le journal d''audit'),
  ('exchange_rates.manage', 'finances',     'Enregistrer et annuler des taux de change');

-- Rôles système (modèles). Le Prompt 3 ajoutera les autres rôles métier.
insert into public.roles (company_id, code, name, description, is_system) values
  (null, 'proprietaire',   'Propriétaire',   'Accès complet à l''entreprise', true),
  (null, 'administrateur', 'Administrateur', 'Administration de l''entreprise', true),
  (null, 'observateur',    'Observateur',    'Consultation uniquement', true);

insert into public.role_permissions (role_id, permission_code)
select r.id, p.code
from public.roles r
cross join public.permissions p
where r.company_id is null and r.code in ('proprietaire', 'administrateur');

-- ---------------------------------------------------------------------
-- Fonctions d'autorisation (SECURITY DEFINER : évitent la récursion RLS)
-- ---------------------------------------------------------------------
create or replace function app.is_member(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.company_users cu
    join public.companies c on c.id = cu.company_id
    where cu.company_id = p_company
      and cu.user_id = auth.uid()
      and cu.status = 'active'
      and c.deleted_at is null
  );
$$;

create or replace function app.has_permission(p_company uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.company_users cu
    join public.companies c on c.id = cu.company_id
    join public.role_permissions rp on rp.role_id = cu.role_id
    where cu.company_id = p_company
      and cu.user_id = auth.uid()
      and cu.status = 'active'
      and c.deleted_at is null
      and c.status = 'active'
      and rp.permission_code = p_permission
  );
$$;

-- Deux utilisateurs partagent-ils une entreprise ? (lecture des profils de l'équipe)
create or replace function app.shares_company(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.company_users me
    join public.company_users other on other.company_id = me.company_id
    where me.user_id = auth.uid() and me.status = 'active'
      and other.user_id = p_user
  );
$$;

revoke all on function app.is_member(uuid), app.has_permission(uuid, text), app.shares_company(uuid) from public;
grant execute on function app.is_member(uuid), app.has_permission(uuid, text), app.shares_company(uuid)
  to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Activation RLS + droits de base
-- ---------------------------------------------------------------------
alter table public.companies        enable row level security;
alter table public.company_settings enable row level security;
alter table public.profiles         enable row level security;
alter table public.permissions      enable row level security;
alter table public.roles            enable row level security;
alter table public.role_permissions enable row level security;
alter table public.company_users    enable row level security;
alter table public.user_devices     enable row level security;
alter table public.audit_logs       enable row level security;
alter table public.exchange_rates   enable row level security;
alter table public.sync_operations  enable row level security;

-- Aucun accès anonyme aux données de gestion.
revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;

-- Le client n'écrit jamais directement certaines tables (fonctions serveur uniquement).
revoke insert, update, delete on public.audit_logs, public.sync_operations, public.permissions
  from authenticated;
revoke delete on public.companies, public.company_users, public.exchange_rates from authenticated;

-- ---------------------------------------------------------------------
-- Politiques
-- ---------------------------------------------------------------------
-- companies : lecture par les membres ; modification avec permission ; création via create_company().
create policy companies_select on public.companies for select to authenticated
  using (app.is_member(id));
create policy companies_update on public.companies for update to authenticated
  using (app.has_permission(id, 'company.update'))
  with check (app.has_permission(id, 'company.update'));

create policy company_settings_select on public.company_settings for select to authenticated
  using (app.is_member(company_id));
create policy company_settings_update on public.company_settings for update to authenticated
  using (app.has_permission(company_id, 'company.settings'))
  with check (app.has_permission(company_id, 'company.settings') and updated_by = auth.uid());

-- profiles : chacun le sien ; lecture des collègues.
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or app.shares_company(id));
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy permissions_select on public.permissions for select to authenticated using (true);

create policy roles_select on public.roles for select to authenticated
  using (company_id is null or app.is_member(company_id));
create policy roles_insert on public.roles for insert to authenticated
  with check (company_id is not null and not is_system and app.has_permission(company_id, 'roles.manage'));
create policy roles_update on public.roles for update to authenticated
  using (company_id is not null and app.has_permission(company_id, 'roles.manage'))
  with check (company_id is not null and app.has_permission(company_id, 'roles.manage'));
create policy roles_delete on public.roles for delete to authenticated
  using (company_id is not null and not is_system and app.has_permission(company_id, 'roles.manage'));

create policy role_permissions_select on public.role_permissions for select to authenticated
  using (exists (select 1 from public.roles r
                 where r.id = role_id and (r.company_id is null or app.is_member(r.company_id))));
create policy role_permissions_write on public.role_permissions for all to authenticated
  using (exists (select 1 from public.roles r
                 where r.id = role_id and r.company_id is not null
                   and app.has_permission(r.company_id, 'roles.manage')))
  with check (exists (select 1 from public.roles r
                      where r.id = role_id and r.company_id is not null
                        and app.has_permission(r.company_id, 'roles.manage')));

-- company_users : visibles par les membres ; gérées avec permission ; le rôle doit appartenir à l'entreprise.
create policy company_users_select on public.company_users for select to authenticated
  using (app.is_member(company_id));
create policy company_users_insert on public.company_users for insert to authenticated
  with check (
    app.has_permission(company_id, 'users.manage')
    and exists (select 1 from public.roles r where r.id = role_id and r.company_id = company_users.company_id)
  );
create policy company_users_update on public.company_users for update to authenticated
  using (app.has_permission(company_id, 'users.manage') and user_id <> auth.uid())
  with check (
    app.has_permission(company_id, 'users.manage')
    and exists (select 1 from public.roles r where r.id = role_id and r.company_id = company_users.company_id)
  );

-- user_devices : chacun déclare ses appareils ; les gestionnaires peuvent les révoquer.
create policy user_devices_select on public.user_devices for select to authenticated
  using (user_id = auth.uid() or app.has_permission(company_id, 'devices.manage'));
create policy user_devices_insert on public.user_devices for insert to authenticated
  with check (user_id = auth.uid() and app.is_member(company_id) and revoked_at is null);
create policy user_devices_update on public.user_devices for update to authenticated
  using (user_id = auth.uid() or app.has_permission(company_id, 'devices.manage'))
  with check (
    (user_id = auth.uid() and revoked_at is null)
    or app.has_permission(company_id, 'devices.manage')
  );

create policy audit_logs_select on public.audit_logs for select to authenticated
  using (company_id is not null and app.has_permission(company_id, 'audit.read'));

-- exchange_rates : lecture par les membres ; création avec permission ; aucune modification directe.
create policy exchange_rates_select on public.exchange_rates for select to authenticated
  using (app.is_member(company_id));
create policy exchange_rates_insert on public.exchange_rates for insert to authenticated
  with check (
    app.has_permission(company_id, 'exchange_rates.manage')
    and created_by = auth.uid()
    and cancelled_at is null
  );
revoke update on public.exchange_rates from authenticated;

create policy sync_operations_select on public.sync_operations for select to authenticated
  using (user_id = auth.uid() or app.has_permission(company_id, 'audit.read'));

-- ---------------------------------------------------------------------
-- Création d'une entreprise par l'utilisateur connecté (onboarding)
-- ---------------------------------------------------------------------
create or replace function public.create_company(
  p_name text,
  p_type public.company_type,
  p_default_currency public.currency_code default 'USD'
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_company uuid;
  v_owner_role uuid;
begin
  if v_user is null then
    raise exception 'Authentification requise.' using errcode = '42501';
  end if;
  -- Limite anti-abus : 5 entreprises créées par compte.
  if (select count(*) from public.companies where created_by = v_user) >= 5 then
    raise exception 'Nombre maximal d''entreprises atteint pour ce compte.' using errcode = 'P0001';
  end if;

  insert into public.companies (name, type, default_currency, created_by)
  values (btrim(p_name), p_type, p_default_currency, v_user)
  returning id into v_company;

  insert into public.company_settings (company_id, updated_by) values (v_company, v_user);

  -- Copie des rôles système et de leurs permissions dans l'entreprise (personnalisables).
  insert into public.roles (company_id, code, name, description, is_system)
  select v_company, code, name, description, true
  from public.roles where company_id is null;

  insert into public.role_permissions (role_id, permission_code)
  select cr.id, rp.permission_code
  from public.roles sr
  join public.role_permissions rp on rp.role_id = sr.id
  join public.roles cr on cr.company_id = v_company and cr.code = sr.code
  where sr.company_id is null;

  select id into v_owner_role from public.roles where company_id = v_company and code = 'proprietaire';

  insert into public.company_users (company_id, user_id, role_id, status)
  values (v_company, v_user, v_owner_role, 'active');

  return v_company;
end;
$$;

revoke all on function public.create_company(text, public.company_type, public.currency_code) from public, anon;
grant execute on function public.create_company(text, public.company_type, public.currency_code) to authenticated;

-- Entreprises de l'utilisateur connecté, avec son rôle et ses permissions (pour l'application).
create or replace function public.my_companies()
returns table (
  company_id uuid,
  company_name text,
  company_type public.company_type,
  default_currency public.currency_code,
  role_code text,
  role_name text,
  permissions text[]
)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, c.type, c.default_currency, r.code, r.name,
         coalesce(array_agg(rp.permission_code order by rp.permission_code)
                  filter (where rp.permission_code is not null), '{}')
  from public.company_users cu
  join public.companies c on c.id = cu.company_id and c.deleted_at is null
  join public.roles r on r.id = cu.role_id
  left join public.role_permissions rp on rp.role_id = r.id
  where cu.user_id = auth.uid() and cu.status = 'active'
  group by c.id, c.name, c.type, c.default_currency, r.code, r.name
  order by c.name;
$$;

revoke all on function public.my_companies() from public, anon;
grant execute on function public.my_companies() to authenticated;
