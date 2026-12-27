-- =====================================================================
-- CACAO PROFIT — Migration 24 (Prompt 16) : performances et surveillance technique.
-- 1. Index des clés étrangères utilisées par les écrans, les rapports et les archivages.
--    Les colonnes « qui a fait » (…_by) n'en ont pas besoin : elles servent à l'affichage, jamais à la recherche.
-- 2. Règles d'accès : l'identité est lue une fois par requête au lieu d'une fois par ligne.
-- 3. Pannes de l'application regroupées, sans donnée personnelle, visibles par KING TECH.
-- =====================================================================

-- 1. Index --------------------------------------------------------------
create index if not exists bank_reconciliations_account_id_fk_idx on public.bank_reconciliations (account_id);
create index if not exists billing_settings_trial_plan_fk_idx on public.billing_settings (trial_plan);
create index if not exists billing_subscriptions_plan_code_fk_idx on public.billing_subscriptions (plan_code);
create index if not exists billing_subscriptions_promotion_id_fk_idx on public.billing_subscriptions (promotion_id);
create index if not exists buyer_funds_account_id_fk_idx on public.buyer_funds (account_id);
create index if not exists buyer_funds_budget_id_fk_idx on public.buyer_funds (budget_id);
create index if not exists buyer_reports_zone_id_fk_idx on public.buyer_reports (zone_id);
create index if not exists cash_accounts_manager_id_fk_idx on public.cash_accounts (manager_id);
create index if not exists commission_rules_buyer_id_fk_idx on public.commission_rules (buyer_id);
create index if not exists commission_rules_zone_id_fk_idx on public.commission_rules (zone_id);
create index if not exists commissions_buyer_id_fk_idx on public.commissions (buyer_id);
create index if not exists commissions_payslip_id_fk_idx on public.commissions (payslip_id);
create index if not exists company_invitations_role_id_fk_idx on public.company_invitations (role_id);
create index if not exists company_subscriptions_plan_code_fk_idx on public.company_subscriptions (plan_code);
create index if not exists company_subscriptions_subscription_id_fk_idx on public.company_subscriptions (subscription_id);
create index if not exists company_users_role_id_fk_idx on public.company_users (role_id);
create index if not exists deliveries_depot_id_fk_idx on public.deliveries (depot_id);
create index if not exists depots_manager_id_fk_idx on public.depots (manager_id);
create index if not exists depots_zone_id_fk_idx on public.depots (zone_id);
create index if not exists drying_lots_depot_id_fk_idx on public.drying_lots (depot_id);
create index if not exists drying_lots_destination_depot_id_fk_idx on public.drying_lots (destination_depot_id);
create index if not exists drying_lots_responsible_id_fk_idx on public.drying_lots (responsible_id);
create index if not exists drying_lots_zone_id_fk_idx on public.drying_lots (zone_id);
create index if not exists drying_operations_responsible_fk_idx on public.drying_operations (responsible);
create index if not exists employees_depot_id_fk_idx on public.employees (depot_id);
create index if not exists employees_manager_id_fk_idx on public.employees (manager_id);
create index if not exists employees_zone_id_fk_idx on public.employees (zone_id);
create index if not exists finance_entries_category_id_fk_idx on public.finance_entries (category_id);
create index if not exists finance_entries_depot_id_fk_idx on public.finance_entries (depot_id);
create index if not exists finance_entries_responsible_id_fk_idx on public.finance_entries (responsible_id);
create index if not exists finance_entries_zone_id_fk_idx on public.finance_entries (zone_id);
create index if not exists finance_installments_loan_id_fk_idx on public.finance_installments (loan_id);
create index if not exists finance_installments_obligation_id_fk_idx on public.finance_installments (obligation_id);
create index if not exists finance_movements_closing_id_fk_idx on public.finance_movements (closing_id);
create index if not exists finance_movements_loan_id_fk_idx on public.finance_movements (loan_id);
create index if not exists finance_movements_obligation_id_fk_idx on public.finance_movements (obligation_id);
create index if not exists finance_movements_transfer_id_fk_idx on public.finance_movements (transfer_id);
create index if not exists finance_transfers_fee_entry_id_fk_idx on public.finance_transfers (fee_entry_id);
create index if not exists finance_transfers_from_account_id_fk_idx on public.finance_transfers (from_account_id);
create index if not exists finance_transfers_to_account_id_fk_idx on public.finance_transfers (to_account_id);
create index if not exists intelligence_queries_user_id_fk_idx on public.intelligence_queries (user_id);
create index if not exists inventories_depot_id_fk_idx on public.inventories (depot_id);
create index if not exists loans_account_id_fk_idx on public.loans (account_id);
create index if not exists moisture_measures_purchase_id_fk_idx on public.moisture_measures (purchase_id);
create index if not exists notification_deliveries_notification_id_fk_idx on public.notification_deliveries (notification_id);
create index if not exists notification_deliveries_user_id_fk_idx on public.notification_deliveries (user_id);
create index if not exists operation_comments_author_id_fk_idx on public.operation_comments (author_id);
create index if not exists payslips_entry_id_fk_idx on public.payslips (entry_id);
create index if not exists price_approvals_rule_id_fk_idx on public.price_approvals (rule_id);
create index if not exists price_approvals_zone_id_fk_idx on public.price_approvals (zone_id);
create index if not exists price_rules_role_id_fk_idx on public.price_rules (role_id);
create index if not exists price_rules_user_id_fk_idx on public.price_rules (user_id);
create index if not exists price_rules_zone_id_fk_idx on public.price_rules (zone_id);
create index if not exists purchase_payments_account_id_fk_idx on public.purchase_payments (account_id);
create index if not exists purchase_payments_budget_id_fk_idx on public.purchase_payments (budget_id);
create index if not exists purchases_price_rule_id_fk_idx on public.purchases (price_rule_id);
create index if not exists receivable_reminders_sale_id_fk_idx on public.receivable_reminders (sale_id);
create index if not exists role_permissions_permission_code_fk_idx on public.role_permissions (permission_code);
create index if not exists sale_payments_account_id_fk_idx on public.sale_payments (account_id);
create index if not exists sale_prices_customer_id_fk_idx on public.sale_prices (customer_id);
create index if not exists sale_prices_zone_id_fk_idx on public.sale_prices (zone_id);
create index if not exists sale_returns_depot_id_fk_idx on public.sale_returns (depot_id);
create index if not exists sales_depot_id_fk_idx on public.sales (depot_id);
create index if not exists sales_seller_id_fk_idx on public.sales (seller_id);
create index if not exists sales_orders_customer_id_fk_idx on public.sales_orders (customer_id);
create index if not exists sales_orders_depot_id_fk_idx on public.sales_orders (depot_id);
create index if not exists sales_orders_reservation_id_fk_idx on public.sales_orders (reservation_id);
create index if not exists security_incident_notes_incident_id_fk_idx on public.security_incident_notes (incident_id);
create index if not exists simulations_supplier_id_fk_idx on public.simulations (supplier_id);
create index if not exists simulations_zone_id_fk_idx on public.simulations (zone_id);
create index if not exists stock_movements_inventory_id_fk_idx on public.stock_movements (inventory_id);
create index if not exists stock_movements_sale_return_id_fk_idx on public.stock_movements (sale_return_id);
create index if not exists stock_movements_transfer_id_fk_idx on public.stock_movements (transfer_id);
create index if not exists stock_transfers_from_depot_id_fk_idx on public.stock_transfers (from_depot_id);
create index if not exists stock_transfers_to_depot_id_fk_idx on public.stock_transfers (to_depot_id);
create index if not exists supplier_advances_account_id_fk_idx on public.supplier_advances (account_id);
create index if not exists supplier_advances_budget_id_fk_idx on public.supplier_advances (budget_id);
create index if not exists suppliers_zone_id_fk_idx on public.suppliers (zone_id);
create index if not exists transports_destination_depot_id_fk_idx on public.transports (destination_depot_id);
create index if not exists transports_from_depot_id_fk_idx on public.transports (from_depot_id);
create index if not exists transports_responsible_id_fk_idx on public.transports (responsible_id);
create index if not exists user_depots_depot_id_fk_idx on public.user_depots (depot_id);
create index if not exists user_zones_zone_id_fk_idx on public.user_zones (zone_id);
create index if not exists zones_default_depot_id_fk_idx on public.zones (default_depot_id);
create index if not exists zones_responsible_id_fk_idx on public.zones (responsible_id);
create index if not exists advance_regularizations_company_fk_idx on public.advance_regularizations (company_id);
create index if not exists bank_reconciliations_company_fk_idx on public.bank_reconciliations (company_id);
create index if not exists billing_admin_log_company_fk_idx on public.billing_admin_log (company_id);
create index if not exists billing_invoices_company_fk_idx on public.billing_invoices (company_id);
create index if not exists commissions_company_fk_idx on public.commissions (company_id);
create index if not exists customer_receivables_company_fk_idx on public.customer_receivables (company_id);
create index if not exists drying_operations_company_fk_idx on public.drying_operations (company_id);
create index if not exists inventory_lines_company_fk_idx on public.inventory_lines (company_id);
create index if not exists lot_costs_company_fk_idx on public.lot_costs (company_id);
create index if not exists lot_losses_company_fk_idx on public.lot_losses (company_id);
create index if not exists lot_purchases_company_fk_idx on public.lot_purchases (company_id);
create index if not exists moisture_measures_company_fk_idx on public.moisture_measures (company_id);
create index if not exists receivable_reminders_company_fk_idx on public.receivable_reminders (company_id);
create index if not exists sale_lots_company_fk_idx on public.sale_lots (company_id);
create index if not exists transfer_receipts_company_fk_idx on public.transfer_receipts (company_id);
create index if not exists transport_cost_allocations_company_fk_idx on public.transport_cost_allocations (company_id);
create index if not exists user_devices_company_fk_idx on public.user_devices (company_id);

