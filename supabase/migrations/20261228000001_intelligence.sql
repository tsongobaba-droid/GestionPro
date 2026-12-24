-- =====================================================================
-- CACAO PROFIT — Migration 19 (Prompt 11) : CACAO PROFIT INTELLIGENCE.
-- Simulations d'achat enregistrées (privées par défaut), contexte historique pour
-- l'estimation corrigée du rendement, comparaison des zones et des fournisseurs,
-- capacité d'achat, assistant d'analyse (moteur interne déterministe), précision des
-- simulations et rapports intelligents.
--
-- Principes : aucune nouvelle saisie de données existantes ; calculs documentés ;
-- jamais de valeur inventée ; une recommandation ne déclenche jamais d'achat ni de
-- paiement ; aucune donnée d'une autre entreprise ; les analyses sensibles sont journalisées.
-- Les formules de simulation sont dans packages/core/src/intelligence (hors connexion).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Permissions existantes (module « intelligence ») : compléments de rôles
-- ---------------------------------------------------------------------
insert into public.role_permissions (role_id, permission_code)
select r.id, x.code
from public.roles r
join (values
  ('gestionnaire', 'intelligence.recommendations'),
  ('responsable_financier', 'intelligence.simulate'), ('responsable_financier', 'intelligence.analyses'),
  ('responsable_financier', 'intelligence.recommendations')
) as x(role_code, code) on x.role_code = r.code
where r.is_system
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 2. Simulations (privées par défaut) et journal des analyses sensibles
-- ---------------------------------------------------------------------
create table public.simulations (
  id                uuid primary key,
  company_id        uuid not null references public.companies (id) on delete cascade,
  number            text not null,
  created_by        uuid not null references auth.users (id),
  kind              text not null check (kind in ('purchase', 'max_price', 'scenarios', 'sale_price', 'break_even', 'opportunities', 'yield')),
  title             text check (title is null or char_length(btrim(title)) <= 120),
  zone_id           uuid,
  supplier_id       uuid,
  quantity_kg       numeric(14,3) check (quantity_kg is null or quantity_kg > 0),
  moisture_pct      numeric(5,2) check (moisture_pct is null or moisture_pct between 0 and 99.99),
  target_moisture   numeric(5,2) check (target_moisture is null or target_moisture between 0 and 99.99),
  unit_price        numeric(14,4) check (unit_price is null or unit_price >= 0),
  currency          public.currency_code,
  costs_total       numeric(18,2) check (costs_total is null or costs_total >= 0),
  sale_price        numeric(14,4) check (sale_price is null or sale_price >= 0),
  yield_pct         numeric(6,2),
  yield_source      text check (yield_source is null or yield_source in ('theoretical', 'corrected', 'manual')),
  predicted_dry_kg  numeric(14,3),
  predicted_cost_per_kg numeric(14,4),
  predicted_profit  numeric(18,2),
  risk_level        text check (risk_level is null or risk_level in ('low', 'moderate', 'high', 'very_high')),
  inputs            jsonb not null default '{}'::jsonb,
  results           jsonb not null default '{}'::jsonb,
  decision          text not null default 'pending' check (decision in ('pending', 'bought', 'negotiated', 'refused', 'waiting')),
  purchase_id       uuid,
  shared            boolean not null default false,
  notes             text check (notes is null or char_length(notes) <= 1000),
  client_created_at timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (company_id, number),
  foreign key (company_id, zone_id) references public.zones (company_id, id),
  foreign key (company_id, supplier_id) references public.suppliers (company_id, id),
  foreign key (company_id, purchase_id) references public.purchases (company_id, id)
);
create index simulations_user_idx on public.simulations (company_id, created_by, created_at desc);
create index simulations_purchase_idx on public.simulations (purchase_id) where purchase_id is not null;

create table public.intelligence_queries (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  user_id     uuid not null references auth.users (id),
  kind        text not null check (kind in ('assistant', 'capacity', 'suppliers', 'report')),
  question    text,
  intent      text,
  created_at  timestamptz not null default now()
);
create index intelligence_queries_idx on public.intelligence_queries (company_id, created_at desc);

alter table public.simulations enable row level security;
alter table public.intelligence_queries enable row level security;
-- Une simulation est privée : visible par son auteur, ou par l'équipe si l'auteur l'a partagée.
create policy simulations_read on public.simulations for select to authenticated
  using (app.is_member(company_id) and (created_by = auth.uid() or shared));
-- Le journal est consultable par la direction (audit) et par l'auteur.
create policy intelligence_queries_read on public.intelligence_queries for select to authenticated
  using (app.is_member(company_id) and (user_id = auth.uid() or app.has_permission(company_id, 'audit.read')));
grant select on public.simulations, public.intelligence_queries to authenticated;
grant all on public.simulations, public.intelligence_queries to service_role;
create trigger simulations_audit after insert or update on public.simulations for each row execute function app.audit_row();
create trigger simulations_company_lock before update on public.simulations for each row execute function app.prevent_company_change();
create trigger simulations_updated_at before update on public.simulations for each row execute function app.set_updated_at();

-- ---------------------------------------------------------------------
-- 3. Aides de droits
-- ---------------------------------------------------------------------
create or replace function app.intel_can(p_company uuid, p_what text)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.is_member(p_company) and case p_what
    when 'simulate' then app.has_permission(p_company, 'intelligence.simulate') or app.has_permission(p_company, 'intelligence.analyses')
    when 'analyses' then app.has_permission(p_company, 'intelligence.analyses')
    when 'recommend' then app.has_permission(p_company, 'intelligence.recommendations') or app.has_permission(p_company, 'intelligence.analyses')
    when 'finance' then app.has_finance_access(p_company) or app.has_permission(p_company, 'reports.financial')
    when 'profit' then app.has_permission(p_company, 'reports.financial') or app.has_permission(p_company, 'finance.read')
    else false end;
$$;

