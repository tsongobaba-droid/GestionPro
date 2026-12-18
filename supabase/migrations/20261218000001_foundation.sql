-- =====================================================================
-- CACAO PROFIT — Migration 1 : fondations (plateforme, entreprises,
-- utilisateurs, rôles, permissions, appareils, audit, devises, synchro)
-- Les tables métier (achats, séchage, stocks…) arrivent avec leurs prompts.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- Schéma privé pour les fonctions internes (non exposé par l'API).
create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------
create type public.company_type as enum ('individuel', 'professionnel', 'entreprise');
create type public.record_status as enum ('active', 'suspended', 'archived');
create type public.member_status as enum ('active', 'suspended', 'revoked');
-- Codes ISO 4217 ; « CDF » est affiché « FC » dans l'application.
create type public.currency_code as enum ('CDF', 'USD');
create type public.sync_status as enum ('applied', 'rejected', 'conflict');

-- ---------------------------------------------------------------------
-- Fonctions utilitaires
-- ---------------------------------------------------------------------
create or replace function app.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Interdit de déplacer une ligne vers une autre entreprise (Prompt 2 §6).
create or replace function app.prevent_company_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.company_id is distinct from old.company_id then
    raise exception 'Le rattachement à une entreprise ne peut pas être modifié.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- A. Plateforme et entreprises
-- ---------------------------------------------------------------------
create table public.companies (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (char_length(btrim(name)) between 2 and 120),
  type             public.company_type not null,
  default_currency public.currency_code not null default 'USD',
  country          text not null default 'CD' check (char_length(country) = 2),
  phone            text,
  email            text,
  address          text,
  status           public.record_status not null default 'active',
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz
);
comment on table public.companies is
  'Entreprise cliente (tenant). Un acheteur individuel est une entreprise de type « individuel ».';

create table public.company_settings (
  company_id               uuid primary key references public.companies (id) on delete cascade,
  default_target_moisture  numeric(5,2) not null default 8.00
                             check (default_target_moisture >= 0 and default_target_moisture < 100),
  -- Politique en cas de dépassement du prix maximal d'achat (cahier, Partie IV).
  max_price_policy         text not null default 'approval'
                             check (max_price_policy in ('block', 'approval', 'warn')),
  locale                   text not null default 'fr' check (locale in ('fr', 'sw', 'en')),
  updated_at               timestamptz not null default now(),
  updated_by               uuid references auth.users (id) on delete set null
);

-- ---------------------------------------------------------------------
-- B. Utilisateurs et sécurité
-- ---------------------------------------------------------------------
create table public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  full_name  text check (full_name is null or char_length(full_name) <= 120),
  phone      text,
  locale     text not null default 'fr' check (locale in ('fr', 'sw', 'en')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Catalogue global des permissions (lecture seule pour les clients).
create table public.permissions (
  code        text primary key check (code ~ '^[a-z_]+\.[a-z_]+$'),
  module      text not null,
  description text not null
);

-- Rôles : company_id NULL = modèle système copié dans chaque nouvelle entreprise.
create table public.roles (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid references public.companies (id) on delete cascade,
  code        text not null check (code ~ '^[a-z_]+$'),
  name        text not null,
  description text,
  is_system   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique nulls not distinct (company_id, code)
);

create table public.role_permissions (
  role_id         uuid not null references public.roles (id) on delete cascade,
  permission_code text not null references public.permissions (code) on delete cascade,
  primary key (role_id, permission_code)
);

-- Appartenance utilisateur ↔ entreprise ↔ rôle (table « company_users » du Prompt 2).
create table public.company_users (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role_id    uuid not null references public.roles (id),
  status     public.member_status not null default 'active',
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, user_id)
);
create index company_users_user_idx on public.company_users (user_id) where status = 'active';

-- Appareils connus (remplace « user_sessions » : Supabase Auth gère les jetons ;
-- cette table permet le suivi et la révocation d'un téléphone perdu).
create table public.user_devices (
  id           uuid primary key, -- généré par l'application (UUID v7)
  user_id      uuid not null references auth.users (id) on delete cascade,
  company_id   uuid not null references public.companies (id) on delete cascade,
  label        text,
  platform     text check (platform in ('android', 'ios', 'web')),
  app_version  text,
  last_seen_at timestamptz not null default now(),
  revoked_at   timestamptz,
  revoked_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now()
);
create index user_devices_user_idx on public.user_devices (user_id);

-- Journal d'audit (écrit uniquement par les déclencheurs serveur).
create table public.audit_logs (
  id             bigint generated always as identity primary key,
  company_id     uuid references public.companies (id) on delete cascade,
  table_name     text not null,
  record_id      text not null,
  action         text not null check (action in ('insert', 'update', 'delete')),
  old_data       jsonb,
  new_data       jsonb,
  changed_fields text[],
  actor_id       uuid,
  device_id      text,
  reason         text,
  created_at     timestamptz not null default now()
);
create index audit_logs_company_idx on public.audit_logs (company_id, created_at desc);
create index audit_logs_record_idx on public.audit_logs (table_name, record_id);

-- ---------------------------------------------------------------------
-- J. Finances : taux de change (immuables — une correction = annulation + nouveau taux)
-- ---------------------------------------------------------------------
create table public.exchange_rates (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies (id) on delete cascade,
  from_currency public.currency_code not null,
  to_currency   public.currency_code not null,
  -- Nombre d'unités de « to » pour 1 unité de « from » (ex. 1 USD = 2850 CDF).
  rate          numeric(20,8) not null check (rate > 0),
  rate_date     date not null,
  source        text not null default 'manuel',
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  cancelled_at  timestamptz,
  cancelled_by  uuid references auth.users (id) on delete set null,
  cancel_reason text,
  check (from_currency <> to_currency),
  check ((cancelled_at is null) = (cancel_reason is null))
);
create index exchange_rates_lookup_idx
  on public.exchange_rates (company_id, from_currency, to_currency, rate_date desc)
  where cancelled_at is null;

-- ---------------------------------------------------------------------
-- Synchronisation hors connexion : registre d'idempotence
-- ---------------------------------------------------------------------
create table public.sync_operations (
  id                uuid primary key, -- identifiant généré hors ligne par le téléphone
  company_id        uuid not null references public.companies (id) on delete cascade,
  user_id           uuid not null references auth.users (id) on delete cascade,
  device_id         text,
  op_type           text not null,
  payload           jsonb not null default '{}'::jsonb,
  depends_on        uuid[] not null default '{}',
  client_created_at timestamptz not null,
  received_at       timestamptz not null default now(),
  status            public.sync_status not null,
  message           text
);
create index sync_operations_company_idx on public.sync_operations (company_id, received_at desc);
create index sync_operations_user_idx on public.sync_operations (user_id, received_at desc);

-- ---------------------------------------------------------------------
-- Déclencheurs génériques
-- ---------------------------------------------------------------------
create trigger companies_updated_at before update on public.companies
  for each row execute function app.set_updated_at();
create trigger company_settings_updated_at before update on public.company_settings
  for each row execute function app.set_updated_at();
create trigger profiles_updated_at before update on public.profiles
  for each row execute function app.set_updated_at();
create trigger roles_updated_at before update on public.roles
  for each row execute function app.set_updated_at();
create trigger company_users_updated_at before update on public.company_users
  for each row execute function app.set_updated_at();

create trigger roles_company_lock before update on public.roles
  for each row execute function app.prevent_company_change();
create trigger company_users_company_lock before update on public.company_users
  for each row execute function app.prevent_company_change();
create trigger user_devices_company_lock before update on public.user_devices
  for each row execute function app.prevent_company_change();
create trigger exchange_rates_company_lock before update on public.exchange_rates
  for each row execute function app.prevent_company_change();
create trigger company_settings_company_lock before update on public.company_settings
  for each row execute function app.prevent_company_change();

-- Profil créé automatiquement à l'inscription.
create or replace function app.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name, phone)
  values (
    new.id,
    nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'phone'), '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function app.handle_new_user();
