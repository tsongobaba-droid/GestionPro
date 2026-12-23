-- =====================================================================
-- CACAO PROFIT — Migration 18 (Prompt 10) : tableau de bord général, analyses,
-- indicateurs (KPI), comparaison de périodes, alertes analytiques, contrôles de
-- cohérence et rapports de gestion.
--
-- Principes :
--  * AUCUNE nouvelle saisie : tout est lu dans les modules existants (achats, séchage,
--    stocks, ventes, finance, personnel).
--  * Aucune valeur inventée : une donnée manquante est renvoyée null avec un statut
--    (confirmé, estimé, provisoire, incomplet, non disponible) et une explication.
--  * Moyennes pondérées par les quantités (prix = montant ÷ kg ; rendement = Σ sec ÷ Σ humide).
--  * Jamais d'addition FC + USD : montants par devise, ou convertis au taux enregistré (signalé).
--  * Chaque partie respecte les permissions ; un dirigeant ne voit que son entreprise.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Permissions
-- ---------------------------------------------------------------------
insert into public.permissions (code, module, description, read_only, sort) values
  ('reports.dashboard',  'rapports', 'Consulter le tableau de bord général et les analyses', true, 93),
  ('analytics.settings', 'rapports', 'Régler les indicateurs, objectifs et seuils d’alerte', false, 94)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_code)
select r.id, x.code
from public.roles r
join (values
  ('administrateur', 'reports.dashboard'), ('administrateur', 'analytics.settings'),
  ('gestionnaire', 'reports.dashboard'), ('responsable_financier', 'reports.dashboard'), ('observateur', 'reports.dashboard')
) as x(role_code, code) on x.role_code = r.code
where r.is_system
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 2. Seuils d'alerte et objectifs des indicateurs (configurables par entreprise)
-- ---------------------------------------------------------------------
create table public.analytics_settings (
  company_id             uuid primary key references public.companies (id) on delete cascade,
  max_purchase_price_usd numeric(14,4) check (max_purchase_price_usd is null or max_purchase_price_usd > 0),
  max_purchase_price_cdf numeric(14,2) check (max_purchase_price_cdf is null or max_purchase_price_cdf > 0),
  max_cost_per_kg_usd    numeric(14,4) check (max_cost_per_kg_usd is null or max_cost_per_kg_usd > 0),
  max_cost_per_kg_cdf    numeric(14,2) check (max_cost_per_kg_cdf is null or max_cost_per_kg_cdf > 0),
  min_yield_pct          numeric(5,2) check (min_yield_pct is null or min_yield_pct between 0 and 100),
  yield_drop_points      numeric(5,2) not null default 5 check (yield_drop_points between 0 and 100),
  loss_increase_pct      numeric(6,2) not null default 30 check (loss_increase_pct >= 0),
  min_margin_pct         numeric(6,2) not null default 5 check (min_margin_pct between -100 and 100),
  receivable_days        int not null default 60 check (receivable_days between 1 and 3650),
  debt_due_days          int not null default 7 check (debt_due_days between 0 and 365),
  performance_drop_pct   numeric(6,2) not null default 30 check (performance_drop_pct between 0 and 100),
  updated_by             uuid references auth.users (id) on delete set null,
  updated_at             timestamptz not null default now()
);

create table public.kpi_targets (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  code        text not null check (code in ('avg_purchase_price', 'avg_sale_price', 'drying_yield', 'drying_loss_rate', 'cost_per_dry_kg',
                'margin_per_kg', 'stock_rotation', 'customer_payment_days', 'supplier_payment_days', 'overdue_receivables_pct',
                'advances_settled_pct', 'buyer_objectives_pct')),
  currency    public.currency_code,
  target      numeric(18,4),
  alert_min   numeric(18,4),
  alert_max   numeric(18,4),
  updated_by  uuid references auth.users (id) on delete set null,
  updated_at  timestamptz not null default now(),
  check (target is not null or alert_min is not null or alert_max is not null),
  check (alert_min is null or alert_max is null or alert_min <= alert_max)
);
alter table public.kpi_targets add constraint kpi_targets_key unique nulls not distinct (company_id, code, currency);

alter table public.analytics_settings enable row level security;
alter table public.kpi_targets enable row level security;
create policy analytics_settings_read on public.analytics_settings for select to authenticated using (app.is_member(company_id));
create policy kpi_targets_read on public.kpi_targets for select to authenticated using (app.is_member(company_id));
grant select on public.analytics_settings, public.kpi_targets to authenticated;
grant all on public.analytics_settings, public.kpi_targets to service_role;
create trigger analytics_settings_audit after insert or update on public.analytics_settings for each row execute function app.audit_row();
create trigger kpi_targets_audit after insert or update or delete on public.kpi_targets for each row execute function app.audit_row();
create trigger kpi_targets_company_lock before update on public.kpi_targets for each row execute function app.prevent_company_change();

-- ---------------------------------------------------------------------
-- 3. Index des colonnes utilisées par les filtres (historique de plusieurs années)
-- ---------------------------------------------------------------------
create index if not exists purchases_analytics_idx on public.purchases (company_id, purchased_at) where status = 'validated';
create index if not exists purchases_zone_date_idx on public.purchases (company_id, zone_id, purchased_at);
create index if not exists purchases_buyer_date_idx on public.purchases (company_id, buyer_id, purchased_at);
create index if not exists purchases_supplier_date_idx on public.purchases (company_id, supplier_id, purchased_at);
create index if not exists purchases_depot_date_idx on public.purchases (company_id, depot_id, purchased_at);
create index if not exists sales_analytics_idx on public.sales (company_id, sold_at) where status = 'validated';
create index if not exists sales_customer_date_idx on public.sales (company_id, customer_id, sold_at);
create index if not exists drying_lots_finished_idx on public.drying_lots (company_id, finished_at);
create index if not exists drying_lots_created_idx on public.drying_lots (company_id, created_at);
create index if not exists stock_movements_date_idx on public.stock_movements (company_id, moved_at);
create index if not exists finance_entries_date_idx on public.finance_entries (company_id, entry_date);
create index if not exists sale_payments_date_idx on public.sale_payments (company_id, paid_at);
create index if not exists purchase_payments_date_idx on public.purchase_payments (company_id, paid_at);

-- ---------------------------------------------------------------------
-- 4. Aides : droits par partie, devise de référence, filtres, comparaison
-- ---------------------------------------------------------------------
create or replace function app.analytics_can(p_company uuid, p_section text)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.is_member(p_company) and case p_section
    when 'purchases' then app.has_permission(p_company, 'reports.dashboard') or app.has_permission(p_company, 'reports.operational') or app.has_permission(p_company, 'purchases.read')
    when 'drying' then app.has_permission(p_company, 'reports.dashboard') or app.has_permission(p_company, 'reports.operational')
                       or app.has_permission(p_company, 'drying.read') or app.has_permission(p_company, 'drying.manage')
    when 'stock' then app.has_permission(p_company, 'reports.dashboard') or app.has_permission(p_company, 'reports.operational') or app.has_stock_access(p_company)
    when 'sales' then app.has_permission(p_company, 'reports.dashboard') or app.has_permission(p_company, 'reports.operational') or app.has_sales_access(p_company)
    when 'finance' then app.has_permission(p_company, 'reports.financial') or app.has_finance_access(p_company)
    when 'profit' then app.has_permission(p_company, 'reports.financial') or app.has_permission(p_company, 'finance.read')
    when 'buyers' then app.has_permission(p_company, 'reports.dashboard') or app.staff_scope_all(p_company)
    else false end;
$$;

-- Le tableau de bord donne aussi accès au classement des acheteurs (lecture seule).
create or replace function app.staff_scope_all(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission(p_company, 'staff.read') or app.has_permission(p_company, 'staff.performance')
      or app.has_permission(p_company, 'budgets.read') or app.has_permission(p_company, 'reports.dashboard');
$$;

create or replace function app.restricted(p_section text)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('restricted', true, 'status', 'unavailable',
    'note', 'Vous n’avez pas l’autorisation de consulter cette partie (' || p_section || ').');
$$;

create or replace function app.analytics_currency(p_company uuid, p_filters jsonb)
returns public.currency_code language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(p_filters ->> 'currency', '')::public.currency_code,
                  (select default_currency from public.companies where id = p_company), 'USD');
$$;

-- Évolution entre deux valeurs, sans pourcentage trompeur (même règle que compareValues du cœur).
create or replace function app.pct_change(p_current numeric, p_previous numeric)
returns jsonb language sql immutable set search_path = '' as $$
  select case
    when p_current is null or p_previous is null then jsonb_build_object('current', p_current::text, 'previous', p_previous::text, 'diff', null, 'pct', null,
      'note', 'Donnée non disponible pour une des périodes.')
    when p_previous = 0 then jsonb_build_object('current', round(p_current, 2)::text, 'previous', '0.00', 'diff', round(p_current, 2)::text,
      'pct', case when p_current = 0 then '0.00' end,
      'note', case when p_current = 0 then 'Aucune activité sur les deux périodes.' else 'Pas d’activité sur la période de comparaison : pourcentage non calculable.' end)
    else jsonb_build_object('current', round(p_current, 2)::text, 'previous', round(p_previous, 2)::text, 'diff', round(p_current - p_previous, 2)::text,
      'pct', round((p_current - p_previous) * 100 / abs(p_previous), 2)::text, 'note', null) end;
$$;

-- Achats retenus par les filtres (validés).
create or replace function app.an_purchase_rows(p_company uuid, p_from date, p_to date, f jsonb)
returns setof public.purchases language sql stable security definer set search_path = '' as $$
  select p.* from public.purchases p
  where p.company_id = p_company and p.status = 'validated' and p.purchased_at::date between p_from and p_to
    and (nullif(f ->> 'depot_id', '') is null or p.depot_id = (f ->> 'depot_id')::uuid)
    and (nullif(f ->> 'zone_id', '') is null or p.zone_id = (f ->> 'zone_id')::uuid)
    and (nullif(f ->> 'buyer_id', '') is null or p.buyer_id = (f ->> 'buyer_id')::uuid)
    and (nullif(f ->> 'supplier_id', '') is null or p.supplier_id = (f ->> 'supplier_id')::uuid)
    and (nullif(f ->> 'quality', '') is null or p.quality::text = f ->> 'quality')
    and (nullif(f ->> 'currency', '') is null or p.currency::text = f ->> 'currency')
    and (nullif(f ->> 'lot_id', '') is null or exists (select 1 from public.lot_purchases a where a.purchase_id = p.id and a.lot_id = (f ->> 'lot_id')::uuid and a.status = 'active'));
$$;

create or replace function app.an_sale_rows(p_company uuid, p_from date, p_to date, f jsonb)
returns setof public.sales language sql stable security definer set search_path = '' as $$
  select s.* from public.sales s
  where s.company_id = p_company and s.status = 'validated' and s.sold_at::date between p_from and p_to
    and (nullif(f ->> 'depot_id', '') is null or s.depot_id = (f ->> 'depot_id')::uuid)
    and (nullif(f ->> 'customer_id', '') is null or s.customer_id = (f ->> 'customer_id')::uuid)
    and (nullif(f ->> 'quality', '') is null or s.quality::text = f ->> 'quality')
    and (nullif(f ->> 'currency', '') is null or s.currency::text = f ->> 'currency')
    and (nullif(f ->> 'lot_id', '') is null or exists (select 1 from public.sale_lots sl where sl.sale_id = s.id and sl.lot_id = (f ->> 'lot_id')::uuid))
    and (nullif(f ->> 'zone_id', '') is null or exists (select 1 from public.sale_lots sl join public.drying_lots l on l.id = sl.lot_id
                                                         where sl.sale_id = s.id and l.zone_id = (f ->> 'zone_id')::uuid));
$$;

create or replace function app.an_lot_rows(p_company uuid, f jsonb)
returns setof public.drying_lots language sql stable security definer set search_path = '' as $$
  select l.* from public.drying_lots l
  where l.company_id = p_company and l.status <> 'cancelled'
    and (nullif(f ->> 'depot_id', '') is null or l.depot_id = (f ->> 'depot_id')::uuid)
    and (nullif(f ->> 'zone_id', '') is null or l.zone_id = (f ->> 'zone_id')::uuid)
    and (nullif(f ->> 'quality', '') is null or l.quality::text = f ->> 'quality')
    and (nullif(f ->> 'lot_id', '') is null or l.id = (f ->> 'lot_id')::uuid)
    and (nullif(f ->> 'supplier_id', '') is null or exists (select 1 from public.lot_purchases a join public.purchases p on p.id = a.purchase_id
                                                             where a.lot_id = l.id and a.status = 'active' and p.supplier_id = (f ->> 'supplier_id')::uuid));
$$;

-- Coût complet d'un lot converti dans une devise (achats affectés + frais du lot) ; null si un taux manque.
create or replace function app.lot_total_cost(p_lot uuid, p_currency public.currency_code, p_at date)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare
  v_total numeric := 0;
  v_conv numeric;
  v_company uuid;
  r record;
