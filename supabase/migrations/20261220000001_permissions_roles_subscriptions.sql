-- =====================================================================
-- CACAO PROFIT — Migration 6 (Prompt 3) : statuts d'entreprise,
-- abonnements, administration KING TECH, catalogue complet des
-- permissions, rôles de départ et calcul des permissions effectives.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Entreprise : statuts du cahier et informations complémentaires
-- ---------------------------------------------------------------------
create type public.company_status as enum ('pending', 'active', 'suspended', 'closed');
alter table public.companies alter column status drop default;
alter table public.companies alter column status type public.company_status
  using (case status::text when 'active' then 'active' when 'suspended' then 'suspended' else 'closed' end)::public.company_status;
alter table public.companies alter column status set default 'active';

alter table public.companies
  add column logo_path    text check (logo_path is null or char_length(logo_path) <= 300),
  add column city         text check (city is null or char_length(city) <= 120),
  add column manager_name text check (manager_name is null or char_length(manager_name) <= 120);
alter table public.companies
  add constraint companies_phone_len check (phone is null or char_length(phone) <= 30),
  add constraint companies_address_len check (address is null or char_length(address) <= 300),
  add constraint companies_email_format check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');
comment on column public.companies.city is 'Ville ou territoire';
comment on column public.companies.logo_path is 'Chemin du logo dans le bucket company-logos';

-- ---------------------------------------------------------------------
-- 2. Abonnements (les limites Starter / Business / Premium : module dédié)
-- Un abonnement expiré ou suspendu passe l'entreprise en LECTURE SEULE :
-- aucune donnée n'est jamais supprimée.
-- ---------------------------------------------------------------------
create table public.plans (
  code        text primary key check (code ~ '^[a-z_]+$'),
  name        text not null,
  description text,
  sort        int not null default 0
);
insert into public.plans (code, name, description, sort) values
  ('essai',    'Essai',    'Période de découverte', 0),
  ('starter',  'Starter',  'Formule de base', 1),
  ('business', 'Business', 'Formule intermédiaire', 2),
  ('premium',  'Premium',  'Formule complète', 3);

create type public.subscription_status as enum ('trial', 'active', 'past_due', 'suspended', 'expired', 'cancelled');

create table public.company_subscriptions (
  company_id         uuid primary key references public.companies (id) on delete cascade,
  plan_code          text not null references public.plans (code),
  status             public.subscription_status not null default 'trial',
  started_at         timestamptz not null default now(),
  current_period_end timestamptz, -- NULL : sans échéance (fixée par le module abonnements)
  updated_at         timestamptz not null default now(),
  updated_by         uuid references auth.users (id) on delete set null
);
create trigger company_subscriptions_updated_at before update on public.company_subscriptions
  for each row execute function app.set_updated_at();

-- ---------------------------------------------------------------------
-- 3. Administration générale KING TECH SOLUTIONS (hors entreprises clientes)
-- Aucune politique RLS : invisible et inaccessible depuis l'application.
-- ---------------------------------------------------------------------
create table public.platform_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function app.is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid());
$$;

-- ---------------------------------------------------------------------
-- 4. Catalogue des permissions (Prompt 3 §7)
-- read_only = permission de consultation, conservée en lecture seule
-- (entreprise suspendue, abonnement expiré).
-- ---------------------------------------------------------------------
alter table public.permissions
  add column read_only boolean not null default false,
  add column sort      int not null default 0;

-- « users.manage » est remplacée par des permissions plus fines.
delete from public.permissions where code = 'users.manage';