-- 2. Règles d'accès (mêmes conditions, évaluées une seule fois) ---------------
alter policy company_settings_update on public.company_settings
  using (app.has_permission(company_id, 'company.settings'::text))
  with check (app.has_permission(company_id, 'company.settings'::text) AND (updated_by = (select auth.uid())));
alter policy profiles_select on public.profiles
  using ((id = (select auth.uid())) OR app.shares_company(id));
alter policy profiles_update on public.profiles
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));
alter policy user_devices_select on public.user_devices
  using ((user_id = (select auth.uid())) OR app.has_permission(company_id, 'devices.manage'::text));
alter policy exchange_rates_insert on public.exchange_rates
  with check (app.has_permission(company_id, 'exchange_rates.manage'::text) AND (created_by = (select auth.uid())) AND (cancelled_at IS NULL));
alter policy zones_insert on public.zones
  with check (app.has_permission(company_id, 'zones.manage'::text) AND (created_by = (select auth.uid())));
alter policy depots_insert on public.depots
  with check (app.has_permission(company_id, 'depots.manage'::text) AND (created_by = (select auth.uid())));
alter policy user_zones_select on public.user_zones
  using ((user_id = (select auth.uid())) OR (supervisor_id = (select auth.uid())) OR app.has_permission(company_id, 'users.read'::text) OR app.has_permission(company_id, 'zones.manage'::text));