create or replace function app.intel_assert(p_company uuid, p_what text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  if not app.intel_can(p_company, p_what) then
    raise exception 'Permission « % » requise.', case p_what when 'simulate' then 'intelligence.simulate' when 'analyses' then 'intelligence.analyses'
      when 'recommend' then 'intelligence.recommendations' else 'finance.read' end using errcode = '42501';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Opérations hors connexion : enregistrer une simulation, noter la décision
-- ---------------------------------------------------------------------
create or replace function app.op_simulation_save(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_num text;
  v_zone uuid := nullif(p_payload ->> 'zone_id', '')::uuid;
  v_supplier uuid := nullif(p_payload ->> 'supplier_id', '')::uuid;
begin
  perform app.intel_assert(p_company, 'simulate');
  if v_zone is not null and not exists (select 1 from public.zones where id = v_zone and company_id = p_company) then
    raise exception 'Zone introuvable.' using errcode = 'P0002';
  end if;
  if v_supplier is not null and not exists (select 1 from public.suppliers where id = v_supplier and company_id = p_company) then
    raise exception 'Fournisseur introuvable.' using errcode = 'P0002';
  end if;
  v_num := app.next_number(p_company, 'simulation', 'SIM-');
  insert into public.simulations (id, company_id, number, created_by, kind, title, zone_id, supplier_id, quantity_kg, moisture_pct, target_moisture,
    unit_price, currency, costs_total, sale_price, yield_pct, yield_source, predicted_dry_kg, predicted_cost_per_kg, predicted_profit, risk_level,
    inputs, results, decision, shared, notes, client_created_at)
  values ((p_payload ->> 'id')::uuid, p_company, v_num, auth.uid(), p_payload ->> 'kind', nullif(btrim(p_payload ->> 'title'), ''), v_zone, v_supplier,
    nullif(p_payload ->> 'quantity_kg', '')::numeric, nullif(p_payload ->> 'moisture_pct', '')::numeric, nullif(p_payload ->> 'target_moisture', '')::numeric,
    nullif(p_payload ->> 'unit_price', '')::numeric, nullif(p_payload ->> 'currency', '')::public.currency_code, nullif(p_payload ->> 'costs_total', '')::numeric,
    nullif(p_payload ->> 'sale_price', '')::numeric, nullif(p_payload ->> 'yield_pct', '')::numeric, nullif(p_payload ->> 'yield_source', ''),
    nullif(p_payload ->> 'predicted_dry_kg', '')::numeric, nullif(p_payload ->> 'predicted_cost_per_kg', '')::numeric,
    nullif(p_payload ->> 'predicted_profit', '')::numeric, nullif(p_payload ->> 'risk_level', ''),
    coalesce(p_payload -> 'inputs', '{}'::jsonb), coalesce(p_payload -> 'results', '{}'::jsonb), coalesce(nullif(p_payload ->> 'decision', ''), 'pending'),
    coalesce((p_payload ->> 'shared')::boolean, false), nullif(btrim(p_payload ->> 'notes'), ''), nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  return 'Simulation ' || v_num || ' enregistrée.';
end;
$$;

create or replace function app.op_simulation_decision(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_s public.simulations;
  v_purchase uuid := nullif(p_payload ->> 'purchase_id', '')::uuid;
begin
  select * into v_s from public.simulations where id = (p_payload ->> 'simulation_id')::uuid and company_id = p_company for update;
  if v_s.id is null then raise exception 'Simulation introuvable.' using errcode = 'P0002'; end if;
  if v_s.created_by <> auth.uid() then raise exception 'Seul l''auteur peut modifier cette simulation.' using errcode = '42501'; end if;
  if v_purchase is not null and not exists (select 1 from public.purchases where id = v_purchase and company_id = p_company and app.can_see_buyer_ops(company_id, buyer_id)) then
    raise exception 'Achat introuvable.' using errcode = 'P0002';
  end if;
  update public.simulations set
    decision = coalesce(nullif(p_payload ->> 'decision', ''), decision),
    purchase_id = case when p_payload ? 'purchase_id' then v_purchase else purchase_id end,
    shared = coalesce((p_payload ->> 'shared')::boolean, shared),
    notes = case when p_payload ? 'notes' then nullif(btrim(p_payload ->> 'notes'), '') else notes end
  where id = v_s.id;
  return 'Simulation ' || v_s.number || ' mise à jour.';
end;
$$;

create or replace function app.apply_op(p_type text, p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
begin
  case p_type
    when 'exchange_rate.create'   then return app.op_exchange_rate_create(p_company, p_payload);
    when 'price_approval.request' then return app.op_price_approval_request(p_company, p_payload);
    when 'supplier.create'        then return app.op_supplier_create(p_company, p_payload);
    when 'advance.create'         then return app.op_advance_create(p_company, p_payload);
    when 'purchase.create'        then return app.op_purchase_create(p_company, p_payload);
    when 'payment.create'         then return app.op_payment_create(p_company, p_payload);
    when 'advance.regularize'     then return app.op_advance_regularize(p_company, p_payload);
    when 'lot.create'             then return app.op_lot_create(p_company, p_payload);
    when 'lot.allocate'           then return app.op_lot_allocate(p_company, p_payload);
    when 'lot.measure'            then return app.op_lot_measure(p_company, p_payload);
    when 'lot.operation'          then return app.op_lot_operation(p_company, p_payload);
    when 'lot.loss'               then return app.op_lot_loss(p_company, p_payload);
    when 'lot.cost'               then return app.op_lot_cost(p_company, p_payload);
    when 'lot.finish'             then return app.op_lot_finish(p_company, p_payload);
    when 'lot.status'             then return app.op_lot_status(p_company, p_payload);
    when 'stock.purchase_entry'   then return app.op_stock_purchase_entry(p_company, p_payload);
    when 'stock.exit'             then return app.op_stock_exit(p_company, p_payload);
    when 'stock.return'           then return app.op_stock_return(p_company, p_payload);
    when 'stock.adjust'           then return app.op_stock_adjust(p_company, p_payload);
    when 'reservation.create'     then return app.op_reservation_create(p_company, p_payload);
    when 'transfer.create'        then return app.op_transfer_create(p_company, p_payload);
    when 'transfer.status'        then return app.op_transfer_status(p_company, p_payload);
    when 'transfer.depart'        then return app.op_transfer_depart(p_company, p_payload);
    when 'transfer.receive'       then return app.op_transfer_receive(p_company, p_payload);
    when 'transfer.close'         then return app.op_transfer_close(p_company, p_payload);
    when 'transport.create'       then return app.op_transport_create(p_company, p_payload);
    when 'transport.update'       then return app.op_transport_update(p_company, p_payload);
    when 'transport.allocate'     then return app.op_transport_allocate(p_company, p_payload);
    when 'inventory.create'       then return app.op_inventory_create(p_company, p_payload);
    when 'customer.create'        then return app.op_customer_create(p_company, p_payload);
    when 'order.create'           then return app.op_order_create(p_company, p_payload);
    when 'order.status'           then return app.op_order_status(p_company, p_payload);
    when 'sale.create'            then return app.op_sale_create(p_company, p_payload);
    when 'sale.validate'          then return app.op_sale_validate(p_company, p_payload);
    when 'sale.payment'           then return app.op_sale_payment(p_company, p_payload);
    when 'delivery.create'        then return app.op_delivery_create(p_company, p_payload);
    when 'delivery.update'        then return app.op_delivery_update(p_company, p_payload);
    when 'return.create'          then return app.op_return_create(p_company, p_payload);
    when 'finance.entry.create'   then return app.op_finance_entry_create(p_company, p_payload);
    when 'finance.entry.pay'      then return app.op_finance_entry_pay(p_company, p_payload);
    when 'finance.transfer.create' then return app.op_finance_transfer_create(p_company, p_payload);
    when 'finance.obligation.create' then return app.op_finance_obligation_create(p_company, p_payload);
    when 'finance.obligation.pay' then return app.op_finance_obligation_pay(p_company, p_payload);
    when 'finance.loan.repay'     then return app.op_finance_loan_repay(p_company, p_payload);
    when 'finance.closing.submit' then return app.op_finance_closing_submit(p_company, p_payload);
    when 'buyer.funds.create'     then return app.op_buyer_funds_create(p_company, p_payload);
    when 'buyer.expense.create'   then return app.op_buyer_expense_create(p_company, p_payload);
    when 'buyer.report.create'    then return app.op_buyer_report_create(p_company, p_payload);
    when 'simulation.save'        then return app.op_simulation_save(p_company, p_payload);
    when 'simulation.decision'    then return app.op_simulation_decision(p_company, p_payload);
    else raise exception 'Type d''opération inconnu : %', p_type using errcode = '22023';
  end case;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Historique des rendements (base de l'estimation corrigée)
-- ---------------------------------------------------------------------
-- Lots terminés de l'entreprise (jamais d'une autre) avec poids théorique, poids réel et conditions.
create or replace function app.intel_lots(p_company uuid, p_zone uuid, p_quality text, p_method text, p_days int default 730)
returns table (id uuid, number text, zone_id uuid, quality text, method text, initial_kg numeric, initial_moisture numeric, target_moisture numeric,
               final_moisture numeric, theoretical_final_kg numeric, final_kg numeric, days numeric, finished_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select l.id, l.number, l.zone_id, l.quality::text, l.method::text, l.initial_kg, l.initial_moisture, l.target_moisture, l.final_moisture,
         l.theoretical_final_kg, l.final_kg, round(extract(epoch from l.finished_at - l.created_at) / 86400, 1), l.finished_at
  from public.drying_lots l
  where l.company_id = p_company and l.status in ('dried', 'available', 'closed') and l.final_kg is not null and l.initial_kg > 0
    and l.finished_at > now() - make_interval(days => p_days)
    and (p_zone is null or l.zone_id = p_zone) and (p_quality is null or l.quality::text = p_quality) and (p_method is null or l.method::text = p_method)
  order by l.finished_at desc;
$$;

-- Facteur de correction = Σ réel ÷ Σ théorique (≥ 3 lots), avec confiance (même règle que le cœur).
create or replace function app.intel_correction(p_company uuid, p_zone uuid, p_quality text, p_method text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  n int; th numeric; re numeric; f numeric; disp numeric;
begin
  select count(*), sum(theoretical_final_kg), sum(final_kg) into n, th, re
  from app.intel_lots(p_company, p_zone, p_quality, p_method) where theoretical_final_kg > 0;
  if n < 3 then
    return jsonb_build_object('factor', null, 'lots', n, 'confidence', 'none',
      'explanation', 'Seulement ' || n || ' lot(s) terminé(s) avec un poids théorique : estimation théorique uniquement.');
  end if;
  f := re / th;
  select sqrt(sum(power(final_kg / theoretical_final_kg - f, 2) * theoretical_final_kg) / sum(theoretical_final_kg)) / f * 100 into disp
  from app.intel_lots(p_company, p_zone, p_quality, p_method) where theoretical_final_kg > 0;
  return jsonb_build_object('factor', round(f, 4)::text, 'lots', n, 'dispersion_pct', round(disp, 2)::text,
    'confidence', case when n >= 10 and disp <= 5 then 'high' when n >= 5 and disp <= 10 then 'medium' else 'low' end,
    'explanation', 'Sur ' || n || ' lot(s), le poids sec réel a représenté ' || round(f * 100, 2) || ' % du poids théorique (dispersion ' || round(disp, 2) || ' %).');
end;
$$;

-- Prix de vente moyen récent (90 jours) d'une devise : base de la simulation, jamais inventé.
create or replace function app.intel_sale_price(p_company uuid, p_currency public.currency_code)
returns numeric language sql stable security definer set search_path = '' as $$
  select round(sum(net_amount) / nullif(sum(quantity_kg), 0), 4) from public.sales
  where company_id = p_company and status = 'validated' and currency = p_currency and sold_at > now() - interval '90 days';
$$;

-- Statistiques d'un fournisseur (données réelles de l'entreprise uniquement).
create or replace function app.intel_supplier_stats(p_company uuid, p_supplier uuid, p_from date, p_to date, p_currency public.currency_code)
returns jsonb language sql stable security definer set search_path = '' as $$
  with p as (select * from public.purchases where company_id = p_company and supplier_id = p_supplier and purchased_at::date between p_from and p_to),
  ok as (select * from p where status = 'validated'),
  rec as (select x.id, x.net_kg, coalesce((select sum(m.quantity_kg) from public.stock_movements m where m.purchase_id = x.id and m.kind = 'purchase_in'), 0) received
          from ok x where x.depot_id is not null),
  adv as (select * from public.supplier_advances where company_id = p_company and supplier_id = p_supplier and status = 'active' and advance_date between p_from and p_to)
  select jsonb_build_object(
    'deliveries', (select count(*) from ok),
    'kg', coalesce((select sum(net_kg) from ok), 0)::text,
    'avg_price', (select round(sum(total_amount) / nullif(sum(net_kg), 0), 4) from ok where currency = p_currency)::text,
    'avg_humidity', (select round(sum(humidity_pct * net_kg) / nullif(sum(net_kg), 0), 2) from ok where humidity_pct is not null)::text,
    'quality', jsonb_build_object('bonne', (select coalesce(sum(net_kg), 0) from ok where quality = 'bonne')::text,
                                  'moyenne', (select coalesce(sum(net_kg), 0) from ok where quality = 'moyenne')::text,
                                  'mauvaise', (select coalesce(sum(net_kg), 0) from ok where quality = 'mauvaise')::text),
    'active_weeks', (select count(distinct date_trunc('week', purchased_at)) from ok),
    'period_weeks', greatest(1, ceil((p_to - p_from + 1) / 7.0))::int,
    'advances_given', coalesce((select sum(amount) from adv where currency = p_currency), 0)::text,
    'advances_settled', coalesce((select sum(settled_amount) from adv where currency = p_currency), 0)::text,
    'cancelled', (select count(*) from p where status in ('cancelled', 'rejected')),
    'delivery_gaps', (select count(*) from rec where abs(net_kg - received) > greatest(net_kg * 0.02, 1)),
    'gap_kg', coalesce((select sum(net_kg - received) from rec), 0)::text,
    'last_delivery', (select max(purchased_at) from ok));
$$;

-- ---------------------------------------------------------------------
-- 6. Capacité d'achat (une devise ; les créances ne sont jamais de l'argent disponible)
-- ---------------------------------------------------------------------
create or replace function app.intel_capacity_data(p_company uuid, p_currency public.currency_code, p_safety numeric default 10)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_cash numeric; v_bank numeric; v_mm numeric; v_debts numeric; v_budgets numeric; v_planned numeric; v_commit numeric;
  v_recv numeric; v_adv numeric; v_avail numeric; v_committed numeric; v_mob numeric; v_ratio numeric;
begin
  select coalesce(sum(app.account_balance(a.id)) filter (where a.kind = 'caisse'), 0),
         coalesce(sum(app.account_balance(a.id)) filter (where a.kind = 'banque'), 0),
         coalesce(sum(app.account_balance(a.id)) filter (where a.kind = 'mobile_money'), 0)
    into v_cash, v_bank, v_mm
  from public.cash_accounts a where a.company_id = p_company and a.status = 'active' and a.currency = p_currency;
  -- Dettes exigibles : dépenses validées non payées et autres dettes échues ou à échéance ≤ 30 jours, dettes fournisseurs sur achats.
  v_debts := coalesce((select sum(balance) from public.finance_entries where company_id = p_company and kind = 'expense' and status = 'validated'
                         and balance > 0 and currency = p_currency and (due_date is null or due_date <= current_date + 30)), 0)
           + coalesce((select sum(balance) from public.finance_obligations where company_id = p_company and direction = 'payable' and status = 'active'
                         and balance > 0 and currency = p_currency and (due_date is null or due_date <= current_date + 30)), 0)
           + coalesce((select sum(balance) from public.purchases where company_id = p_company and status = 'validated' and balance > 0 and currency = p_currency), 0);
  v_commit := coalesce((select sum(balance) from public.finance_obligations where company_id = p_company and direction = 'payable' and status = 'active'
                          and balance > 0 and currency = p_currency and due_date > current_date + 30), 0);
  v_budgets := coalesce((select sum(remaining_amount) from public.buyer_budgets where company_id = p_company and status = 'active'
                           and currency = p_currency and remaining_amount > 0), 0);
  v_planned := coalesce((select sum(amount) from public.finance_entries where company_id = p_company and kind = 'expense' and status = 'pending'
                           and currency = p_currency), 0);
  v_recv := coalesce((select sum(balance) from public.sales where company_id = p_company and status = 'validated' and balance > 0 and currency = p_currency), 0)
          + coalesce((select sum(balance) from public.finance_obligations where company_id = p_company and direction = 'receivable' and status = 'active'
                        and balance > 0 and currency = p_currency), 0);
  v_adv := coalesce((select sum(remaining_amount) from public.supplier_advances where company_id = p_company and status = 'active'
                       and remaining_amount > 0 and currency = p_currency), 0);
  v_avail := v_cash + v_bank + v_mm;
  v_committed := v_debts + v_budgets + v_planned + v_commit;
  v_mob := v_avail - v_committed;
  v_ratio := case when v_avail > 0 then v_committed * 100 / v_avail else 1000 end;
  return jsonb_build_object('currency', p_currency,
    'cash', v_cash::text, 'bank', v_bank::text, 'mobile_money', v_mm::text, 'available', round(v_avail, 2)::text,
    'debts_due', v_debts::text, 'budgets_remaining', v_budgets::text, 'planned_expenses', v_planned::text, 'commitments', v_commit::text,
    'committed', round(v_committed, 2)::text, 'mobilizable', round(v_mob, 2)::text,
    'max_for_purchase', round(greatest(v_mob, 0) * (100 - p_safety) / 100, 2)::text, 'safety_pct', p_safety::text,
    'receivables_not_counted', v_recv::text, 'advances_open', v_adv::text,
    'risk', case when v_ratio <= 50 then 'low' when v_ratio <= 80 then 'moderate' when v_ratio <= 100 then 'high' else 'very_high' end,
    'note', 'Disponible = caisses + banques + Mobile Money. Engagé = dettes exigibles (≤ 30 jours) + budgets des acheteurs non utilisés + dépenses en attente '
            || '+ autres engagements. Les créances clients ne sont pas comptées comme argent disponible. Une réserve de sécurité de '
            || p_safety || ' % est gardée.');
end;
$$;

create or replace function public.intelligence_capacity(p_company uuid, p_currency public.currency_code default null, p_safety numeric default 10)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_cur public.currency_code;
begin
  perform app.intel_assert(p_company, 'finance');
  if p_safety is null or p_safety < 0 or p_safety > 90 then raise exception 'Réserve de sécurité invalide (0 à 90 %%).' using errcode = '22023'; end if;
  insert into public.intelligence_queries (company_id, user_id, kind, intent) values (p_company, auth.uid(), 'capacity', coalesce(p_currency::text, 'all'));
  if p_currency is not null then return jsonb_build_object('by_currency', jsonb_build_array(app.intel_capacity_data(p_company, p_currency, p_safety))); end if;
  return jsonb_build_object('by_currency', (select jsonb_agg(app.intel_capacity_data(p_company, c, p_safety) order by c)
    from unnest(array['USD', 'CDF']::public.currency_code[]) c));
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Contexte d'une simulation (pré-remplissage et estimation corrigée)
-- ---------------------------------------------------------------------
create or replace function public.intelligence_context(p_company uuid, p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_zone uuid := nullif(f ->> 'zone_id', '')::uuid;
  v_supplier uuid := nullif(f ->> 'supplier_id', '')::uuid;
  v_quality text := nullif(f ->> 'quality', '');
  v_method text := nullif(f ->> 'method', '');
  v_cur public.currency_code := coalesce(nullif(f ->> 'currency', '')::public.currency_code, (select default_currency from public.companies where id = p_company), 'USD');
  v_corr jsonb;
  v_scope text;
  z public.zones;
begin
  perform app.intel_assert(p_company, 'simulate');
  -- Du plus précis au plus général : zone + qualité, zone, toute l'entreprise.
  v_corr := app.intel_correction(p_company, v_zone, v_quality, v_method); v_scope := 'zone, qualité et méthode';
  if v_corr ->> 'factor' is null and (v_quality is not null or v_method is not null) then v_corr := app.intel_correction(p_company, v_zone, null, null); v_scope := 'zone'; end if;
  if v_corr ->> 'factor' is null and v_zone is not null then v_corr := app.intel_correction(p_company, null, null, null); v_scope := 'toute l’entreprise'; end if;
  if v_zone is null and v_quality is null and v_method is null then v_scope := 'toute l’entreprise'; end if;
  select * into z from public.zones where id = v_zone and company_id = p_company;
  return jsonb_build_object(
    'currency', v_cur,
    'correction', v_corr || jsonb_build_object('scope', v_scope),
    'zone', case when z.id is null then null else jsonb_build_object('id', z.id, 'name', z.name,
      'avg_price_90d', (select round(sum(total_amount) / nullif(sum(net_kg), 0), 4) from public.purchases
                        where company_id = p_company and zone_id = z.id and status = 'validated' and currency = v_cur and purchased_at > now() - interval '90 days')::text,
      'avg_humidity_90d', (select round(sum(humidity_pct * net_kg) / nullif(sum(net_kg), 0), 2) from public.purchases
                           where company_id = p_company and zone_id = z.id and status = 'validated' and humidity_pct is not null and purchased_at > now() - interval '90 days')::text,
      'transport_per_kg', case when z.transport_currency = v_cur then z.transport_cost_per_kg::text end) end,
    'avg_sale_price_90d', app.intel_sale_price(p_company, v_cur)::text,
    'supplier', case when v_supplier is null then null
                     when app.intel_can(p_company, 'analyses') or app.has_permission(p_company, 'purchases.read')
                       then app.intel_supplier_stats(p_company, v_supplier, current_date - 365, current_date, v_cur)
                     else jsonb_build_object('restricted', true) end,
    'capacity', case when app.intel_can(p_company, 'finance') then app.intel_capacity_data(p_company, v_cur, 10) end,
    'generated_at', now(),
    'note', 'Moyennes calculées uniquement sur les données de votre entreprise. Une donnée absente reste vide : elle n’est jamais estimée au hasard.');
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Historique des rendements (théorique / réel, fiabilité)
-- ---------------------------------------------------------------------
create or replace function public.intelligence_yield(p_company uuid, p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_zone uuid := nullif(f ->> 'zone_id', '')::uuid;
  v_quality text := nullif(f ->> 'quality', '');
  v_method text := nullif(f ->> 'method', '');
  v jsonb;
begin
  perform app.intel_assert(p_company, 'analyses');
  with l as (select * from app.intel_lots(p_company, v_zone, v_quality, v_method)),
  g as (
    select 'zone' k, coalesce(z.name, 'Sans zone') name, l.initial_kg, l.theoretical_final_kg, l.final_kg from l left join public.zones z on z.id = l.zone_id
    union all select 'quality', coalesce(l.quality, 'non précisée'), l.initial_kg, l.theoretical_final_kg, l.final_kg from l
    union all select 'method', coalesce(l.method, 'non précisée'), l.initial_kg, l.theoretical_final_kg, l.final_kg from l)
  select jsonb_build_object(
    'lots_count', (select count(*) from l),
    'initial_kg', coalesce((select sum(initial_kg) from l), 0)::text,
    'final_kg', coalesce((select sum(final_kg) from l), 0)::text,
    'yield_pct', (select round(sum(final_kg) * 100 / nullif(sum(initial_kg), 0), 2) from l)::text,
    'theoretical_yield_pct', (select round(sum(theoretical_final_kg) * 100 / nullif(sum(initial_kg), 0), 2) from l where theoretical_final_kg is not null)::text,
    'real_vs_theoretical_pct', (select round(sum(final_kg) * 100 / nullif(sum(theoretical_final_kg), 0), 2) from l where theoretical_final_kg > 0)::text,
    'avg_days', (select round(avg(days), 1) from l)::text,
    'correction', app.intel_correction(p_company, v_zone, v_quality, v_method),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('by', k, 'name', name, 'lots', n, 'initial_kg', i::text, 'final_kg', fk::text,
        'yield_pct', round(fk * 100 / nullif(i, 0), 2)::text, 'real_vs_theoretical_pct', round(fr * 100 / nullif(th, 0), 2)::text) order by k, name)
      from (select k, name, count(*) n, sum(initial_kg) i, sum(final_kg) fk, sum(theoretical_final_kg) th,
                   sum(final_kg) filter (where theoretical_final_kg > 0) fr from g group by k, name) t), '[]'::jsonb),
    'lots', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'number', number, 'initial_kg', initial_kg::text, 'initial_moisture', initial_moisture::text,
        'final_moisture', final_moisture::text, 'theoretical_final_kg', theoretical_final_kg::text, 'final_kg', final_kg::text,
        'gap_kg', (final_kg - theoretical_final_kg)::text, 'yield_pct', round(final_kg * 100 / initial_kg, 2)::text, 'days', days::text,
        'quality', quality, 'method', method) order by finished_at desc) from (select * from l limit 100) x), '[]'::jsonb),
    'note', 'Rendement pondéré = Σ poids sec ÷ Σ poids humide. « Réel / théorique » compare le poids obtenu au poids prévu par la formule. '
            || 'Seuls les lots de votre entreprise sont utilisés ; les données d’autres entreprises ne sont jamais mélangées.')
  into v;
  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Comparaison des zones (jamais sur le seul prix d'achat)
-- ---------------------------------------------------------------------
create or replace function public.intelligence_zones(p_company uuid, p_from date default null, p_to date default null, p_currency public.currency_code default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from date := coalesce(p_from, current_date - 180);
  v_to date := coalesce(p_to, current_date);
  v_cur public.currency_code := coalesce(p_currency, (select default_currency from public.companies where id = p_company), 'USD');
  v_sale numeric;
  v_rows jsonb;
begin
  perform app.intel_assert(p_company, 'analyses');
  v_sale := app.intel_sale_price(p_company, v_cur);
  with z as (select * from public.zones where company_id = p_company and status = 'active'),
  p as (select * from public.purchases where company_id = p_company and status = 'validated' and purchased_at::date between v_from and v_to),
  l as (select x.*, app.lot_total_cost(x.id, v_cur, x.finished_at::date) cost from public.drying_lots x
        where x.company_id = p_company and x.final_kg > 0 and x.finished_at::date between v_from and v_to),
  r as (
    select z.id, z.name,
      (select coalesce(sum(net_kg), 0) from p where p.zone_id = z.id) kg,
      (select count(*) from p where p.zone_id = z.id) n,
      (select round(sum(total_amount) / nullif(sum(net_kg), 0), 4) from p where p.zone_id = z.id and p.currency = v_cur) avg_price,
      (select coalesce(sum(net_kg), 0) from public.purchases q where q.company_id = p_company and q.zone_id = z.id and q.status = 'validated'
         and q.purchased_at > now() - interval '30 days') kg_30d,
      (select count(*) from public.suppliers s where s.company_id = p_company and s.zone_id = z.id and s.status = 'active') suppliers,
      (select count(distinct supplier_id) from p where p.zone_id = z.id) suppliers_active,
      (select round(sum(humidity_pct * net_kg) / nullif(sum(net_kg), 0), 2) from p where p.zone_id = z.id and humidity_pct is not null) humidity,
      (select round(sum(final_kg) * 100 / nullif(sum(initial_kg), 0), 2) from l where l.zone_id = z.id) yield_pct,
      (select count(*) from l where l.zone_id = z.id) lots,
      case when z.transport_currency = v_cur then z.transport_cost_per_kg end transport,
      (select case when bool_or(cost is null) then null else round(sum(cost) / nullif(sum(final_kg), 0), 4) end from l where l.zone_id = z.id) cost_dry
    from z)
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'kg', kg::text, 'purchases', n, 'avg_price', avg_price::text, 'kg_30d', kg_30d::text,
      'suppliers', suppliers, 'suppliers_active', suppliers_active, 'avg_humidity', humidity::text, 'yield_pct', yield_pct::text, 'lots', lots,
      'transport_per_kg', transport::text, 'cost_per_dry_kg', cost_dry::text, 'sale_price', v_sale::text,
      'margin_per_dry_kg', case when v_sale is not null and cost_dry is not null then round(v_sale - cost_dry, 4) end::text,
      'data', case when lots = 0 and n = 0 then 'unavailable' when lots < 3 then 'incomplete' else 'confirmed' end)
      order by case when v_sale is not null and cost_dry is not null then v_sale - cost_dry end desc nulls last, kg desc), '[]'::jsonb)
  into v_rows from r;
  return jsonb_build_object('from', v_from, 'to', v_to, 'currency', v_cur, 'zones', v_rows,
    'best', (select x ->> 'name' from jsonb_array_elements(v_rows) x where x ->> 'margin_per_dry_kg' is not null and (x ->> 'lots')::int >= 3
             order by (x ->> 'margin_per_dry_kg')::numeric desc limit 1),
    'note', 'Classement par marge estimée par kg sec (prix de vente moyen − coût de revient du kg sec), pas par le prix d’achat. '
            || 'Une zone avec moins de 3 lots terminés n’est pas désignée comme la meilleure : données insuffisantes.');