insert into public.permissions (code, module, description, read_only, sort) values
  ('company.read',            'entreprise',   'Consulter les informations de l''entreprise', true, 10),
  ('company.update',          'entreprise',   'Modifier les informations de l''entreprise', false, 11),
  ('company.settings',        'entreprise',   'Gérer les paramètres de l''entreprise', false, 12),
  ('subscription.manage',     'entreprise',   'Gérer l''abonnement', false, 13),
  ('users.read',              'utilisateurs', 'Consulter les utilisateurs', true, 20),
  ('users.create',            'utilisateurs', 'Ajouter et inviter des utilisateurs', false, 21),
  ('users.update',            'utilisateurs', 'Modifier les utilisateurs, leur rôle et réinitialiser leur accès', false, 22),
  ('users.deactivate',        'utilisateurs', 'Activer et désactiver des comptes', false, 23),
  ('roles.manage',            'utilisateurs', 'Créer et modifier les rôles', false, 24),
  ('permissions.manage',      'utilisateurs', 'Attribuer les permissions', false, 25),
  ('zones.manage',            'organisation', 'Gérer les zones et les affectations aux zones', false, 30),
  ('depots.manage',           'organisation', 'Gérer les dépôts et les affectations aux dépôts', false, 31),
  ('suppliers.read',          'fournisseurs', 'Consulter les fournisseurs', true, 40),
  ('suppliers.create',        'fournisseurs', 'Ajouter des fournisseurs', false, 41),
  ('suppliers.update',        'fournisseurs', 'Modifier les fournisseurs', false, 42),
  ('suppliers.archive',       'fournisseurs', 'Archiver des fournisseurs', false, 43),
  ('purchases.read',          'achats',       'Consulter tous les achats', true, 50),
  ('purchases.create',        'achats',       'Enregistrer des achats', false, 51),
  ('purchases.update',        'achats',       'Modifier des achats', false, 52),
  ('purchases.cancel',        'achats',       'Annuler des achats', false, 53),
  ('purchases.validate',      'achats',       'Valider des achats', false, 54),
  ('budgets.read',            'achats',       'Consulter les budgets des acheteurs', true, 55),
  ('budgets.manage',          'achats',       'Attribuer et clôturer les budgets des acheteurs', false, 56),
  ('prices.manage',           'achats',       'Définir les prix indicatifs et maximaux', false, 57),
  ('prices.approve',          'achats',       'Approuver un achat au-dessus du prix maximal', false, 58),
  ('finance.read',            'finances',     'Consulter les finances', true, 60),
  ('finance.payments',        'finances',     'Enregistrer les paiements', false, 61),
  ('finance.expenses',        'finances',     'Enregistrer les dépenses', false, 62),
  ('finance.update',          'finances',     'Modifier les opérations financières autorisées', false, 63),
  ('finance.validate',        'finances',     'Valider les opérations financières sensibles', false, 64),
  ('stock.read',              'stocks',       'Consulter les stocks', true, 70),
  ('stock.entries',           'stocks',       'Enregistrer les entrées de stock', false, 71),
  ('stock.exits',             'stocks',       'Enregistrer les sorties de stock', false, 72),
  ('stock.transfers',         'stocks',       'Effectuer les transferts', false, 73),
  ('stock.inventory',         'stocks',       'Réaliser les inventaires', false, 74),
  ('sales.read',              'ventes',       'Consulter les ventes', true, 80),
  ('sales.create',            'ventes',       'Enregistrer des ventes', false, 81),
  ('sales.update',            'ventes',       'Modifier des ventes', false, 82),
  ('sales.cancel',            'ventes',       'Annuler des ventes', false, 83),
  ('sales.validate',          'ventes',       'Valider des ventes', false, 84),
  ('reports.operational',     'rapports',     'Consulter les rapports opérationnels', true, 90),
  ('reports.financial',       'rapports',     'Consulter les rapports financiers', true, 91),
  ('reports.export',          'rapports',     'Exporter les rapports', true, 92),
  ('intelligence.simulate',   'intelligence', 'Effectuer des simulations', true, 100),
  ('intelligence.analyses',   'intelligence', 'Consulter les analyses', true, 101),
  ('intelligence.recommendations', 'intelligence', 'Consulter les recommandations', true, 102),
  ('audit.read',              'securite',     'Consulter toutes les activités et le journal d''audit', true, 110),
  ('devices.manage',          'securite',     'Consulter et révoquer les appareils', false, 111)