alter policy user_depots_select on public.user_depots
  using ((user_id = (select auth.uid())) OR app.has_permission(company_id, 'users.read'::text) OR app.has_permission(company_id, 'depots.manage'::text));
alter policy buyer_budgets_select on public.buyer_budgets
  using (((buyer_id = (select auth.uid())) AND app.is_member(company_id)) OR app.has_permission(company_id, 'budgets.read'::text) OR app.supervises(company_id, buyer_id));
alter policy price_rules_select on public.price_rules
  using (app.has_permission(company_id, 'prices.manage'::text) OR app.has_permission(company_id, 'purchases.read'::text) OR (app.is_member(company_id) AND ((user_id IS NULL) OR (user_id = (select auth.uid()))) AND ((role_id IS NULL) OR (EXISTS ( SELECT 1 FROM company_users cu WHERE ((cu.company_id = price_rules.company_id) AND (cu.user_id = (select auth.uid())) AND (cu.role_id = price_rules.role_id)))))));
alter policy cash_closings_select on public.cash_closings
  using (app.has_finance_access(company_id) OR (app.is_member(company_id) AND (closed_by = (select auth.uid()))));
alter policy notification_preferences_read on public.notification_preferences
  using ((user_id = (select auth.uid())) AND app.is_member(company_id));
alter policy push_tokens_read on public.push_tokens
  using ((user_id = (select auth.uid())) AND app.is_member(company_id));
alter policy simulations_read on public.simulations
  using (app.is_member(company_id) AND ((created_by = (select auth.uid())) OR shared));
alter policy intelligence_queries_read on public.intelligence_queries
  using (app.is_member(company_id) AND ((user_id = (select auth.uid())) OR app.has_permission(company_id, 'audit.read'::text)));
alter policy employees_read on public.employees
  using (app.is_member(company_id) AND ((user_id = (select auth.uid())) OR app.has_permission(company_id, 'staff.read'::text) OR app.has_permission(company_id, 'staff.payroll'::text) OR ((user_id IS NOT NULL) AND app.supervises(company_id, user_id))));
