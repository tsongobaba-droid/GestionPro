-- =====================================================================
-- CACAO PROFIT — Prompt 17 : droits identiques sur toute base neuve, et comparaison des fournisseurs plus rapide.
-- Une base neuve peut accorder par défaut tous les droits sur chaque table ; la base en ligne ne le fait pas.
-- Après une restauration, des colonnes réservées (soldes de caisse, abonnements) auraient été lisibles.
-- Les droits sont donc fixés ici. Sur la base en ligne, cette migration ne change rien.
-- =====================================================================
do $rights$
declare
  -- Tables jamais lues directement : uniquement par des fonctions, ou colonne par colonne.
  closed text[] := array['app_errors', 'backup_runs', 'billing_admin_log', 'billing_counters', 'billing_invoices', 'billing_payment_methods', 'billing_payments',
    'billing_promotions', 'billing_settings', 'billing_subscriptions', 'cash_accounts', 'company_counters', 'company_security_settings', 'company_subscriptions',
    'data_requests', 'legal_acceptances', 'plan_price_history', 'plan_prices', 'platform_admins', 'security_events', 'security_incident_notes', 'security_incidents',
    'support_access'];
  r record;
  columns text[];
  g text;
begin
  -- Les droits accordés colonne par colonne sont relevés, car un retrait sur la table les efface.
  select array_agg(format('grant %s (%I) on public.%I to authenticated', a.privilege_type, at.attname, c.relname)) into columns
  from pg_attribute at join pg_class c on c.oid = at.attrelid
  cross join lateral aclexplode(at.attacl) a
  where c.relnamespace = 'public'::regnamespace and a.grantee = 'authenticated'::regrole;

  for r in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p') loop
    execute format('revoke all on public.%I from anon', r.relname);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', r.relname);
    if r.relname = any (closed) then execute format('revoke select on public.%I from authenticated', r.relname); end if;
  end loop;
  grant insert on public.exchange_rates to authenticated;
  foreach g in array columns loop execute g; end loop;

  -- Visiteur non connecté : une seule fonction, le signalement d'un échec de connexion.
  for r in select p.oid::regprocedure::text as name, p.proname from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
             and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
    execute format('revoke execute on function %s from public, anon', r.name);
    -- Fonctions du serveur : jamais appelables depuis un téléphone.
    if r.proname ~ '^svc_' or r.proname in ('billing_provider_event', 'notification_dispatch_claim', 'notification_dispatch_report') then
      execute format('revoke execute on function %s from authenticated', r.name);
    end if;
  end loop;
  grant execute on function public.login_failed(text) to anon;
end;
$rights$;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;

-- Les statistiques d'un fournisseur étaient recalculées à chaque utilisation dans la requête (une dizaine de fois).
do $speed$
declare
  src text := pg_get_functiondef('public.intelligence_suppliers(uuid, date, date, public.currency_code)'::regprocedure);
  n int := length(src);
begin
  src := replace(replace(src, 'with s as (', 'with s as materialized ('), '  c as (', '  c as materialized (');
  if length(src) <> n + 26 then raise exception 'Fonction inattendue'; end if;
  execute src;
end;
$speed$;

-- Écran Stock, alerte « cacao ancien » : le niveau du dépôt était relu pour chaque achat (temps multiplié par quatre
-- quand le volume double). « offset 0 » oblige la base à regrouper par dépôt avant de le lire.
do $speed$
declare
  src text := pg_get_functiondef('public.stock_overview(uuid)'::regprocedure);
  n int := length(src);
begin
  src := replace(src, 'group by m.depot_id) x', 'group by m.depot_id offset 0) x');
  if length(src) <> n + 9 then raise exception 'Fonction inattendue'; end if;
  execute src;
end;
$speed$;