on conflict (code) do update
  set module = excluded.module, description = excluded.description,
      read_only = excluded.read_only, sort = excluded.sort;

update public.permissions set module = 'finances', sort = 65,
  description = 'Enregistrer et annuler des taux de change'
where code = 'exchange_rates.manage';

-- ---------------------------------------------------------------------
-- 5. Rôles de départ (modèles copiés dans chaque nouvelle entreprise)
-- ---------------------------------------------------------------------
alter table public.roles drop constraint roles_code_check;
alter table public.roles add constraint roles_code_check check (code ~ '^[a-z0-9_]+$');

update public.roles set name = 'Propriétaire',
  description = 'Droits les plus élevés de l''entreprise (non modifiable)'
where company_id is null and code = 'proprietaire';
update public.roles set description = 'Gestion administrative et opérationnelle'
where company_id is null and code = 'administrateur';
update public.roles set description = 'Consultation uniquement, selon les droits définis par l''entreprise'
where company_id is null and code = 'observateur';

insert into public.roles (company_id, code, name, description, is_system) values
  (null, 'gestionnaire',          'Gestionnaire',          'Supervise les achats, les acheteurs et les stocks qui lui sont attribués', true),
  (null, 'responsable_financier', 'Responsable financier', 'Paiements, dépenses, caisses, dettes et créances', true),
  (null, 'acheteur',              'Acheteur de terrain',   'Achète le cacao pour le compte de l''entreprise, y compris hors connexion', true),
  (null, 'magasinier',            'Magasinier',            'Suivi physique du cacao dans ses dépôts', true);

delete from public.role_permissions
where role_id in (select id from public.roles where company_id is null);

insert into public.role_permissions (role_id, permission_code)
select r.id, p.code
from public.roles r
join public.permissions p on
     r.code = 'proprietaire'
  or (r.code = 'administrateur' and p.code <> 'subscription.manage')
  or (r.code = 'gestionnaire' and p.code in (
        'company.read', 'users.read', 'suppliers.read', 'suppliers.create', 'suppliers.update',
        'purchases.read', 'purchases.validate', 'budgets.read', 'prices.approve', 'stock.read',
        'reports.operational', 'intelligence.simulate', 'intelligence.analyses'))
  or (r.code = 'responsable_financier' and p.code in (
        'company.read', 'finance.read', 'finance.payments', 'finance.expenses', 'finance.update',
        'finance.validate', 'exchange_rates.manage', 'budgets.read', 'budgets.manage',
        'purchases.read', 'sales.read', 'reports.operational', 'reports.financial', 'reports.export'))
  or (r.code = 'acheteur' and p.code in (
        'suppliers.read', 'suppliers.create', 'purchases.create', 'intelligence.simulate'))
  or (r.code = 'magasinier' and p.code in (
        'stock.read', 'stock.entries', 'stock.exits', 'stock.transfers', 'stock.inventory'))
  or (r.code = 'observateur' and p.code in ('company.read'))
where r.company_id is null;

-- ---------------------------------------------------------------------
-- 6. Appartenance : fonction, permissions individuelles, motif de statut
-- ---------------------------------------------------------------------
alter table public.company_users
  add column job_title           text check (job_title is null or char_length(job_title) <= 80),
  add column granted_permissions text[] not null default '{}',
  add column denied_permissions  text[] not null default '{}',
  add column status_reason       text,
  add column status_changed_at   timestamptz,
  add column status_changed_by   uuid references auth.users (id) on delete set null;
comment on column public.company_users.granted_permissions is 'Permissions ajoutées au rôle pour cet utilisateur';
comment on column public.company_users.denied_permissions is 'Permissions du rôle retirées pour cet utilisateur';