alter policy payslips_read on public.payslips
  using (app.has_permission(company_id, 'staff.payroll'::text) OR (EXISTS ( SELECT 1 FROM employees e WHERE ((e.id = payslips.employee_id) AND (e.user_id = (select auth.uid()))))));


-- Listes autorisées, calculées une fois par requête. Elles s'appuient sur les mêmes fonctions de droits qu'avant :
-- une règle de permission changée plus tard s'applique donc aussi ici.
create or replace function app.my_companies(variadic p_any text[] default '{}')
returns setof uuid language sql stable security definer set search_path = '' as $$
  select cu.company_id from public.company_users cu
  where cu.user_id = auth.uid() and cu.status = 'active' and app.is_member(cu.company_id)
    and (cardinality(p_any) = 0 or exists (select 1 from unnest(p_any) p where app.has_permission(cu.company_id, p)));
$$;
create or replace function app.my_depots()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select d.id from public.depots d where d.company_id in (select app.my_companies('depots.manage', 'reports.operational'))
  union
  select ud.depot_id from public.user_depots ud where ud.user_id = auth.uid() and ud.status = 'active' and ud.company_id in (select app.my_companies());
$$;
create or replace function app.my_supervised()
returns table (company_id uuid, user_id uuid) language sql stable security definer set search_path = '' as $$
  select distinct z.company_id, z.user_id from public.user_zones z
  where z.supervisor_id = auth.uid() and z.status = 'active' and z.company_id in (select app.my_companies());
$$;
grant execute on function app.my_companies(text[]), app.my_depots(), app.my_supervised() to authenticated;

-- Les tables « filles » suivent leur opération principale : visible si l'achat, la vente ou le lot l'est.
alter policy purchases_select on public.purchases
  using (company_id in (select app.my_companies('purchases.read')) or (buyer_id = (select auth.uid()) and company_id in (select app.my_companies())) or (company_id, buyer_id) in (select s.company_id, s.user_id from app.my_supervised() s));
alter policy purchase_payments_select on public.purchase_payments
  using (company_id in (select app.my_companies('finance.read')) or exists (select 1 from public.purchases p where p.id = purchase_payments.purchase_id));
alter policy advance_regularizations_select on public.advance_regularizations
  using (company_id in (select app.my_companies('advances.manage')) or exists (select 1 from public.purchases p where p.id = advance_regularizations.purchase_id));
alter policy suppliers_select on public.suppliers
  using (company_id in (select app.my_companies('suppliers.read', 'purchases.create', 'advances.manage')));
alter policy supplier_advances_select on public.supplier_advances
  using (company_id in (select app.my_companies('finance.read', 'purchases.read', 'advances.manage', 'purchases.create')));
alter policy price_approvals_select on public.price_approvals
  using (company_id in (select app.my_companies('prices.approve', 'purchases.read')) or (requested_by = (select auth.uid()) and company_id in (select app.my_companies())) or (company_id, requested_by) in (select s.company_id, s.user_id from app.my_supervised() s));
alter policy stock_movements_select on public.stock_movements
  using (company_id in (select app.my_companies('stock.read', 'stock.entries', 'stock.exits', 'stock.transfers', 'stock.inventory', 'stock.validate')) and (depot_id is null or depot_id in (select app.my_depots())));
alter policy stock_reservations_select on public.stock_reservations
  using (company_id in (select app.my_companies('stock.read', 'stock.entries', 'stock.exits', 'stock.transfers', 'stock.inventory', 'stock.validate')) and (depot_id is null or depot_id in (select app.my_depots())));
alter policy inventories_select on public.inventories
  using (company_id in (select app.my_companies('stock.read', 'stock.entries', 'stock.exits', 'stock.transfers', 'stock.inventory', 'stock.validate')) and (depot_id is null or depot_id in (select app.my_depots())));
alter policy inventory_lines_select on public.inventory_lines
  using (exists (select 1 from public.inventories p where p.id = inventory_lines.inventory_id));
alter policy stock_transfers_select on public.stock_transfers
  using (company_id in (select app.my_companies('stock.read', 'stock.entries', 'stock.exits', 'stock.transfers', 'stock.inventory', 'stock.validate')) and (from_depot_id is null or to_depot_id is null or from_depot_id in (select app.my_depots()) or to_depot_id in (select app.my_depots())));
alter policy transfer_receipts_select on public.transfer_receipts
  using (exists (select 1 from public.stock_transfers p where p.id = transfer_receipts.transfer_id));
