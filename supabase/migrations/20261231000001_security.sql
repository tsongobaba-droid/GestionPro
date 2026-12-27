-- =====================================================================
-- CACAO PROFIT — Migration 22 (Prompt 14) : sécurité avancée, confidentialité,
-- sauvegardes, incidents et protection des données.
--
-- Corrige :
--  * droits TRUNCATE / TRIGGER / REFERENCES laissés par défaut aux utilisateurs connectés ;
--  * fonctions internes (schéma app) exécutables sans nécessité ;
--  * appareil révoqué encore capable de LIRE : la session est désormais fermée côté serveur et chaque
--    requête vérifie qu'elle existe encore ; un utilisateur ne peut plus annuler sa propre révocation.
-- Ajoute : contrôle avant chaque requête d'API (session, double vérification, débit), appareils et
-- sessions, réglages de sécurité par entreprise, journal des événements de sécurité, journaux non
-- modifiables, export et demandes sur les données, accès de support autorisé par le client,
-- incidents et suivi des sauvegardes pour KING TECH SOLUTIONS.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Droits minimaux
-- ---------------------------------------------------------------------
revoke truncate, trigger, references on all tables in schema public from anon, authenticated;
alter default privileges in schema public revoke truncate, trigger, references on tables from anon, authenticated;
-- Les appareils se déclarent et se révoquent uniquement par les fonctions ci-dessous.
revoke insert, update on public.user_devices from authenticated;
revoke update (label, platform, app_version, last_seen_at, revoked_at, revoked_by) on public.user_devices from authenticated;
drop policy user_devices_insert on public.user_devices;
drop policy user_devices_update on public.user_devices;