end;
$$;

-- ---------------------------------------------------------------------
-- 10. Analyse des fournisseurs (aucune note sans au moins 3 livraisons)
-- ---------------------------------------------------------------------
create or replace function public.intelligence_suppliers(p_company uuid, p_from date default null, p_to date default null, p_currency public.currency_code default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_from date := coalesce(p_from, current_date - 365);
  v_to date := coalesce(p_to, current_date);
  v_cur public.currency_code := coalesce(p_currency, (select default_currency from public.companies where id = p_company), 'USD');
  v_avg numeric;
  v_rows jsonb;
begin
  perform app.intel_assert(p_company, 'analyses');
  insert into public.intelligence_queries (company_id, user_id, kind, intent) values (p_company, auth.uid(), 'suppliers', v_cur::text);
  select round(sum(total_amount) / nullif(sum(net_kg), 0), 4) into v_avg from public.purchases
  where company_id = p_company and status = 'validated' and currency = v_cur and purchased_at::date between v_from and v_to;
  with s as (
    select su.id, su.code, su.name, app.intel_supplier_stats(p_company, su.id, v_from, v_to, v_cur) st
    from public.suppliers su
    where su.company_id = p_company and exists (select 1 from public.purchases p where p.supplier_id = su.id and p.status = 'validated'
                                                 and p.purchased_at::date between v_from and v_to)),
  c as (
    select s.*, (st ->> 'deliveries')::int d, nullif(st ->> 'avg_price', '')::numeric ap, nullif(st ->> 'avg_humidity', '')::numeric hu,
           (st ->> 'kg')::numeric kg, (st -> 'quality' ->> 'bonne')::numeric good, (st ->> 'active_weeks')::numeric aw, (st ->> 'period_weeks')::numeric pw,
           (st ->> 'cancelled')::int + (st ->> 'delivery_gaps')::int inc from s)
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name, 'stats', st, 'incidents', inc,
      'score', case when d >= 3 then round((
          coalesce(case when v_avg > 0 and ap is not null then greatest(0, least(100, 100 - (ap - v_avg) * 100 / v_avg * 5)) end, 50)
        + coalesce(case when hu is not null then greatest(0, least(100, 100 - (hu - 7) * 10)) end, 50)
        + case when kg > 0 then good * 100 / kg else 50 end
        + least(100, aw * 100 / pw)
        + greatest(0, 100 - inc * 100.0 / d)) / 5, 1) end::text,
      'note', case when d < 3 then 'Moins de 3 livraisons : pas de note (données insuffisantes).' end)
      order by case when d >= 3 then 0 else 1 end, kg desc), '[]'::jsonb)
  into v_rows from c;
  return jsonb_build_object('from', v_from, 'to', v_to, 'currency', v_cur, 'company_avg_price', v_avg::text, 'suppliers', v_rows,
    'note', 'Note sur 100 = moyenne de 5 critères : prix (par rapport à la moyenne de l’entreprise), humidité, part de bonne qualité, régularité '
            || '(semaines avec livraison) et fiabilité (achats annulés, écarts entre kg achetés et kg reçus au dépôt). Aucune note sous 3 livraisons.');