alter policy drying_lots_select on public.drying_lots
  using (company_id in (select app.my_companies('drying.read', 'drying.manage', 'drying.close', 'drying.costs')) and (depot_id is null or depot_id in (select app.my_depots())));
alter policy drying_operations_select on public.drying_operations
  using (exists (select 1 from public.drying_lots p where p.id = drying_operations.lot_id));
alter policy moisture_measures_select on public.moisture_measures
  using (exists (select 1 from public.drying_lots p where p.id = moisture_measures.lot_id));
alter policy lot_losses_select on public.lot_losses
  using (exists (select 1 from public.drying_lots p where p.id = lot_losses.lot_id));
alter policy lot_purchases_select on public.lot_purchases
  using (exists (select 1 from public.drying_lots p where p.id = lot_purchases.lot_id));
alter policy lot_costs_select on public.lot_costs
  using (company_id in (select app.my_companies('drying.costs')) and exists (select 1 from public.drying_lots p where p.id = lot_costs.lot_id));
alter policy customers_select on public.customers
  using (company_id in (select app.my_companies('sales.read', 'sales.create', 'sales.validate', 'customers.manage', 'sales.deliveries', 'sales.payments')));
alter policy sales_select on public.sales
  using (company_id in (select app.my_companies('sales.read', 'sales.create', 'sales.validate', 'customers.manage', 'sales.deliveries', 'sales.payments')) and (seller_id = (select auth.uid()) or depot_id is null or depot_id in (select app.my_depots())));
alter policy sales_orders_select on public.sales_orders
  using (company_id in (select app.my_companies('sales.read', 'sales.create', 'sales.validate', 'customers.manage', 'sales.deliveries', 'sales.payments')) and (created_by = (select auth.uid()) or depot_id is null or depot_id in (select app.my_depots())));
alter policy finance_entries_select on public.finance_entries
  using (company_id in (select app.my_companies('finance.read', 'finance.balances')) or (company_id in (select app.my_companies()) and (created_by = (select auth.uid()) or responsible_id = (select auth.uid()))));
alter policy finance_movements_select on public.finance_movements
  using (company_id in (select app.my_companies('finance.read', 'finance.balances')) or (company_id in (select app.my_companies()) and created_by = (select auth.uid())));
alter policy finance_transfers_select on public.finance_transfers
  using (company_id in (select app.my_companies('finance.read', 'finance.balances')) or (company_id in (select app.my_companies()) and created_by = (select auth.uid())));
alter policy finance_obligations_select on public.finance_obligations
  using (company_id in (select app.my_companies('finance.read', 'finance.balances')));
alter policy finance_installments_select on public.finance_installments
  using (company_id in (select app.my_companies('finance.read', 'finance.balances')));
alter policy audit_logs_select on public.audit_logs
  using (company_id is not null and company_id in (select app.my_companies('audit.read')));
alter policy sync_operations_select on public.sync_operations
  using (user_id = (select auth.uid()) or company_id in (select app.my_companies('audit.read')));
alter policy notifications_read on public.notifications
  using (user_id = (select auth.uid()) and company_id in (select app.my_companies()));
alter policy notification_deliveries_read on public.notification_deliveries
  using (company_id in (select app.my_companies()) and (user_id = (select auth.uid()) or company_id in (select app.my_companies('notifications.deliveries'))));
alter policy transports_select on public.transports
  using (company_id in (select app.my_companies('transport.manage')) or (company_id in (select app.my_companies('stock.read', 'stock.entries', 'stock.exits', 'stock.transfers', 'stock.inventory', 'stock.validate')) and (from_depot_id is null or from_depot_id in (select app.my_depots()) or destination_depot_id in (select app.my_depots()))));
alter policy sale_lots_select on public.sale_lots
  using (exists (select 1 from public.sales p where p.id = sale_lots.sale_id));
alter policy sale_payments_select on public.sale_payments
  using (exists (select 1 from public.sales p where p.id = sale_payments.sale_id));
alter policy sale_returns_select on public.sale_returns
  using (exists (select 1 from public.sales p where p.id = sale_returns.sale_id));
alter policy deliveries_select on public.deliveries
  using (exists (select 1 from public.sales p where p.id = deliveries.sale_id));
alter policy customer_receivables_select on public.customer_receivables
  using (exists (select 1 from public.sales p where p.id = customer_receivables.sale_id));