-- ---------------------------------------------------------------------
-- 7. Calcul des permissions (source unique de vérité, côté serveur)
-- ---------------------------------------------------------------------
-- Rôle propriétaire : toutes les permissions, y compris celles ajoutées plus tard.
create or replace function app.is_owner_role(p_role uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.roles where id = p_role and is_system and code = 'proprietaire');
$$;

create or replace function app.role_permission_codes(p_role uuid)
returns text[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(p.code order by p.code), '{}')
  from public.permissions p
  where app.is_owner_role(p_role)
     or exists (select 1 from public.role_permissions rp where rp.role_id = p_role and rp.permission_code = p.code);
$$;

-- Permissions d'un membre (rôle + ajouts − retraits), indépendamment de l'état de l'abonnement.
create or replace function app.member_permissions(p_user uuid, p_company uuid, p_include_inactive boolean default false)
returns text[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(p.code order by p.code), '{}')
  from public.company_users cu
  join public.permissions p on true
  where cu.company_id = p_company and cu.user_id = p_user
    and (p_include_inactive or cu.status = 'active')
    and (
      app.is_owner_role(cu.role_id)
      or (not (p.code = any (cu.denied_permissions))
          and (p.code = any (cu.granted_permissions)
               or exists (select 1 from public.role_permissions rp
                          where rp.role_id = cu.role_id and rp.permission_code = p.code)))
    );
$$;

-- L'entreprise peut-elle enregistrer des opérations ? (statut + abonnement)
create or replace function app.company_writable(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.companies c
    join public.company_subscriptions s on s.company_id = c.id
    where c.id = p_company and c.deleted_at is null and c.status = 'active'
      and s.status in ('trial', 'active', 'past_due')
      and (s.current_period_end is null or s.current_period_end > now())
  );
$$;