end;
$$;

-- ---------------------------------------------------------------------
-- 11. Précision des simulations (prévision ↔ résultat réel de l'achat)
-- ---------------------------------------------------------------------
create or replace function public.simulation_accuracy(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_rows jsonb;
begin
  perform app.intel_assert(p_company, 'simulate');
  with s as (
    select x.* from public.simulations x where x.company_id = p_company and x.purchase_id is not null and (x.created_by = auth.uid() or x.shared)),
  r as (
    select s.id, s.number, s.created_at, s.predicted_dry_kg, s.predicted_cost_per_kg, s.unit_price, s.currency, p.number purchase_number, p.unit_price real_price,
      p.net_kg,
      (select case when bool_and(l.final_kg is not null) then sum(a.quantity_kg / l.initial_kg * l.final_kg) end
       from public.lot_purchases a join public.drying_lots l on l.id = a.lot_id where a.purchase_id = p.id and a.status = 'active') real_dry,
      (select case when bool_and(l.final_kg is not null) and count(*) > 0 then
         sum(a.quantity_kg / l.initial_kg * app.lot_total_cost(l.id, s.currency, l.finished_at::date)) / nullif(sum(a.quantity_kg / l.initial_kg * l.final_kg), 0) end
       from public.lot_purchases a join public.drying_lots l on l.id = a.lot_id where a.purchase_id = p.id and a.status = 'active') real_cost
    from s join public.purchases p on p.id = s.purchase_id)
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'number', number, 'purchase', purchase_number, 'currency', currency,
      'predicted_price', unit_price::text, 'real_price', real_price::text, 'real_wet_kg', net_kg::text,
      'predicted_dry_kg', predicted_dry_kg::text, 'real_dry_kg', round(real_dry, 3)::text,
      'dry_gap_pct', case when real_dry > 0 and predicted_dry_kg is not null then round((predicted_dry_kg - real_dry) * 100 / real_dry, 2) end::text,
      'predicted_cost_per_kg', predicted_cost_per_kg::text, 'real_cost_per_kg', round(real_cost, 4)::text,
      'status', case when real_dry is null then 'pending' else 'compared' end) order by created_at desc), '[]'::jsonb)
  into v_rows from r;
  return jsonb_build_object('simulations', v_rows,
    'mean_abs_dry_gap_pct', (select round(avg(abs((x ->> 'dry_gap_pct')::numeric)), 2) from jsonb_array_elements(v_rows) x where x ->> 'dry_gap_pct' is not null)::text,
    'note', 'Poids sec réel = part de l’achat dans chaque lot × poids final du lot. Tant que le lot n’est pas pesé, la comparaison reste « en attente ».');
