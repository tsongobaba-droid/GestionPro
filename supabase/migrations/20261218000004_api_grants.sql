-- =====================================================================
-- CACAO PROFIT — Migration 4 : droits explicites des rôles d'API.
-- Ce projet Supabase n'accorde AUCUN droit par défaut sur les nouvelles
-- tables. Chaque table reçoit donc ses droits explicitement, au plus juste ;
-- les politiques RLS restent le filtre ligne par ligne.
-- RÈGLE pour les migrations futures : toute nouvelle table doit déclarer
-- ses GRANT (authenticated + service_role), jamais pour anon.
-- =====================================================================

grant usage on schema public to authenticated, service_role;

-- service_role (fonctions serveur de confiance uniquement — jamais dans l'application).
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Lecture (filtrée par RLS)
grant select on
  public.companies, public.company_settings, public.profiles, public.permissions,
  public.roles, public.role_permissions, public.company_users, public.user_devices,
  public.audit_logs, public.exchange_rates, public.sync_operations
to authenticated;

-- Écritures autorisées (filtrées par RLS). Aucune suppression sauf rôles personnalisés.
grant update (name, phone, email, address, default_currency) on public.companies to authenticated;
grant update (default_target_moisture, max_price_policy, locale, updated_by) on public.company_settings to authenticated;
grant update (full_name, phone, locale) on public.profiles to authenticated;
grant insert, update, delete on public.roles to authenticated;
grant insert, delete on public.role_permissions to authenticated;
grant insert, update on public.company_users to authenticated;
grant insert, update (label, platform, app_version, last_seen_at, revoked_at, revoked_by) on public.user_devices to authenticated;
grant insert on public.exchange_rates to authenticated;