create or replace function app.has_permission_for(p_user uuid, p_company uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_user is not null
    and exists (select 1 from public.companies where id = p_company and deleted_at is null)
    and p_permission = any (app.member_permissions(p_user, p_company))
    and (exists (select 1 from public.permissions where code = p_permission and read_only)
         or app.company_writable(p_company));
$$;

create or replace function app.has_permission(p_company uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission_for(auth.uid(), p_company, p_permission);
$$;

create or replace function app.assert_permission(p_actor uuid, p_company uuid, p_permission text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null then
    raise exception 'Authentification requise.' using errcode = '42501';
  end if;
  if not app.has_permission_for(p_actor, p_company, p_permission) then
    if app.is_member(p_company) and not app.company_writable(p_company) then
      raise exception 'Espace en lecture seule (entreprise ou abonnement inactif).' using errcode = '42501';
    end if;
    raise exception 'Permission « % » requise.', p_permission using errcode = '42501';
  end if;
end;
$$;

revoke all on function app.is_platform_admin(), app.is_owner_role(uuid), app.role_permission_codes(uuid),
  app.member_permissions(uuid, uuid, boolean), app.company_writable(uuid),
  app.has_permission_for(uuid, uuid, text), app.assert_permission(uuid, uuid, text) from public;
grant execute on function app.is_platform_admin(), app.is_owner_role(uuid), app.role_permission_codes(uuid),
  app.member_permissions(uuid, uuid, boolean), app.company_writable(uuid),
  app.has_permission_for(uuid, uuid, text), app.assert_permission(uuid, uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 8. Inscription d'une entreprise (Prompt 3 §3)
-- ---------------------------------------------------------------------
drop function public.create_company(text, public.company_type, public.currency_code);

create or replace function public.create_company(
  p_name             text,
  p_type             public.company_type,
  p_default_currency public.currency_code default 'USD',
  p_phone            text default null,
  p_city             text default null,
  p_country          text default 'CD',
  p_manager_name     text default null,
  p_email            text default null,
  p_address          text default null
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
  if coalesce(char_length(btrim(p_name)), 0) < 2 then
    raise exception 'Le nom de l''entreprise est obligatoire (2 caractères minimum).' using errcode = '22023';
  end if;
  -- Limite anti-abus : 5 entreprises créées par compte.
  if (select count(*) from public.companies where created_by = v_user) >= 5 then
    raise exception 'Nombre maximal d''entreprises atteint pour ce compte.' using errcode = 'P0001';
  end if;

  insert into public.companies (name, type, default_currency, phone, city, country, manager_name,
                                email, address, created_by, status)
  values (
    btrim(p_name), p_type, p_default_currency,
    nullif(btrim(p_phone), ''), nullif(btrim(p_city), ''),
    upper(coalesce(nullif(btrim(p_country), ''), 'CD')),
    coalesce(nullif(btrim(p_manager_name), ''), (select full_name from public.profiles where id = v_user)),
    lower(nullif(btrim(p_email), '')), nullif(btrim(p_address), ''),
    v_user, 'active'
  )
  returning id into v_company;

  insert into public.company_settings (company_id, updated_by) values (v_company, v_user);
  -- Abonnement associé : essai (les formules payantes sont gérées par le module abonnements).
  insert into public.company_subscriptions (company_id, plan_code, status, updated_by)
  values (v_company, 'essai', 'trial', v_user);

  -- Copie des rôles de départ et de leurs permissions (personnalisables, sauf Propriétaire).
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

  insert into public.company_users (company_id, user_id, role_id, status, job_title)
  values (v_company, v_user, v_owner_role, 'active', 'Propriétaire');

  return v_company;
end;
$$;

revoke all on function public.create_company(text, public.company_type, public.currency_code, text, text, text, text, text, text) from public, anon;
grant execute on function public.create_company(text, public.company_type, public.currency_code, text, text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 9. Entreprises de l'utilisateur, avec rôle, permissions et état d'écriture
-- ---------------------------------------------------------------------
drop function public.my_companies();

create or replace function public.my_companies()
returns table (
  company_id          uuid,
  company_name        text,
  company_type        public.company_type,
  default_currency    public.currency_code,
  company_status      public.company_status,
  logo_path           text,
  role_id             uuid,
  role_code           text,
  role_name           text,
  is_owner            boolean,
  permissions         text[],
  writable            boolean,
  plan_code           text,
  subscription_status public.subscription_status
)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, c.type, c.default_currency, c.status, c.logo_path,
         r.id, r.code, r.name, app.is_owner_role(r.id),
         app.member_permissions(auth.uid(), c.id),
         app.company_writable(c.id),
         s.plan_code, s.status
  from public.company_users cu
  join public.companies c on c.id = cu.company_id and c.deleted_at is null
  join public.roles r on r.id = cu.role_id
  left join public.company_subscriptions s on s.company_id = c.id
  where cu.user_id = auth.uid() and cu.status = 'active'
  order by c.name;
$$;

revoke all on function public.my_companies() from public, anon;
grant execute on function public.my_companies() to authenticated;

-- ---------------------------------------------------------------------
-- 10. Droits d'accès aux nouvelles tables
-- ---------------------------------------------------------------------
alter table public.plans                 enable row level security;
alter table public.company_subscriptions enable row level security;
alter table public.platform_admins       enable row level security;

create policy plans_select on public.plans for select to authenticated using (true);
create policy company_subscriptions_select on public.company_subscriptions for select to authenticated
  using (app.is_member(company_id));

grant select on public.plans, public.company_subscriptions to authenticated;
grant all on public.plans, public.company_subscriptions, public.platform_admins to service_role;
grant update (logo_path, city, manager_name, country) on public.companies to authenticated;

create trigger audit_company_subscriptions after insert or update or delete on public.company_subscriptions
  for each row execute function app.audit_row();

-- Nouvelle action « login » dans le journal (connexions).
alter table public.audit_logs drop constraint audit_logs_action_check;
alter table public.audit_logs add constraint audit_logs_action_check
  check (action in ('insert', 'update', 'delete', 'login'));