end;
$$;

-- ---------------------------------------------------------------------
-- 12. Assistant d'analyse (moteur interne déterministe)
-- ---------------------------------------------------------------------
-- Répond uniquement à partir des données autorisées de l'entreprise active. Sépare les faits,
-- les estimations et les recommandations ; signale les données manquantes ; n'invente aucun chiffre.
-- Aucune clé d'IA externe n'est utilisée ni stockée côté application : si un fournisseur d'IA est
-- ajouté plus tard, il sera appelé côté serveur, et ce moteur interne reste la solution de secours.
create or replace function public.intelligence_assistant(p_company uuid, p_question text, p_currency public.currency_code default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q text := lower(coalesce(btrim(p_question), ''));
  v_cur public.currency_code := coalesce(p_currency, (select default_currency from public.companies where id = p_company), 'USD');
  v_intent text;
  facts jsonb := '[]'::jsonb; est jsonb := '[]'::jsonb; recs jsonb := '[]'::jsonb; miss jsonb := '[]'::jsonb;
  v jsonb; r jsonb; v_sale numeric; v_n int;
begin
  perform app.intel_assert(p_company, 'simulate');
  if char_length(q) < 3 or char_length(q) > 500 then raise exception 'Posez une question de 3 à 500 caractères.' using errcode = '22023'; end if;
  v_intent := case
    when q ~ '(rendement|séchage|sechage|perte|sec )' then 'yield'
    when q ~ '(fournisseur|planteur|producteur)' then 'suppliers'
    when q ~ '(zone|localit|village|région|region)' then 'zones'
    when q ~ '(trésor|tresor|capacit|argent|caisse|liquidit|budget)' then 'capacity'
    when q ~ '(prix max|maximum|combien payer|acheter|achat)' then 'max_price'
    when q ~ '(vente|vendre|marge|bénéfice|benefice|rentab)' then 'sale'
    else 'unknown' end;
  insert into public.intelligence_queries (company_id, user_id, kind, question, intent) values (p_company, auth.uid(), 'assistant', left(p_question, 500), v_intent);

  if v_intent = 'yield' then
    if not app.intel_can(p_company, 'analyses') then
      v := app.intel_correction(p_company, null, null, null);
    else
      v := public.intelligence_yield(p_company, '{}'::jsonb) -> 'correction';
      r := public.intelligence_yield(p_company, '{}'::jsonb);
      if (r ->> 'lots_count')::int > 0 then
        facts := facts || to_jsonb('Lots terminés (2 ans) : ' || (r ->> 'lots_count') || ', rendement pondéré ' || coalesce(r ->> 'yield_pct', '—') || ' %.');
        if r ->> 'real_vs_theoretical_pct' is not null then
          facts := facts || to_jsonb('Le poids sec réel a représenté ' || (r ->> 'real_vs_theoretical_pct') || ' % du poids théorique.');
        end if;
      end if;
    end if;
    if v ->> 'factor' is not null then
      est := est || to_jsonb('Estimation corrigée : poids sec théorique × ' || (v ->> 'factor') || ' (confiance ' || (v ->> 'confidence') || ').');
    else
      miss := miss || to_jsonb(v ->> 'explanation');
    end if;
    recs := recs || to_jsonb('Utilisez le calculateur de rendement : poids sec = poids humide × (100 − humidité initiale) ÷ (100 − humidité cible).'::text);

  elsif v_intent = 'zones' then
    if not app.intel_can(p_company, 'analyses') then
      miss := miss || to_jsonb('Permission « intelligence.analyses » nécessaire pour comparer les zones.'::text);
    else
      v := public.intelligence_zones(p_company, null, null, v_cur);
      select count(*) into v_n from jsonb_array_elements(v -> 'zones');
      if v_n = 0 then miss := miss || to_jsonb('Aucune zone active.'::text); end if;
      for r in select x from jsonb_array_elements(v -> 'zones') x limit 5 loop
        facts := facts || to_jsonb((r ->> 'name') || ' : ' || (r ->> 'kg') || ' kg achetés, prix moyen ' || coalesce(r ->> 'avg_price', '—') || ' ' || v_cur
          || ', rendement ' || coalesce(r ->> 'yield_pct', '—') || ' %.');
        if r ->> 'margin_per_dry_kg' is not null then
          est := est || to_jsonb((r ->> 'name') || ' : marge estimée ' || (r ->> 'margin_per_dry_kg') || ' ' || v_cur || ' par kg sec.');
        end if;
      end loop;
      if v ->> 'best' is not null then
        recs := recs || to_jsonb('Zone la plus intéressante sur la marge par kg sec : ' || (v ->> 'best') || ' (pas seulement sur le prix d’achat).');
      else
        miss := miss || to_jsonb('Pas assez de lots terminés (3 par zone) pour désigner une meilleure zone.'::text);
      end if;
    end if;

  elsif v_intent = 'suppliers' then
    if not app.intel_can(p_company, 'analyses') then
      miss := miss || to_jsonb('Permission « intelligence.analyses » nécessaire pour analyser les fournisseurs.'::text);
    else
      v := public.intelligence_suppliers(p_company, null, null, v_cur);
      for r in select x from jsonb_array_elements(v -> 'suppliers') x where x ->> 'score' is not null order by (x ->> 'score')::numeric desc limit 3 loop
        facts := facts || to_jsonb((r ->> 'name') || ' : ' || (r -> 'stats' ->> 'deliveries') || ' livraisons, ' || (r -> 'stats' ->> 'kg') || ' kg, humidité moyenne '
          || coalesce(r -> 'stats' ->> 'avg_humidity', '—') || ' %.');
        est := est || to_jsonb((r ->> 'name') || ' : note ' || (r ->> 'score') || ' / 100.');
      end loop;
      select count(*) into v_n from jsonb_array_elements(v -> 'suppliers') x where x ->> 'score' is null;
      if v_n > 0 then miss := miss || to_jsonb(v_n || ' fournisseur(s) avec moins de 3 livraisons : pas de note.'); end if;
      if jsonb_array_length(est) = 0 then miss := miss || to_jsonb('Aucun fournisseur avec au moins 3 livraisons sur 12 mois.'::text);
      else recs := recs || to_jsonb('Privilégiez les fournisseurs les mieux notés, en vérifiant toujours l’humidité à la livraison.'::text); end if;
    end if;

  elsif v_intent = 'capacity' then
    if not app.intel_can(p_company, 'finance') then
      miss := miss || to_jsonb('Permission financière nécessaire pour consulter la trésorerie.'::text);
    else
      v := app.intel_capacity_data(p_company, v_cur, 10);
      facts := facts || to_jsonb('Disponible : ' || (v ->> 'available') || ' ' || v_cur || ' (caisse ' || (v ->> 'cash') || ', banque ' || (v ->> 'bank')
        || ', Mobile Money ' || (v ->> 'mobile_money') || ').');
      facts := facts || to_jsonb('Engagé : ' || (v ->> 'committed') || ' ' || v_cur || '. Créances non comptées : ' || (v ->> 'receivables_not_counted') || ' ' || v_cur || '.');
      est := est || to_jsonb('Montant maximal conseillé pour un nouvel achat : ' || (v ->> 'max_for_purchase') || ' ' || v_cur || ' (réserve de 10 %).');
      if v ->> 'risk' in ('high', 'very_high') then recs := recs || to_jsonb('Trésorerie tendue : attendez des encaissements avant un gros achat.'::text); end if;
    end if;

  elsif v_intent in ('max_price', 'sale') then
    v_sale := app.intel_sale_price(p_company, v_cur);
    v := app.intel_correction(p_company, null, null, null);
    if v_sale is not null then facts := facts || to_jsonb('Prix de vente moyen (90 jours) : ' || round(v_sale, 4) || ' ' || v_cur || ' par kg sec.');
    else miss := miss || to_jsonb('Aucune vente validée en ' || v_cur || ' depuis 90 jours : indiquez vous-même le prix de vente prévu.'); end if;
    if v ->> 'factor' is not null then facts := facts || to_jsonb(v ->> 'explanation'); else miss := miss || to_jsonb(v ->> 'explanation'); end if;
    if v_intent = 'max_price' then
      est := est || to_jsonb('Prix maximum = (poids sec prévu × prix de vente − frais − bénéfice minimum) ÷ kg humides.'::text);
      recs := recs || to_jsonb('Ouvrez « Prix maximum » pour un calcul avec vos frais et votre bénéfice minimum.'::text);
    else
      recs := recs || to_jsonb('Ouvrez « Prix de vente » pour comparer plusieurs prix et trouver le prix minimum.'::text);
    end if;
  else
    miss := miss || to_jsonb('Question non reconnue. Essayez : rendement, zones, fournisseurs, trésorerie, prix maximum, prix de vente.'::text);
  end if;

  return jsonb_build_object('intent', v_intent, 'currency', v_cur, 'facts', facts, 'estimates', est, 'recommendations', recs, 'missing', miss,
    'engine', 'internal',
    'note', 'Réponse calculée uniquement à partir des données de votre entreprise. Les estimations ne sont pas des garanties ; la décision vous appartient.');
end;
$$;

-- ---------------------------------------------------------------------
-- 13. Rapports intelligents (9) : format tabulaire commun (PDF / Excel côté application)
-- ---------------------------------------------------------------------
create or replace function public.intelligence_report(p_company uuid, p_kind text, p_from date default null, p_to date default null,
                                                      p_currency public.currency_code default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_from date := coalesce(p_from, current_date - 180);
  v_to date := coalesce(p_to, current_date);
  v_cur public.currency_code := coalesce(p_currency, (select default_currency from public.companies where id = p_company), 'USD');
  v jsonb; h jsonb; rows jsonb; title text; note text;
begin
  if p_kind in ('zones', 'suppliers', 'yield_history', 'price_analysis') then perform app.intel_assert(p_company, 'analyses');
  elsif p_kind = 'capacity' then perform app.intel_assert(p_company, 'finance');
  elsif p_kind in ('forecast_profitability', 'opportunities', 'profit_forecasts', 'forecast_vs_real') then perform app.intel_assert(p_company, 'simulate');
  else raise exception 'Rapport inconnu : %', p_kind using errcode = '22023'; end if;
  if v_to < v_from then raise exception 'Période invalide.' using errcode = '22023'; end if;
  insert into public.intelligence_queries (company_id, user_id, kind, intent) values (p_company, auth.uid(), 'report', p_kind);

  case p_kind
  when 'forecast_profitability', 'opportunities', 'profit_forecasts' then
    title := case p_kind when 'forecast_profitability' then 'Rentabilité prévisionnelle' when 'opportunities' then 'Opportunités d’achat' else 'Bénéfices prévisionnels' end;
    h := '["Réf.", "Date", "Zone", "Kg humides", "Humidité %", "Prix", "Devise", "Kg secs prévus", "Coût/kg sec", "Bénéfice prévu", "Risque", "Décision"]';
    select coalesce(jsonb_agg(jsonb_build_array(s.number, to_char(s.created_at, 'YYYY-MM-DD'), coalesce(z.name, ''), s.quantity_kg, s.moisture_pct, s.unit_price, s.currency,
             s.predicted_dry_kg, s.predicted_cost_per_kg, s.predicted_profit, s.risk_level, s.decision) order by s.created_at desc), '[]'::jsonb)
      into rows
    from public.simulations s left join public.zones z on z.id = s.zone_id
    where s.company_id = p_company and (s.created_by = auth.uid() or s.shared) and s.created_at::date between v_from and v_to
      and (p_kind <> 'opportunities' or s.kind in ('opportunities', 'scenarios', 'purchase'))
      and (p_kind <> 'profit_forecasts' or s.predicted_profit is not null);
    note := 'Simulations enregistrées (les vôtres et celles partagées). Ce sont des prévisions, pas des résultats.';
  when 'zones' then
    title := 'Analyse des zones';
    v := public.intelligence_zones(p_company, v_from, v_to, v_cur);
    h := '["Zone", "Kg achetés", "Achats", "Prix moyen", "Humidité %", "Rendement %", "Lots", "Transport/kg", "Coût/kg sec", "Marge/kg sec", "Fournisseurs actifs", "Données"]';
    select coalesce(jsonb_agg(jsonb_build_array(x ->> 'name', x ->> 'kg', x ->> 'purchases', x ->> 'avg_price', x ->> 'avg_humidity', x ->> 'yield_pct', x ->> 'lots',
             x ->> 'transport_per_kg', x ->> 'cost_per_dry_kg', x ->> 'margin_per_dry_kg', x ->> 'suppliers_active', x ->> 'data')), '[]'::jsonb)
      into rows from jsonb_array_elements(v -> 'zones') x;
    note := v ->> 'note';
  when 'suppliers' then
    title := 'Analyse des fournisseurs';
    v := public.intelligence_suppliers(p_company, v_from, v_to, v_cur);
    h := '["Code", "Fournisseur", "Livraisons", "Kg", "Prix moyen", "Humidité %", "Avances données", "Avances régularisées", "Incidents", "Note /100"]';
    select coalesce(jsonb_agg(jsonb_build_array(x ->> 'code', x ->> 'name', x -> 'stats' ->> 'deliveries', x -> 'stats' ->> 'kg', x -> 'stats' ->> 'avg_price',
             x -> 'stats' ->> 'avg_humidity', x -> 'stats' ->> 'advances_given', x -> 'stats' ->> 'advances_settled', x ->> 'incidents',
             coalesce(x ->> 'score', 'données insuffisantes'))), '[]'::jsonb)
      into rows from jsonb_array_elements(v -> 'suppliers') x;
    note := v ->> 'note';
  when 'yield_history' then
    title := 'Historique des rendements';
    v := public.intelligence_yield(p_company, '{}'::jsonb);
    h := '["Lot", "Kg initiaux", "Humidité initiale %", "Humidité finale %", "Kg théoriques", "Kg réels", "Écart kg", "Rendement %", "Jours", "Qualité", "Méthode"]';
    select coalesce(jsonb_agg(jsonb_build_array(x ->> 'number', x ->> 'initial_kg', x ->> 'initial_moisture', x ->> 'final_moisture', x ->> 'theoretical_final_kg',
             x ->> 'final_kg', x ->> 'gap_kg', x ->> 'yield_pct', x ->> 'days', x ->> 'quality', x ->> 'method')), '[]'::jsonb)
      into rows from jsonb_array_elements(v -> 'lots') x;
    note := v ->> 'note';
  when 'price_analysis' then
    title := 'Analyse des prix d’achat';
    h := '["Mois", "Zone", "Achats", "Kg", "Prix moyen", "Prix min", "Prix max", "Humidité %"]';
    select coalesce(jsonb_agg(jsonb_build_array(m, zn, n, kg, ap, mn, mx, hu) order by m desc, zn), '[]'::jsonb) into rows
    from (select to_char(date_trunc('month', p.purchased_at), 'YYYY-MM') m, coalesce(z.name, 'Sans zone') zn, count(*) n, sum(p.net_kg) kg,
                 round(sum(p.total_amount) / nullif(sum(p.net_kg), 0), 4) ap, min(p.unit_price) mn, max(p.unit_price) mx,
                 round(sum(p.humidity_pct * p.net_kg) filter (where p.humidity_pct is not null) / nullif(sum(p.net_kg) filter (where p.humidity_pct is not null), 0), 2) hu
          from public.purchases p left join public.zones z on z.id = p.zone_id
          where p.company_id = p_company and p.status = 'validated' and p.currency = v_cur and p.purchased_at::date between v_from and v_to
          group by 1, 2) t;
    note := 'Prix moyen pondéré par les kilos, en ' || v_cur || ' uniquement (pas d’addition entre devises).';
  when 'capacity' then
    title := 'Capacité d’achat';
    v := app.intel_capacity_data(p_company, v_cur, 10);
    h := '["Élément", "Montant"]';
    rows := jsonb_build_array(jsonb_build_array('Caisse', v ->> 'cash'), jsonb_build_array('Banque', v ->> 'bank'), jsonb_build_array('Mobile Money', v ->> 'mobile_money'),
      jsonb_build_array('Disponible', v ->> 'available'), jsonb_build_array('Dettes exigibles', v ->> 'debts_due'),
      jsonb_build_array('Budgets acheteurs non utilisés', v ->> 'budgets_remaining'), jsonb_build_array('Dépenses en attente', v ->> 'planned_expenses'),
      jsonb_build_array('Autres engagements', v ->> 'commitments'), jsonb_build_array('Engagé', v ->> 'committed'), jsonb_build_array('Mobilisable', v ->> 'mobilizable'),
      jsonb_build_array('Maximum conseillé pour un achat', v ->> 'max_for_purchase'), jsonb_build_array('Créances (non comptées)', v ->> 'receivables_not_counted'),
      jsonb_build_array('Avances fournisseurs en cours', v ->> 'advances_open'));
    note := v ->> 'note';
  when 'forecast_vs_real' then
    title := 'Écarts entre prévisions et réalité';
    v := public.simulation_accuracy(p_company);
    h := '["Simulation", "Achat", "Prix prévu", "Prix réel", "Kg secs prévus", "Kg secs réels", "Écart %", "Coût/kg prévu", "Coût/kg réel", "Statut"]';
    select coalesce(jsonb_agg(jsonb_build_array(x ->> 'number', x ->> 'purchase', x ->> 'predicted_price', x ->> 'real_price', x ->> 'predicted_dry_kg', x ->> 'real_dry_kg',
             x ->> 'dry_gap_pct', x ->> 'predicted_cost_per_kg', x ->> 'real_cost_per_kg', x ->> 'status')), '[]'::jsonb)
      into rows from jsonb_array_elements(v -> 'simulations') x;
    note := v ->> 'note';
  end case;
  return jsonb_build_object('kind', p_kind, 'title', title, 'from', v_from, 'to', v_to, 'currency', v_cur, 'headers', h, 'rows', rows, 'note', note);
end;
$$;

-- ---------------------------------------------------------------------
-- 14. Droits d'exécution
-- ---------------------------------------------------------------------
do $grants$
declare
  f text;
begin
  foreach f in array array[
    'public.intelligence_capacity(uuid, public.currency_code, numeric)',
    'public.intelligence_context(uuid, jsonb)',
    'public.intelligence_yield(uuid, jsonb)',
    'public.intelligence_zones(uuid, date, date, public.currency_code)',
    'public.intelligence_suppliers(uuid, date, date, public.currency_code)',
    'public.simulation_accuracy(uuid)',
    'public.intelligence_assistant(uuid, text, public.currency_code)',
    'public.intelligence_report(uuid, text, date, date, public.currency_code)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array[
    'app.op_simulation_save(uuid, jsonb)', 'app.op_simulation_decision(uuid, jsonb)',
    'app.intel_capacity_data(uuid, public.currency_code, numeric)', 'app.intel_supplier_stats(uuid, uuid, date, date, public.currency_code)',
    'app.intel_lots(uuid, uuid, text, text, int)', 'app.intel_correction(uuid, uuid, text, text)',
    'app.intel_sale_price(uuid, public.currency_code)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end;
$grants$;