-- Fuite corrigée : tout membre pouvait lire le solde d'ouverture et les références bancaires des caisses, et le prix de l'abonnement.
-- Chacun garde seulement le nom et la devise des caisses (nécessaires pour choisir où payer).
revoke select on public.cash_accounts, public.company_subscriptions from authenticated;
grant select (id, company_id, name, kind, currency, status, created_at) on public.cash_accounts to authenticated;
grant select (company_id, plan_code, status, started_at, current_period_end, billing_period, updated_at) on public.company_subscriptions to authenticated;
-- Seuils de contrôle interne : réservés aux personnes qui utilisent ces modules (un acheteur ne doit pas connaître les seuils d'alerte qui le surveillent).
do $settings$
declare
  r record;
begin
  for r in select tablename, policyname from pg_policies where schemaname = 'public' and cmd = 'SELECT'
             and tablename in ('finance_settings', 'staff_settings', 'analytics_settings', 'kpi_targets') loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end;
$settings$;
create policy finance_settings_read on public.finance_settings for select to authenticated using (app.has_finance_access(company_id)
  or app.has_permission(company_id, 'finance.payments') or app.has_permission(company_id, 'finance.expenses') or app.has_permission(company_id, 'finance.validate'));
create policy staff_settings_read on public.staff_settings for select to authenticated using (app.has_permission(company_id, 'staff.read')
  or app.has_permission(company_id, 'staff.performance') or app.has_permission(company_id, 'staff.update'));
create policy analytics_settings_read on public.analytics_settings for select to authenticated using (app.has_permission(company_id, 'reports.dashboard')
  or app.has_permission(company_id, 'reports.operational') or app.has_permission(company_id, 'reports.financial') or app.has_permission(company_id, 'analytics.settings'));
create policy kpi_targets_read on public.kpi_targets for select to authenticated using (app.has_permission(company_id, 'reports.dashboard')
  or app.has_permission(company_id, 'reports.operational') or app.has_permission(company_id, 'reports.financial') or app.has_permission(company_id, 'analytics.settings'));

insert into public.permissions (code, module, description, read_only, sort) values
  ('security.manage', 'securite', 'Régler la sécurité de l''entreprise (double vérification, verrouillage, hors connexion)', false, 112)
on conflict (code) do nothing;
insert into public.role_permissions (role_id, permission_code)
select id, 'security.manage' from public.roles where is_system and code = 'administrateur' on conflict do nothing;
update public.plans set features = array_append(features, 'security.manage') where code = 'starter' and not 'security.manage' = any (features);

-- La sécurité n'est jamais une option payante.
create or replace function app.plan_allows(p_company uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_permission in ('company.read', 'subscription.manage', 'security.manage', 'devices.manage', 'audit.read')
    or coalesce((select (p.features is null or p_permission = any (p.features)) and not (p_permission = any (p.excluded_features))
                 from public.company_subscriptions s join public.plans p on p.code = s.plan_code
                 where s.company_id = p_company), true);
$$;

-- ---------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------
create table public.company_security_settings (
  company_id        uuid primary key references public.companies (id) on delete cascade,
  mfa_roles         text[] not null default '{}' check (mfa_roles <@ array['proprietaire', 'administrateur', 'responsable_financier', 'gestionnaire']),
  app_lock_required boolean not null default false,
  app_lock_minutes  int not null default 5 check (app_lock_minutes between 0 and 60),
  offline_max_days  int not null default 30 check (offline_max_days between 3 and 90),
  updated_by        uuid,
  updated_at        timestamptz not null default now()
);
create trigger audit_company_security_settings after insert or update or delete on public.company_security_settings
  for each row execute function app.audit_row();

create table public.security_events (
  id         bigint generated always as identity primary key,
  kind       text not null,
  severity   text not null default 'info' check (severity in ('info', 'warning', 'critical')),
  user_id    uuid,
  company_id uuid,
  actor_id   uuid,
  ip         text,
  details    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index security_events_time on public.security_events (created_at desc);
create index security_events_user on public.security_events (user_id, kind, created_at desc);

create table public.security_incidents (
  id            uuid primary key default gen_random_uuid(),
  number        text not null unique,
  title         text not null check (char_length(btrim(title)) between 3 and 160),
  description   text not null check (char_length(btrim(description)) between 3 and 4000),
  severity      text not null check (severity in ('minor', 'important', 'critical')),
  status        text not null default 'open' check (status in ('open', 'contained', 'resolved', 'closed')),
  detected_at   timestamptz not null default now(),
  affected      text,
  measures      text,
  root_cause    text,
  people_notified boolean not null default false,
  resolved_at   timestamptz,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create table public.security_incident_notes (
  id          bigint generated always as identity primary key,
  incident_id uuid not null references public.security_incidents (id),
  body        text not null check (char_length(btrim(body)) between 1 and 4000),
  author_id   uuid,
  created_at  timestamptz not null default now()
);

-- Sauvegardes et essais de restauration, enregistrés par scripts/backup.mjs et scripts/restore-test.mjs.
create table public.backup_runs (
  id          bigint generated always as identity primary key,
  kind        text not null check (kind in ('backup', 'restore_test', 'restore')),
  status      text not null check (status in ('success', 'failed')),
  started_at  timestamptz not null default now(),
  finished_at timestamptz not null default now(),
  size_bytes  bigint,
  tables      int,
  rows        bigint,
  sha256      text,
  details     text
);

create table public.data_requests (
  id           uuid primary key default gen_random_uuid(),
  number       text not null unique,
  company_id   uuid not null references public.companies (id),
  type         text not null check (type in ('correction', 'closure', 'deletion')),
  details      text not null check (char_length(btrim(details)) between 3 and 2000),
  status       text not null default 'submitted' check (status in ('submitted', 'in_review', 'done', 'refused', 'cancelled')),
  answer       text,
  requested_by uuid not null,
  handled_by   uuid,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index data_requests_one_open on public.data_requests (company_id, type) where status in ('submitted', 'in_review');

create table public.support_access (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  requested_by uuid not null,
  reason       text not null check (char_length(btrim(reason)) between 5 and 500),
  status       text not null default 'pending' check (status in ('pending', 'approved', 'refused', 'ended')),
  decided_by   uuid,
  decided_at   timestamptz,
  expires_at   timestamptz,
  created_at   timestamptz not null default now()
);
create unique index support_access_one_open on public.support_access (company_id) where status = 'pending';

create table public.legal_acceptances (
  user_id     uuid not null references auth.users (id) on delete cascade,
  document    text not null check (document in ('privacy', 'terms')),
  version     text not null check (char_length(version) between 1 and 20),
  accepted_at timestamptz not null default now(),
  primary key (user_id, document, version)
);

alter table public.user_devices add column session_id uuid, add column revoke_reason text;

do $rls$
declare
  t text;
begin
  foreach t in array array['company_security_settings', 'security_events', 'security_incidents', 'security_incident_notes', 'backup_runs',
    'data_requests', 'support_access', 'legal_acceptances'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end;
$rls$;

-- ---------------------------------------------------------------------
-- 3. Journaux non modifiables, même par une clé de service
-- ---------------------------------------------------------------------
create or replace function app.log_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Seule exception : l'entreprise liée disparaît (clé étrangère « set null »), le reste est identique.
  if tg_op = 'UPDATE' and to_jsonb(old) ? 'company_id' and (to_jsonb(new) ->> 'company_id') is null
     and (to_jsonb(new) - 'company_id') = (to_jsonb(old) - 'company_id') then
    return new;
  end if;
  -- Nettoyage d'une entreprise créée par les tests automatiques (voir public.svc_purge_test_company).
  if tg_op = 'DELETE' and current_setting('app.purge_test', true) = 'on' then return old; end if;
  raise exception 'Les journaux ne peuvent être ni modifiés ni supprimés.' using errcode = '42501';
end;
$$;
create trigger audit_logs_immutable before update or delete on public.audit_logs for each row execute function app.log_immutable();
create trigger billing_admin_log_immutable before update or delete on public.billing_admin_log for each row execute function app.log_immutable();
create trigger plan_price_history_immutable before update or delete on public.plan_price_history for each row execute function app.log_immutable();
create trigger security_events_immutable before update or delete on public.security_events for each row execute function app.log_immutable();
create trigger security_incident_notes_immutable before update or delete on public.security_incident_notes for each row execute function app.log_immutable();

alter table public.audit_logs drop constraint audit_logs_action_check;
alter table public.audit_logs add constraint audit_logs_action_check check (action in ('insert', 'update', 'delete', 'login', 'logout'));

-- Profil personnel (nom, téléphone) : ses changements sont tracés dans les événements de sécurité.
create or replace function app.request_ip()
returns text language sql stable set search_path = '' as $$
  select left(btrim(split_part(coalesce(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-forwarded-for', ''), ',', 1)), 45);
$$;
create or replace function app.security_event(p_kind text, p_severity text, p_user uuid, p_company uuid, p_details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.security_events (kind, severity, user_id, company_id, actor_id, ip, details)
  values (p_kind, p_severity, p_user, p_company, auth.uid(), nullif(app.request_ip(), ''), coalesce(p_details, '{}'::jsonb));
$$;
create or replace function app.profile_change_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.full_name is distinct from old.full_name or new.phone is distinct from old.phone then
    perform app.security_event('profile.changed', 'info', new.id, null, jsonb_build_object('fields',
      array_remove(array[case when new.full_name is distinct from old.full_name then 'full_name' end, case when new.phone is distinct from old.phone then 'phone' end], null)));
  end if;
  return null;
end;
$$;
create trigger profiles_security_event after update on public.profiles for each row execute function app.profile_change_trg();

-- Efface une entreprise DE TEST et ses journaux. Refuse toute entreprise dont le créateur n'a pas une adresse en « .test »
-- (domaine réservé, impossible pour un vrai client). Réservé au serveur.
create or replace function public.svc_purge_test_company(p_company uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.companies c join auth.users u on u.id = c.created_by where c.id = p_company and u.email like '%@cacao-profit.test') then
    raise exception 'Seule une entreprise de test peut être effacée.' using errcode = '42501';
  end if;
  perform set_config('app.purge_test', 'on', true);
  delete from public.security_events where company_id = p_company or user_id in (select user_id from public.company_users where company_id = p_company);
  delete from public.companies where id = p_company;
  delete from public.audit_logs where company_id = p_company;
  perform set_config('app.purge_test', '', true);
end;
$$;
revoke all on function public.svc_purge_test_company(uuid) from public, anon, authenticated;
grant execute on function public.svc_purge_test_company(uuid) to service_role;

-- ---------------------------------------------------------------------
-- 4. Session réelle, double vérification
-- ---------------------------------------------------------------------
create or replace function app.jwt_claims()
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
$$;
create or replace function app.has_mfa(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.mfa_factors where user_id = p_user and status = 'verified');
$$;
-- La session du jeton existe toujours (sinon : révoquée) et la double vérification est faite si le compte l'a activée.
create or replace function app.session_state()
returns text language sql stable security definer set search_path = '' as $$
  select case
    when c ->> 'session_id' is null then 'ok'
    when not exists (select 1 from auth.sessions where id = (c ->> 'session_id')::uuid) then 'revoked'
    when c ->> 'aal' is distinct from 'aal2' and app.has_mfa((c ->> 'sub')::uuid) then 'mfa'
    else 'ok' end
  from (select app.jwt_claims() c) x;
$$;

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
  ) and app.session_state() = 'ok';
$$;

-- L'entreprise exige la double vérification pour ce rôle et elle n'est pas faite dans cette session.
create or replace function app.mfa_missing(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(app.jwt_claims() ->> 'aal', 'aal1') <> 'aal2' and exists (
    select 1 from public.company_security_settings s
    join public.company_users cu on cu.company_id = s.company_id and cu.user_id = auth.uid() and cu.status = 'active'
    join public.roles r on r.id = cu.role_id
    where s.company_id = p_company and r.code = any (s.mfa_roles));
$$;

-- Une seule permission d'un membre actif : même règle que app.member_permissions, sans recalculer tout le catalogue
-- (appelée pour chaque ligne lue par les règles RLS).
create or replace function app.member_has(p_user uuid, p_company uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_users cu
    join public.companies c on c.id = cu.company_id and c.deleted_at is null
    join public.roles r on r.id = cu.role_id
    where cu.company_id = p_company and cu.user_id = p_user and cu.status = 'active'
      and exists (select 1 from public.permissions p where p.code = p_permission)
      and ((r.is_system and r.code = 'proprietaire')
           or (not (p_permission = any (cu.denied_permissions))
               and (p_permission = any (cu.granted_permissions)
                    or exists (select 1 from public.role_permissions rp where rp.role_id = cu.role_id and rp.permission_code = p_permission)))));
$$;

create or replace function app.has_permission_for(p_user uuid, p_company uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_user is not null
    and app.member_has(p_user, p_company, p_permission)
    and app.plan_allows(p_company, p_permission)
    and (p_user is distinct from auth.uid() or app.session_state() = 'ok')
    and (exists (select 1 from public.permissions where code = p_permission and read_only)
         or (app.company_writable(p_company) and (p_user is distinct from auth.uid() or not app.mfa_missing(p_company))));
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
    if app.is_member(p_company) and p_permission = any (app.member_permissions(p_actor, p_company)) and not app.plan_allows(p_company, p_permission) then
      raise exception 'Cette fonctionnalité n''est pas incluse dans votre formule (%). Passez à une formule supérieure dans « Abonnement ».',
        (app.company_plan(p_company)).name using errcode = '42501';
    end if;
    if p_actor = auth.uid() and app.mfa_missing(p_company) then
      raise exception 'Votre entreprise exige la double vérification : activez-la dans Gestion → Sécurité.' using errcode = '42501';
    end if;
    raise exception 'Permission « % » requise.', p_permission using errcode = '42501';
  end if;
end;
$$;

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
         array(select x from unnest(app.member_permissions(auth.uid(), c.id)) x where app.plan_allows(c.id, x)),
         app.company_writable(c.id) and not app.mfa_missing(c.id),
         s.plan_code, s.status
  from public.company_users cu
  join public.companies c on c.id = cu.company_id and c.deleted_at is null
  join public.roles r on r.id = cu.role_id
  left join public.company_subscriptions s on s.company_id = c.id
  where cu.user_id = auth.uid() and cu.status = 'active' and app.session_state() = 'ok'
  order by c.name;
$$;

create or replace function app.billing_can_manage(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and app.session_state() = 'ok'
    and exists (select 1 from public.companies where id = p_company and deleted_at is null)
    and 'subscription.manage' = any (app.member_permissions(auth.uid(), p_company));
$$;

-- Administration KING TECH : session valide obligatoire ; nouveaux droits « sécurité ».
alter table public.platform_admins drop constraint platform_admins_permissions_check;
alter table public.platform_admins add constraint platform_admins_permissions_check
  check (permissions <@ array['billing.read', 'billing.plans', 'billing.payments', 'billing.promotions', 'billing.settings', 'billing.subscriptions',
                              'security.read', 'security.manage']);
alter table public.platform_admins alter column permissions set default array['billing.read', 'billing.plans', 'billing.payments', 'billing.promotions',
  'billing.settings', 'billing.subscriptions', 'security.read', 'security.manage'];
-- Les administrateurs complets existants reçoivent l'espace sécurité ; les profils limités ne changent pas.
update public.platform_admins set permissions = permissions || array['security.read', 'security.manage']
where permissions @> array['billing.read', 'billing.plans', 'billing.payments', 'billing.promotions', 'billing.settings', 'billing.subscriptions'];

create or replace function app.platform_can(p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.session_state() = 'ok' and exists (select 1 from public.platform_admins where user_id = auth.uid() and p_permission = any (permissions));
$$;
create or replace function app.is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select app.session_state() = 'ok' and exists (select 1 from public.platform_admins where user_id = auth.uid());
$$;

-- ---------------------------------------------------------------------
-- 5. Contrôle avant CHAQUE requête de l'API (PostgREST) : session, double vérification, débit
-- ---------------------------------------------------------------------
create schema if not exists api_guard;
revoke all on schema api_guard from public;
grant usage on schema api_guard to anon, authenticated, service_role;
create unlogged table api_guard.rate_limits (
  key       text primary key,
  minute    timestamptz not null,
  hits      int not null
);
revoke all on api_guard.rate_limits from public, anon, authenticated;

create or replace function api_guard.check_request()
returns void language plpgsql security definer set search_path = '' as $$
declare
  c jsonb := app.jwt_claims();
  v_role text := c ->> 'role';
  v_state text := 'ok';
  v_key text;
  v_hits int := 0;
  v_max int := 300;
begin
  if v_role = 'service_role' then return; end if;
  begin
    if v_role = 'authenticated' then v_state := app.session_state(); end if;
    -- Débit des écritures : 300 par minute et par utilisateur, 60 par adresse pour un visiteur.
    if current_setting('transaction_read_only') = 'off' then
      v_key := coalesce(c ->> 'sub', 'ip:' || coalesce(nullif(app.request_ip(), ''), 'inconnue'));
      if c ->> 'sub' is null then v_max := 60; end if;
      insert into api_guard.rate_limits as r (key, minute, hits) values (v_key, date_trunc('minute', now()), 1)
      on conflict (key) do update set hits = case when r.minute = excluded.minute then r.hits + 1 else 1 end, minute = excluded.minute
      returning hits into v_hits;
      if v_hits = v_max then
        perform app.security_event('api.rate_limit', 'warning', (c ->> 'sub')::uuid, null, jsonb_build_object('max_per_minute', v_max));
      end if;
    end if;
  exception when others then
    -- Une panne de ce contrôle ne bloque pas le service : les droits restent vérifiés par la base (RLS et fonctions).
    raise warning 'contrôle de requête : %', sqlerrm;
    return;
  end;
  if v_state = 'revoked' then
    raise sqlstate 'PT401' using message = 'SESSION_REVOQUEE : cette session a été fermée. Reconnectez-vous.';
  elsif v_state = 'mfa' then
    raise sqlstate 'PT403' using message = 'MFA_REQUISE : entrez le code de votre application d''authentification.';
  elsif v_hits > v_max then
    raise sqlstate 'PT429' using message = 'TROP_DE_REQUETES : patientez une minute puis réessayez.';
  end if;
end;
$$;
revoke all on function api_guard.check_request() from public;
grant execute on function api_guard.check_request() to anon, authenticated, service_role;
alter role authenticator set pgrst.db_pre_request = 'api_guard.check_request';
notify pgrst, 'reload config';

-- ---------------------------------------------------------------------
-- 6. Appareils et sessions
-- ---------------------------------------------------------------------
create or replace function app.security_policy(p_company uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('offline_max_days', coalesce(s.offline_max_days, 30), 'app_lock_required', coalesce(s.app_lock_required, false),
    'app_lock_minutes', coalesce(s.app_lock_minutes, 5), 'mfa_roles', coalesce(to_jsonb(s.mfa_roles), '[]'::jsonb))
  from (select 1) one left join public.company_security_settings s on s.company_id = p_company;
$$;

create or replace function app.close_sessions(p_user uuid, p_session uuid default null, p_keep uuid default null)
returns int language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  delete from auth.sessions where user_id = p_user and (p_session is null or id = p_session) and id is distinct from p_keep;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Déclare l'appareil, relie sa session et enregistre la connexion. Un appareil révoqué est refusé et sa session fermée.
create or replace function public.device_register(p_company uuid, p_device uuid, p_platform text, p_version text default null, p_label text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_session uuid := (app.jwt_claims() ->> 'session_id')::uuid;
  d public.user_devices;
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  select * into d from public.user_devices where id = p_device for update;
  if d.id is not null and d.user_id <> auth.uid() then raise exception 'Appareil invalide.' using errcode = '42501'; end if;
  if d.revoked_at is not null then
    perform app.close_sessions(auth.uid(), v_session);
    perform app.security_event('device.blocked', 'warning', auth.uid(), p_company, jsonb_build_object('device', p_device));
    return jsonb_build_object('revoked', true);
  end if;
  insert into public.user_devices (id, user_id, company_id, platform, app_version, label, last_seen_at, session_id)
  values (p_device, auth.uid(), p_company, p_platform, left(p_version, 30), left(p_label, 80), now(), v_session)
  on conflict (id) do update set platform = excluded.platform, app_version = excluded.app_version, label = coalesce(excluded.label, public.user_devices.label),
    last_seen_at = now(), session_id = excluded.session_id;
  perform public.record_login(p_company, p_device::text);
  return jsonb_build_object('revoked', false, 'policy', app.security_policy(p_company), 'mfa_missing', app.mfa_missing(p_company), 'mfa_enabled', app.has_mfa(auth.uid()));
end;
$$;

create or replace function public.record_logout(p_company uuid, p_device text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_member(p_company) then return; end if;
  insert into public.audit_logs (company_id, table_name, record_id, action, actor_id, device_id)
  values (p_company, 'sessions', auth.uid()::text, 'logout', auth.uid(), nullif(p_device, ''));
end;
$$;

-- Appareils des membres (responsable autorisé) ou seulement les miens.
create or replace function public.company_devices(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_all boolean := app.has_permission(p_company, 'devices.manage');
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'user_id', d.user_id, 'user_name', app.notif_member_name(d.user_id), 'platform', d.platform,
      'label', d.label, 'app_version', d.app_version, 'last_seen_at', d.last_seen_at, 'revoked_at', d.revoked_at, 'revoke_reason', d.revoke_reason,
      'connected', d.revoked_at is null and exists (select 1 from auth.sessions s where s.id = d.session_id),
      'current', d.session_id is not null and d.session_id::text = app.jwt_claims() ->> 'session_id') order by d.last_seen_at desc), '[]'::jsonb)
    from public.user_devices d
    where (d.user_id = auth.uid() or v_all) and exists (select 1 from public.company_users cu where cu.company_id = p_company and cu.user_id = d.user_id));
end;
$$;

-- Un responsable agit sur les membres de son entreprise ; jamais sur le propriétaire s'il ne l'est pas lui-même.
create or replace function app.assert_can_secure(p_company uuid, p_user uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_role uuid;
begin
  if p_user = auth.uid() and app.is_member(p_company) then return; end if;
  perform app.assert_permission(auth.uid(), p_company, 'devices.manage');
  select role_id into v_role from public.company_users where company_id = p_company and user_id = p_user;
  if v_role is null then raise exception 'Cet utilisateur ne fait pas partie de votre entreprise.' using errcode = '42501'; end if;
  if app.is_owner_role(v_role) and not exists (select 1 from public.company_users cu where cu.company_id = p_company and cu.user_id = auth.uid()
                                               and cu.status = 'active' and app.is_owner_role(cu.role_id)) then
    raise exception 'Seul un propriétaire peut agir sur le compte d''un propriétaire.' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.device_revoke(p_company uuid, p_device uuid, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  d public.user_devices;
begin
  select * into d from public.user_devices where id = p_device for update;
  if d.id is null then raise exception 'Appareil introuvable.' using errcode = 'P0002'; end if;
  perform app.assert_can_secure(p_company, d.user_id);
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Le motif est obligatoire.' using errcode = '22023'; end if;
  update public.user_devices set revoked_at = now(), revoked_by = auth.uid(), revoke_reason = left(btrim(p_reason), 200) where id = p_device;
  if d.session_id is not null then perform app.close_sessions(d.user_id, d.session_id); end if;
  update public.push_tokens set revoked_at = now() where device_id = p_device::text and user_id = d.user_id and revoked_at is null;
  perform app.security_event('device.revoked', 'warning', d.user_id, p_company, jsonb_build_object('device', p_device, 'reason', left(btrim(p_reason), 200)));
  perform app.notify(p_company, 'security.device', 'security', 'critical', 'Appareil déconnecté à distance',
    'Un de vos appareils a été révoqué par ' || app.notif_member_name(auth.uid()) || '. Si vous l''avez perdu, changez aussi votre mot de passe.',
    'device', null, array[d.user_id], 'security.device:' || p_device);
  return 'Appareil révoqué : il ne peut plus lire ni envoyer de données. Changez aussi le mot de passe si le téléphone est perdu ou volé.';
end;
$$;

create or replace function public.device_restore(p_company uuid, p_device uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  d public.user_devices;
begin
  perform app.assert_permission(auth.uid(), p_company, 'devices.manage');
  select * into d from public.user_devices where id = p_device for update;
  if d.id is null then raise exception 'Appareil introuvable.' using errcode = 'P0002'; end if;
  perform app.assert_can_secure(p_company, d.user_id);
  update public.user_devices set revoked_at = null, revoked_by = null, revoke_reason = null, session_id = null where id = p_device;
  perform app.security_event('device.restored', 'info', d.user_id, p_company, jsonb_build_object('device', p_device));
  return 'Appareil de nouveau autorisé.';
end;
$$;

-- Ferme toutes les sessions d'un membre, ou toutes les miennes sauf celle-ci.
create or replace function public.sessions_close(p_company uuid, p_user uuid default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := coalesce(p_user, auth.uid());
  n int;
begin
  perform app.assert_can_secure(p_company, v_user);
  n := app.close_sessions(v_user, null, case when v_user = auth.uid() then (app.jwt_claims() ->> 'session_id')::uuid end);
  perform app.security_event('sessions.closed', 'warning', v_user, p_company, jsonb_build_object('count', n));
  if v_user <> auth.uid() then
    perform app.notify(p_company, 'security.device', 'security', 'critical', 'Vos sessions ont été fermées',
      app.notif_member_name(auth.uid()) || ' a déconnecté tous vos appareils. Reconnectez-vous avec votre mot de passe.', 'device', null, array[v_user],
      'security.sessions:' || v_user || ':' || extract(epoch from now())::bigint);
  end if;
  return n || ' session(s) fermée(s).';
end;
$$;

-- Téléphone d'authentification perdu : un responsable retire la double vérification d'un membre (jamais la sienne ici).
create or replace function public.member_mfa_reset(p_company uuid, p_user uuid, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if p_user = auth.uid() then raise exception 'Désactivez votre propre double vérification dans « Ma sécurité ».' using errcode = '22023'; end if;
  perform app.assert_can_secure(p_company, p_user);
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Le motif est obligatoire.' using errcode = '22023'; end if;
  if exists (select 1 from public.platform_admins where user_id = p_user) then
    raise exception 'Ce compte est protégé : contactez KING TECH SOLUTIONS.' using errcode = '42501';
  end if;
  delete from auth.mfa_factors where user_id = p_user;
  perform app.close_sessions(p_user);
  perform app.security_event('mfa.reset', 'critical', p_user, p_company, jsonb_build_object('reason', left(btrim(p_reason), 200)));
  perform app.notify(p_company, 'security.device', 'security', 'critical', 'Double vérification retirée',
    app.notif_member_name(auth.uid()) || ' a retiré la double vérification de votre compte. Si ce n''est pas prévu, prévenez le propriétaire.',
    'device', null, array[p_user], 'security.mfa:' || p_user || ':' || extract(epoch from now())::bigint);
  return 'Double vérification retirée. L''utilisateur doit se reconnecter.';
end;
$$;

-- Compte désactivé partout : sessions fermées et nouvelle connexion refusée. Réactivation : débloqué.
create or replace function app.member_access_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_active boolean := exists (select 1 from public.company_users where user_id = new.user_id and status = 'active');
begin
  if new.status = 'active' then
    update auth.users set banned_until = null where id = new.user_id and banned_until is not null;
  elsif tg_op = 'UPDATE' and old.status = 'active' and not v_active and not exists (select 1 from public.platform_admins where user_id = new.user_id) then
    perform app.close_sessions(new.user_id);
    if new.status = 'suspended' then
      update auth.users set banned_until = '2100-01-01' where id = new.user_id;
      perform app.security_event('account.blocked', 'warning', new.user_id, new.company_id);
    end if;
  end if;
  return null;
end;
$$;
create trigger company_users_access after insert or update of status on public.company_users for each row execute function app.member_access_trg();

-- Échecs de connexion signalés par l'application (visiteur). Ne révèle jamais si un compte existe.
-- La limite réelle des essais est appliquée par Supabase Auth ; ce relevé sert à la surveillance.
create or replace function public.login_failed(p_login text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_company uuid;
  v_ip text := coalesce(nullif(app.request_ip(), ''), 'inconnue');
  n int;
begin
  if char_length(coalesce(p_login, '')) not between 3 and 254 then return; end if;
  if (select count(*) from public.security_events where kind = 'login.failed' and ip = v_ip and created_at > now() - interval '1 hour') >= 30 then return; end if;
  select id into v_user from auth.users where email = lower(btrim(p_login));
  if v_user is not null and (select count(*) from public.security_events where kind = 'login.failed' and user_id = v_user and created_at > now() - interval '1 hour') >= 30 then return; end if;
  insert into public.security_events (kind, severity, user_id, ip, details)
  values ('login.failed', 'info', v_user, v_ip, jsonb_build_object('login_hash', left(encode(sha256(convert_to(lower(btrim(p_login)), 'utf8')), 'hex'), 16)));
  if v_user is null then return; end if;
  select count(*) into n from public.security_events where kind = 'login.failed' and user_id = v_user and created_at > now() - interval '15 minutes';
  if n = 5 then
    perform app.security_event('login.suspicious', 'warning', v_user, null, jsonb_build_object('failures', n));
    for v_company in select company_id from public.company_users where user_id = v_user and status = 'active' loop
      perform app.notify(v_company, 'security.failed_logins', 'security', 'important', 'Plusieurs mots de passe incorrects',
        '5 essais de connexion ont échoué sur votre compte. Si ce n''est pas vous, changez votre mot de passe.', 'device', null, array[v_user], 'security.failed_logins:' || v_user);
    end loop;
  end if;
end;
$$;

-- Activation ou retrait de la double vérification, tracé quel que soit le chemin.
create or replace function public.mfa_changed()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentification requise.' using errcode = '42501'; end if;
  perform app.security_event(case when app.has_mfa(auth.uid()) then 'mfa.enabled' else 'mfa.disabled' end, 'info', auth.uid(), null);
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Réglages de sécurité de l'entreprise
-- ---------------------------------------------------------------------
create or replace function app.is_owner(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.session_state() = 'ok' and exists (select 1 from public.company_users cu join public.companies c on c.id = cu.company_id and c.deleted_at is null
    where cu.company_id = p_company and cu.user_id = auth.uid() and cu.status = 'active' and app.is_owner_role(cu.role_id));
$$;

create or replace function public.company_security(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  return app.security_policy(p_company) || jsonb_build_object('can_edit', app.has_permission(p_company, 'security.manage'), 'is_owner', app.is_owner(p_company),
    'mfa_enabled', app.has_mfa(auth.uid()), 'mfa_missing', app.mfa_missing(p_company),
    'support', case when app.is_owner(p_company) then (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'reason', x.reason, 'expires_at', x.expires_at, 'created_at', x.created_at,
        'requested_by', app.notif_member_name(x.requested_by), 'status', case when x.status = 'approved' and x.expires_at < now() then 'ended' else x.status end) order by x.created_at desc), '[]'::jsonb)
      from public.support_access x where x.company_id = p_company) else '[]'::jsonb end,
    'requests', case when app.is_owner(p_company) then (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'number', q.number, 'type', q.type, 'details', q.details,
        'status', q.status, 'answer', q.answer, 'created_at', q.created_at) order by q.created_at desc), '[]'::jsonb) from public.data_requests q where q.company_id = p_company) else '[]'::jsonb end);
end;
$$;

create or replace function public.company_security_save(p_company uuid, p_data jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_roles text[] := array(select jsonb_array_elements_text(coalesce(p_data -> 'mfa_roles', '[]'::jsonb)));
begin
  perform app.assert_permission(auth.uid(), p_company, 'security.manage');
  -- Évite de se bloquer soi-même : on active d'abord sa propre double vérification.
  if cardinality(v_roles) > 0 and coalesce(app.jwt_claims() ->> 'aal', 'aal1') <> 'aal2' then
    raise exception 'Activez d''abord votre propre double vérification avant de l''exiger des autres.' using errcode = '22023';
  end if;
  insert into public.company_security_settings (company_id, mfa_roles, app_lock_required, app_lock_minutes, offline_max_days, updated_by, updated_at)
  values (p_company, v_roles, coalesce((p_data ->> 'app_lock_required')::boolean, false), coalesce((p_data ->> 'app_lock_minutes')::int, 5),
          coalesce((p_data ->> 'offline_max_days')::int, 30), auth.uid(), now())
  on conflict (company_id) do update set mfa_roles = excluded.mfa_roles, app_lock_required = excluded.app_lock_required, app_lock_minutes = excluded.app_lock_minutes,
    offline_max_days = excluded.offline_max_days, updated_by = excluded.updated_by, updated_at = now();
  return 'Réglages de sécurité enregistrés.';
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Mes données : export complet, demandes, documents légaux
-- ---------------------------------------------------------------------
-- Tables exportables : toutes celles rattachées à l'entreprise, sauf éléments techniques.
create or replace function app.export_tables()
returns text[] language sql stable security definer set search_path = '' as $$
  select array_agg(c.table_name::text order by c.table_name) from information_schema.columns c join information_schema.tables t
    on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
  where c.table_schema = 'public' and c.column_name = 'company_id'
    and c.table_name not in ('push_tokens', 'notifications', 'notification_deliveries', 'notification_scan_runs', 'notification_preferences', 'sync_operations',
      'security_events', 'billing_admin_log', 'company_counters', 'user_devices', 'support_access', 'intelligence_queries');
$$;

create or replace function public.company_export_start(p_company uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t text;
  n bigint;
  v jsonb := '[]'::jsonb;
begin
  if not app.is_owner(p_company) then raise exception 'Seul le propriétaire peut exporter toutes les données de l''entreprise.' using errcode = '42501'; end if;
  if (select count(*) from public.security_events where kind = 'data.export' and company_id = p_company and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Maximum 5 exports par jour. Réessayez demain.' using errcode = 'P0001';
  end if;
  foreach t in array app.export_tables() loop
    execute format('select count(*) from public.%I where company_id = $1', t) into n using p_company;
    if n > 0 then v := v || jsonb_build_object('table', t, 'rows', n); end if;
  end loop;
  perform app.security_event('data.export', 'warning', auth.uid(), p_company, jsonb_build_object('tables', jsonb_array_length(v)));
  return jsonb_build_object('company', (select to_jsonb(c) from public.companies c where c.id = p_company), 'tables', v, 'exported_at', now(),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('user_id', cu.user_id, 'name', p.full_name, 'phone', p.phone, 'role', r.name, 'status', cu.status)), '[]'::jsonb)
                from public.company_users cu join public.roles r on r.id = cu.role_id left join public.profiles p on p.id = cu.user_id where cu.company_id = p_company));
end;
$$;
create or replace function public.company_export_table(p_company uuid, p_table text, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
begin
  if not app.is_owner(p_company) then raise exception 'Seul le propriétaire peut exporter toutes les données de l''entreprise.' using errcode = '42501'; end if;
  if not exists (select 1 from public.security_events where kind = 'data.export' and company_id = p_company and actor_id = auth.uid() and created_at > now() - interval '1 hour') then
    raise exception 'Commencez par lancer un export.' using errcode = '22023';
  end if;
  if not (p_table = any (app.export_tables())) then raise exception 'Table non exportable.' using errcode = '22023'; end if;
  execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from (select * from public.%I where company_id = $1 order by ctid offset $2 limit 500) x', p_table)
    into v using p_company, greatest(p_offset, 0);
  return v;
end;
$$;

create or replace function public.data_request_create(p_company uuid, p_type text, p_details text, p_confirm_name text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_number text;
begin
  if not app.is_owner(p_company) then raise exception 'Seul le propriétaire peut faire cette demande.' using errcode = '42501'; end if;
  if p_type in ('closure', 'deletion') and btrim(coalesce(p_confirm_name, '')) <> (select btrim(name) from public.companies where id = p_company) then
    raise exception 'Pour confirmer, écrivez exactement le nom de l''entreprise.' using errcode = '22023';
  end if;
  v_number := app.billing_number('DEM');
  insert into public.data_requests (number, company_id, type, details, requested_by) values (v_number, p_company, p_type, btrim(p_details), auth.uid());
  perform app.security_event('data.request', case when p_type = 'correction' then 'info' else 'warning' end, auth.uid(), p_company, jsonb_build_object('type', p_type, 'number', v_number));
  return 'Demande ' || v_number || ' envoyée à KING TECH SOLUTIONS. Aucune donnée n''est supprimée automatiquement.';
exception when unique_violation then
  raise exception 'Une demande de ce type est déjà en cours.' using errcode = '23505';
end;
$$;
create or replace function public.data_request_cancel(p_company uuid, p_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_owner(p_company) then raise exception 'Seul le propriétaire peut annuler cette demande.' using errcode = '42501'; end if;
  update public.data_requests set status = 'cancelled', updated_at = now() where id = p_id and company_id = p_company and status in ('submitted', 'in_review');
  if not found then raise exception 'Demande introuvable ou déjà traitée.' using errcode = 'P0002'; end if;
  return 'Demande annulée.';
end;
$$;

create or replace function public.legal_accept(p_document text, p_version text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentification requise.' using errcode = '42501'; end if;
  insert into public.legal_acceptances (user_id, document, version) values (auth.uid(), p_document, p_version) on conflict do nothing;
  return 'Accord enregistré.';
end;
$$;
create or replace function public.legal_status()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(document || ':' || version, accepted_at), '{}'::jsonb) from public.legal_acceptances where user_id = auth.uid();
$$;

-- Accès de support : demandé par KING TECH, accordé par le propriétaire, limité dans le temps.
create or replace function public.support_access_decide(p_company uuid, p_id uuid, p_approve boolean, p_hours int default 24)
returns text language plpgsql security definer set search_path = '' as $$
declare
  x public.support_access;
begin
  if not app.is_owner(p_company) then raise exception 'Seul le propriétaire décide d''un accès de support.' using errcode = '42501'; end if;
  if p_hours not between 1 and 72 then raise exception 'Durée invalide (1 à 72 heures).' using errcode = '22023'; end if;
  select * into x from public.support_access where id = p_id and company_id = p_company for update;
  if x.id is null then raise exception 'Demande introuvable.' using errcode = 'P0002'; end if;
  if x.status = 'pending' then
    update public.support_access set status = case when p_approve then 'approved' else 'refused' end, decided_by = auth.uid(), decided_at = now(),
      expires_at = case when p_approve then now() + make_interval(hours => p_hours) end where id = p_id;
  elsif x.status = 'approved' and not p_approve then
    update public.support_access set status = 'ended', expires_at = now() where id = p_id;
  else raise exception 'Cette demande a déjà été traitée.' using errcode = 'P0001';
  end if;
  perform app.security_event('support.' || case when p_approve then 'approved' else 'refused' end, 'warning', auth.uid(), p_company, jsonb_build_object('hours', p_hours));
  return case when p_approve then 'Accès de support accordé pour ' || p_hours || ' h.' else 'Accès de support refusé ou terminé.' end;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Espace sécurité KING TECH SOLUTIONS (données techniques, jamais le contenu commercial)
-- ---------------------------------------------------------------------
create or replace function app.mask_ip(p text)
returns text language sql immutable set search_path = '' as $$
  select case when p is null then null when p like '%:%' then split_part(p, ':', 1) || ':' || split_part(p, ':', 2) || ':…' else regexp_replace(p, '[.][0-9]+$', '.x') end;
$$;

create or replace function public.platform_me()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v text[];
begin
  select permissions into v from public.platform_admins where user_id = auth.uid();
  if v is null or app.session_state() <> 'ok' then return jsonb_build_object('permissions', '[]'::jsonb, 'alerts', 0); end if;
  return jsonb_build_object('permissions', to_jsonb(v), 'mfa', app.has_mfa(auth.uid()), 'alerts', case when 'security.read' = any (v) then
      (select count(*) from public.security_incidents where status in ('open', 'contained'))
      + (select count(*) from public.data_requests where status = 'submitted')
      + case when not exists (select 1 from public.backup_runs where kind = 'backup' and status = 'success' and finished_at > now() - interval '2 days') then 1 else 0 end else 0 end);
end;
$$;

create or replace function public.admin_security_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_cron jsonb := '[]'::jsonb;
begin
  perform app.platform_assert('security.read');
  begin
    execute $q$select coalesce(jsonb_agg(jsonb_build_object('job', jobname, 'failures', n, 'last', last)), '[]'::jsonb) from (
      select j.jobname, count(*) n, max(d.start_time) last from cron.job_run_details d join cron.job j on j.jobid = d.jobid
      where d.status = 'failed' and d.start_time > now() - interval '7 days' group by j.jobname) x$q$ into v_cron;
  exception when others then v_cron := jsonb_build_array(jsonb_build_object('job', 'planificateur indisponible', 'failures', 1, 'last', now()));
  end;
  return jsonb_build_object(
    'events', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'severity', e.severity, 'user', app.notif_member_name(e.user_id),
        'company', (select name from public.companies where id = e.company_id), 'ip', app.mask_ip(e.ip), 'created_at', e.created_at) order by e.id desc), '[]'::jsonb)
      from (select * from public.security_events order by id desc limit 100) e),
    'suspicious_24h', (select count(*) from public.security_events where severity <> 'info' and created_at > now() - interval '1 day'),
    'failed_logins_24h', (select count(*) from public.security_events where kind = 'login.failed' and created_at > now() - interval '1 day'),
    'blocked_accounts', (select coalesce(jsonb_agg(jsonb_build_object('user_id', u.id, 'name', app.notif_member_name(u.id))), '[]'::jsonb) from auth.users u where u.banned_until > now()),
    'sessions', (select coalesce(jsonb_agg(jsonb_build_object('user_id', s.user_id, 'name', app.notif_member_name(s.user_id), 'agent', left(s.user_agent, 60),
        'ip', app.mask_ip(host(s.ip)), 'last_used', coalesce(s.refreshed_at, s.updated_at, s.created_at), 'mfa', s.aal::text = 'aal2') order by coalesce(s.refreshed_at, s.updated_at, s.created_at) desc), '[]'::jsonb)
      from (select * from auth.sessions order by coalesce(refreshed_at, updated_at, created_at) desc limit 100) s),
    'sync_errors', (select coalesce(jsonb_agg(jsonb_build_object('company', name, 'type', op_type, 'status', status, 'count', n, 'last', last) order by last desc), '[]'::jsonb) from (
        select c.name, o.op_type, o.status::text status, count(*) n, max(o.received_at) last from public.sync_operations o join public.companies c on c.id = o.company_id
        where o.status in ('rejected', 'conflict') and o.received_at > now() - interval '30 days' group by 1, 2, 3 order by 5 desc limit 50) x),
    'backups', (select coalesce(jsonb_agg(to_jsonb(b) order by b.id desc), '[]'::jsonb) from (select * from public.backup_runs order by id desc limit 30) b),
    'last_backup', (select max(finished_at) from public.backup_runs where kind = 'backup' and status = 'success'),
    'last_restore_test', (select max(finished_at) from public.backup_runs where kind = 'restore_test' and status = 'success'),
    'technical_alerts', v_cron,
    'incidents', (select coalesce(jsonb_agg(to_jsonb(i) || jsonb_build_object('notes', (select coalesce(jsonb_agg(jsonb_build_object('body', n.body, 'author', app.notif_member_name(n.author_id),
        'created_at', n.created_at) order by n.id), '[]'::jsonb) from public.security_incident_notes n where n.incident_id = i.id)) order by i.created_at desc), '[]'::jsonb) from public.security_incidents i),
    'requests', (select coalesce(jsonb_agg(to_jsonb(q) || jsonb_build_object('company', c.name) order by q.created_at desc), '[]'::jsonb)
      from public.data_requests q join public.companies c on c.id = q.company_id),
    'support', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'company_id', x.company_id, 'company', c.name, 'reason', x.reason, 'expires_at', x.expires_at, 'created_at', x.created_at,
        'status', case when x.status = 'approved' and x.expires_at < now() then 'ended' else x.status end) order by x.created_at desc), '[]'::jsonb)
      from public.support_access x join public.companies c on c.id = x.company_id));
end;
$$;

create or replace function public.admin_incident_save(p_id uuid, p_data jsonb, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_id;
  v_status text := coalesce(p_data ->> 'status', 'open');
begin
  perform app.platform_assert('security.manage');
  if v_status in ('resolved', 'closed') and coalesce(btrim(p_data ->> 'measures'), '') = '' then
    raise exception 'Décrivez les mesures prises avant de déclarer le service rétabli.' using errcode = '22023';
  end if;
  if v_status = 'closed' and coalesce(btrim(p_data ->> 'root_cause'), '') = '' then
    raise exception 'Indiquez la cause de l''incident avant de le clore.' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.security_incidents (number, title, description, severity, status, affected, measures, root_cause, people_notified, detected_at, resolved_at, created_by)
    values (app.billing_number('INC'), btrim(p_data ->> 'title'), btrim(p_data ->> 'description'), p_data ->> 'severity', v_status, nullif(btrim(p_data ->> 'affected'), ''),
      nullif(btrim(p_data ->> 'measures'), ''), nullif(btrim(p_data ->> 'root_cause'), ''), coalesce((p_data ->> 'people_notified')::boolean, false),
      coalesce(nullif(p_data ->> 'detected_at', '')::timestamptz, now()), case when v_status in ('resolved', 'closed') then now() end, auth.uid())
    returning id into v_id;
  else
    update public.security_incidents set title = btrim(p_data ->> 'title'), description = btrim(p_data ->> 'description'), severity = p_data ->> 'severity', status = v_status,
      affected = nullif(btrim(p_data ->> 'affected'), ''), measures = nullif(btrim(p_data ->> 'measures'), ''), root_cause = nullif(btrim(p_data ->> 'root_cause'), ''),
      people_notified = coalesce((p_data ->> 'people_notified')::boolean, false), updated_at = now(),
      resolved_at = case when v_status in ('resolved', 'closed') then coalesce(resolved_at, now()) end where id = v_id;
    if not found then raise exception 'Incident introuvable.' using errcode = 'P0002'; end if;
  end if;
  if nullif(btrim(p_note), '') is not null then insert into public.security_incident_notes (incident_id, body, author_id) values (v_id, btrim(p_note), auth.uid()); end if;
  perform app.billing_log('incident.save', 'incident', v_id::text, null, jsonb_build_object('status', v_status, 'severity', p_data ->> 'severity'));
  return v_id;
end;
$$;

create or replace function public.admin_session_close(p_user uuid, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  perform app.platform_assert('security.manage');
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Le motif est obligatoire.' using errcode = '22023'; end if;
  n := app.close_sessions(p_user, null, case when p_user = auth.uid() then (app.jwt_claims() ->> 'session_id')::uuid end);
  perform app.security_event('sessions.closed', 'warning', p_user, null, jsonb_build_object('count', n, 'by', 'platform', 'reason', left(btrim(p_reason), 200)));
  perform app.billing_log('sessions.close', 'user', p_user::text, null, jsonb_build_object('reason', btrim(p_reason), 'count', n));
  return n || ' session(s) fermée(s).';
end;
$$;

create or replace function public.admin_data_request_update(p_id uuid, p_status text, p_answer text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  q public.data_requests;
begin
  perform app.platform_assert('security.manage');
  select * into q from public.data_requests where id = p_id for update;
  if q.id is null or q.status not in ('submitted', 'in_review') then raise exception 'Demande introuvable ou déjà traitée.' using errcode = 'P0002'; end if;
  if p_status not in ('in_review', 'done', 'refused') then raise exception 'Statut invalide.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_answer, ''))) < 5 then raise exception 'Écrivez une réponse au client.' using errcode = '22023'; end if;
  update public.data_requests set status = p_status, answer = btrim(p_answer), handled_by = auth.uid(), updated_at = now() where id = p_id;
  -- Fermeture : espace en consultation seule. Une suppression n'est JAMAIS exécutée ici : elle demande une vérification
  -- des obligations légales et une opération manuelle documentée.
  if q.type = 'closure' and p_status = 'done' then
    perform set_config('app.audit_reason', 'Fermeture demandée par le propriétaire (' || q.number || ')', true);
    update public.companies set status = 'closed' where id = q.company_id;
  end if;
  perform app.billing_log('data_request.' || p_status, 'data_request', q.number, q.company_id, jsonb_build_object('type', q.type));
  perform app.notify(q.company_id, 'security.request', 'admin', 'important', 'Réponse à votre demande ' || q.number, btrim(p_answer), 'security', null,
    app.notif_recipients(q.company_id, array['subscription.manage']), 'security.request:' || q.id || ':' || p_status);
  return 'Demande mise à jour. Le client est prévenu.';
end;
$$;

create or replace function public.admin_support_request(p_company uuid, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform app.platform_assert('security.manage');
  insert into public.support_access (company_id, requested_by, reason) values (p_company, auth.uid(), btrim(p_reason)) returning id into v_id;
  perform app.billing_log('support.request', 'support', v_id::text, p_company, jsonb_build_object('reason', btrim(p_reason)));
  perform app.notify(p_company, 'security.support', 'security', 'critical', 'KING TECH SOLUTIONS demande un accès de support', 'Motif : ' || btrim(p_reason)
    || '. Rien n''est visible sans votre accord. Répondez dans Gestion → Sécurité.', 'security', null, app.notif_recipients(p_company, array['subscription.manage']), 'security.support:' || v_id);
  return 'Demande envoyée au propriétaire. Aucun accès sans son accord.';
exception when unique_violation then
  raise exception 'Une demande est déjà en attente pour ce client.' using errcode = '23505';
end;
$$;

-- Diagnostic technique d'un client, seulement pendant un accès accordé : erreurs de synchronisation et volumes, sans montants.
create or replace function public.admin_support_diagnostics(p_company uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t text;
  n bigint;
  v jsonb := '{}'::jsonb;
begin
  perform app.platform_assert('security.manage');
  if not exists (select 1 from public.support_access where company_id = p_company and status = 'approved' and expires_at > now()) then
    raise exception 'Le propriétaire n''a pas accordé d''accès de support (ou il a expiré).' using errcode = '42501';
  end if;
  foreach t in array array['purchases', 'suppliers', 'drying_lots', 'sales', 'stock_movements', 'finance_entries'] loop
    execute format('select count(*) from public.%I where company_id = $1', t) into n using p_company;
    v := v || jsonb_build_object(t, n);
  end loop;
  perform app.billing_log('support.diagnostics', 'support', p_company::text, p_company, '{}'::jsonb);
  perform app.security_event('support.used', 'warning', auth.uid(), p_company);
  return jsonb_build_object('counts', v, 'sync_errors', (select coalesce(jsonb_agg(jsonb_build_object('type', o.op_type, 'status', o.status, 'message', o.message, 'at', o.received_at) order by o.received_at desc), '[]'::jsonb)
    from (select * from public.sync_operations where company_id = p_company and status in ('rejected', 'conflict') order by received_at desc limit 50) o));
end;
$$;

-- ---------------------------------------------------------------------
-- 10. Droits d'exécution : uniquement le nécessaire
-- ---------------------------------------------------------------------
do $grants$
declare
  f record;
begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('device_register', 'record_logout', 'company_devices', 'device_revoke', 'device_restore', 'sessions_close', 'member_mfa_reset',
             'mfa_changed', 'company_security', 'company_security_save', 'company_export_start', 'company_export_table', 'data_request_create', 'data_request_cancel', 'legal_accept',
             'legal_status', 'support_access_decide', 'platform_me', 'admin_security_overview', 'admin_incident_save', 'admin_session_close', 'admin_data_request_update',
             'admin_support_request', 'admin_support_diagnostics', 'login_failed') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  -- Seule fonction ouverte aux visiteurs : signaler un échec de connexion (aucune réponse, débit limité).
  grant execute on function public.login_failed(text) to anon;

  -- Fonctions internes : un utilisateur n'exécute directement que celles utilisées par les règles RLS.
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'app' and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
             and not exists (select 1 from pg_policies pol where coalesce(pol.qual, '') || ' ' || coalesce(pol.with_check, '') like '%app.' || p.proname || '(%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end;
$grants$;