begin
  select company_id into v_company from public.drying_lots where id = p_lot;
  for r in
    select p.currency, sum(round(a.quantity_kg * p.unit_price, 2)) as amount
    from public.lot_purchases a join public.purchases p on p.id = a.purchase_id where a.lot_id = p_lot and a.status = 'active' group by p.currency
    union all
    select c.currency, sum(c.amount) from public.lot_costs c where c.lot_id = p_lot and c.status = 'active' group by c.currency
  loop
    v_conv := app.convert_amount(v_company, r.amount, r.currency, p_currency, p_at);
    if v_conv is null then return null; end if;
    v_total := v_total + v_conv;
  end loop;
  return v_total;
end;
$$;

-- Tranche de temps adaptée à la longueur de la période (jour, semaine, mois).
create or replace function app.an_bucket(p_from date, p_to date)
returns text language sql immutable set search_path = '' as $$
  select case when p_to - p_from <= 31 then 'day' when p_to - p_from <= 150 then 'week' else 'month' end;
$$;

-- ---------------------------------------------------------------------
-- 5. Analyse des achats
-- ---------------------------------------------------------------------
create or replace function app.an_purchases(p_company uuid, p_from date, p_to date, f jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_bucket text := coalesce(nullif(f ->> 'bucket', ''), app.an_bucket(p_from, p_to));
  v jsonb;
begin
  if not app.analytics_can(p_company, 'purchases') then return app.restricted('achats'); end if;
  with p as (select * from app.an_purchase_rows(p_company, p_from, p_to, f))
  select jsonb_build_object(
    'status', case when (select count(*) from p) = 0 then 'unavailable' else 'confirmed' end,
    'count', (select count(*) from p),
    'kg', coalesce((select sum(net_kg) from p), 0)::text,
    'by_currency', coalesce((select jsonb_agg(jsonb_build_object('currency', t.currency, 'count', n, 'kg', kg::text, 'amount', amt::text,
        'avg_price', round(amt / nullif(kg, 0), 4)::text, 'min_price', mn::text, 'max_price', mx::text) order by t.currency)
      from (select currency, count(*) n, sum(net_kg) kg, sum(total_amount) amt, min(unit_price) mn, max(unit_price) mx from p group by currency) t), '[]'::jsonb),
    'by_zone', coalesce((select jsonb_agg(jsonb_build_object('id', zone_id, 'name', coalesce(z.name, 'Sans zone'), 'currency', t.currency, 'count', n,
        'kg', kg::text, 'amount', amt::text, 'avg_price', round(amt / nullif(kg, 0), 4)::text) order by kg desc)
      from (select zone_id, currency, count(*) n, sum(net_kg) kg, sum(total_amount) amt from p group by zone_id, currency) t
      left join public.zones z on z.id = t.zone_id), '[]'::jsonb),
    'by_buyer', coalesce((select jsonb_agg(jsonb_build_object('id', buyer_id, 'name', coalesce(pr.full_name, 'Acheteur'), 'currency', t.currency, 'count', n,
        'kg', kg::text, 'amount', amt::text, 'avg_price', round(amt / nullif(kg, 0), 4)::text) order by kg desc)
      from (select buyer_id, currency, count(*) n, sum(net_kg) kg, sum(total_amount) amt from p group by buyer_id, currency) t
      left join public.profiles pr on pr.id = t.buyer_id), '[]'::jsonb),
    'by_supplier', coalesce((select jsonb_agg(jsonb_build_object('id', supplier_id, 'name', s.name, 'currency', t.currency, 'count', n,
        'kg', kg::text, 'amount', amt::text, 'avg_price', round(amt / nullif(kg, 0), 4)::text) order by kg desc)
      from (select supplier_id, currency, count(*) n, sum(net_kg) kg, sum(total_amount) amt from p group by supplier_id, currency order by sum(net_kg) desc limit 20) t
      join public.suppliers s on s.id = t.supplier_id), '[]'::jsonb),
    'bucket', v_bucket,
    'series', coalesce((select jsonb_agg(jsonb_build_object('period', b, 'currency', t.currency, 'kg', kg::text, 'amount', amt::text,
        'avg_price', round(amt / nullif(kg, 0), 4)::text) order by b, t.currency)
      from (select date_trunc(v_bucket, purchased_at)::date b, currency, sum(net_kg) kg, sum(total_amount) amt from p group by 1, 2) t), '[]'::jsonb),
    'pending_approval', (select count(*) from public.purchases where company_id = p_company and status = 'pending_approval'
                           and purchased_at::date between p_from and p_to),
    'note', 'Achats validés de la période. Prix moyen = montant total ÷ kg (pondéré). Les achats en attente d’approbation ne sont pas comptés.')
  into v;
  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Analyse du séchage et du rendement (théorique / estimé / réel)
-- ---------------------------------------------------------------------
create or replace function app.an_drying(p_company uuid, p_from date, p_to date, f jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
begin
  if not app.analytics_can(p_company, 'drying') then return app.restricted('séchage'); end if;
  with l as (select * from app.an_lot_rows(p_company, f)),
  fin as (select * from l where finished_at::date between p_from and p_to and final_kg is not null and initial_kg > 0),
  cur as (select l.*, (select o.weight_kg from public.drying_operations o where o.lot_id = l.id and o.status = 'active' and o.weight_kg is not null
                       order by o.occurred_at desc limit 1) as last_weight
          from l where l.status in ('preparation', 'waiting', 'drying', 'control'))
  select jsonb_build_object(
    'status', case when (select count(*) from fin) = 0 then 'unavailable' else 'confirmed' end,
    'sent_count', (select count(*) from l where created_at::date between p_from and p_to),
    'sent_wet_kg', coalesce((select sum(initial_kg) from l where created_at::date between p_from and p_to), 0)::text,
    'finished_count', (select count(*) from fin),
    'initial_kg', coalesce((select sum(initial_kg) from fin), 0)::text,
    'theoretical_final_kg', (select sum(theoretical_final_kg) from fin)::text,
    'final_kg', coalesce((select sum(final_kg) from fin), 0)::text,
    'theoretical_loss_kg', (select sum(initial_kg - theoretical_final_kg) from fin where theoretical_final_kg is not null)::text,
    'real_loss_kg', (select sum(initial_kg - final_kg) from fin)::text,
    'yield_pct', (select round(sum(final_kg) * 100 / nullif(sum(initial_kg), 0), 2) from fin)::text,
    'theoretical_yield_pct', (select round(sum(theoretical_final_kg) * 100 / nullif(sum(initial_kg), 0), 2) from fin where theoretical_final_kg is not null)::text,
    'avg_moisture_pct', (select round(sum(initial_moisture * initial_kg) / nullif(sum(initial_kg), 0), 2) from fin where initial_moisture is not null)::text,
    'avg_days', (select round(avg(extract(epoch from finished_at - created_at) / 86400), 1) from fin)::text,
    'in_progress_count', (select count(*) from cur),
    'in_progress_wet_kg', coalesce((select sum(initial_kg) from cur), 0)::text,
    'in_progress_estimated_kg', (select sum(coalesce(last_weight, theoretical_final_kg)) from cur)::text,
    'missing_final_weight', (select count(*) from l where status in ('dried', 'available', 'closed') and final_kg is null),
    'compare', jsonb_build_object(
      'zone', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(z.name, 'Sans zone'), 'lots', n, 'initial_kg', i::text, 'final_kg', fk::text,
          'yield_pct', round(fk * 100 / nullif(i, 0), 2)::text) order by fk * 100 / nullif(i, 0) desc nulls last)
        from (select zone_id, count(*) n, sum(initial_kg) i, sum(final_kg) fk from fin group by zone_id) t left join public.zones z on z.id = t.zone_id), '[]'::jsonb),
      'quality', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(quality::text, 'non précisée'), 'lots', n, 'initial_kg', i::text, 'final_kg', fk::text,
          'yield_pct', round(fk * 100 / nullif(i, 0), 2)::text))
        from (select quality, count(*) n, sum(initial_kg) i, sum(final_kg) fk from fin group by quality) t), '[]'::jsonb),
      'method', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(method::text, 'non précisée'), 'lots', n, 'initial_kg', i::text, 'final_kg', fk::text,
          'yield_pct', round(fk * 100 / nullif(i, 0), 2)::text))
        from (select method, count(*) n, sum(initial_kg) i, sum(final_kg) fk from fin group by method) t), '[]'::jsonb),
      'depot', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(d.name, '—'), 'lots', n, 'initial_kg', i::text, 'final_kg', fk::text,
          'yield_pct', round(fk * 100 / nullif(i, 0), 2)::text))
        from (select depot_id, count(*) n, sum(initial_kg) i, sum(final_kg) fk from fin group by depot_id) t left join public.depots d on d.id = t.depot_id), '[]'::jsonb),
      'month', coalesce((select jsonb_agg(jsonb_build_object('name', to_char(m, 'MM/YYYY'), 'lots', n, 'initial_kg', i::text, 'final_kg', fk::text,
          'yield_pct', round(fk * 100 / nullif(i, 0), 2)::text) order by m)
        from (select date_trunc('month', finished_at)::date m, count(*) n, sum(initial_kg) i, sum(final_kg) fk from fin group by 1) t), '[]'::jsonb)),
    'lots', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'number', number, 'status', status, 'quality', quality, 'method', method,
        'initial_kg', initial_kg::text, 'initial_moisture', initial_moisture::text, 'target_moisture', target_moisture::text,
        'theoretical_final_kg', theoretical_final_kg::text, 'final_kg', final_kg::text,
        'theoretical_loss_kg', (initial_kg - theoretical_final_kg)::text, 'real_loss_kg', (initial_kg - final_kg)::text,
        'yield_pct', round(final_kg * 100 / initial_kg, 2)::text, 'days', round(extract(epoch from finished_at - created_at) / 86400, 1)::text)
        order by finished_at desc) from (select * from fin order by finished_at desc limit 60) x), '[]'::jsonb),
    'note', 'Rendement pondéré = Σ poids sec réel ÷ Σ poids humide initial (lots terminés sur la période). Le poids théorique vient de l’humidité ; '
            || 'le poids estimé des lots en cours est la dernière pesée (sinon le théorique) ; le poids réel est celui de la fin du séchage.')
  into v;
  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Analyse des stocks (physique ≠ disponible)
-- ---------------------------------------------------------------------
create or replace function app.an_stock(p_company uuid, f jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_old int;
  v_depot uuid := nullif(f ->> 'depot_id', '')::uuid;
  v jsonb;
begin
  if not app.analytics_can(p_company, 'stock') then return app.restricted('stocks'); end if;
  select coalesce((select old_stock_days from public.stock_settings where company_id = p_company), 60) into v_old;
  with lv as (
    select depot_id, state, sum(quantity_kg) q from public.stock_movements
    where company_id = p_company and (v_depot is null or depot_id = v_depot) group by 1, 2
  ), rs as (
    select depot_id, state, sum(quantity_kg) q from public.stock_reservations
    where company_id = p_company and status = 'active' and (v_depot is null or depot_id = v_depot) group by 1, 2
  ), dep as (
    select d.id, d.name,
      coalesce((select q from lv where lv.depot_id = d.id and state = 'wet'), 0) wet,
      coalesce((select q from lv where lv.depot_id = d.id and state = 'drying'), 0) drying,
      coalesce((select q from lv where lv.depot_id = d.id and state = 'dry'), 0) dry,
      coalesce((select q from lv where lv.depot_id = d.id and state = 'transit'), 0) transit,
      coalesce((select sum(q) from rs where rs.depot_id = d.id), 0) reserved,
      coalesce((select -sum(m.quantity_kg) from public.stock_movements m where m.depot_id = d.id and m.quantity_kg < 0
                and m.kind in ('sale_out', 'transport_out', 'transfer_out', 'to_drying') and m.moved_at > now() - interval '7 days'), 0) out7
    from public.depots d where d.company_id = p_company and (v_depot is null or d.id = v_depot)
  ), layers as (select * from app.stock_cost_layers(p_company)),
  drylots as (
    select l.id, l.number, l.quality, l.finished_at, x.quantity_kg kg
    from (select distinct origin_id, quantity_kg from layers where stage = 'dry') x join public.drying_lots l on l.id = x.origin_id
    where (v_depot is null or exists (select 1 from public.stock_movements m where m.lot_id = l.id and m.depot_id = v_depot))
  )
  select jsonb_build_object(
    'status', 'confirmed',
    'total_kg', coalesce((select sum(wet + drying + dry + transit) from dep), 0)::text,
    'wet_kg', coalesce((select sum(wet) from dep), 0)::text,
    'drying_kg', coalesce((select sum(drying) from dep), 0)::text,
    'dry_kg', coalesce((select sum(dry) from dep), 0)::text,
    'transit_kg', coalesce((select sum(transit) from dep), 0)::text,
    'reserved_kg', coalesce((select sum(reserved) from dep), 0)::text,
    'available_kg', coalesce((select sum(greatest(wet + dry - reserved, 0)) from dep), 0)::text,
    'available_dry_kg', coalesce((select sum(greatest(dry - coalesce((select q from rs where rs.depot_id = dep.id and rs.state = 'dry'), 0), 0)) from dep), 0)::text,
    'value', coalesce((select jsonb_agg(jsonb_build_object('stage', stage, 'currency', t.currency, 'amount', amt::text)) from (
        select stage, currency, sum(cost) amt from layers group by stage, currency) t), '[]'::jsonb),
    'value_note', 'Valeur au coût de revient : stock humide au prix d’achat, stock sec au coût complet des lots. Valeur de toute l’entreprise (non filtrée par dépôt).',
    'by_depot', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'wet', wet::text, 'drying', drying::text, 'dry', dry::text,
        'transit', transit::text, 'reserved', reserved::text, 'available', greatest(wet + dry - reserved, 0)::text, 'out_7d', out7::text,
        'days_of_cover', case when out7 > 0 then round((wet + dry) / (out7 / 7), 1)::text end) order by wet + dry desc) from dep), '[]'::jsonb),
    'by_quality', coalesce((select jsonb_agg(jsonb_build_object('quality', coalesce(quality::text, 'non précisée'), 'kg', kg::text))
      from (select quality, sum(kg) kg from drylots group by quality) t), '[]'::jsonb),
    'by_lot', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'number', number, 'quality', quality, 'kg', kg::text,
        'days', floor(extract(epoch from now() - finished_at) / 86400)::int, 'old', finished_at < now() - make_interval(days => v_old)) order by finished_at)
      from drylots), '[]'::jsonb),
    'old_days', v_old,
    'losses_30d', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'kg', kg::text)) from (
        select kind, -sum(quantity_kg) kg from public.stock_movements where company_id = p_company and kind in ('loss', 'drying_loss', 'transfer_gap')
          and moved_at > now() - interval '30 days' and (v_depot is null or depot_id = v_depot) group by kind) t), '[]'::jsonb),
    'inventory_gaps_90d', coalesce((select jsonb_agg(jsonb_build_object('number', i.number, 'status', i.status, 'gap_kg', g::text)) from (
        select i.id, sum(l.gap_kg) g from public.inventories i join public.inventory_lines l on l.inventory_id = i.id
        where i.company_id = p_company and i.counted_at > now() - interval '90 days' and (v_depot is null or i.depot_id = v_depot)
        group by i.id having sum(abs(l.gap_kg)) > 0) t join public.inventories i on i.id = t.id), '[]'::jsonb),
    'transfers_open', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'number', number, 'kg', coalesce(shipped_kg, quantity_kg)::text,
        'departed_at', departed_at, 'status', status)) from public.stock_transfers
      where company_id = p_company and status in ('in_transit', 'partially_received')
        and (v_depot is null or from_depot_id = v_depot or to_depot_id = v_depot)), '[]'::jsonb),
    'negative', coalesce((select jsonb_agg(jsonb_build_object('depot', app.depot_label(depot_id), 'state', state, 'kg', q::text))
      from lv where q < 0), '[]'::jsonb),
    'note', 'Stock physique = ce qui est dans les dépôts ; disponible = physique (humide + sec) − réservé. Le stock en transit n’est pas disponible.')
  into v;
  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Analyse des ventes