alter policy receivable_reminders_select on public.receivable_reminders
  using (exists (select 1 from public.sales p where p.id = receivable_reminders.sale_id));

-- Les fonctions qui ne servent plus aux règles d'accès redeviennent internes (même principe que la migration 22).
do $revoke$
declare f record;
begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'app' and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
             and not exists (select 1 from pg_policies pol where coalesce(pol.qual, '') || ' ' || coalesce(pol.with_check, '') like '%app.' || p.proname || '(%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end;
$revoke$;
-- 3. Pannes de l'application ----------------------------------------------
create table public.app_errors (
  fingerprint text primary key,
  screen text not null check (char_length(screen) <= 80),
  message text not null check (char_length(message) <= 300),
  app_version text check (char_length(app_version) <= 20),
  platform text check (char_length(platform) <= 20),
  occurrences integer not null default 1,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now()
);
comment on table public.app_errors is 'Pannes regroupées de l''application. Jamais de nom, de montant, d''adresse ni d''identifiant.';
alter table public.app_errors enable row level security;
revoke all on public.app_errors from public, anon, authenticated;

-- Retire ce qui pourrait identifier quelqu'un : adresses, identifiants, nombres, textes entre guillemets.
create or replace function app.scrub_error(p_text text)
returns text language sql immutable set search_path = '' as $$
  select left(regexp_replace(regexp_replace(regexp_replace(regexp_replace(coalesce(p_text, ''),
    '[^[:space:]]+@[^[:space:]]+', '<adresse>', 'g'),
    '[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}', '<id>', 'g'),
    '"[^"]*"|«[^»]*»', '<texte>', 'g'),
    '[0-9]+', '#', 'g'), 300);
$$;

create or replace function public.app_error_report(p_screen text, p_message text, p_version text default null, p_platform text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_screen text := left(app.scrub_error(p_screen), 80);
  v_message text := app.scrub_error(p_message);
  v_key text := encode(sha256(convert_to(v_screen || '|' || v_message, 'utf8')), 'hex');
begin
  if auth.uid() is null or btrim(v_message) = '' then return; end if;
  update public.app_errors set occurrences = occurrences + 1, last_at = now(), app_version = left(p_version, 20), platform = left(p_platform, 20) where fingerprint = v_key;
  if found then return; end if;
  delete from public.app_errors where last_at < now() - interval '90 days';
  -- Plafond : une avalanche de pannes différentes ne remplit jamais la base.
  if (select count(*) from public.app_errors) >= 500 then return; end if;
  insert into public.app_errors (fingerprint, screen, message, app_version, platform)
  values (v_key, v_screen, v_message, left(p_version, 20), left(p_platform, 20)) on conflict (fingerprint) do nothing;
end;
$$;

-- État technique pour KING TECH : pannes, envois et paiements en échec, base, requêtes lentes.
create or replace function public.admin_app_health()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_slow jsonb := '[]'::jsonb;
begin
  perform app.platform_assert('security.read');
  begin
    execute $q$select coalesce(jsonb_agg(jsonb_build_object('query', q, 'ms', ms, 'calls', calls)), '[]'::jsonb) from (
      select left(substring(query from '"public"[.]"([a-z_]+)"'), 60) q, round(mean_exec_time::numeric) ms, calls from extensions.pg_stat_statements
      where query like 'WITH pgrst_source%' and mean_exec_time > 500 order by mean_exec_time desc limit 10) x where q is not null$q$ into v_slow;
  exception when others then v_slow := '[]'::jsonb;
  end;
  return jsonb_build_object(
    'errors', (select coalesce(jsonb_agg(to_jsonb(e) - 'fingerprint' order by e.last_at desc), '[]'::jsonb) from (select * from public.app_errors order by last_at desc limit 50) e),
    'errors_24h', (select count(*) from public.app_errors where last_at > now() - interval '1 day'),
    'notifications_failed_7d', (select count(*) from public.notification_deliveries where status = 'failed' and created_at > now() - interval '7 days'),
    'payments_waiting', (select count(*) from public.billing_payments where status = 'pending' and created_at < now() - interval '2 days'),
    'database_mb', round(pg_catalog.pg_database_size(pg_catalog.current_database()) / 1048576.0),
    'slow_queries', v_slow);
end;
$$;

revoke all on function app.scrub_error(text) from public, anon, authenticated;
revoke all on function public.app_error_report(text, text, text, text), public.admin_app_health() from public, anon;
grant execute on function public.app_error_report(text, text, text, text), public.admin_app_health() to authenticated;