-- ---------------------------------------------------------------------
create or replace function app.an_sales(p_company uuid, p_from date, p_to date, f jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_bucket text := coalesce(nullif(f ->> 'bucket', ''), app.an_bucket(p_from, p_to));
  v_margins boolean := app.analytics_can(p_company, 'profit') or app.has_permission(p_company, 'sales.margins');
  v jsonb;
begin
  if not app.analytics_can(p_company, 'sales') then return app.restricted('ventes'); end if;
  with s as (select * from app.an_sale_rows(p_company, p_from, p_to, f)),
  m as (select s.id, s.currency, s.quantity_kg, app.sale_margin_data(s.id) d from s where v_margins),
  pp as (select currency, sum(total_amount) amt, sum(net_kg) kg from app.an_purchase_rows(p_company, p_from, p_to, f - 'customer_id') group by currency)
  select jsonb_build_object(
    'status', case when (select count(*) from s) = 0 then 'unavailable' else 'confirmed' end,
    'count', (select count(*) from s),
    'kg', coalesce((select sum(quantity_kg) from s), 0)::text,
    'by_currency', coalesce((select jsonb_agg(jsonb_build_object('currency', t.currency, 'count', n, 'kg', kg::text, 'revenue', amt::text,
        'avg_price', round(amt / nullif(kg, 0), 4)::text, 'paid', paid, 'partial', part, 'unpaid', unp, 'collected', col::text, 'outstanding', bal::text,
        'avg_purchase_price', (select round(pp.amt / nullif(pp.kg, 0), 4) from pp where pp.currency = t.currency)::text,
        'gross_margin', case when v_margins then (select round(sum((d ->> 'revenue')::numeric - (d ->> 'cocoa_cost')::numeric - coalesce((d ->> 'direct_costs')::numeric, 0)), 2)
                          from m where m.currency = t.currency and d ->> 'cocoa_cost' is not null)::text end,
        'margin_kg', case when v_margins then (select sum(quantity_kg) from m where m.currency = t.currency and d ->> 'cocoa_cost' is not null)::text end,
        'unknown_cost', case when v_margins then (select count(*) from m where m.currency = t.currency and d ->> 'cocoa_cost' is null) end) order by t.currency)
      from (select currency, count(*) n, sum(quantity_kg) kg, sum(net_amount) amt, count(*) filter (where payment_status = 'paid') paid,
                   count(*) filter (where payment_status = 'partial') part, count(*) filter (where payment_status = 'unpaid') unp,
                   sum(paid_amount) col, sum(balance) bal from s group by currency) t), '[]'::jsonb),
    'by_customer', coalesce((select jsonb_agg(jsonb_build_object('id', customer_id, 'name', c.name, 'currency', t.currency, 'count', n, 'kg', kg::text,
        'revenue', amt::text) order by amt desc) from (select customer_id, currency, count(*) n, sum(quantity_kg) kg, sum(net_amount) amt from s
        group by customer_id, currency order by sum(net_amount) desc limit 15) t join public.customers c on c.id = t.customer_id), '[]'::jsonb),
    'by_depot', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(d.name, '—'), 'currency', t.currency, 'kg', kg::text, 'revenue', amt::text))
      from (select depot_id, currency, sum(quantity_kg) kg, sum(net_amount) amt from s group by 1, 2) t left join public.depots d on d.id = t.depot_id), '[]'::jsonb),
    'by_quality', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(quality::text, 'non précisée'), 'currency', t.currency, 'kg', kg::text,
        'revenue', amt::text, 'avg_price', round(amt / nullif(kg, 0), 4)::text))
      from (select quality, currency, sum(quantity_kg) kg, sum(net_amount) amt from s group by 1, 2) t), '[]'::jsonb),
    'by_seller', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(pr.full_name, '—'), 'currency', t.currency, 'kg', kg::text, 'revenue', amt::text))
      from (select seller_id, currency, sum(quantity_kg) kg, sum(net_amount) amt from s group by 1, 2) t left join public.profiles pr on pr.id = t.seller_id), '[]'::jsonb),
    'bucket', v_bucket,
    'series', coalesce((select jsonb_agg(jsonb_build_object('period', b, 'currency', t.currency, 'kg', kg::text, 'revenue', amt::text,
        'avg_price', round(amt / nullif(kg, 0), 4)::text) order by b, t.currency)
      from (select date_trunc(v_bucket, sold_at)::date b, currency, sum(quantity_kg) kg, sum(net_amount) amt from s group by 1, 2) t), '[]'::jsonb),
    'margins_visible', v_margins,
    'note', 'Chiffre d’affaires = montant net des ventes validées (ce n’est pas un bénéfice). Encaissé = argent reçu ; reste = créance.')
  into v;
  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Analyse financière (entrée d'argent ≠ bénéfice ; engagé ≠ payé)
-- ---------------------------------------------------------------------
create or replace function app.an_finance(p_company uuid, p_from date, p_to date, f jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_depot uuid := nullif(f ->> 'depot_id', '')::uuid;
  v_dash jsonb;
begin
  if not app.analytics_can(p_company, 'finance') then return app.restricted('finance'); end if;
  if app.has_finance_access(p_company) then
    v_dash := public.finance_dashboard(p_company, p_from, p_to, jsonb_strip_nulls(jsonb_build_object('currency', nullif(f ->> 'currency', ''), 'depot_id', v_depot)));
  end if;
  return jsonb_build_object(
    'status', 'confirmed',
    'dashboard', v_dash,
    'expenses_by_category', coalesce((select jsonb_agg(jsonb_build_object('category', label, 'group', grp, 'currency', currency,
        'committed', amt::text, 'paid', paid::text, 'unpaid', unpaid::text) order by amt desc)
      from (select c.label, c.grp, e.currency, sum(e.amount) amt, sum(e.paid_amount) paid, sum(e.balance) unpaid
            from public.finance_entries e join public.finance_categories c on c.id = e.category_id
            where e.company_id = p_company and e.kind = 'expense' and e.status = 'validated' and e.entry_date between p_from and p_to
              and (v_depot is null or e.depot_id = v_depot) and (nullif(f ->> 'currency', '') is null or e.currency::text = f ->> 'currency')
            group by c.label, c.grp, e.currency) t), '[]'::jsonb),
    'receipts_by_origin', coalesce((select jsonb_agg(jsonb_build_object('origin', origin, 'currency', currency, 'amount', amt::text)) from (
        select 'Ventes (encaissements clients)' origin, currency, sum(amount) amt from public.sale_payments
        where company_id = p_company and status = 'active' and paid_at::date between p_from and p_to group by currency
        union all
        select c.label, e.currency, sum(e.amount) from public.finance_entries e join public.finance_categories c on c.id = e.category_id
        where e.company_id = p_company and e.kind = 'income' and e.status = 'validated' and e.entry_date between p_from and p_to
          and (v_depot is null or e.depot_id = v_depot) group by c.label, e.currency) t
      where nullif(f ->> 'currency', '') is null or currency::text = f ->> 'currency'), '[]'::jsonb),
    'treasury_series', coalesce((select jsonb_agg(jsonb_build_object('period', b, 'currency', currency, 'in', i::text, 'out', o::text, 'net', (i - o)::text) order by b, currency)
      from (select date_trunc(app.an_bucket(p_from, p_to), l.moved_at)::date b, l.currency,
                   coalesce(sum(l.amount) filter (where l.direction = 'in'), 0) i, coalesce(sum(l.amount) filter (where l.direction = 'out'), 0) o
            from app.account_ledger(p_company) l where l.moved_at::date between p_from and p_to
              and (nullif(f ->> 'currency', '') is null or l.currency::text = f ->> 'currency') group by 1, 2) t), '[]'::jsonb),
    'note', 'Une entrée d’argent n’est pas un bénéfice (apport, emprunt, encaissement d’une créance). Dépenses engagées = validées, payées ou non ; '
            || 'payées = sorties d’argent réelles. Les soldes sont séparés en FC et en USD.');
end;
$$;

-- ---------------------------------------------------------------------
-- 10. Rentabilité par lot (base des analyses par zone et par dépôt)
-- ---------------------------------------------------------------------
create or replace function app.an_lot_profit(p_company uuid, p_from date, p_to date, f jsonb, p_currency public.currency_code)
returns table (lot_id uuid, number text, zone_id uuid, depot_id uuid, status public.lot_status, initial_kg numeric, final_kg numeric,
               cost numeric, cost_per_kg numeric, sold_kg numeric, revenue numeric, margin numeric, unsold_kg numeric, kind text)
language plpgsql stable security definer set search_path = '' as $$
declare
  l record;
  v_cost numeric;
  v_sold numeric;
  v_rev numeric;
  v_missing boolean;
begin
  for l in select * from app.an_lot_rows(p_company, f) x
           where x.final_kg is not null and x.final_kg > 0
             and (x.finished_at::date between p_from and p_to
                  or exists (select 1 from public.sale_lots sl join public.sales s on s.id = sl.sale_id
                             where sl.lot_id = x.id and s.status = 'validated' and s.sold_at::date between p_from and p_to))
           order by x.finished_at desc limit 500 loop
    v_cost := app.lot_total_cost(l.id, p_currency, coalesce(l.finished_at::date, current_date));
    select coalesce(sum(sl.quantity_kg), 0),
           sum(app.convert_amount(p_company, sl.quantity_kg * s.net_amount / s.quantity_kg, s.currency, p_currency, s.sold_at::date)),
           bool_or(app.convert_amount(p_company, 1, s.currency, p_currency, s.sold_at::date) is null)
      into v_sold, v_rev, v_missing
    from public.sale_lots sl join public.sales s on s.id = sl.sale_id
    where sl.lot_id = l.id and s.status = 'validated' and s.sold_at::date between p_from and p_to;
    lot_id := l.id; number := l.number; zone_id := l.zone_id; depot_id := l.depot_id; status := l.status;
    initial_kg := l.initial_kg; final_kg := l.final_kg; cost := v_cost;
    cost_per_kg := case when v_cost is not null then round(v_cost / l.final_kg, 4) end;
    sold_kg := v_sold;
    revenue := case when coalesce(v_missing, false) then null else coalesce(v_rev, 0) end;
    margin := case when cost_per_kg is null or revenue is null then null else round(revenue - cost_per_kg * v_sold, 2) end;
    unsold_kg := greatest(l.final_kg - app.lot_sold_kg(l.id), 0);
    kind := case when v_cost is null then 'unavailable' when l.status = 'closed' then 'real' else 'estimated' end;
    return next;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- 11. Analyse de la rentabilité (prévisionnelle / estimée / réelle)
-- ---------------------------------------------------------------------
create or replace function app.an_profit(p_company uuid, p_from date, p_to date, f jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_cur public.currency_code := app.analytics_currency(p_company, f);
  v_avg_sale numeric;
  v_is jsonb;
  v jsonb;
begin
  if not app.analytics_can(p_company, 'profit') then return app.restricted('rentabilité'); end if;
  v_is := public.income_statement(p_company, p_from, p_to, jsonb_strip_nulls(jsonb_build_object('depot_id', nullif(f ->> 'depot_id', ''))));
  select round(sum(net_amount) / nullif(sum(quantity_kg), 0), 4) into v_avg_sale
  from app.an_sale_rows(p_company, p_from, p_to, f) where currency = v_cur;
  with lp as (select * from app.an_lot_profit(p_company, p_from, p_to, f, v_cur))
  select jsonb_build_object(
    'status', case when (select count(*) from lp) = 0 and jsonb_array_length(v_is -> 'by_currency') = 0 then 'unavailable' else 'estimated' end,
    'currency', v_cur,
    'income_statement', v_is,
    'avg_sale_price', v_avg_sale::text,
    'by_lot', coalesce((select jsonb_agg(jsonb_build_object('id', lot_id, 'number', number, 'status', status, 'kind', kind, 'final_kg', final_kg::text,
        'cost', cost::text, 'cost_per_kg', cost_per_kg::text, 'sold_kg', sold_kg::text, 'revenue', revenue::text, 'margin', margin::text,
        'margin_pct', round(margin * 100 / nullif(revenue, 0), 2)::text, 'unsold_kg', unsold_kg::text,
        'forecast_margin', case when v_avg_sale is not null and cost_per_kg is not null then round(unsold_kg * (v_avg_sale - cost_per_kg), 2)::text end)
        order by margin desc nulls last) from lp), '[]'::jsonb),
    'by_zone', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(z.name, 'Sans zone'), 'lots', n, 'final_kg', fk::text, 'cost_per_kg', round(c / nullif(fk, 0), 4)::text,
        'sold_kg', sk::text, 'revenue', r::text, 'margin', m::text)) from (
        select zone_id, count(*) n, sum(final_kg) fk, sum(cost) c, sum(sold_kg) sk, sum(revenue) r, sum(margin) m from lp where cost is not null group by zone_id) t
      left join public.zones z on z.id = t.zone_id), '[]'::jsonb),
    'by_depot', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(d.name, '—'), 'lots', n, 'final_kg', fk::text, 'cost_per_kg', round(c / nullif(fk, 0), 4)::text,
        'sold_kg', sk::text, 'revenue', r::text, 'margin', m::text)) from (
        select depot_id, count(*) n, sum(final_kg) fk, sum(cost) c, sum(sold_kg) sk, sum(revenue) r, sum(margin) m from lp where cost is not null group by depot_id) t
      left join public.depots d on d.id = t.depot_id), '[]'::jsonb),
    -- Rentabilité par achat : seulement quand le lot ne contient qu'un fournisseur (sinon la perte individuelle n'est pas mesurée).
    'by_purchase', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'number', p.number, 'supplier', s.name, 'kg', p.net_kg::text, 'unit_price', p.unit_price::text,
        'currency', p.currency, 'lot', lp.number, 'mixed', mixed,
        'cost_per_dry_kg', case when not mixed and p.currency = v_cur then round(p.unit_price * lp.initial_kg / lp.final_kg
                              + (lp.cost - (select sum(round(a2.quantity_kg * p2.unit_price, 2)) from public.lot_purchases a2 join public.purchases p2 on p2.id = a2.purchase_id
                                            where a2.lot_id = lp.lot_id and a2.status = 'active' and p2.currency = v_cur)) / lp.final_kg, 4)::text end,
        'note', case when mixed then 'Lot mélangé (plusieurs fournisseurs) : la perte de cet achat n’est pas mesurée, aucune marge n’est attribuée au fournisseur.' end)
        order by p.purchased_at desc)
      from (select a.purchase_id, a.lot_id, (select count(distinct p3.supplier_id) from public.lot_purchases a3 join public.purchases p3 on p3.id = a3.purchase_id
                                              where a3.lot_id = a.lot_id and a3.status = 'active') > 1 as mixed
            from public.lot_purchases a where a.status = 'active' and a.lot_id in (select lot_id from lp)) x
      join public.purchases p on p.id = x.purchase_id join public.suppliers s on s.id = p.supplier_id join lp on lp.lot_id = x.lot_id
      where p.purchased_at::date between p_from and p_to), '[]'::jsonb),
    'notes', jsonb_build_array(
      'Coût de revient du kg sec = coût total du lot (achats affectés + frais) ÷ poids sec réel.',
      'Marge brute = chiffre d’affaires net − coût de revient des kg vendus ; résultat = marge − charges d’exploitation − charges financières.',
      'Réelle : lot clôturé. Estimée : lot pas encore clôturé. Prévisionnelle : kg non vendus × (prix moyen de vente − coût du kg).',
      'Montants convertis en ' || v_cur || ' au taux enregistré ; sans taux, la valeur est « non disponible ».'))
  into v;
  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- 12. Acheteurs de terrain (classement multicritère du Prompt 9 + régularité)
-- ---------------------------------------------------------------------
create or replace function app.an_buyers(p_company uuid, p_from date, p_to date, f jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_perf jsonb;
  v_rows jsonb;
  v_days int := p_to - p_from + 1;
begin
  if not app.analytics_can(p_company, 'buyers') then return app.restricted('acheteurs'); end if;
  v_perf := public.buyer_performance(p_company, p_from, p_to, f);
  select coalesce(jsonb_agg(x || jsonb_build_object(
      'active_days', (select count(distinct purchased_at::date) from public.purchases where company_id = p_company and status = 'validated'
                       and buyer_id = (x ->> 'buyer_id')::uuid and purchased_at::date between p_from and p_to),
      'regularity_pct', round((select count(distinct purchased_at::date) from public.purchases where company_id = p_company and status = 'validated'
                       and buyer_id = (x ->> 'buyer_id')::uuid and purchased_at::date between p_from and p_to) * 100.0 / v_days, 2),
      'budget_respected', not exists (select 1 from jsonb_array_elements(x -> 'cash') c where (c ->> 'overrun')::numeric > 0),
      'expenses', (select jsonb_agg(jsonb_build_object('currency', currency, 'declared', d::text, 'validated', ok::text)) from (
          select currency, sum(amount) filter (where status in ('pending', 'validated', 'rejected')) d, coalesce(sum(amount) filter (where status = 'validated'), 0) ok
          from public.finance_entries where company_id = p_company and buyer_id = (x ->> 'buyer_id')::uuid and entry_date between p_from and p_to group by currency) e)
    ) order by (x ->> 'rank')::int), '[]'::jsonb) into v_rows
  from jsonb_array_elements(v_perf -> 'buyers') x;
  return jsonb_build_object('status', case when jsonb_array_length(v_rows) = 0 then 'unavailable' else 'confirmed' end,
    'buyers', v_rows, 'weights', v_perf -> 'weights',
    'note', 'Classement sur 6 critères (volume, prix, qualité, livraison, dépenses, justification des fonds), jamais sur le volume seul. '
            || 'Régularité = jours avec achats ÷ jours de la période.');
end;
$$;

-- ---------------------------------------------------------------------
-- 13. Comparaison des zones d'approvisionnement
-- ---------------------------------------------------------------------
create or replace function app.an_zones(p_company uuid, p_from date, p_to date, f jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_cur public.currency_code := app.analytics_currency(p_company, f);
  v_profit boolean := app.analytics_can(p_company, 'profit');
  v jsonb;
begin
  if not app.analytics_can(p_company, 'purchases') then return app.restricted('zones'); end if;
  with p as (select * from app.an_purchase_rows(p_company, p_from, p_to, (f - 'zone_id') - 'currency')),
  lots as (select * from app.an_lot_rows(p_company, f - 'zone_id') x where x.final_kg is not null and x.initial_kg > 0 and x.finished_at::date between p_from and p_to),
  lp as (select * from app.an_lot_profit(p_company, p_from, p_to, f - 'zone_id', v_cur) where v_profit),
  z as (select id, name, transport_cost_per_kg, transport_currency from public.zones
        where company_id = p_company and (nullif(f ->> 'zone_id', '') is null or id = (f ->> 'zone_id')::uuid))
  select jsonb_build_object('status', 'estimated', 'currency', v_cur, 'zones', coalesce(jsonb_agg(jsonb_build_object(
      'id', z.id, 'name', z.name,
      'kg', coalesce((select sum(net_kg) from p where p.zone_id = z.id), 0)::text,
      'purchases', (select count(*) from p where p.zone_id = z.id),
      'avg_price', (select round(sum(total_amount) / nullif(sum(net_kg), 0), 4) from p where p.zone_id = z.id and p.currency = v_cur)::text,
      'avg_humidity', (select round(sum(humidity_pct * net_kg) / nullif(sum(net_kg), 0), 2) from p where p.zone_id = z.id and humidity_pct is not null)::text,
      'transport_per_kg_config', case when z.transport_currency = v_cur then z.transport_cost_per_kg::text end,
      'transport_per_dry_kg', round((select sum(app.convert_amount(p_company, c.amount, c.currency, v_cur, c.incurred_at)) from lots l2 join public.lot_costs c on c.lot_id = l2.id
                                 and c.status = 'active' and (c.transport_allocation_id is not null or c.category in ('transport', 'chargement', 'dechargement'))
                               where l2.zone_id = z.id) / nullif((select sum(final_kg) from lots l3 where l3.zone_id = z.id), 0), 4)::text,
      'yield_pct', (select round(sum(final_kg) * 100 / nullif(sum(initial_kg), 0), 2) from lots where lots.zone_id = z.id)::text,
      'cost_per_dry_kg', case when v_profit then (select round(sum(cost) / nullif(sum(final_kg), 0), 4) from lp where lp.zone_id = z.id and cost is not null) end::text,
      'avg_sale_price', case when v_profit then (select round(sum(revenue) / nullif(sum(sold_kg), 0), 4) from lp where lp.zone_id = z.id and revenue is not null) end::text,
      'margin', case when v_profit then (select sum(margin) from lp where lp.zone_id = z.id) end::text,
      'margin_per_kg', case when v_profit then (select round(sum(margin) / nullif(sum(sold_kg), 0), 4) from lp where lp.zone_id = z.id and margin is not null) end::text
    ) order by z.name), '[]'::jsonb),
    'note', 'Une zone au prix d’achat bas n’est pas forcément la plus rentable : comparez aussi le transport, l’humidité, le rendement et le coût du kg sec. '
            || 'Coût et marge en ' || v_cur || ', à partir des lots terminés sur la période.')
  into v from z;
  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- 14. Indicateurs (KPI)
-- ---------------------------------------------------------------------
create or replace function app.kpi_value(p_company uuid, p_code text, p_from date, p_to date, f jsonb, p_cur public.currency_code)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare
  v numeric;
  v_dry numeric;
begin
  case p_code
    when 'avg_purchase_price' then
      if not app.analytics_can(p_company, 'purchases') then return null; end if;
      select round(sum(total_amount) / nullif(sum(net_kg), 0), 4) into v from app.an_purchase_rows(p_company, p_from, p_to, f) where currency = p_cur;
    when 'avg_sale_price' then
      if not app.analytics_can(p_company, 'sales') then return null; end if;
      select round(sum(net_amount) / nullif(sum(quantity_kg), 0), 4) into v from app.an_sale_rows(p_company, p_from, p_to, f) where currency = p_cur;
    when 'drying_yield', 'drying_loss_rate' then
      if not app.analytics_can(p_company, 'drying') then return null; end if;
      select round(sum(final_kg) * 100 / nullif(sum(initial_kg), 0), 2) into v from app.an_lot_rows(p_company, f)
      where final_kg is not null and initial_kg > 0 and finished_at::date between p_from and p_to;
      if p_code = 'drying_loss_rate' and v is not null then v := 100 - v; end if;
    when 'cost_per_dry_kg' then
      if not app.analytics_can(p_company, 'profit') then return null; end if;
      select case when bool_or(c is null) then null else round(sum(c) / nullif(sum(final_kg), 0), 4) end into v
      from (select l.final_kg, app.lot_total_cost(l.id, p_cur, l.finished_at::date) c from app.an_lot_rows(p_company, f) l
            where l.final_kg is not null and l.final_kg > 0 and l.finished_at::date between p_from and p_to) t;
    when 'margin_per_kg' then
      if not app.analytics_can(p_company, 'profit') then return null; end if;
      select round(sum((d ->> 'revenue')::numeric - (d ->> 'cocoa_cost')::numeric - coalesce((d ->> 'direct_costs')::numeric, 0)) / nullif(sum(kg), 0), 4) into v
      from (select s.quantity_kg kg, app.sale_margin_data(s.id) d from app.an_sale_rows(p_company, p_from, p_to, f) s where s.currency = p_cur) t
      where d ->> 'cocoa_cost' is not null;
    when 'stock_rotation' then
      if not (app.analytics_can(p_company, 'stock') and app.analytics_can(p_company, 'sales')) then return null; end if;
      select sum(quantity_kg) into v_dry from public.stock_movements where company_id = p_company and state = 'dry'
        and (nullif(f ->> 'depot_id', '') is null or depot_id = (f ->> 'depot_id')::uuid);
      select round(sum(quantity_kg) / nullif(v_dry, 0), 2) into v from app.an_sale_rows(p_company, p_from, p_to, f);
      if coalesce(v_dry, 0) <= 0 then v := null; end if;
    when 'customer_payment_days' then
      if not app.analytics_can(p_company, 'sales') then return null; end if;
      select round(sum(extract(epoch from sp.paid_at - s.sold_at) / 86400 * sp.amount) / nullif(sum(sp.amount), 0), 1) into v
      from public.sale_payments sp join public.sales s on s.id = sp.sale_id
      where sp.company_id = p_company and sp.status = 'active' and sp.paid_at::date between p_from and p_to and sp.paid_at >= s.sold_at;
    when 'supplier_payment_days' then
      if not app.analytics_can(p_company, 'purchases') then return null; end if;
      select round(sum(extract(epoch from pp.paid_at - p.purchased_at) / 86400 * pp.amount) / nullif(sum(pp.amount), 0), 1) into v
      from public.purchase_payments pp join public.purchases p on p.id = pp.purchase_id
      where pp.company_id = p_company and pp.status = 'active' and pp.paid_at::date between p_from and p_to and pp.paid_at >= p.purchased_at;
    when 'overdue_receivables_pct' then
      if not app.analytics_can(p_company, 'sales') then return null; end if;
      select round(sum(balance) filter (where due_date < p_to) * 100 / nullif(sum(balance), 0), 2) into v
      from public.sales where company_id = p_company and status = 'validated' and balance > 0 and currency = p_cur and sold_at::date <= p_to;
      if v is null and exists (select 1 from public.sales where company_id = p_company and status = 'validated' and currency = p_cur and sold_at::date <= p_to) then v := 0; end if;
    when 'advances_settled_pct' then
      if not app.analytics_can(p_company, 'purchases') then return null; end if;
      select round(sum(settled_amount) * 100 / nullif(sum(amount), 0), 2) into v
      from public.supplier_advances where company_id = p_company and status = 'active' and currency = p_cur and advance_date between p_from and p_to;
    when 'buyer_objectives_pct' then
      if not app.analytics_can(p_company, 'buyers') then return null; end if;
      select round(avg(least((o ->> 'pct')::numeric, 200)), 2) into v
      from jsonb_array_elements(public.buyer_performance(p_company, p_from, p_to, f) -> 'buyers') b cross join lateral jsonb_array_elements(b -> 'objectives') o;
    else
      raise exception 'Indicateur inconnu : %', p_code using errcode = '22023';
  end case;
  return v;
end;
$$;

create or replace function public.analytics_kpis(p_company uuid, p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_cur public.currency_code := app.analytics_currency(p_company, p_filters);
  v_days int := p_to - p_from + 1;
  v_pfrom date := p_from - (p_to - p_from + 1);
  v_pto date := p_from - 1;
  v_rows jsonb := '[]'::jsonb;
  k record;
  v_now numeric;
  v_prev numeric;
  t public.kpi_targets;
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  for k in select * from (values
      ('avg_purchase_price', 'currency_per_kg', true), ('avg_sale_price', 'currency_per_kg', false), ('drying_yield', 'pct', false),
      ('drying_loss_rate', 'pct', true), ('cost_per_dry_kg', 'currency_per_kg', true), ('margin_per_kg', 'currency_per_kg', false),
      ('stock_rotation', 'ratio', false), ('customer_payment_days', 'days', true), ('supplier_payment_days', 'days', true),
      ('overdue_receivables_pct', 'pct', true), ('advances_settled_pct', 'pct', false), ('buyer_objectives_pct', 'pct', false)) x(code, unit, lower_better) loop
    v_now := app.kpi_value(p_company, k.code, p_from, p_to, p_filters, v_cur);
    v_prev := app.kpi_value(p_company, k.code, v_pfrom, v_pto, p_filters, v_cur);
    select * into t from public.kpi_targets where company_id = p_company and code = k.code
      and (currency is null or currency = v_cur) order by currency nulls last limit 1;
    v_rows := v_rows || jsonb_build_object('code', k.code, 'unit', k.unit, 'lower_is_better', k.lower_better,
      'currency', case when k.unit = 'currency_per_kg' or k.code in ('overdue_receivables_pct', 'advances_settled_pct') then v_cur end,
      'value', v_now::text, 'previous', v_prev::text, 'evolution', app.pct_change(v_now, v_prev),
      'target', t.target::text, 'alert_min', t.alert_min::text, 'alert_max', t.alert_max::text,
      'status', case when v_now is null then 'unknown'
                     when (t.alert_min is not null and v_now < t.alert_min) or (t.alert_max is not null and v_now > t.alert_max) then 'alert' else 'ok' end,
      'data_status', case when v_now is null then 'unavailable' when k.code in ('cost_per_dry_kg', 'margin_per_kg') then 'estimated' else 'confirmed' end);
  end loop;
  return jsonb_build_object('from', p_from, 'to', p_to, 'previous_from', v_pfrom, 'previous_to', v_pto, 'days', v_days, 'currency', v_cur, 'kpis', v_rows,
    'note', 'Chaque indicateur est comparé à la période précédente de même durée. « Non disponible » = données insuffisantes ou accès non autorisé : aucune valeur n’est inventée.');
end;
$$;

-- ---------------------------------------------------------------------
-- 15. Comparaison de deux périodes
-- ---------------------------------------------------------------------
create or replace function app.period_metrics(p_company uuid, p_from date, p_to date, f jsonb, p_cur public.currency_code)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb := '{}'::jsonb;
begin
  if app.analytics_can(p_company, 'purchases') then
    select v || jsonb_build_object('purchases_count', count(*), 'purchases_kg', coalesce(sum(net_kg), 0),
      'purchases_amount', coalesce(sum(total_amount) filter (where currency = p_cur), 0),
      'avg_purchase_price', round(sum(total_amount) filter (where currency = p_cur) / nullif(sum(net_kg) filter (where currency = p_cur), 0), 4))
    into v from app.an_purchase_rows(p_company, p_from, p_to, f);
  end if;
  if app.analytics_can(p_company, 'sales') then
    select v || jsonb_build_object('sales_count', count(*), 'sales_kg', coalesce(sum(quantity_kg), 0),
      'revenue', coalesce(sum(net_amount) filter (where currency = p_cur), 0),
      'avg_sale_price', round(sum(net_amount) filter (where currency = p_cur) / nullif(sum(quantity_kg) filter (where currency = p_cur), 0), 4))
    into v from app.an_sale_rows(p_company, p_from, p_to, f);
  end if;
  if app.analytics_can(p_company, 'drying') then
    v := v || jsonb_build_object('drying_yield', app.kpi_value(p_company, 'drying_yield', p_from, p_to, f, p_cur),
      'dry_kg', (select coalesce(sum(final_kg), 0) from app.an_lot_rows(p_company, f) where final_kg is not null and finished_at::date between p_from and p_to));
  end if;
  if app.analytics_can(p_company, 'finance') then
    select v || jsonb_build_object(
      'expenses', coalesce(sum(amount) filter (where kind = 'expense'), 0), 'receipts', coalesce(sum(amount) filter (where kind = 'income'), 0))
    into v from public.finance_entries where company_id = p_company and status = 'validated' and currency = p_cur and entry_date between p_from and p_to;
  end if;
  if app.analytics_can(p_company, 'profit') then
    v := v || jsonb_build_object('margin_per_kg', app.kpi_value(p_company, 'margin_per_kg', p_from, p_to, f, p_cur));
  end if;
  return v;
end;
$$;

create or replace function public.analytics_compare(p_company uuid, p_from1 date, p_to1 date, p_from2 date, p_to2 date, p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_cur public.currency_code := app.analytics_currency(p_company, p_filters);
  a jsonb;
  b jsonb;
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  if p_from1 > p_to1 or p_from2 > p_to2 then raise exception 'Période invalide.' using errcode = '22023'; end if;
  a := app.period_metrics(p_company, p_from1, p_to1, p_filters, v_cur);
  b := app.period_metrics(p_company, p_from2, p_to2, p_filters, v_cur);
  return jsonb_build_object('currency', v_cur, 'first', jsonb_build_object('from', p_from1, 'to', p_to1), 'second', jsonb_build_object('from', p_from2, 'to', p_to2),
    'metrics', coalesce((select jsonb_agg(jsonb_build_object('code', k) || app.pct_change((a ->> k)::numeric, (b ->> k)::numeric))
                         from (select jsonb_object_keys(a) k) x), '[]'::jsonb),
    'note', 'Évolution = (1ʳᵉ période − 2ᵉ période) ÷ 2ᵉ période. Sans activité sur la 2ᵉ période, aucun pourcentage n’est affiché.');
end;
$$;

-- ---------------------------------------------------------------------
-- 16. Alertes analytiques (signal à vérifier, jamais une accusation)
-- ---------------------------------------------------------------------
create or replace function public.analytics_alerts(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.analytics_settings;
  v jsonb := '[]'::jsonb;
  a numeric; b numeric;
  c public.currency_code;
  r record;
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  select * into s from public.analytics_settings where company_id = p_company;
  if s.company_id is null then
    s.yield_drop_points := 5; s.loss_increase_pct := 30; s.min_margin_pct := 5; s.receivable_days := 60; s.debt_due_days := 7; s.performance_drop_pct := 30;
  end if;

  if app.analytics_can(p_company, 'purchases') then
    for r in select currency, count(*) n, max(unit_price) mx from public.purchases
             where company_id = p_company and status = 'validated' and purchased_at > now() - interval '7 days'
               and unit_price > case currency when 'USD' then s.max_purchase_price_usd else s.max_purchase_price_cdf end
             group by currency loop
      v := v || jsonb_build_object('kind', 'purchase_price', 'level', 'warning', 'section', 'purchases',
        'text', r.n || ' achat(s) sur 7 jours au-dessus de la limite de prix fixée (jusqu’à ' || r.mx || ' ' || r.currency || '/kg) : à vérifier.');
    end loop;
    select coalesce(sum(net_kg), 0) into a from public.purchases where company_id = p_company and status = 'validated' and purchased_at > now() - interval '30 days';
    select coalesce(sum(net_kg), 0) into b from public.purchases where company_id = p_company and status = 'validated'
      and purchased_at between now() - interval '60 days' and now() - interval '30 days';
    if b > 0 and a < b * (1 - s.performance_drop_pct / 100) then
      v := v || jsonb_build_object('kind', 'performance_drop', 'level', 'info', 'section', 'purchases',
        'text', 'Les achats des 30 derniers jours (' || a || ' kg) sont nettement inférieurs aux 30 jours précédents (' || b || ' kg).');
    end if;
  end if;

  if app.analytics_can(p_company, 'drying') then
    a := app.kpi_value(p_company, 'drying_yield', current_date - 29, current_date, '{}'::jsonb, 'USD');
    b := app.kpi_value(p_company, 'drying_yield', current_date - 119, current_date - 30, '{}'::jsonb, 'USD');
    if a is not null and b is not null and a < b - s.yield_drop_points then
      v := v || jsonb_build_object('kind', 'yield_drop', 'level', 'warning', 'section', 'drying',
        'text', 'Le rendement au séchage baisse : ' || a || ' % sur 30 jours contre ' || b || ' % auparavant. Vérifiez l’humidité à l’achat et les pesées.');
    end if;
    if a is not null and s.min_yield_pct is not null and a < s.min_yield_pct then
      v := v || jsonb_build_object('kind', 'yield_low', 'level', 'warning', 'section', 'drying',
        'text', 'Rendement au séchage de ' || a || ' % sur 30 jours, sous le minimum fixé (' || s.min_yield_pct || ' %).');
    end if;
  end if;

  if app.analytics_can(p_company, 'stock') then
    select coalesce(-sum(quantity_kg), 0) into a from public.stock_movements where company_id = p_company
      and kind in ('loss', 'drying_loss', 'transfer_gap') and moved_at > now() - interval '30 days';
    select coalesce(-sum(quantity_kg), 0) into b from public.stock_movements where company_id = p_company
      and kind in ('loss', 'drying_loss', 'transfer_gap') and moved_at between now() - interval '60 days' and now() - interval '30 days';
    if b > 0 and a > b * (1 + s.loss_increase_pct / 100) then
      v := v || jsonb_build_object('kind', 'losses_up', 'level', 'warning', 'section', 'stock',
        'text', 'Les pertes augmentent : ' || a || ' kg sur 30 jours contre ' || b || ' kg les 30 jours précédents.');
    end if;
    for r in select depot_id, state, sum(quantity_kg) q from public.stock_movements where company_id = p_company group by 1, 2 having sum(quantity_kg) < 0 loop
      v := v || jsonb_build_object('kind', 'stock_anomaly', 'level', 'warning', 'section', 'stock',
        'text', 'Stock incohérent (négatif) : ' || app.depot_label(r.depot_id) || ', ' || r.state || ' : ' || r.q || ' kg. Un mouvement manque peut-être.');
    end loop;
  end if;

  if app.analytics_can(p_company, 'profit') then
    foreach c in array array['USD', 'CDF']::public.currency_code[] loop
      a := app.kpi_value(p_company, 'cost_per_dry_kg', current_date - 29, current_date, '{}'::jsonb, c);
      b := case c when 'USD' then s.max_cost_per_kg_usd else s.max_cost_per_kg_cdf end;
      if a is not null and b is not null and a > b then
        v := v || jsonb_build_object('kind', 'cost_high', 'level', 'warning', 'section', 'profit',
          'text', 'Coût de revient du kg sec de ' || a || ' ' || c || ' sur 30 jours, au-dessus de la limite (' || b || ' ' || c || ').');
      end if;
    end loop;
    for r in select x ->> 'currency' cur, (x ->> 'revenue')::numeric rev, (x ->> 'gross_margin')::numeric gm
             from jsonb_array_elements(public.income_statement(p_company, current_date - 29, current_date) -> 'by_currency') x loop
      if r.rev > 0 and r.gm * 100 / r.rev < s.min_margin_pct then
        v := v || jsonb_build_object('kind', 'margin_low', 'level', case when r.gm < 0 then 'warning' else 'info' end, 'section', 'profit',
          'text', 'Marge brute ' || case when r.gm < 0 then 'négative' else 'faible' end || ' sur 30 jours : ' || round(r.gm * 100 / r.rev, 2) || ' % (' || r.cur || ').');
      end if;
    end loop;
  end if;

  if app.analytics_can(p_company, 'buyers') then
    for r in select e.full_name, x.currency, x.overrun from public.employees e cross join lateral app.buyer_cash(p_company, e.user_id) x
             where e.company_id = p_company and e.user_id is not null and x.overrun > 0 loop
      v := v || jsonb_build_object('kind', 'budget_overrun', 'level', 'warning', 'section', 'buyers',
        'text', r.full_name || ' : dépenses au-delà du budget de ' || r.overrun || ' ' || r.currency || '.');
    end loop;
  end if;

  if app.analytics_can(p_company, 'sales') or app.analytics_can(p_company, 'finance') then
    for r in select currency, count(*) n, sum(balance) amt from public.sales where company_id = p_company and status = 'validated' and balance > 0
             and sold_at::date < current_date - s.receivable_days group by currency loop
      v := v || jsonb_build_object('kind', 'old_receivables', 'level', 'warning', 'section', 'sales',
        'text', r.n || ' créance(s) client de plus de ' || s.receivable_days || ' jours : ' || r.amt || ' ' || r.currency || ' à relancer.');
    end loop;
  end if;
  if app.analytics_can(p_company, 'finance') then
    for r in select currency, count(*) n, sum(balance) amt from (
               select currency, balance, due_date from public.finance_entries where company_id = p_company and kind = 'expense' and status = 'validated' and balance > 0
               union all select currency, balance, due_date from public.finance_obligations where company_id = p_company and direction = 'payable' and status = 'active' and balance > 0) d
             where due_date is not null and due_date <= current_date + s.debt_due_days group by currency loop
      v := v || jsonb_build_object('kind', 'debts_due', 'level', 'info', 'section', 'finance',
        'text', r.n || ' dette(s) à payer dans les ' || s.debt_due_days || ' jours ou déjà échues : ' || r.amt || ' ' || r.currency || '.');
    end loop;
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- 17. Qualité et fiabilité des données (contrôles de cohérence)
-- ---------------------------------------------------------------------
create or replace function public.data_quality_checks(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb := '[]'::jsonb;
  v_hours int;
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  select coalesce((select transfer_overdue_hours from public.stock_settings where company_id = p_company), 48) into v_hours;
  if app.analytics_can(p_company, 'stock') or app.analytics_can(p_company, 'sales') then
    v := v || (select jsonb_build_object('code', 'sale_over_stock', 'label', 'Sorties (ventes) supérieures au stock disponible (stock négatif)', 'section', 'stock',
      'count', count(*), 'samples', coalesce(jsonb_agg(app.depot_label(depot_id) || ' (' || state || ')'), '[]'::jsonb))
      from (select depot_id, state from public.stock_movements where company_id = p_company group by 1, 2 having sum(quantity_kg) < 0) x);
    v := v || (select jsonb_build_object('code', 'transfer_not_received', 'label', 'Transferts non réceptionnés après ' || v_hours || ' h', 'section', 'stock',
      'count', count(*), 'samples', coalesce(jsonb_agg(number), '[]'::jsonb))
      from public.stock_transfers where company_id = p_company and status in ('in_transit', 'partially_received') and departed_at < now() - make_interval(hours => v_hours));
  end if;
  if app.analytics_can(p_company, 'purchases') then
    v := v || (select jsonb_build_object('code', 'purchase_overpaid', 'label', 'Achats payés au-delà du montant dû', 'section', 'purchases',
      'count', count(*), 'samples', coalesce(jsonb_agg(number), '[]'::jsonb))
      from (select number from public.purchases where company_id = p_company and status = 'validated' and balance < 0 limit 20) x);
    v := v || (select jsonb_build_object('code', 'purchase_without_depot', 'label', 'Achats validés sans dépôt', 'section', 'purchases',
      'count', count(*), 'samples', coalesce(jsonb_agg(number), '[]'::jsonb))
      from (select number from public.purchases where company_id = p_company and status = 'validated' and depot_id is null limit 20) x);
  end if;
  if app.analytics_can(p_company, 'sales') then
    v := v || (select jsonb_build_object('code', 'sale_overpaid', 'label', 'Ventes encaissées au-delà du montant dû', 'section', 'sales',
      'count', count(*), 'samples', coalesce(jsonb_agg(number), '[]'::jsonb))
      from (select number from public.sales where company_id = p_company and status = 'validated' and balance < 0 limit 20) x);
  end if;
  if app.analytics_can(p_company, 'drying') then
    v := v || (select jsonb_build_object('code', 'lot_without_initial', 'label', 'Lots sans quantité initiale', 'section', 'drying',
      'count', count(*), 'samples', coalesce(jsonb_agg(number), '[]'::jsonb))
      from (select number from public.drying_lots where company_id = p_company and status <> 'cancelled' and coalesce(initial_kg, 0) <= 0
              and status not in ('preparation') limit 20) x);
    v := v || (select jsonb_build_object('code', 'drying_without_final', 'label', 'Séchages terminés sans poids final', 'section', 'drying',
      'count', count(*), 'samples', coalesce(jsonb_agg(number), '[]'::jsonb))
      from (select number from public.drying_lots where company_id = p_company and status in ('dried', 'available', 'closed') and final_kg is null limit 20) x);
  end if;
  if app.analytics_can(p_company, 'finance') then
    v := v || (select jsonb_build_object('code', 'expense_without_category', 'label', 'Dépenses sans catégorie', 'section', 'finance',
      'count', count(*), 'samples', coalesce(jsonb_agg(number), '[]'::jsonb))
      from (select number from public.finance_entries where company_id = p_company and category_id is null and status <> 'cancelled' limit 20) x);
    v := v || (select jsonb_build_object('code', 'cash_inconsistent', 'label', 'Caisses au solde incohérent (négatif ou opération en conflit)', 'section', 'finance',
      'count', count(*), 'samples', coalesce(jsonb_agg(name), '[]'::jsonb))
      from (select a.name from public.cash_accounts a where a.company_id = p_company and a.status = 'active'
              and (app.account_balance(a.id) < 0 or exists (select 1 from public.finance_movements m where m.account_id = a.id and m.status = 'active' and m.conflict))) x);
  end if;
  return (select coalesce(jsonb_agg(x || jsonb_build_object('status', case when (x ->> 'count')::int = 0 then 'ok' else 'warning' end)), '[]'::jsonb)
          from jsonb_array_elements(v) x);
end;
$$;

-- ---------------------------------------------------------------------
-- 18. Points d'entrée : une partie, le tableau de bord général
-- ---------------------------------------------------------------------
create or replace function public.analytics_section(p_company uuid, p_section text, p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from date := coalesce(p_from, date_trunc('month', current_date)::date);
  v_to date := coalesce(p_to, current_date);
  f jsonb := coalesce(p_filters, '{}'::jsonb);
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  if v_from > v_to then raise exception 'Période invalide : la date de début est après la date de fin.' using errcode = '22023'; end if;
  -- Un utilisateur sans droit de consultation des achats ne filtre que sur lui-même.
  if not app.analytics_can(p_company, 'buyers') and nullif(f ->> 'buyer_id', '') is not null and (f ->> 'buyer_id')::uuid <> auth.uid() then
    raise exception 'Vous ne pouvez filtrer que sur vos propres opérations.' using errcode = '42501';
  end if;
  return case p_section
    when 'purchases' then app.an_purchases(p_company, v_from, v_to, f)
    when 'drying' then app.an_drying(p_company, v_from, v_to, f)
    when 'stock' then app.an_stock(p_company, f)
    when 'sales' then app.an_sales(p_company, v_from, v_to, f)
    when 'finance' then app.an_finance(p_company, v_from, v_to, f)
    when 'profit' then app.an_profit(p_company, v_from, v_to, f)
    when 'buyers' then app.an_buyers(p_company, v_from, v_to, f)
    when 'zones' then app.an_zones(p_company, v_from, v_to, f)
    else null end || jsonb_build_object('section', p_section, 'from', v_from, 'to', v_to, 'generated_at', now());
end;
$$;

create or replace function public.analytics_dashboard(p_company uuid, p_from date default null, p_to date default null, p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from date := coalesce(p_from, date_trunc('month', current_date)::date);
  v_to date := coalesce(p_to, current_date);
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_fin jsonb;
  v_quality jsonb;
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  if v_from > v_to then raise exception 'Période invalide : la date de début est après la date de fin.' using errcode = '22023'; end if;
  if not app.analytics_can(p_company, 'buyers') and nullif(f ->> 'buyer_id', '') is not null and (f ->> 'buyer_id')::uuid <> auth.uid() then
    raise exception 'Vous ne pouvez filtrer que sur vos propres opérations.' using errcode = '42501';
  end if;
  v_fin := app.an_finance(p_company, v_from, v_to, f);
  v_quality := public.data_quality_checks(p_company);
  return jsonb_build_object(
    'company', (select name from public.companies where id = p_company), 'from', v_from, 'to', v_to, 'generated_at', now(),
    'currency', app.analytics_currency(p_company, f),
    'purchases', app.an_purchases(p_company, v_from, v_to, f) - 'series' - 'by_supplier',
    'drying', app.an_drying(p_company, v_from, v_to, f) - 'lots' - 'compare',
    'stock', app.an_stock(p_company, f) - 'by_lot' - 'inventory_gaps_90d',
    'sales', app.an_sales(p_company, v_from, v_to, f) - 'series' - 'by_seller',
    'finance', case when v_fin ? 'restricted' then v_fin else jsonb_build_object('status', v_fin ->> 'status',
      'balances', v_fin -> 'dashboard' -> 'balances', 'receivables', v_fin -> 'dashboard' -> 'receivables', 'debts', v_fin -> 'dashboard' -> 'debts',
      'receipts', (select coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'amount', s::text)), '[]'::jsonb) from (
          select x ->> 'currency' currency, sum((x ->> 'amount')::numeric) s from jsonb_array_elements(v_fin -> 'receipts_by_origin') x group by 1) t),
      'expenses', (select coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'committed', c::text, 'paid', p::text)), '[]'::jsonb) from (
          select x ->> 'currency' currency, sum((x ->> 'committed')::numeric) c, sum((x ->> 'paid')::numeric) p from jsonb_array_elements(v_fin -> 'expenses_by_category') x group by 1) t),
      'note', v_fin ->> 'note') end,
    'profit', case when app.analytics_can(p_company, 'profit') then jsonb_build_object('status', 'estimated',
      'income_statement', public.income_statement(p_company, v_from, v_to, jsonb_strip_nulls(jsonb_build_object('depot_id', nullif(f ->> 'depot_id', '')))),
      'cost_per_dry_kg', app.kpi_value(p_company, 'cost_per_dry_kg', v_from, v_to, f, app.analytics_currency(p_company, f))::text,
      'avg_purchase_price', app.kpi_value(p_company, 'avg_purchase_price', v_from, v_to, f, app.analytics_currency(p_company, f))::text,
      'avg_sale_price', app.kpi_value(p_company, 'avg_sale_price', v_from, v_to, f, app.analytics_currency(p_company, f))::text)
      else app.restricted('rentabilité') end,
    'alerts', public.analytics_alerts(p_company),
    'quality_issues', (select count(*) from jsonb_array_elements(v_quality) x where x ->> 'status' = 'warning'),
    'quality', v_quality);
end;
$$;

-- ---------------------------------------------------------------------
-- 19. Rapports de gestion (PDF / Excel) : indicateurs, tableau, observations, synthèse
-- ---------------------------------------------------------------------
create or replace function public.analytics_report(p_company uuid, p_kind text, p_from date default null, p_to date default null, p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from date := coalesce(p_from, date_trunc('month', current_date)::date);
  v_to date := coalesce(p_to, current_date);
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_cur public.currency_code := app.analytics_currency(p_company, f);
  d jsonb;
  v_title text;
  v_cols jsonb;
  v_rows jsonb := '[]'::jsonb;
  v_ind jsonb := '[]'::jsonb;
  v_obs jsonb := '[]'::jsonb;
  v_sum text;
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  if p_kind in ('purchases_daily', 'purchases_weekly', 'purchases_monthly') then
    d := app.an_purchases(p_company, v_from, v_to, f || jsonb_build_object('bucket', case p_kind when 'purchases_daily' then 'day' when 'purchases_weekly' then 'week' else 'month' end));
    if d ? 'restricted' then raise exception '%', d ->> 'note' using errcode = '42501'; end if;
    v_title := case p_kind when 'purchases_daily' then 'Rapport journalier des achats' when 'purchases_weekly' then 'Rapport hebdomadaire des achats' else 'Rapport mensuel des achats' end;
    v_cols := '["Période","Devise","Kg","Montant","Prix moyen / kg"]';
    select coalesce(jsonb_agg(jsonb_build_array(to_char((x ->> 'period')::date, 'DD/MM/YYYY'), x ->> 'currency', x ->> 'kg', x ->> 'amount', x ->> 'avg_price')), '[]'::jsonb)
      into v_rows from jsonb_array_elements(d -> 'series') x;
    v_ind := jsonb_build_array(jsonb_build_array('Nombre d’achats', d ->> 'count'), jsonb_build_array('Quantité achetée (kg)', d ->> 'kg'));
    select v_ind || coalesce(jsonb_agg(jsonb_build_array('Montant (' || (x ->> 'currency') || ') · prix moyen · min–max',
        (x ->> 'amount') || ' · ' || coalesce(x ->> 'avg_price', '—') || ' · ' || (x ->> 'min_price') || '–' || (x ->> 'max_price'))), '[]'::jsonb)
      into v_ind from jsonb_array_elements(d -> 'by_currency') x;
    select coalesce(jsonb_agg('Zone la plus active : ' || (x ->> 'name') || ' (' || (x ->> 'kg') || ' kg).'), '[]'::jsonb) into v_obs
      from (select x from jsonb_array_elements(d -> 'by_zone') x limit 1) t;
    v_sum := (d ->> 'count') || ' achat(s) validé(s) pour ' || (d ->> 'kg') || ' kg sur la période.';
  elsif p_kind in ('drying', 'yield') then
    d := app.an_drying(p_company, v_from, v_to, f);
    if d ? 'restricted' then raise exception '%', d ->> 'note' using errcode = '42501'; end if;
    v_ind := jsonb_build_array(jsonb_build_array('Envoyé au séchage (kg humides)', d ->> 'sent_wet_kg'), jsonb_build_array('Lots terminés', d ->> 'finished_count'),
      jsonb_build_array('Poids humide des lots terminés', d ->> 'initial_kg'), jsonb_build_array('Poids sec théorique', coalesce(d ->> 'theoretical_final_kg', 'non disponible')),
      jsonb_build_array('Poids sec réel', d ->> 'final_kg'), jsonb_build_array('Perte théorique (kg)', coalesce(d ->> 'theoretical_loss_kg', 'non disponible')),
      jsonb_build_array('Perte réelle (kg)', coalesce(d ->> 'real_loss_kg', 'non disponible')), jsonb_build_array('Rendement pondéré (%)', coalesce(d ->> 'yield_pct', 'non disponible')),
      jsonb_build_array('Humidité initiale moyenne (%)', coalesce(d ->> 'avg_moisture_pct', 'non disponible')), jsonb_build_array('Durée moyenne (jours)', coalesce(d ->> 'avg_days', 'non disponible')),
      jsonb_build_array('Lots en cours', d ->> 'in_progress_count'), jsonb_build_array('Poids estimé des lots en cours', coalesce(d ->> 'in_progress_estimated_kg', 'non disponible')));
    if p_kind = 'drying' then
      v_title := 'Rapport de séchage';
      v_cols := '["Lot","Statut","Humide (kg)","Humidité %","Sec théorique","Sec réel","Perte théorique","Perte réelle","Rendement %","Jours"]';
      select coalesce(jsonb_agg(jsonb_build_array(x ->> 'number', x ->> 'status', x ->> 'initial_kg', x ->> 'initial_moisture', x ->> 'theoretical_final_kg', x ->> 'final_kg',
          x ->> 'theoretical_loss_kg', x ->> 'real_loss_kg', x ->> 'yield_pct', x ->> 'days')), '[]'::jsonb) into v_rows from jsonb_array_elements(d -> 'lots') x;
    else
      v_title := 'Rapport de rendement';
      v_cols := '["Critère","Groupe","Lots","Humide (kg)","Sec (kg)","Rendement %"]';
      select coalesce(jsonb_agg(jsonb_build_array(case k when 'zone' then 'Zone' when 'quality' then 'Qualité' when 'method' then 'Méthode' when 'depot' then 'Dépôt' else 'Mois' end,
          x ->> 'name', x ->> 'lots', x ->> 'initial_kg', x ->> 'final_kg', x ->> 'yield_pct')), '[]'::jsonb)
        into v_rows from jsonb_each(d -> 'compare') e(k, arr) cross join lateral jsonb_array_elements(arr) x;
    end if;
    if (d ->> 'missing_final_weight')::int > 0 then v_obs := v_obs || to_jsonb((d ->> 'missing_final_weight') || ' lot(s) terminé(s) sans poids final : rendement incomplet.'); end if;
    v_obs := v_obs || to_jsonb('Rendement pondéré par les volumes (Σ sec ÷ Σ humide), et non moyenne des pourcentages.'::text);
    v_sum := coalesce('Rendement pondéré de ' || (d ->> 'yield_pct') || ' % sur ' || (d ->> 'finished_count') || ' lot(s) terminé(s).', 'Aucun lot terminé sur la période : rendement non disponible.');
  elsif p_kind = 'stock' then
    d := app.an_stock(p_company, f);
    if d ? 'restricted' then raise exception '%', d ->> 'note' using errcode = '42501'; end if;
    v_title := 'Rapport des stocks';
    v_cols := '["Dépôt","Humide","Séchage","Sec","Transit","Réservé","Disponible","Jours de couverture"]';
    select coalesce(jsonb_agg(jsonb_build_array(x ->> 'name', x ->> 'wet', x ->> 'drying', x ->> 'dry', x ->> 'transit', x ->> 'reserved', x ->> 'available', coalesce(x ->> 'days_of_cover', '—'))), '[]'::jsonb)
      into v_rows from jsonb_array_elements(d -> 'by_depot') x;
    v_ind := jsonb_build_array(jsonb_build_array('Stock physique total (kg)', d ->> 'total_kg'), jsonb_build_array('Stock humide', d ->> 'wet_kg'), jsonb_build_array('Stock sec', d ->> 'dry_kg'),
      jsonb_build_array('En transit', d ->> 'transit_kg'), jsonb_build_array('Réservé', d ->> 'reserved_kg'), jsonb_build_array('Disponible à la vente', d ->> 'available_kg'));
    select v_ind || coalesce(jsonb_agg(jsonb_build_array('Valeur ' || case x ->> 'stage' when 'wet' then 'stock humide' else 'stock sec' end || ' (' || (x ->> 'currency') || ')', x ->> 'amount')), '[]'::jsonb)
      into v_ind from jsonb_array_elements(d -> 'value') x;
    select v_obs || coalesce(jsonb_agg(to_jsonb('Lot ' || (x ->> 'number') || ' stocké depuis ' || (x ->> 'days') || ' jours.')), '[]'::jsonb) into v_obs
      from jsonb_array_elements(d -> 'by_lot') x where (x ->> 'old')::boolean;
    if jsonb_array_length(d -> 'transfers_open') > 0 then v_obs := v_obs || to_jsonb(jsonb_array_length(d -> 'transfers_open') || ' transfert(s) pas encore réceptionné(s).'); end if;
    v_sum := 'Stock physique de ' || (d ->> 'total_kg') || ' kg, dont ' || (d ->> 'available_kg') || ' kg disponibles à la vente.';
  elsif p_kind = 'sales' then
    d := app.an_sales(p_company, v_from, v_to, f);
    if d ? 'restricted' then raise exception '%', d ->> 'note' using errcode = '42501'; end if;
    v_title := 'Rapport des ventes';
    v_cols := '["Client","Devise","Ventes","Kg","Chiffre d’affaires"]';
    select coalesce(jsonb_agg(jsonb_build_array(x ->> 'name', x ->> 'currency', x ->> 'count', x ->> 'kg', x ->> 'revenue')), '[]'::jsonb) into v_rows from jsonb_array_elements(d -> 'by_customer') x;
    v_ind := jsonb_build_array(jsonb_build_array('Nombre de ventes', d ->> 'count'), jsonb_build_array('Quantité vendue (kg)', d ->> 'kg'));
    select v_ind || coalesce(jsonb_agg(jsonb_build_array('CA (' || (x ->> 'currency') || ') · prix moyen · encaissé · reste',
        (x ->> 'revenue') || ' · ' || coalesce(x ->> 'avg_price', '—') || ' · ' || (x ->> 'collected') || ' · ' || (x ->> 'outstanding'))), '[]'::jsonb)
      into v_ind from jsonb_array_elements(d -> 'by_currency') x;
    select coalesce(jsonb_agg(to_jsonb('Prix moyen de vente ' || coalesce(x ->> 'avg_price', '—') || ' contre prix moyen d’achat ' || coalesce(x ->> 'avg_purchase_price', '—')
        || ' ' || (x ->> 'currency') || '/kg (le kg vendu est sec, le kg acheté est humide : comparez avec le coût de revient).')), '[]'::jsonb) into v_obs
      from jsonb_array_elements(d -> 'by_currency') x;
    v_sum := (d ->> 'count') || ' vente(s) pour ' || (d ->> 'kg') || ' kg. Le chiffre d’affaires n’est pas un bénéfice.';
  elsif p_kind = 'finance' then
    d := app.an_finance(p_company, v_from, v_to, f);
    if d ? 'restricted' then raise exception '%', d ->> 'note' using errcode = '42501'; end if;
    v_title := 'Rapport financier';
    v_cols := '["Type","Libellé","Devise","Montant","Payé","Reste à payer"]';
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
      select jsonb_build_array('Recette', x ->> 'origin', x ->> 'currency', x ->> 'amount', x ->> 'amount', '0') r from jsonb_array_elements(d -> 'receipts_by_origin') x
      union all select jsonb_build_array('Dépense', x ->> 'category', x ->> 'currency', x ->> 'committed', x ->> 'paid', x ->> 'unpaid') from jsonb_array_elements(d -> 'expenses_by_category') x) t;
    select coalesce(jsonb_agg(jsonb_build_array('Solde ' || (x ->> 'kind') || ' (' || (x ->> 'currency') || ')', x ->> 'balance')), '[]'::jsonb) into v_ind
      from jsonb_array_elements(coalesce(d -> 'dashboard' -> 'balances', '[]'::jsonb)) x;
    v_obs := jsonb_build_array(d ->> 'note');
    v_sum := 'Recettes, dépenses engagées et payées de la période, soldes séparés en FC et en USD.';
  elsif p_kind = 'profitability' then
    d := app.an_profit(p_company, v_from, v_to, f);
    if d ? 'restricted' then raise exception '%', d ->> 'note' using errcode = '42501'; end if;
    v_title := 'Rapport de rentabilité (' || v_cur || ')';
    v_cols := '["Lot","Statut","Nature","Sec (kg)","Coût / kg sec","Vendu (kg)","Chiffre d’affaires","Marge","Marge %"]';
    select coalesce(jsonb_agg(jsonb_build_array(x ->> 'number', x ->> 'status', case x ->> 'kind' when 'real' then 'réelle' when 'estimated' then 'estimée' else 'non disponible' end,
        x ->> 'final_kg', x ->> 'cost_per_kg', x ->> 'sold_kg', x ->> 'revenue', x ->> 'margin', x ->> 'margin_pct')), '[]'::jsonb) into v_rows from jsonb_array_elements(d -> 'by_lot') x;
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_ind from (
      select jsonb_build_array(k || ' (' || (x ->> 'currency') || ')', x ->> key) r
      from jsonb_array_elements(d -> 'income_statement' -> 'by_currency') x
      cross join (values ('Chiffre d’affaires', 'revenue'), ('Coût des ventes', 'cost_of_sales'), ('Marge brute', 'gross_margin'), ('Charges d’exploitation', 'operating'),
                         ('Résultat estimé', 'net_result'), ('Résultat réalisé', 'realized_net'), ('Résultat prévisionnel', 'forecast_net')) c(k, key)) t;
    v_obs := d -> 'notes';
    v_sum := 'Marges par lot en ' || v_cur || ' ; une marge n’est jamais attribuée à un fournisseur quand son cacao a été mélangé dans un lot.';
  elsif p_kind = 'debts' then
    if not (app.analytics_can(p_company, 'finance') or app.analytics_can(p_company, 'sales')) then raise exception 'Permission « finance.read » requise.' using errcode = '42501'; end if;
    v_title := 'Rapport des dettes et créances';
    v_cols := '["Type","Numéro","Tiers","Devise","Reste","Échéance"]';
    select coalesce(jsonb_agg(r order by o), '[]'::jsonb) into v_rows from (
      select 1 o, jsonb_build_array('Créance client', s.number, c.name, s.currency, s.balance::text, coalesce(to_char(s.due_date, 'DD/MM/YYYY'), '—')) r
        from public.sales s join public.customers c on c.id = s.customer_id where s.company_id = p_company and s.status = 'validated' and s.balance > 0
      union all select 2, jsonb_build_array('Avance fournisseur', a.number, sp.name, a.currency, a.remaining_amount::text, '—')
        from public.supplier_advances a join public.suppliers sp on sp.id = a.supplier_id where a.company_id = p_company and a.status = 'active' and a.remaining_amount > 0
      union all select 3, jsonb_build_array('Dette fournisseur', p.number, sp.name, p.currency, p.balance::text, '—')
        from public.purchases p join public.suppliers sp on sp.id = p.supplier_id where p.company_id = p_company and p.status = 'validated' and p.balance > 0
      union all select 4, jsonb_build_array('Dépense à payer', e.number, coalesce(e.counterparty, '—'), e.currency, e.balance::text, coalesce(to_char(e.due_date, 'DD/MM/YYYY'), '—'))
        from public.finance_entries e where e.company_id = p_company and e.kind = 'expense' and e.status = 'validated' and e.balance > 0 and app.analytics_can(p_company, 'finance')
      union all select 5, jsonb_build_array(case o.direction when 'payable' then 'Autre dette' else 'Autre créance' end, o.number, o.counterparty, o.currency, o.balance::text,
          coalesce(to_char(o.due_date, 'DD/MM/YYYY'), '—'))
        from public.finance_obligations o where o.company_id = p_company and o.status = 'active' and o.balance > 0 and app.analytics_can(p_company, 'finance')) t;
    select coalesce(jsonb_agg(jsonb_build_array(z.t || ' (' || z.c || ')', z.s::text)), '[]'::jsonb) into v_ind from (
      select x ->> 0 t, x ->> 3 c, sum((x ->> 4)::numeric) s from jsonb_array_elements(v_rows) x group by 1, 2) z;
    v_sum := jsonb_array_length(v_rows) || ' ligne(s) ouvertes : ce que l’entreprise doit et ce qu’on lui doit, par devise.';
  elsif p_kind = 'buyers' then
    d := app.an_buyers(p_company, v_from, v_to, f);
    if d ? 'restricted' then raise exception '%', d ->> 'note' using errcode = '42501'; end if;
    v_title := 'Rapport des acheteurs';
    v_cols := '["Rang","Acheteur","Kg","Achats","Score","Régularité %","Budget respecté","Au-dessus du prix max"]';
    select coalesce(jsonb_agg(jsonb_build_array(x ->> 'rank', x ->> 'name', x -> 'stats' ->> 'kg', x -> 'stats' ->> 'purchases', x ->> 'score', x ->> 'regularity_pct',
        case when (x ->> 'budget_respected')::boolean then 'oui' else 'non' end, x -> 'stats' ->> 'above_max')), '[]'::jsonb) into v_rows from jsonb_array_elements(d -> 'buyers') x;
    v_obs := jsonb_build_array(d ->> 'note');
    v_sum := jsonb_array_length(d -> 'buyers') || ' acheteur(s) classé(s) sur plusieurs critères.';
  elsif p_kind = 'zones' then
    d := app.an_zones(p_company, v_from, v_to, f);
    if d ? 'restricted' then raise exception '%', d ->> 'note' using errcode = '42501'; end if;
    v_title := 'Rapport des zones (' || v_cur || ')';
    v_cols := '["Zone","Kg achetés","Prix moyen","Humidité %","Transport / kg sec","Rendement %","Coût kg sec","Prix de vente","Marge / kg"]';
    select coalesce(jsonb_agg(jsonb_build_array(x ->> 'name', x ->> 'kg', x ->> 'avg_price', x ->> 'avg_humidity', x ->> 'transport_per_dry_kg', x ->> 'yield_pct',
        x ->> 'cost_per_dry_kg', x ->> 'avg_sale_price', x ->> 'margin_per_kg')), '[]'::jsonb) into v_rows from jsonb_array_elements(d -> 'zones') x;
    v_obs := jsonb_build_array(d ->> 'note');
    select coalesce('Meilleure marge par kg : ' || (x ->> 'name') || ' (' || (x ->> 'margin_per_kg') || ' ' || v_cur || '/kg).', 'Marges par zone non disponibles sur la période.') into v_sum
      from jsonb_array_elements(d -> 'zones') x where x ->> 'margin_per_kg' is not null order by (x ->> 'margin_per_kg')::numeric desc limit 1;
    v_sum := coalesce(v_sum, 'Marges par zone non disponibles sur la période.');
  elsif p_kind = 'general' then
    d := public.analytics_dashboard(p_company, v_from, v_to, f);
    v_title := 'Rapport général de l’entreprise';
    v_cols := '["Domaine","Indicateur","Valeur"]';
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
      select jsonb_build_array('Achats', 'Quantité achetée (kg)', d -> 'purchases' ->> 'kg') r where not d -> 'purchases' ? 'restricted'
      union all select jsonb_build_array('Achats', 'Montant (' || (x ->> 'currency') || ') · prix moyen', (x ->> 'amount') || ' · ' || coalesce(x ->> 'avg_price', '—'))
        from jsonb_array_elements(coalesce(d -> 'purchases' -> 'by_currency', '[]'::jsonb)) x
      union all select jsonb_build_array('Séchage', 'Rendement pondéré (%)', coalesce(d -> 'drying' ->> 'yield_pct', 'non disponible')) where not d -> 'drying' ? 'restricted'
      union all select jsonb_build_array('Séchage', 'Perte réelle (kg)', coalesce(d -> 'drying' ->> 'real_loss_kg', 'non disponible')) where not d -> 'drying' ? 'restricted'
      union all select jsonb_build_array('Stocks', 'Stock physique / disponible (kg)', (d -> 'stock' ->> 'total_kg') || ' / ' || (d -> 'stock' ->> 'available_kg')) where not d -> 'stock' ? 'restricted'
      union all select jsonb_build_array('Ventes', 'Quantité vendue (kg)', d -> 'sales' ->> 'kg') where not d -> 'sales' ? 'restricted'
      union all select jsonb_build_array('Ventes', 'CA (' || (x ->> 'currency') || ') · encaissé · reste', (x ->> 'revenue') || ' · ' || (x ->> 'collected') || ' · ' || (x ->> 'outstanding'))
        from jsonb_array_elements(coalesce(d -> 'sales' -> 'by_currency', '[]'::jsonb)) x
      union all select jsonb_build_array('Finance', 'Solde ' || (x ->> 'kind') || ' (' || (x ->> 'currency') || ')', x ->> 'balance')
        from jsonb_array_elements(coalesce(d -> 'finance' -> 'balances', '[]'::jsonb)) x
      union all select jsonb_build_array('Rentabilité', k || ' (' || (x ->> 'currency') || ')', x ->> key)
        from jsonb_array_elements(coalesce(d -> 'profit' -> 'income_statement' -> 'by_currency', '[]'::jsonb)) x
        cross join (values ('Marge brute', 'gross_margin'), ('Résultat estimé', 'net_result'), ('Résultat réalisé', 'realized_net')) c(k, key)) t;
    select coalesce(jsonb_agg(to_jsonb(x ->> 'text')), '[]'::jsonb) into v_obs from jsonb_array_elements(d -> 'alerts') x;
    v_sum := 'Synthèse de la période : ' || (d ->> 'quality_issues') || ' contrôle(s) de cohérence à vérifier, ' || jsonb_array_length(d -> 'alerts') || ' alerte(s).';
  else
    raise exception 'Rapport inconnu : %', p_kind using errcode = '22023';
  end if;
  return jsonb_build_object('title', v_title, 'company', (select name from public.companies where id = p_company), 'from', v_from, 'to', v_to,
    'generated_at', now(), 'columns', v_cols, 'rows', v_rows, 'indicators', v_ind, 'observations', v_obs, 'summary', v_sum);
end;
$$;

-- ---------------------------------------------------------------------
-- 20. Réglages des seuils et des objectifs d'indicateurs
-- ---------------------------------------------------------------------
create or replace function public.save_analytics_settings(p_company uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.assert_permission(auth.uid(), p_company, 'analytics.settings');
  insert into public.analytics_settings (company_id, max_purchase_price_usd, max_purchase_price_cdf, max_cost_per_kg_usd, max_cost_per_kg_cdf, min_yield_pct,
    yield_drop_points, loss_increase_pct, min_margin_pct, receivable_days, debt_due_days, performance_drop_pct, updated_by)
  values (p_company, nullif(p_data ->> 'max_purchase_price_usd', '')::numeric, nullif(p_data ->> 'max_purchase_price_cdf', '')::numeric,
    nullif(p_data ->> 'max_cost_per_kg_usd', '')::numeric, nullif(p_data ->> 'max_cost_per_kg_cdf', '')::numeric, nullif(p_data ->> 'min_yield_pct', '')::numeric,
    coalesce(nullif(p_data ->> 'yield_drop_points', '')::numeric, 5), coalesce(nullif(p_data ->> 'loss_increase_pct', '')::numeric, 30),
    coalesce(nullif(p_data ->> 'min_margin_pct', '')::numeric, 5), coalesce(nullif(p_data ->> 'receivable_days', '')::int, 60),
    coalesce(nullif(p_data ->> 'debt_due_days', '')::int, 7), coalesce(nullif(p_data ->> 'performance_drop_pct', '')::numeric, 30), auth.uid())
  on conflict (company_id) do update set max_purchase_price_usd = excluded.max_purchase_price_usd, max_purchase_price_cdf = excluded.max_purchase_price_cdf,
    max_cost_per_kg_usd = excluded.max_cost_per_kg_usd, max_cost_per_kg_cdf = excluded.max_cost_per_kg_cdf, min_yield_pct = excluded.min_yield_pct,
    yield_drop_points = excluded.yield_drop_points, loss_increase_pct = excluded.loss_increase_pct, min_margin_pct = excluded.min_margin_pct,
    receivable_days = excluded.receivable_days, debt_due_days = excluded.debt_due_days, performance_drop_pct = excluded.performance_drop_pct,
    updated_by = auth.uid(), updated_at = now();
end;
$$;

create or replace function public.save_kpi_target(p_company uuid, p_code text, p_currency public.currency_code, p_target numeric, p_alert_min numeric, p_alert_max numeric)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.assert_permission(auth.uid(), p_company, 'analytics.settings');
  if p_target is null and p_alert_min is null and p_alert_max is null then
    delete from public.kpi_targets where company_id = p_company and code = p_code and currency is not distinct from p_currency;
    return;
  end if;
  insert into public.kpi_targets (company_id, code, currency, target, alert_min, alert_max, updated_by)
  values (p_company, p_code, p_currency, p_target, p_alert_min, p_alert_max, auth.uid())
  on conflict on constraint kpi_targets_key do update set target = excluded.target, alert_min = excluded.alert_min, alert_max = excluded.alert_max,
    updated_by = auth.uid(), updated_at = now();
end;
$$;

-- ---------------------------------------------------------------------
-- 21. Droits d'exécution
-- ---------------------------------------------------------------------
revoke all on function app.analytics_can(uuid, text), app.analytics_currency(uuid, jsonb),
  app.an_purchase_rows(uuid, date, date, jsonb), app.an_sale_rows(uuid, date, date, jsonb), app.an_lot_rows(uuid, jsonb), app.lot_total_cost(uuid, public.currency_code, date),
  app.an_purchases(uuid, date, date, jsonb), app.an_drying(uuid, date, date, jsonb), app.an_stock(uuid, jsonb),
  app.an_sales(uuid, date, date, jsonb), app.an_finance(uuid, date, date, jsonb), app.an_lot_profit(uuid, date, date, jsonb, public.currency_code),
  app.an_profit(uuid, date, date, jsonb), app.an_buyers(uuid, date, date, jsonb), app.an_zones(uuid, date, date, jsonb),
  app.kpi_value(uuid, text, date, date, jsonb, public.currency_code), app.period_metrics(uuid, date, date, jsonb, public.currency_code) from public;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.analytics_kpis(uuid, date, date, jsonb)', 'public.analytics_compare(uuid, date, date, date, date, jsonb)', 'public.analytics_alerts(uuid)',
    'public.data_quality_checks(uuid)', 'public.analytics_section(uuid, text, date, date, jsonb)', 'public.analytics_dashboard(uuid, date, date, jsonb)',
    'public.analytics_report(uuid, text, date, date, jsonb)', 'public.save_analytics_settings(uuid, jsonb)',
    'public.save_kpi_target(uuid, text, public.currency_code, numeric, numeric, numeric)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
