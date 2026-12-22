-- =====================================================================
-- CACAO PROFIT — Migration 17 (Prompt 9) : personnel, acheteurs de terrain,
-- fonds confiés, dépenses des acheteurs, commissions, salaires, objectifs,
-- performances et alertes.
--
-- Principes :
--  * Rien n'est recréé : achats, avances, budgets (buyer_budgets), prix
--    autorisés, affectations de zones (user_zones) et dépenses financières
--    (finance_entries) des modules précédents sont réutilisés et LUS.
--  * Budget attribué ≠ argent remis ≠ dépense. Une remise de fonds à un
--    acheteur sort de la caisse (grand livre) mais n'est PAS une charge :
--    c'est de l'argent confié, à justifier.
--  * Solde à justifier = fonds reçus − (achats payés sans caisse + avances
--    sans caisse + dépenses validées payées sur ses fonds) − fonds retournés.
--  * Dépense déclarée (en attente) ≠ dépense validée ; commission calculée
--    ≠ commission validée ≠ commission payée (via la fiche de paie).
--  * Une alerte informe ; elle n'accuse jamais l'employé.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Permissions
-- ---------------------------------------------------------------------
insert into public.permissions (code, module, description, read_only, sort) values
  ('staff.read',        'personnel', 'Consulter le personnel', true, 32),
  ('staff.create',      'personnel', 'Créer un employé', false, 33),
  ('staff.update',      'personnel', 'Modifier une fiche', false, 34),
  ('staff.assign',      'personnel', 'Affecter une zone', false, 35),
  ('staff.funds',       'personnel', 'Remettre et récupérer des fonds', false, 36),
  ('staff.expenses',    'personnel', 'Valider les dépenses des acheteurs', false, 37),
  ('budgets.override',  'personnel', 'Approuver un dépassement de budget', false, 38),
  ('staff.commissions', 'personnel', 'Gérer et valider les commissions et primes', false, 39),
  ('staff.payroll',     'personnel', 'Gérer les salaires', false, 40),
  ('staff.performance', 'personnel', 'Consulter les objectifs et performances', true, 41)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_code)
select r.id, x.code
from public.roles r
join (values
  ('administrateur', 'staff.read'), ('administrateur', 'staff.create'), ('administrateur', 'staff.update'),
  ('administrateur', 'staff.assign'), ('administrateur', 'staff.funds'), ('administrateur', 'staff.expenses'),
  ('administrateur', 'budgets.override'), ('administrateur', 'staff.commissions'), ('administrateur', 'staff.payroll'),
  ('administrateur', 'staff.performance'),
  ('gestionnaire', 'staff.read'), ('gestionnaire', 'staff.assign'), ('gestionnaire', 'staff.expenses'), ('gestionnaire', 'staff.performance'),
  ('responsable_financier', 'staff.read'), ('responsable_financier', 'staff.funds'), ('responsable_financier', 'staff.expenses'),
  ('responsable_financier', 'staff.payroll'), ('responsable_financier', 'staff.performance')
) as x(role_code, code) on x.role_code = r.code
where r.is_system
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 2. Réglages (alertes configurables, multi-zones)
-- ---------------------------------------------------------------------
create table public.staff_settings (
  company_id               uuid primary key references public.companies (id) on delete cascade,
  buyer_multi_zone         boolean not null default true,
  inactivity_days          int not null default 7 check (inactivity_days between 1 and 365),
  unjustified_days         int not null default 14 check (unjustified_days between 1 and 365),
  unusual_expense_factor   numeric(6,2) not null default 3 check (unusual_expense_factor >= 1),
  unusual_activity_factor  numeric(6,2) not null default 3 check (unusual_activity_factor >= 1),
  undelivered_days         int not null default 3 check (undelivered_days between 0 and 365),
  quantity_gap_pct         numeric(5,2) not null default 2 check (quantity_gap_pct between 0 and 100),
  report_every_days        int check (report_every_days is null or report_every_days between 1 and 90),
  updated_by               uuid references auth.users (id) on delete set null,
  updated_at               timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 3. Employés (avec ou sans accès à l'application)
-- ---------------------------------------------------------------------
create table public.employees (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies (id) on delete cascade,
  number          text not null,
  user_id         uuid,
  full_name       text not null check (char_length(btrim(full_name)) between 2 and 120),
  photo_path      text check (photo_path is null or char_length(photo_path) <= 300),
  phone           text check (phone is null or char_length(phone) <= 30),
  address         text check (address is null or char_length(address) <= 300),
  category        text not null check (category in ('acheteur', 'responsable_depot', 'gestionnaire', 'caissier', 'responsable_financier',
                    'chauffeur', 'transporteur', 'superviseur', 'administrateur', 'autre')),
  job_title       text check (job_title is null or char_length(job_title) <= 80),
  hired_on        date,
  contract_type   text not null default 'cdi' check (contract_type in ('cdi', 'cdd', 'journalier', 'saisonnier', 'prestataire', 'stage', 'autre')),
  salary          numeric(18,2) check (salary is null or salary >= 0),
  salary_currency public.currency_code,
  pay_period      text not null default 'month' check (pay_period in ('month', 'week', 'day')),
  depot_id        uuid,
  zone_id         uuid,
  manager_id      uuid,
  -- Acheteur : devise de travail et date d'affectation (budget et prix max : tables existantes).
  work_currency   public.currency_code,
  assigned_on     date,
  status          text not null default 'active' check (status in ('active', 'suspended', 'inactive')),
  status_reason   text check (status_reason is null or char_length(status_reason) <= 300),
  notes           text check (notes is null or char_length(notes) <= 1000),
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, number),
  foreign key (company_id, user_id) references public.company_users (company_id, user_id),
  foreign key (company_id, depot_id) references public.depots (company_id, id),
  foreign key (company_id, zone_id) references public.zones (company_id, id),
  foreign key (company_id, manager_id) references public.employees (company_id, id),
  -- Un acheteur doit avoir un compte utilisateur (il saisit ses achats lui-même).
  check (category <> 'acheteur' or user_id is not null),
  check ((salary is null) = (salary_currency is null)),
  check (manager_id is null or manager_id <> id)
);
create unique index employees_user_key on public.employees (company_id, user_id) where user_id is not null;
create index employees_company_idx on public.employees (company_id, category, status);

-- ---------------------------------------------------------------------
-- 4. Affectations aux zones : permanentes ou temporaires (table existante)
-- ---------------------------------------------------------------------
alter table public.user_zones
  add column assignment_kind text not null default 'permanent' check (assignment_kind in ('permanent', 'temporary')),
  add column planned_end     date,
  add column notes           text check (notes is null or char_length(notes) <= 300);

-- ---------------------------------------------------------------------
-- 5. Fonds remis aux acheteurs et fonds retournés (argent confié, pas une charge)
-- ---------------------------------------------------------------------
create table public.buyer_funds (
  id                uuid primary key, -- généré par le téléphone (saisie hors connexion possible)
  company_id        uuid not null references public.companies (id) on delete cascade,
  number            text not null,
  buyer_id          uuid not null,
  direction         text not null check (direction in ('remit', 'return')),
  amount            numeric(18,2) not null check (amount > 0),
  currency          public.currency_code not null,
  account_id        uuid not null,
  budget_id         uuid references public.buyer_budgets (id),
  moved_at          timestamptz not null default now(),
  handled_by        uuid not null references auth.users (id),
  reason            text not null check (char_length(btrim(reason)) between 3 and 300),
  reference         text check (reference is null or char_length(reference) <= 120),
  attachment        text check (attachment is null or char_length(attachment) <= 300),
  status            text not null default 'active' check (status in ('active', 'cancelled')),
  cancel_reason     text,
  cancelled_by      uuid references auth.users (id) on delete set null,
  cancelled_at      timestamptz,
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  client_created_at timestamptz,
  unique (company_id, number),
  foreign key (company_id, buyer_id) references public.company_users (company_id, user_id),
  foreign key (company_id, account_id) references public.cash_accounts (company_id, id),
  check ((status = 'cancelled') = (cancelled_at is not null))
);
create index buyer_funds_buyer_idx on public.buyer_funds (company_id, buyer_id, currency) where status = 'active';

-- ---------------------------------------------------------------------
-- 6. Dépenses des acheteurs = dépenses financières existantes, payées sur leurs fonds
-- ---------------------------------------------------------------------
alter table public.finance_entries
  add column buyer_id    uuid,
  add column zone_id     uuid,
  add column over_budget boolean not null default false,
  add constraint finance_entries_buyer_fk foreign key (company_id, buyer_id) references public.company_users (company_id, user_id),
  add constraint finance_entries_zone_fk foreign key (company_id, zone_id) references public.zones (company_id, id),
  add constraint finance_entries_buyer_expense_chk check (buyer_id is null or kind = 'expense');
alter table public.finance_entries drop constraint finance_entries_origin_type_check;
alter table public.finance_entries add constraint finance_entries_origin_type_check
  check (origin_type in ('purchase', 'lot', 'transport', 'transfer', 'sale', 'sale_return', 'advance', 'payslip', 'other'));
create index finance_entries_buyer_idx on public.finance_entries (company_id, buyer_id, entry_date) where buyer_id is not null;

-- ---------------------------------------------------------------------
-- 7. Commissions et primes
-- ---------------------------------------------------------------------
create table public.commission_rules (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies (id) on delete cascade,
  name          text not null check (char_length(btrim(name)) between 2 and 120),
  kind          text not null check (kind in ('per_kg', 'per_ton', 'volume_bonus', 'price_respect', 'quality_bonus', 'objective_bonus')),
  rate          numeric(18,4) not null check (rate > 0),
  currency      public.currency_code not null,
  period        text not null default 'month' check (period in ('week', 'month')),
  min_kg        numeric(14,3) check (min_kg is null or min_kg >= 0),
  quality       public.cocoa_quality,
  threshold_pct numeric(6,2) check (threshold_pct is null or threshold_pct between 0 and 1000),
  cap           numeric(18,2) check (cap is null or cap > 0),
  buyer_id      uuid,
  zone_id       uuid,
  valid_from    date not null default current_date,
  valid_to      date,
  conditions    text check (conditions is null or char_length(conditions) <= 500),
  status        text not null default 'active' check (status in ('active', 'archived')),
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (company_id, id),
  foreign key (company_id, buyer_id) references public.company_users (company_id, user_id),
  foreign key (company_id, zone_id) references public.zones (company_id, id),
  check (kind <> 'quality_bonus' or quality is not null),
  check (kind <> 'volume_bonus' or min_kg is not null),
  check (valid_to is null or valid_to >= valid_from)
);

create table public.payslips (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies (id) on delete cascade,
  number          text not null,
  employee_id     uuid not null,
  period_start    date not null,
  period_end      date not null,
  base_salary     numeric(18,2) not null default 0 check (base_salary >= 0),
  bonuses         numeric(18,2) not null default 0 check (bonuses >= 0),
  commissions     numeric(18,2) not null default 0 check (commissions >= 0),
  deductions      numeric(18,2) not null default 0 check (deductions >= 0),
  salary_advances numeric(18,2) not null default 0 check (salary_advances >= 0),
  net_amount      numeric(18,2) generated always as (base_salary + bonuses + commissions - deductions - salary_advances) stored,
  currency        public.currency_code not null,
  entry_id        uuid references public.finance_entries (id),
  status          text not null default 'draft' check (status in ('draft', 'validated', 'cancelled')),
  notes           text check (notes is null or char_length(notes) <= 500),
  validated_by    uuid references auth.users (id) on delete set null,
  validated_at    timestamptz,
  cancel_reason   text,
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, number),
  foreign key (company_id, employee_id) references public.employees (company_id, id),
  check (period_end >= period_start),
  check (base_salary + bonuses + commissions - deductions - salary_advances >= 0),
  check ((status = 'validated') = (entry_id is not null))
);
create unique index payslips_period_key on public.payslips (employee_id, period_start, period_end, currency) where status <> 'cancelled';

create table public.commissions (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies (id) on delete cascade,
  rule_id       uuid not null,
  buyer_id      uuid not null,
  period_start  date not null,
  period_end    date not null,
  base_kg       numeric(14,3) not null default 0,
  base_detail   jsonb not null default '{}'::jsonb,
  amount        numeric(18,2) not null check (amount >= 0),
  currency      public.currency_code not null,
  status        text not null default 'calculated' check (status in ('calculated', 'validated', 'rejected')),
  payslip_id    uuid,
  decided_by    uuid references auth.users (id) on delete set null,
  decided_at    timestamptz,
  decision_note text check (decision_note is null or char_length(decision_note) <= 300),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  foreign key (company_id, rule_id) references public.commission_rules (company_id, id),
  foreign key (company_id, buyer_id) references public.company_users (company_id, user_id),
  foreign key (company_id, payslip_id) references public.payslips (company_id, id),
  check (period_end >= period_start),
  check ((status = 'calculated') = (decided_at is null)),
  check (payslip_id is null or status = 'validated')
);
create unique index commissions_period_key on public.commissions (rule_id, buyer_id, period_start, period_end) where status <> 'rejected';

-- ---------------------------------------------------------------------
-- 8. Objectifs et rapports d'activité des acheteurs
-- ---------------------------------------------------------------------
create table public.buyer_objectives (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  buyer_id    uuid not null,
  metric      text not null check (metric in ('kg', 'avg_price_max', 'budget', 'new_suppliers', 'delivery_pct', 'quality_pct')),
  period      text not null default 'month' check (period in ('day', 'week', 'month')),
  target      numeric(18,2) not null check (target > 0),
  currency    public.currency_code,
  valid_from  date not null default current_date,
  valid_to    date,
  notes       text check (notes is null or char_length(notes) <= 300),
  status      text not null default 'active' check (status in ('active', 'archived')),
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  foreign key (company_id, buyer_id) references public.company_users (company_id, user_id),
  check ((metric in ('avg_price_max', 'budget')) = (currency is not null)),
  check (valid_to is null or valid_to >= valid_from)
);
create index buyer_objectives_buyer_idx on public.buyer_objectives (company_id, buyer_id) where status = 'active';

create table public.buyer_reports (
  id                uuid primary key, -- généré par le téléphone
  company_id        uuid not null references public.companies (id) on delete cascade,
  buyer_id          uuid not null,
  report_date       date not null,
  zone_id           uuid,
  kg_declared       numeric(14,3) check (kg_declared is null or kg_declared >= 0),
  summary           text not null check (char_length(btrim(summary)) between 3 and 2000),
  issues            text check (issues is null or char_length(issues) <= 1000),
  created_at        timestamptz not null default now(),
  client_created_at timestamptz,
  foreign key (company_id, buyer_id) references public.company_users (company_id, user_id),
  foreign key (company_id, zone_id) references public.zones (company_id, id)
);
create index buyer_reports_buyer_idx on public.buyer_reports (company_id, buyer_id, report_date desc);

-- ---------------------------------------------------------------------
-- 9. Verrou entreprise, dates, audit (ancienne / nouvelle valeur, utilisateur, motif)
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['employees', 'buyer_funds', 'commission_rules', 'commissions', 'payslips', 'buyer_objectives', 'buyer_reports'] loop
    execute format('create trigger %I before update on public.%I for each row execute function app.prevent_company_change()', t || '_company_lock', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function app.audit_row()', t || '_audit', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  foreach t in array array['employees', 'commission_rules', 'commissions', 'payslips'] loop
    execute format('create trigger %I before update on public.%I for each row execute function app.set_updated_at()', t || '_updated_at', t);
  end loop;
end;
$$;
alter table public.staff_settings enable row level security;
grant select on public.staff_settings to authenticated;
grant all on public.staff_settings to service_role;
create trigger staff_settings_audit after insert or update on public.staff_settings for each row execute function app.audit_row();

-- Portée « acheteur » : soi-même, son superviseur, ou les droits de consultation.
create or replace function app.can_see_buyer(p_company uuid, p_buyer uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.is_member(p_company) and (p_buyer = auth.uid() or app.has_permission(p_company, 'staff.read')
    or app.has_permission(p_company, 'budgets.read') or app.has_permission(p_company, 'staff.performance') or app.supervises(p_company, p_buyer));
$$;

create policy staff_settings_read on public.staff_settings for select to authenticated using (app.is_member(company_id));
create policy employees_read on public.employees for select to authenticated
  using (app.is_member(company_id) and (user_id = auth.uid() or app.has_permission(company_id, 'staff.read') or app.has_permission(company_id, 'staff.payroll')
    or (user_id is not null and app.supervises(company_id, user_id))));
create policy buyer_funds_read on public.buyer_funds for select to authenticated
  using (app.can_see_buyer(company_id, buyer_id) or app.has_permission(company_id, 'staff.funds') or app.has_permission(company_id, 'finance.read'));
create policy commission_rules_read on public.commission_rules for select to authenticated
  using (app.is_member(company_id) and (buyer_id is null or app.can_see_buyer(company_id, buyer_id) or app.has_permission(company_id, 'staff.commissions')));
create policy commissions_read on public.commissions for select to authenticated
  using (app.can_see_buyer(company_id, buyer_id) or app.has_permission(company_id, 'staff.commissions') or app.has_permission(company_id, 'staff.payroll'));
create policy payslips_read on public.payslips for select to authenticated
  using (app.has_permission(company_id, 'staff.payroll')
    or exists (select 1 from public.employees e where e.id = payslips.employee_id and e.user_id = auth.uid()));
create policy buyer_objectives_read on public.buyer_objectives for select to authenticated using (app.can_see_buyer(company_id, buyer_id));
create policy buyer_reports_read on public.buyer_reports for select to authenticated using (app.can_see_buyer(company_id, buyer_id));

-- ---------------------------------------------------------------------
-- 10. Grand livre : ajout des fonds remis / retournés par les acheteurs
--     (sortie ou entrée de caisse, jamais une charge ni une recette)
-- ---------------------------------------------------------------------
create or replace function app.account_ledger(p_company uuid)
returns table (id uuid, account_id uuid, moved_at timestamptz, direction text, amount numeric, currency public.currency_code,
               nature text, source_id uuid, number text, label text, conflict boolean, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select pp.id, pp.account_id, pp.paid_at, 'out', pp.amount, pp.currency, 'supplier_payment', pp.purchase_id, p.number,
         'Paiement fournisseur ' || s.name, false, pp.created_at
  from public.purchase_payments pp join public.purchases p on p.id = pp.purchase_id join public.suppliers s on s.id = p.supplier_id
  where pp.company_id = p_company and pp.status = 'active' and pp.account_id is not null
  union all
  select a.id, a.account_id, a.advance_date::timestamptz, 'out', a.amount, a.currency, 'advance', a.id, a.number,
         'Avance à ' || s.name, false, a.created_at
  from public.supplier_advances a join public.suppliers s on s.id = a.supplier_id
  where a.company_id = p_company and a.status = 'active' and a.account_id is not null
  union all
  select sp.id, sp.account_id, sp.paid_at, 'in', sp.amount, sp.currency, 'sale_payment', sp.sale_id, sp.receipt_number,
         'Encaissement ' || c.name || ' (' || sa.number || ')', false, sp.created_at
  from public.sale_payments sp join public.sales sa on sa.id = sp.sale_id join public.customers c on c.id = sa.customer_id
  where sp.company_id = p_company and sp.status = 'active' and sp.account_id is not null
  union all
  select bf.id, bf.account_id, bf.moved_at, case bf.direction when 'remit' then 'out' else 'in' end, bf.amount, bf.currency,
         case bf.direction when 'remit' then 'buyer_funds_out' else 'buyer_funds_in' end, bf.id, bf.number,
         case bf.direction when 'remit' then 'Fonds remis à ' else 'Fonds rendus par ' end || coalesce(pr.full_name, 'acheteur'), false, bf.created_at
  from public.buyer_funds bf left join public.profiles pr on pr.id = bf.buyer_id
  where bf.company_id = p_company and bf.status = 'active'
  union all
  select m.id, m.account_id, m.moved_at, m.direction, m.amount, m.currency,
         case m.source when 'entry' then case e.kind when 'income' then 'income' else 'expense' end
                       when 'obligation' then 'obligation_' || m.direction
                       when 'loan' then 'loan_' || m.direction
                       when 'transfer' then 'transfer_' || m.direction
                       else 'closing_' || m.direction end,
         coalesce(m.entry_id, m.obligation_id, m.loan_id, m.transfer_id, m.closing_id),
         coalesce(e.number, o.number, l.number, t.number, cl.number),
         coalesce(fc.label || coalesce(' — ' || e.counterparty, ''), o.counterparty, l.lender, 'Transfert ' || t.number, 'Écart de clôture ' || cl.number),
         m.conflict, m.created_at
  from public.finance_movements m
  left join public.finance_entries e on e.id = m.entry_id
  left join public.finance_categories fc on fc.id = e.category_id
  left join public.finance_obligations o on o.id = m.obligation_id
  left join public.loans l on l.id = m.loan_id
  left join public.finance_transfers t on t.id = m.transfer_id
  left join public.cash_closings cl on cl.id = m.closing_id
  where m.company_id = p_company and m.status = 'active';
$$;

-- ---------------------------------------------------------------------
-- 11. Argent de l'acheteur : reçu, justifié, retourné, à justifier ; budget
-- ---------------------------------------------------------------------
create or replace function app.buyer_cash(p_company uuid, p_buyer uuid)
returns table (currency public.currency_code, received numeric, returned numeric, purchases_paid numeric, advances numeric,
               expenses_validated numeric, expenses_pending numeric, justified numeric, to_justify numeric,
               allocated numeric, budget_used numeric, budget_available numeric, overrun numeric, last_remit date)
language sql stable security definer set search_path = '' as $$
  with cur as (
    select c::public.currency_code as currency from unnest(array['USD', 'CDF']) c
  ), x as (
    select cur.currency,
      coalesce((select sum(amount) from public.buyer_funds where company_id = p_company and buyer_id = p_buyer and currency = cur.currency and status = 'active' and direction = 'remit'), 0) as received,
      coalesce((select sum(amount) from public.buyer_funds where company_id = p_company and buyer_id = p_buyer and currency = cur.currency and status = 'active' and direction = 'return'), 0) as returned,
      -- Payé par l'acheteur lui-même, sans caisse de l'entreprise : donc sur les fonds qui lui ont été confiés.
      coalesce((select sum(amount) from public.purchase_payments where company_id = p_company and paid_by = p_buyer and currency = cur.currency and status = 'active' and account_id is null), 0) as purchases_paid,
      coalesce((select sum(amount) from public.supplier_advances where company_id = p_company and given_by = p_buyer and currency = cur.currency and status = 'active' and account_id is null), 0) as advances,
      coalesce((select sum(amount) from public.finance_entries where company_id = p_company and buyer_id = p_buyer and currency = cur.currency and status = 'validated'), 0) as exp_ok,
      coalesce((select sum(amount) from public.finance_entries where company_id = p_company and buyer_id = p_buyer and currency = cur.currency and status = 'pending'), 0) as exp_wait,
      coalesce((select sum(amount) from public.buyer_budgets where company_id = p_company and buyer_id = p_buyer and currency = cur.currency and status = 'active'), 0) as allocated,
      coalesce((select sum(used_amount) from public.buyer_budgets where company_id = p_company and buyer_id = p_buyer and currency = cur.currency and status = 'active'), 0) as used_purchases,
      (select max(moved_at)::date from public.buyer_funds where company_id = p_company and buyer_id = p_buyer and currency = cur.currency and status = 'active' and direction = 'remit') as last_remit
    from cur
  )
  select currency, received, returned, purchases_paid, advances, exp_ok, exp_wait, purchases_paid + advances + exp_ok,
         received - (purchases_paid + advances + exp_ok) - returned, allocated, used_purchases + exp_ok,
         greatest(allocated - used_purchases - exp_ok, 0), greatest(used_purchases + exp_ok - allocated, 0), last_remit
  from x
  where received + returned + purchases_paid + advances + exp_ok + exp_wait + allocated + used_purchases > 0;
$$;

-- Statistiques d'achat d'un acheteur sur une période (zone facultative).
create or replace function app.buyer_period_stats(p_company uuid, p_buyer uuid, p_from date, p_to date, p_zone uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with p as (
    select * from public.purchases
    where company_id = p_company and buyer_id = p_buyer and status = 'validated'
      and purchased_at::date between p_from and p_to and (p_zone is null or zone_id = p_zone)
  ), d as (
    select p.id, p.net_kg, coalesce((select sum(m.quantity_kg) from public.stock_movements m where m.purchase_id = p.id and m.quantity_kg > 0), 0) as delivered
    from p
  )
  select jsonb_build_object(
    'purchases', (select count(*) from p),
    'kg', coalesce((select sum(net_kg) from p), 0),
    'quality_kg', coalesce((select jsonb_object_agg(q, kg) from (select coalesce(quality::text, 'inconnue') q, sum(net_kg) kg from p group by 1) z), '{}'::jsonb),
    'above_max', (select count(*) from p where price_level = 'above_max'),
    'suppliers', (select count(distinct supplier_id) from p),
    'new_suppliers', (select count(distinct p.supplier_id) from p where not exists (
        select 1 from public.purchases o where o.supplier_id = p.supplier_id and o.company_id = p_company and o.status = 'validated' and o.purchased_at::date < p_from)),
    'delivered_kg', coalesce((select sum(least(delivered, net_kg)) from d), 0),
    'undelivered', (select count(*) from d where delivered = 0),
    'gap_kg', coalesce((select sum(net_kg - delivered) from d where delivered > 0), 0),
    'by_currency', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'amount', amt::text, 'kg', kg::text,
        'avg_price', case when kg > 0 then round(amt / kg, 4)::text end)) from (
        select currency, sum(total_amount) amt, sum(net_kg) kg from p group by currency) z), '[]'::jsonb),
    'by_zone', coalesce((select jsonb_agg(jsonb_build_object('zone', coalesce(zn.name, 'Sans zone'), 'kg', kg::text, 'purchases', n)) from (
        select zone_id, sum(net_kg) kg, count(*) n from p group by zone_id) z left join public.zones zn on zn.id = z.zone_id), '[]'::jsonb),
    'advances', (select count(*) from public.supplier_advances where company_id = p_company and given_by = p_buyer and status = 'active' and advance_date between p_from and p_to),
    'advances_by_currency', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'amount', amt::text)) from (
        select currency, sum(amount) amt from public.supplier_advances where company_id = p_company and given_by = p_buyer and status = 'active'
          and advance_date between p_from and p_to group by currency) z), '[]'::jsonb),
    'expenses_by_currency', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'validated', ok::text, 'pending', wait::text)) from (
        select currency, sum(amount) filter (where status = 'validated') ok, coalesce(sum(amount) filter (where status = 'pending'), 0) wait
        from public.finance_entries where company_id = p_company and buyer_id = p_buyer and entry_date between p_from and p_to
          and status in ('validated', 'pending') group by currency) z), '[]'::jsonb),
    'last_purchase', (select max(purchased_at)::date from public.purchases where company_id = p_company and buyer_id = p_buyer and status = 'validated'));
$$;

-- Objectif ramené à la période (identique à scaledTarget du cœur).
create or replace function app.scaled_target(p_target numeric, p_metric text, p_period text, p_from date, p_to date)
returns numeric language sql immutable set search_path = '' as $$
  select round(case when p_metric in ('avg_price_max', 'delivery_pct', 'quality_pct') then p_target
                    else p_target * (p_to - p_from + 1)::numeric / case p_period when 'day' then 1 when 'week' then 7 else 30 end end, 2);
$$;

-- Valeur réalisée d'un objectif.
create or replace function app.objective_actual(p_company uuid, p_buyer uuid, p_metric text, p_currency public.currency_code, p_stats jsonb)
returns numeric language sql stable security definer set search_path = '' as $$
  select case p_metric
    when 'kg' then (p_stats ->> 'kg')::numeric
    when 'new_suppliers' then (p_stats ->> 'new_suppliers')::numeric
    when 'delivery_pct' then case when (p_stats ->> 'kg')::numeric > 0 then round((p_stats ->> 'delivered_kg')::numeric * 100 / (p_stats ->> 'kg')::numeric, 2) else 0 end
    when 'quality_pct' then case when (p_stats ->> 'kg')::numeric > 0 then round(coalesce((p_stats -> 'quality_kg' ->> 'bonne')::numeric, 0) * 100 / (p_stats ->> 'kg')::numeric, 2) else 0 end
    when 'avg_price_max' then coalesce((select (x ->> 'avg_price')::numeric from jsonb_array_elements(p_stats -> 'by_currency') x where x ->> 'currency' = p_currency::text), 0)
    when 'budget' then coalesce((select budget_used from app.buyer_cash(p_company, p_buyer) where currency = p_currency), 0)
  end;
$$;

-- Réalisation en % (identique à achievement du cœur) : un plafond respecté = 100 %.
create or replace function app.achievement_pct(p_target numeric, p_actual numeric, p_lower_better boolean)
returns numeric language sql immutable set search_path = '' as $$
  select case when p_target <= 0 then 0
              when p_lower_better then case when p_actual <= p_target then 100 else greatest(round(100 - (p_actual - p_target) * 100 / p_target, 2), 0) end
              else round(p_actual * 100 / p_target, 2) end;
$$;

-- ---------------------------------------------------------------------
-- 12. Dépenses : montant payé (fonds de l'acheteur), validation, annulation
-- ---------------------------------------------------------------------
create or replace function app.refresh_entry(p_entry uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_e public.finance_entries;
  v_code text;
begin
  -- Dépense d'acheteur validée : payée sur les fonds qu'il détient (aucun mouvement de caisse).
  update public.finance_entries e set paid_amount = coalesce((select sum(m.applied_amount) from public.finance_movements m
    where m.entry_id = e.id and m.status = 'active'), 0) + case when e.buyer_id is not null and e.status = 'validated' then e.amount else 0 end
  where e.id = p_entry returning * into v_e;
  select code into v_code from public.finance_categories where id = v_e.category_id;
  if v_code = 'remboursement_avance' and v_e.origin_type = 'advance' then
    perform app.refresh_advance(v_e.origin_id);
  end if;
end;
$$;

create or replace function public.validate_finance_entry(p_entry uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_e public.finance_entries;
begin
  select * into v_e from public.finance_entries where id = p_entry for update;
  if v_e.id is null then
    raise exception 'Opération introuvable.' using errcode = 'P0002';
  end if;
  if v_e.buyer_id is not null then
    if not (app.has_permission(v_e.company_id, 'staff.expenses') or app.has_permission(v_e.company_id, 'finance.validate')) then
      raise exception 'Permission « staff.expenses » requise pour valider une dépense d''acheteur.' using errcode = '42501';
    end if;
    if v_e.buyer_id = auth.uid() then
      raise exception 'Un acheteur ne valide pas ses propres dépenses.' using errcode = '42501';
    end if;
    if p_approve and v_e.over_budget and not app.has_permission(v_e.company_id, 'budgets.override') then
      raise exception 'Cette dépense dépasse le budget de l''acheteur : permission « budgets.override » requise.' using errcode = '42501';
    end if;
  else
    perform app.assert_permission(auth.uid(), v_e.company_id, 'finance.validate');
  end if;
  if v_e.status <> 'pending' then
    raise exception 'Cette opération n''est pas en attente de validation.' using errcode = '22023';
  end if;
  if not p_approve and coalesce(btrim(p_reason), '') = '' then
    raise exception 'Motif du rejet obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', coalesce(p_reason, 'Validation'), true);
  update public.finance_entries set status = case when p_approve then 'validated' else 'rejected' end,
    validated_by = auth.uid(), validated_at = now(), cancel_reason = case when p_approve then null else btrim(p_reason) end
  where id = p_entry;
  perform app.refresh_entry(p_entry);
end;
$$;

create or replace function public.cancel_finance_entry(p_entry uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_e public.finance_entries;
begin
  select * into v_e from public.finance_entries where id = p_entry for update;
  if v_e.id is null or v_e.status in ('cancelled', 'rejected') then
    raise exception 'Opération introuvable ou déjà annulée.' using errcode = 'P0002';
  end if;
  if not (app.has_permission(v_e.company_id, 'finance.update') or (v_e.buyer_id is not null and app.has_permission(v_e.company_id, 'staff.expenses'))) then
    raise exception 'Permission « finance.update » requise.' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Motif obligatoire.' using errcode = '22023';
  end if;
  if exists (select 1 from public.finance_movements where entry_id = p_entry and status = 'active') then
    raise exception 'Des paiements existent : annulez-les d''abord.' using errcode = '22023';
  end if;
  if exists (select 1 from public.finance_transfers where fee_entry_id = p_entry and status = 'validated') then
    raise exception 'Frais d''un transfert : annulez le transfert.' using errcode = '22023';
  end if;
  if exists (select 1 from public.payslips where entry_id = p_entry and status = 'validated') then
    raise exception 'Salaire d''une fiche de paie : annulez la fiche de paie.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.finance_entries set status = 'cancelled', cancel_reason = btrim(p_reason) where id = p_entry;
  perform app.refresh_entry(p_entry);
end;
$$;

-- ---------------------------------------------------------------------
-- 13. Opérations hors connexion du Prompt 9
-- ---------------------------------------------------------------------
create or replace function app.op_buyer_funds_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_buyer uuid := (p_payload ->> 'buyer_id')::uuid;
  v_dir text := p_payload ->> 'direction';
  v_amount numeric := (p_payload ->> 'amount')::numeric;
  v_currency public.currency_code := (p_payload ->> 'currency')::public.currency_code;
  v_account uuid := (p_payload ->> 'account_id')::uuid;
  v_at timestamptz := coalesce((p_payload ->> 'moved_at')::timestamptz, now());
  v_closed date;
  v_hold numeric;
  v_number text;
begin
  perform app.assert_permission(auth.uid(), p_company, 'staff.funds');
  if v_dir not in ('remit', 'return') then
    raise exception 'Type invalide : remise ou retour de fonds.' using errcode = '22023';
  end if;
  perform app.assert_money(v_amount, 'Montant');
  if not exists (select 1 from public.company_users where company_id = p_company and user_id = v_buyer and status = 'active') then
    raise exception 'Acheteur inactif ou introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_account(p_company, v_account, v_currency);
  v_closed := app.last_closing_date(v_account);
  if v_closed is not null and v_at::date <= v_closed then
    raise exception 'La caisse est clôturée jusqu''au % : choisissez une date postérieure.', to_char(v_closed, 'DD/MM/YYYY') using errcode = '22023';
  end if;
  if v_dir = 'return' then
    select to_justify into v_hold from app.buyer_cash(p_company, v_buyer) where currency = v_currency;
    if v_amount > coalesce(v_hold, 0) then
      raise exception 'L''acheteur ne détient que % % non justifiés : retour trop élevé.', coalesce(v_hold, 0), v_currency using errcode = '22023';
    end if;
  end if;
  v_number := app.next_number(p_company, 'buyer_funds', case v_dir when 'remit' then 'RF-' else 'RT-' end);
  insert into public.buyer_funds (id, company_id, number, buyer_id, direction, amount, currency, account_id, budget_id, moved_at, handled_by,
    reason, reference, attachment, created_by, client_created_at)
  values ((p_payload ->> 'id')::uuid, p_company, v_number, v_buyer, v_dir, v_amount, v_currency, v_account,
    nullif(p_payload ->> 'budget_id', '')::uuid, v_at, auth.uid(), coalesce(nullif(btrim(p_payload ->> 'reason'), ''), case v_dir when 'remit' then 'Fonds pour achats' else 'Retour de fonds' end),
    nullif(btrim(p_payload ->> 'reference'), ''), nullif(btrim(p_payload ->> 'attachment'), ''), auth.uid(),
    nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  return case v_dir when 'remit' then 'Fonds remis (' || v_number || ') : argent confié à justifier, pas une dépense.' else 'Retour de fonds enregistré (' || v_number || ').' end;
end;
$$;

create or replace function app.op_buyer_expense_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_buyer uuid := coalesce(nullif(p_payload ->> 'buyer_id', '')::uuid, auth.uid());
  v_amount numeric := (p_payload ->> 'amount')::numeric;
  v_currency public.currency_code := (p_payload ->> 'currency')::public.currency_code;
  v_cat public.finance_categories;
  v_purchase uuid := nullif(p_payload ->> 'purchase_id', '')::uuid;
  v_available numeric;
  v_allocated numeric;
  v_over boolean := false;
  v_status text := 'pending';
begin
  if v_buyer <> auth.uid() then
    if not (app.has_permission(p_company, 'staff.funds') or app.has_permission(p_company, 'staff.expenses')) then
      raise exception 'Vous ne pouvez déclarer une dépense que pour vous-même.' using errcode = '42501';
    end if;
  elsif not (app.has_permission(p_company, 'purchases.create') or exists (
      select 1 from public.employees where company_id = p_company and user_id = auth.uid() and status = 'active')) then
    raise exception 'Seul un acheteur ou un employé peut déclarer ses dépenses.' using errcode = '42501';
  end if;
  perform app.assert_money(v_amount, 'Montant');
  if (p_payload ->> 'category') not in ('transport', 'carburant', 'restauration', 'hebergement', 'communication', 'chargement', 'dechargement', 'manutention', 'autre_depense') then
    raise exception 'Catégorie non autorisée pour une dépense d''acheteur.' using errcode = '22023';
  end if;
  v_cat := app.resolve_category(p_company, p_payload ->> 'category');
  if coalesce(btrim(p_payload ->> 'reason'), '') = '' then
    raise exception 'Motif de la dépense obligatoire.' using errcode = '22023';
  end if;
  if v_purchase is not null and not exists (select 1 from public.purchases where id = v_purchase and company_id = p_company) then
    raise exception 'Achat lié introuvable.' using errcode = 'P0002';
  end if;
  -- Dépassement : la dépense ne tient plus dans le budget disponible (dépenses en attente comprises).
  select allocated, budget_available - expenses_pending into v_allocated, v_available from app.buyer_cash(p_company, v_buyer) where currency = v_currency;
  v_over := coalesce(v_allocated, 0) > 0 and v_amount > coalesce(v_available, 0);
  -- Déclarée par un responsable habilité (pour l'acheteur) : validée tout de suite si le budget le permet.
  if v_buyer <> auth.uid() and app.has_permission(p_company, 'staff.expenses') and (not v_over or app.has_permission(p_company, 'budgets.override')) then
    v_status := 'validated';
  end if;
  insert into public.finance_entries (id, company_id, number, kind, category_id, entry_date, amount, currency, depot_id, counterparty,
    origin_type, origin_id, responsible_id, attachment, notes, status, validated_by, validated_at, buyer_id, zone_id, over_budget, created_by, client_created_at)
  values (v_id, p_company, app.next_number(p_company, 'finance_expense', 'DEP-'), 'expense', v_cat.id,
    coalesce((p_payload ->> 'entry_date')::date, current_date), v_amount, v_currency, nullif(p_payload ->> 'depot_id', '')::uuid,
    nullif(btrim(p_payload ->> 'counterparty'), ''), case when v_purchase is not null then 'purchase' end, v_purchase, v_buyer,
    nullif(btrim(p_payload ->> 'attachment'), ''), btrim(p_payload ->> 'reason'), v_status,
    case when v_status = 'validated' then auth.uid() end, case when v_status = 'validated' then now() end,
    v_buyer, nullif(p_payload ->> 'zone_id', '')::uuid, v_over, auth.uid(), nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  perform app.refresh_entry(v_id);
  return case when v_status = 'validated' then 'Dépense enregistrée et validée.'
              when v_over then 'Dépense déclarée : elle dépasse le budget disponible, un responsable doit approuver le dépassement.'
              else 'Dépense déclarée : en attente de validation par un responsable.' end;
end;
$$;

create or replace function app.op_buyer_report_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_member(p_company) then
    raise exception 'Accès refusé à cette entreprise.' using errcode = '42501';
  end if;
  insert into public.buyer_reports (id, company_id, buyer_id, report_date, zone_id, kg_declared, summary, issues, client_created_at)
  values ((p_payload ->> 'id')::uuid, p_company, auth.uid(), coalesce((p_payload ->> 'report_date')::date, current_date),
    nullif(p_payload ->> 'zone_id', '')::uuid, nullif(p_payload ->> 'kg_declared', '')::numeric, btrim(p_payload ->> 'summary'),
    nullif(btrim(p_payload ->> 'issues'), ''), nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  return 'Rapport d''activité envoyé.';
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
    else raise exception 'Type d''opération inconnu : %', p_type using errcode = '22023';
  end case;
end;
$$;

-- ---------------------------------------------------------------------
-- 14. Employés et acheteurs
-- ---------------------------------------------------------------------
create or replace function public.save_employee(p_company uuid, p_employee uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_e public.employees;
  v_id uuid := p_employee;
  v_cat text;
  v_user uuid;
  v_max numeric := nullif(p_data ->> 'max_price', '')::numeric;
  v_cur public.currency_code;
begin
  if v_id is null then
    perform app.assert_permission(auth.uid(), p_company, 'staff.create');
  else
    select * into v_e from public.employees where id = v_id and company_id = p_company for update;
    if v_e.id is null then
      raise exception 'Employé introuvable.' using errcode = 'P0002';
    end if;
    perform app.assert_permission(auth.uid(), p_company, 'staff.update');
  end if;
  v_cat := coalesce(nullif(p_data ->> 'category', ''), v_e.category);
  v_user := case when p_data ? 'user_id' then nullif(p_data ->> 'user_id', '')::uuid else v_e.user_id end;
  if v_user is not null and not exists (select 1 from public.company_users where company_id = p_company and user_id = v_user) then
    raise exception 'Compte utilisateur introuvable dans cette entreprise.' using errcode = 'P0002';
  end if;
  if v_cat = 'acheteur' and v_user is null then
    raise exception 'Un acheteur doit être relié à un compte utilisateur (il enregistre lui-même ses achats).' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', coalesce(nullif(btrim(p_data ->> 'reason'), ''), case when v_id is null then 'Création' else 'Modification de la fiche' end), true);
  if v_id is null then
    insert into public.employees (company_id, number, user_id, full_name, photo_path, phone, address, category, job_title, hired_on, contract_type,
      salary, salary_currency, pay_period, depot_id, zone_id, manager_id, work_currency, assigned_on, notes, created_by)
    values (p_company, app.next_number(p_company, 'employee', 'EMP-', false), v_user, btrim(p_data ->> 'full_name'),
      nullif(btrim(p_data ->> 'photo_path'), ''), nullif(btrim(p_data ->> 'phone'), ''), nullif(btrim(p_data ->> 'address'), ''), v_cat,
      nullif(btrim(p_data ->> 'job_title'), ''), nullif(p_data ->> 'hired_on', '')::date, coalesce(nullif(p_data ->> 'contract_type', ''), 'cdi'),
      nullif(p_data ->> 'salary', '')::numeric, nullif(p_data ->> 'salary_currency', '')::public.currency_code,
      coalesce(nullif(p_data ->> 'pay_period', ''), 'month'), nullif(p_data ->> 'depot_id', '')::uuid, nullif(p_data ->> 'zone_id', '')::uuid,
      nullif(p_data ->> 'manager_id', '')::uuid, nullif(p_data ->> 'work_currency', '')::public.currency_code,
      nullif(p_data ->> 'assigned_on', '')::date, nullif(btrim(p_data ->> 'notes'), ''), auth.uid())
    returning id into v_id;
  else
    update public.employees set
      user_id = v_user, category = v_cat,
      full_name = coalesce(nullif(btrim(p_data ->> 'full_name'), ''), full_name),
      photo_path = case when p_data ? 'photo_path' then nullif(btrim(p_data ->> 'photo_path'), '') else photo_path end,
      phone = case when p_data ? 'phone' then nullif(btrim(p_data ->> 'phone'), '') else phone end,
      address = case when p_data ? 'address' then nullif(btrim(p_data ->> 'address'), '') else address end,
      job_title = case when p_data ? 'job_title' then nullif(btrim(p_data ->> 'job_title'), '') else job_title end,
      hired_on = case when p_data ? 'hired_on' then nullif(p_data ->> 'hired_on', '')::date else hired_on end,
      contract_type = coalesce(nullif(p_data ->> 'contract_type', ''), contract_type),
      salary = case when p_data ? 'salary' then nullif(p_data ->> 'salary', '')::numeric else salary end,
      salary_currency = case when p_data ? 'salary_currency' then nullif(p_data ->> 'salary_currency', '')::public.currency_code else salary_currency end,
      pay_period = coalesce(nullif(p_data ->> 'pay_period', ''), pay_period),
      depot_id = case when p_data ? 'depot_id' then nullif(p_data ->> 'depot_id', '')::uuid else depot_id end,
      zone_id = case when p_data ? 'zone_id' then nullif(p_data ->> 'zone_id', '')::uuid else zone_id end,
      manager_id = case when p_data ? 'manager_id' then nullif(p_data ->> 'manager_id', '')::uuid else manager_id end,
      work_currency = case when p_data ? 'work_currency' then nullif(p_data ->> 'work_currency', '')::public.currency_code else work_currency end,
      assigned_on = case when p_data ? 'assigned_on' then nullif(p_data ->> 'assigned_on', '')::date else assigned_on end,
      notes = case when p_data ? 'notes' then nullif(btrim(p_data ->> 'notes'), '') else notes end
    where id = v_id;
  end if;
  -- Prix maximum de l'acheteur : une règle de prix ciblée sur lui (contrôle existant des achats).
  if v_cat = 'acheteur' and v_max is not null then
    perform app.assert_permission(auth.uid(), p_company, 'prices.manage');
    v_cur := coalesce(nullif(p_data ->> 'work_currency', '')::public.currency_code, (select work_currency from public.employees where id = v_id), 'USD');
    update public.price_rules set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = 'Nouveau prix maximum de l''acheteur'
    where company_id = p_company and user_id = v_user and currency = v_cur and cancelled_at is null;
    insert into public.price_rules (company_id, user_id, currency, indicative_price, max_price, note, created_by)
    values (p_company, v_user, v_cur, coalesce(nullif(p_data ->> 'indicative_price', '')::numeric, v_max), v_max, 'Prix maximum fixé sur la fiche acheteur', auth.uid());
  end if;
  return v_id;
end;
$$;

create or replace function public.set_employee_status(p_employee uuid, p_status text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_e public.employees;
begin
  select * into v_e from public.employees where id = p_employee for update;
  if v_e.id is null then
    raise exception 'Employé introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_e.company_id, 'staff.update');
  if p_status not in ('active', 'suspended', 'inactive') then
    raise exception 'Statut invalide.' using errcode = '22023';
  end if;
  if p_status <> 'active' and coalesce(btrim(p_reason), '') = '' then
    raise exception 'Motif obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', coalesce(nullif(btrim(p_reason), ''), 'Réactivation'), true);
  update public.employees set status = p_status, status_reason = nullif(btrim(p_reason), '') where id = p_employee;
end;
$$;

-- Affectation d'un acheteur à une zone : permanente ou temporaire, changement de zone, historique conservé.
create or replace function public.assign_buyer_zone(p_company uuid, p_user uuid, p_zone uuid, p_primary boolean default true,
  p_supervisor uuid default null, p_kind text default 'permanent', p_planned_end date default null, p_notes text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_multi boolean;
  v_id uuid;
begin
  if not (app.has_permission(p_company, 'staff.assign') or app.has_permission(p_company, 'zones.manage')) then
    raise exception 'Permission « staff.assign » requise.' using errcode = '42501';
  end if;
  if p_kind not in ('permanent', 'temporary') or (p_kind = 'temporary' and p_planned_end is null) then
    raise exception 'Une affectation temporaire doit avoir une date de fin prévue.' using errcode = '22023';
  end if;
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
  select coalesce((select buyer_multi_zone from public.staff_settings where company_id = p_company), true) into v_multi;
  -- Une seule zone autorisée : l'ancienne affectation est terminée (changement de zone), jamais effacée.
  if not v_multi then
    update public.user_zones set status = 'ended', ended_at = now(), ended_by = auth.uid(), end_reason = 'Changement de zone'
    where company_id = p_company and user_id = p_user and status = 'active' and zone_id <> p_zone;
  end if;
  if p_primary then
    update public.user_zones set is_primary = false
    where company_id = p_company and user_id = p_user and status = 'active' and is_primary and zone_id <> p_zone;
  end if;
  update public.user_zones set is_primary = p_primary, supervisor_id = p_supervisor, assignment_kind = p_kind, planned_end = p_planned_end,
    notes = nullif(btrim(p_notes), '')
  where company_id = p_company and user_id = p_user and zone_id = p_zone and status = 'active'
  returning id into v_id;
  if v_id is null then
    insert into public.user_zones (company_id, user_id, zone_id, is_primary, supervisor_id, assigned_by, assignment_kind, planned_end, notes)
    values (p_company, p_user, p_zone, p_primary, p_supervisor, auth.uid(), p_kind, p_planned_end, nullif(btrim(p_notes), ''))
    returning id into v_id;
  end if;
  update public.employees set zone_id = case when p_primary then p_zone else zone_id end, assigned_on = coalesce(assigned_on, current_date)
  where company_id = p_company and user_id = p_user;
  return v_id;
end;
$$;

create or replace function public.cancel_buyer_funds(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_f public.buyer_funds;
begin
  select * into v_f from public.buyer_funds where id = p_id for update;
  if v_f.id is null or v_f.status <> 'active' then
    raise exception 'Mouvement introuvable ou déjà annulé.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_f.company_id, 'staff.funds');
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Motif obligatoire.' using errcode = '22023';
  end if;
  if app.last_closing_date(v_f.account_id) >= v_f.moved_at::date then
    raise exception 'Caisse clôturée pour cette date : enregistrez plutôt un retour de fonds.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.buyer_funds set status = 'cancelled', cancel_reason = btrim(p_reason), cancelled_by = auth.uid(), cancelled_at = now() where id = p_id;
end;
$$;

create or replace function public.save_staff_settings(p_company uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (app.has_permission(p_company, 'staff.update') or app.has_permission(p_company, 'company.settings')) then
    raise exception 'Permission « staff.update » requise.' using errcode = '42501';
  end if;
  insert into public.staff_settings (company_id, buyer_multi_zone, inactivity_days, unjustified_days, unusual_expense_factor, unusual_activity_factor,
    undelivered_days, quantity_gap_pct, report_every_days, updated_by)
  values (p_company, coalesce((p_data ->> 'buyer_multi_zone')::boolean, true), coalesce(nullif(p_data ->> 'inactivity_days', '')::int, 7),
    coalesce(nullif(p_data ->> 'unjustified_days', '')::int, 14), coalesce(nullif(p_data ->> 'unusual_expense_factor', '')::numeric, 3),
    coalesce(nullif(p_data ->> 'unusual_activity_factor', '')::numeric, 3), coalesce(nullif(p_data ->> 'undelivered_days', '')::int, 3),
    coalesce(nullif(p_data ->> 'quantity_gap_pct', '')::numeric, 2), nullif(p_data ->> 'report_every_days', '')::int, auth.uid())
  on conflict (company_id) do update set buyer_multi_zone = excluded.buyer_multi_zone, inactivity_days = excluded.inactivity_days,
    unjustified_days = excluded.unjustified_days, unusual_expense_factor = excluded.unusual_expense_factor,
    unusual_activity_factor = excluded.unusual_activity_factor, undelivered_days = excluded.undelivered_days,
    quantity_gap_pct = excluded.quantity_gap_pct, report_every_days = excluded.report_every_days, updated_by = auth.uid(), updated_at = now();
end;
$$;

-- ---------------------------------------------------------------------
-- 15. Objectifs
-- ---------------------------------------------------------------------
create or replace function public.save_objective(p_company uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not (app.has_permission(p_company, 'staff.update') or app.has_permission(p_company, 'budgets.manage')) then
    raise exception 'Permission « staff.update » requise pour fixer un objectif.' using errcode = '42501';
  end if;
  insert into public.buyer_objectives (company_id, buyer_id, metric, period, target, currency, valid_from, valid_to, notes, created_by)
  values (p_company, (p_data ->> 'buyer_id')::uuid, p_data ->> 'metric', coalesce(nullif(p_data ->> 'period', ''), 'month'),
    (p_data ->> 'target')::numeric, nullif(p_data ->> 'currency', '')::public.currency_code,
    coalesce(nullif(p_data ->> 'valid_from', '')::date, current_date), nullif(p_data ->> 'valid_to', '')::date, nullif(btrim(p_data ->> 'notes'), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.archive_objective(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.buyer_objectives where id = p_id;
  if v_company is null then raise exception 'Objectif introuvable.' using errcode = 'P0002'; end if;
  if not (app.has_permission(v_company, 'staff.update') or app.has_permission(v_company, 'budgets.manage')) then
    raise exception 'Permission « staff.update » requise.' using errcode = '42501';
  end if;
  update public.buyer_objectives set status = 'archived' where id = p_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 16. Commissions et primes : calcul prévisionnel, validation
-- ---------------------------------------------------------------------
create or replace function public.save_commission_rule(p_company uuid, p_rule uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_rule;
begin
  perform app.assert_permission(auth.uid(), p_company, 'staff.commissions');
  if v_id is not null then
    -- Une règle déjà utilisée n'est pas réécrite : on l'archive et on en crée une nouvelle.
    update public.commission_rules set status = 'archived' where id = v_id and company_id = p_company;
    if p_data ->> 'archive' = 'true' then return v_id; end if;
  end if;
  insert into public.commission_rules (company_id, name, kind, rate, currency, period, min_kg, quality, threshold_pct, cap, buyer_id, zone_id,
    valid_from, valid_to, conditions, created_by)
  values (p_company, btrim(p_data ->> 'name'), p_data ->> 'kind', (p_data ->> 'rate')::numeric, (p_data ->> 'currency')::public.currency_code,
    coalesce(nullif(p_data ->> 'period', ''), 'month'), nullif(p_data ->> 'min_kg', '')::numeric, nullif(p_data ->> 'quality', '')::public.cocoa_quality,
    nullif(p_data ->> 'threshold_pct', '')::numeric, nullif(p_data ->> 'cap', '')::numeric, nullif(p_data ->> 'buyer_id', '')::uuid,
    nullif(p_data ->> 'zone_id', '')::uuid, coalesce(nullif(p_data ->> 'valid_from', '')::date, current_date), nullif(p_data ->> 'valid_to', '')::date,
    nullif(btrim(p_data ->> 'conditions'), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- Montant d'une règle (identique à commissionAmount du cœur).
create or replace function app.commission_amount(r public.commission_rules, p_kg numeric, p_quality_kg numeric, p_above_max int, p_objective_pct numeric)
returns numeric language sql immutable set search_path = '' as $$
  select case when r.min_kg is not null and p_kg < r.min_kg then 0
    else least(coalesce(r.cap, 'infinity'::numeric), round(case r.kind
      when 'per_kg' then p_kg * r.rate
      when 'per_ton' then p_kg / 1000 * r.rate
      when 'volume_bonus' then case when p_kg > 0 then r.rate else 0 end
      when 'price_respect' then case when p_kg > 0 and p_above_max = 0 then r.rate else 0 end
      when 'quality_bonus' then p_quality_kg * r.rate
      when 'objective_bonus' then case when p_objective_pct is not null and p_objective_pct >= coalesce(r.threshold_pct, 100) then r.rate else 0 end
      else 0 end, 2)) end;
$$;

create or replace function public.calculate_commissions(p_company uuid, p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.commission_rules;
  b record;
  v_stats jsonb;
  v_kg numeric;
  v_qkg numeric;
  v_obj numeric;
  v_amount numeric;
  v_n int := 0;
  v_total jsonb := '[]'::jsonb;
begin
  perform app.assert_permission(auth.uid(), p_company, 'staff.commissions');
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Période invalide.' using errcode = '22023';
  end if;
  for r in select * from public.commission_rules where company_id = p_company and status = 'active'
             and valid_from <= p_to and (valid_to is null or valid_to >= p_from) loop
    for b in select e.user_id from public.employees e
             where e.company_id = p_company and e.category = 'acheteur' and e.status = 'active' and e.user_id is not null
               and (r.buyer_id is null or e.user_id = r.buyer_id) loop
      -- Une commission déjà validée ou rejetée n'est jamais recalculée.
      continue when exists (select 1 from public.commissions c where c.rule_id = r.id and c.buyer_id = b.user_id
                            and c.period_start = p_from and c.period_end = p_to and c.status <> 'calculated');
      v_stats := app.buyer_period_stats(p_company, b.user_id, p_from, p_to, r.zone_id);
      v_kg := (v_stats ->> 'kg')::numeric;
      v_qkg := coalesce((v_stats -> 'quality_kg' ->> coalesce(r.quality::text, 'bonne'))::numeric, 0);
      select app.achievement_pct(app.scaled_target(o.target, o.metric, o.period, p_from, p_to), v_kg, false) into v_obj
      from public.buyer_objectives o where o.company_id = p_company and o.buyer_id = b.user_id and o.metric = 'kg' and o.status = 'active'
      order by o.created_at desc limit 1;
      v_amount := app.commission_amount(r, v_kg, v_qkg, (v_stats ->> 'above_max')::int, v_obj);
      delete from public.commissions where rule_id = r.id and buyer_id = b.user_id and period_start = p_from and period_end = p_to and status = 'calculated';
      if v_amount > 0 then
        insert into public.commissions (company_id, rule_id, buyer_id, period_start, period_end, base_kg, base_detail, amount, currency)
        values (p_company, r.id, b.user_id, p_from, p_to, v_kg, jsonb_build_object('quality_kg', v_qkg, 'above_max', v_stats -> 'above_max', 'objective_pct', v_obj),
          v_amount, r.currency);
        v_n := v_n + 1;
      end if;
    end loop;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'amount', s::text)), '[]'::jsonb) into v_total
  from (select currency, sum(amount) s from public.commissions where company_id = p_company and period_start = p_from and period_end = p_to
          and status = 'calculated' group by currency) t;
  return jsonb_build_object('calculated', v_n, 'forecast', v_total,
    'note', 'Montants prévisionnels : une commission doit être validée, puis payée par la fiche de paie.');
end;
$$;

create or replace function public.validate_commission(p_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_c public.commissions;
begin
  select * into v_c from public.commissions where id = p_id for update;
  if v_c.id is null then raise exception 'Commission introuvable.' using errcode = 'P0002'; end if;
  perform app.assert_permission(auth.uid(), v_c.company_id, 'staff.commissions');
  if v_c.status <> 'calculated' then raise exception 'Commission déjà traitée.' using errcode = '22023'; end if;
  if v_c.buyer_id = auth.uid() then raise exception 'Vous ne pouvez pas valider votre propre commission.' using errcode = '42501'; end if;
  if not p_approve and coalesce(btrim(p_note), '') = '' then raise exception 'Motif du rejet obligatoire.' using errcode = '22023'; end if;
  perform set_config('app.audit_reason', coalesce(nullif(btrim(p_note), ''), 'Validation de commission'), true);
  update public.commissions set status = case when p_approve then 'validated' else 'rejected' end, decided_by = auth.uid(), decided_at = now(),
    decision_note = nullif(btrim(p_note), '') where id = p_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 17. Salaires : fiche de paie → dépense « salaires » (payée par la finance)
-- ---------------------------------------------------------------------
create or replace function public.create_payslip(p_company uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_e public.employees;
  v_id uuid;
  v_from date := (p_data ->> 'period_start')::date;
  v_to date := (p_data ->> 'period_end')::date;
  v_cur public.currency_code := (p_data ->> 'currency')::public.currency_code;
  v_comm numeric;
begin
  perform app.assert_permission(auth.uid(), p_company, 'staff.payroll');
  select * into v_e from public.employees where id = (p_data ->> 'employee_id')::uuid and company_id = p_company;
  if v_e.id is null then raise exception 'Employé introuvable.' using errcode = 'P0002'; end if;
  v_cur := coalesce(v_cur, v_e.salary_currency, 'USD');
  v_id := gen_random_uuid();
  -- Commissions validées de la période, pas encore payées : elles entrent dans cette fiche (une seule fois).
  select coalesce(sum(amount), 0) into v_comm from public.commissions
  where company_id = p_company and buyer_id = v_e.user_id and status = 'validated' and payslip_id is null and currency = v_cur
    and period_start >= v_from and period_end <= v_to;
  insert into public.payslips (id, company_id, number, employee_id, period_start, period_end, base_salary, bonuses, commissions, deductions,
    salary_advances, currency, notes, created_by)
  values (v_id, p_company, app.next_number(p_company, 'payslip', 'PAIE-'), v_e.id, v_from, v_to,
    coalesce(nullif(p_data ->> 'base_salary', '')::numeric, case when v_e.salary_currency = v_cur then v_e.salary end, 0),
    coalesce(nullif(p_data ->> 'bonuses', '')::numeric, 0), v_comm, coalesce(nullif(p_data ->> 'deductions', '')::numeric, 0),
    coalesce(nullif(p_data ->> 'salary_advances', '')::numeric, 0), v_cur, nullif(btrim(p_data ->> 'notes'), ''), auth.uid());
  update public.commissions set payslip_id = v_id
  where company_id = p_company and buyer_id = v_e.user_id and status = 'validated' and payslip_id is null and currency = v_cur
    and period_start >= v_from and period_end <= v_to;
  return v_id;
end;
$$;

create or replace function public.validate_payslip(p_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_p public.payslips;
  v_e public.employees;
  v_cat public.finance_categories;
  v_entry uuid := gen_random_uuid();
begin
  select * into v_p from public.payslips where id = p_id for update;
  if v_p.id is null then raise exception 'Fiche de paie introuvable.' using errcode = 'P0002'; end if;
  perform app.assert_permission(auth.uid(), v_p.company_id, 'staff.payroll');
  if v_p.status <> 'draft' then raise exception 'Fiche déjà validée ou annulée.' using errcode = '22023'; end if;
  if v_p.net_amount <= 0 then raise exception 'Net à payer nul : rien à valider.' using errcode = '22023'; end if;
  select * into v_e from public.employees where id = v_p.employee_id;
  v_cat := app.resolve_category(v_p.company_id, 'salaires');
  -- La rémunération devient une dépense « salaires » non payée (dette) ; le paiement se fait dans la finance.
  insert into public.finance_entries (id, company_id, number, kind, category_id, entry_date, amount, currency, counterparty, origin_type, origin_id,
    responsible_id, notes, status, validated_by, validated_at, created_by)
  values (v_entry, v_p.company_id, app.next_number(v_p.company_id, 'finance_expense', 'DEP-'), 'expense', v_cat.id, v_p.period_end, v_p.net_amount,
    v_p.currency, v_e.full_name, 'payslip', v_p.id, auth.uid(), 'Fiche de paie ' || v_p.number, 'validated', auth.uid(), now(), auth.uid());
  update public.payslips set status = 'validated', entry_id = v_entry, validated_by = auth.uid(), validated_at = now() where id = p_id;
  return v_entry;
end;
$$;

create or replace function public.cancel_payslip(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_p public.payslips;
begin
  select * into v_p from public.payslips where id = p_id for update;
  if v_p.id is null or v_p.status = 'cancelled' then raise exception 'Fiche introuvable ou déjà annulée.' using errcode = 'P0002'; end if;
  perform app.assert_permission(auth.uid(), v_p.company_id, 'staff.payroll');
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Motif obligatoire.' using errcode = '22023'; end if;
  if v_p.entry_id is not null and exists (select 1 from public.finance_movements where entry_id = v_p.entry_id and status = 'active') then
    raise exception 'Des paiements existent sur cette fiche : annulez-les d''abord.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.commissions set payslip_id = null where payslip_id = p_id;
  update public.payslips set status = 'cancelled', cancel_reason = btrim(p_reason), entry_id = null where id = p_id;
  if v_p.entry_id is not null then
    update public.finance_entries set status = 'cancelled', cancel_reason = btrim(p_reason) where id = v_p.entry_id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 18. Performances, synthèse de l'acheteur, alertes, tableau de bord, rapports
-- ---------------------------------------------------------------------
create or replace function app.staff_scope_all(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission(p_company, 'staff.read') or app.has_permission(p_company, 'staff.performance') or app.has_permission(p_company, 'budgets.read');
$$;

create or replace function public.buyer_performance(p_company uuid, p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_zone uuid := nullif(p_filters ->> 'zone_id', '')::uuid;
  v_buyer uuid := nullif(p_filters ->> 'buyer_id', '')::uuid;
  v_all boolean;
  v_rows jsonb := '[]'::jsonb;
  v_list jsonb;
  b record;
  s jsonb;
  v_objs jsonb;
  v_kg numeric;
  v_max_kg numeric;
  v_vol numeric; v_price numeric; v_quality numeric; v_delivery numeric; v_exp numeric; v_just numeric;
  v_amt_usd numeric; v_exp_usd numeric; v_recv numeric; v_hold numeric;
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  v_all := app.staff_scope_all(p_company);
  select coalesce(jsonb_agg(jsonb_build_object('user_id', e.user_id, 'name', e.full_name,
      'stats', app.buyer_period_stats(p_company, e.user_id, p_from, p_to, v_zone))), '[]'::jsonb) into v_list
  from public.employees e
  where e.company_id = p_company and e.category = 'acheteur' and e.user_id is not null and e.status <> 'inactive'
    and (v_buyer is null or e.user_id = v_buyer)
    and (v_all or e.user_id = auth.uid() or app.supervises(p_company, e.user_id))
    and (v_zone is null or e.zone_id = v_zone or exists (select 1 from public.user_zones uz where uz.user_id = e.user_id and uz.zone_id = v_zone));
  select coalesce(max((x -> 'stats' ->> 'kg')::numeric), 0) into v_max_kg from jsonb_array_elements(v_list) x;
  for b in select (x ->> 'user_id')::uuid as user_id, x ->> 'name' as name, x -> 'stats' as stats from jsonb_array_elements(v_list) x loop
    s := b.stats;
    v_kg := (s ->> 'kg')::numeric;
    -- Objectifs ramenés à la période.
    select coalesce(jsonb_agg(jsonb_build_object('metric', o.metric, 'period', o.period, 'currency', o.currency,
        'target', app.scaled_target(o.target, o.metric, o.period, p_from, p_to)::text,
        'actual', app.objective_actual(p_company, b.user_id, o.metric, o.currency, s)::text,
        'pct', app.achievement_pct(app.scaled_target(o.target, o.metric, o.period, p_from, p_to), app.objective_actual(p_company, b.user_id, o.metric, o.currency, s),
               o.metric in ('avg_price_max', 'budget'))::text,
        'gap', (app.objective_actual(p_company, b.user_id, o.metric, o.currency, s) - app.scaled_target(o.target, o.metric, o.period, p_from, p_to))::text)), '[]'::jsonb)
      into v_objs
    from public.buyer_objectives o where o.company_id = p_company and o.buyer_id = b.user_id and o.status = 'active'
      and o.valid_from <= p_to and (o.valid_to is null or o.valid_to >= p_from);
    -- Critères notés de 0 à 100 (jamais la quantité seule).
    v_vol := coalesce((select (x ->> 'pct')::numeric from jsonb_array_elements(v_objs) x where x ->> 'metric' = 'kg' limit 1),
                      case when v_max_kg > 0 then round(v_kg * 100 / v_max_kg, 2) else 0 end);
    v_price := case when (s ->> 'purchases')::int > 0 then round(100 - (s ->> 'above_max')::numeric * 100 / (s ->> 'purchases')::numeric, 2) else 0 end;
    v_quality := case when v_kg > 0 then round(coalesce((s -> 'quality_kg' ->> 'bonne')::numeric, 0) * 100 / v_kg, 2) else 0 end;
    v_delivery := case when v_kg > 0 then round((s ->> 'delivered_kg')::numeric * 100 / v_kg, 2) else 0 end;
    select coalesce(sum(coalesce(app.convert_amount(p_company, (x ->> 'amount')::numeric, (x ->> 'currency')::public.currency_code, 'USD', p_to), 0)), 0)
      into v_amt_usd from jsonb_array_elements(s -> 'by_currency') x;
    select coalesce(sum(coalesce(app.convert_amount(p_company, (x ->> 'validated')::numeric, (x ->> 'currency')::public.currency_code, 'USD', p_to), 0)), 0)
      into v_exp_usd from jsonb_array_elements(s -> 'expenses_by_currency') x where x ->> 'validated' is not null;
    v_exp := case when v_amt_usd > 0 then greatest(round(100 - v_exp_usd * 100 / v_amt_usd * 5, 2), 0) when v_exp_usd > 0 then 0 else 100 end;
    select coalesce(sum(coalesce(app.convert_amount(p_company, received, currency, 'USD', p_to), 0)), 0),
           coalesce(sum(coalesce(app.convert_amount(p_company, greatest(to_justify, 0), currency, 'USD', p_to), 0)), 0)
      into v_recv, v_hold from app.buyer_cash(p_company, b.user_id);
    v_just := case when v_recv > 0 then greatest(round(100 - v_hold * 100 / v_recv, 2), 0) else 100 end;
    v_rows := v_rows || jsonb_build_object('buyer_id', b.user_id, 'name', b.name, 'stats', s, 'objectives', v_objs,
      'cash', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'received', received::text, 'returned', returned::text, 'justified', justified::text,
          'to_justify', to_justify::text, 'allocated', allocated::text, 'budget_used', budget_used::text, 'overrun', overrun::text)) from app.buyer_cash(p_company, b.user_id)), '[]'::jsonb),
      'components', jsonb_build_object('volume', least(v_vol, 100), 'price', v_price, 'quality', v_quality, 'delivery', least(v_delivery, 100), 'expenses', v_exp, 'justification', v_just),
      'score', round(least(v_vol, 100) * 0.30 + v_price * 0.20 + v_quality * 0.15 + least(v_delivery, 100) * 0.15 + v_exp * 0.10 + v_just * 0.10, 2));
  end loop;
  select coalesce(jsonb_agg(x || jsonb_build_object('rank', rn) order by rn), '[]'::jsonb) into v_rows
  from (select x, row_number() over (order by (x ->> 'score')::numeric desc, (x -> 'stats' ->> 'kg')::numeric desc) as rn from jsonb_array_elements(v_rows) x) t;
  return jsonb_build_object('from', p_from, 'to', p_to, 'buyers', v_rows,
    'weights', jsonb_build_object('volume', 30, 'price', 20, 'quality', 15, 'delivery', 15, 'expenses', 10, 'justification', 10),
    'note', 'Le score combine quantité, respect des prix, qualité, livraisons, dépenses et justification des fonds : la quantité seule ne suffit pas.');
end;
$$;

create or replace function public.staff_alerts(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.staff_settings;
  v_all boolean;
  v_adv_days int;
  v jsonb;
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  v_all := app.staff_scope_all(p_company);
  select * into v_s from public.staff_settings where company_id = p_company;
  v_adv_days := coalesce((select advance_age_days from public.finance_settings where company_id = p_company), 30);
  with b as (
    select e.user_id, e.full_name from public.employees e
    where e.company_id = p_company and e.category = 'acheteur' and e.status = 'active' and e.user_id is not null
      and (v_all or e.user_id = auth.uid() or app.supervises(p_company, e.user_id))
  )
  select coalesce(jsonb_agg(a), '[]'::jsonb) into v from (
    select jsonb_build_object('kind', 'budget_overrun', 'level', 'warning', 'buyer_id', b.user_id,
      'text', b.full_name || ' : budget dépassé de ' || c.overrun || ' ' || c.currency || ' (à vérifier avec le responsable).') as a
    from b cross join lateral app.buyer_cash(p_company, b.user_id) c where c.overrun > 0
    union all
    select jsonb_build_object('kind', 'price_above_max', 'level', 'warning', 'buyer_id', b.user_id,
      'text', b.full_name || ' : ' || count(*) || ' achat(s) au-dessus du prix maximum sur 30 jours.')
    from b join public.purchases p on p.buyer_id = b.user_id and p.company_id = p_company and p.status = 'validated'
      and p.price_level = 'above_max' and p.purchased_at > now() - interval '30 days' group by b.user_id, b.full_name
    union all
    select jsonb_build_object('kind', 'funds_unjustified', 'level', 'warning', 'buyer_id', b.user_id,
      'text', b.full_name || ' : ' || c.to_justify || ' ' || c.currency || ' encore à justifier (dernière remise le ' || to_char(c.last_remit, 'DD/MM/YYYY') || ').')
    from b cross join lateral app.buyer_cash(p_company, b.user_id) c
    where c.to_justify > 0 and c.last_remit < current_date - coalesce(v_s.unjustified_days, 14)
    union all
    select jsonb_build_object('kind', 'advance_open', 'level', 'info', 'buyer_id', b.user_id,
      'text', b.full_name || ' : avance ' || a.number || ' non régularisée (' || a.remaining_amount || ' ' || a.currency || ').')
    from b join public.supplier_advances a on a.given_by = b.user_id and a.company_id = p_company and a.status = 'active'
      and a.remaining_amount > 0 and a.advance_date < current_date - v_adv_days
    union all
    select jsonb_build_object('kind', 'unusual_expense', 'level', 'info', 'buyer_id', b.user_id,
      'text', b.full_name || ' : dépense ' || e.number || ' de ' || e.amount || ' ' || e.currency || ' plus élevée que d''habitude.')
    from b join public.finance_entries e on e.buyer_id = b.user_id and e.company_id = p_company and e.status in ('pending', 'validated')
      and e.entry_date > current_date - 30
    where e.amount > coalesce(v_s.unusual_expense_factor, 3) * (select avg(x.amount) from public.finance_entries x
        where x.buyer_id = b.user_id and x.currency = e.currency and x.status = 'validated' and x.entry_date > current_date - 180 and x.id <> e.id
        having count(*) >= 3)
    union all
    select jsonb_build_object('kind', 'undelivered', 'level', 'warning', 'buyer_id', b.user_id,
      'text', b.full_name || ' : ' || count(*) || ' achat(s) pas encore entrés au dépôt.')
    from b join public.purchases p on p.buyer_id = b.user_id and p.company_id = p_company and p.status = 'validated'
      and p.purchased_at::date < current_date - coalesce(v_s.undelivered_days, 3)
      and p.purchased_at > now() - interval '90 days'
      and not exists (select 1 from public.stock_movements m where m.purchase_id = p.id)
    group by b.user_id, b.full_name
    union all
    select jsonb_build_object('kind', 'quantity_gap', 'level', 'warning', 'buyer_id', b.user_id,
      'text', b.full_name || ' : achat ' || p.number || ' — ' || p.net_kg || ' kg achetés, ' || d.kg || ' kg reçus au dépôt.')
    from b join public.purchases p on p.buyer_id = b.user_id and p.company_id = p_company and p.status = 'validated' and p.purchased_at > now() - interval '90 days'
    cross join lateral (select sum(m.quantity_kg) kg from public.stock_movements m where m.purchase_id = p.id and m.quantity_kg > 0) d
    where d.kg is not null and abs(d.kg - p.net_kg) > p.net_kg * coalesce(v_s.quantity_gap_pct, 2) / 100
    union all
    select jsonb_build_object('kind', 'report_late', 'level', 'info', 'buyer_id', b.user_id,
      'text', b.full_name || ' : pas de rapport d''activité depuis ' || coalesce(to_char(r.last, 'DD/MM/YYYY'), 'le début') || '.')
    from b cross join lateral (select max(report_date) last from public.buyer_reports where buyer_id = b.user_id and company_id = p_company) r
    where v_s.report_every_days is not null and (r.last is null or r.last < current_date - v_s.report_every_days)
    union all
    select jsonb_build_object('kind', 'unusual_activity', 'level', 'info', 'buyer_id', b.user_id,
      'text', b.full_name || ' : ' || t.kg || ' kg achetés aujourd''hui, bien plus que sa moyenne journalière.')
    from b cross join lateral (select coalesce(sum(net_kg), 0) kg from public.purchases where buyer_id = b.user_id and company_id = p_company
                                 and status = 'validated' and purchased_at::date = current_date) t
    cross join lateral (select sum(net_kg) / 30 avgkg from public.purchases where buyer_id = b.user_id and company_id = p_company
                          and status = 'validated' and purchased_at::date between current_date - 30 and current_date - 1) h
    where h.avgkg > 0 and t.kg > coalesce(v_s.unusual_activity_factor, 3) * h.avgkg
    union all
    select jsonb_build_object('kind', 'inactive_buyer', 'level', 'info', 'buyer_id', b.user_id,
      'text', b.full_name || ' : aucun achat depuis ' || coalesce(to_char(l.last, 'DD/MM/YYYY'), 'son affectation') || '.')
    from b cross join lateral (select max(purchased_at)::date last from public.purchases where buyer_id = b.user_id and company_id = p_company and status = 'validated') l
    where l.last is null or l.last < current_date - coalesce(v_s.inactivity_days, 7)
  ) q;
  return v;
end;
$$;

create or replace function public.buyer_summary(p_company uuid, p_buyer uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_buyer uuid := coalesce(p_buyer, auth.uid());
  v_from date := date_trunc('month', current_date)::date;
  v_perf jsonb;
begin
  if not app.can_see_buyer(p_company, v_buyer) then
    raise exception 'Vous ne pouvez consulter que vos propres informations.' using errcode = '42501';
  end if;
  select x into v_perf from jsonb_array_elements((public.buyer_performance(p_company, v_from, current_date, jsonb_build_object('buyer_id', v_buyer))) -> 'buyers') x limit 1;
  return jsonb_build_object(
    'buyer_id', v_buyer,
    'employee', (select jsonb_build_object('id', id, 'number', number, 'full_name', full_name, 'zone_id', zone_id, 'depot_id', depot_id, 'work_currency', work_currency, 'status', status)
                 from public.employees where company_id = p_company and user_id = v_buyer),
    'cash', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'received', received::text, 'returned', returned::text,
        'purchases_paid', purchases_paid::text, 'advances', advances::text, 'expenses_validated', expenses_validated::text,
        'expenses_pending', expenses_pending::text, 'justified', justified::text, 'to_justify', to_justify::text, 'allocated', allocated::text,
        'budget_used', budget_used::text, 'budget_available', budget_available::text, 'overrun', overrun::text)) from app.buyer_cash(p_company, v_buyer)), '[]'::jsonb),
    'funds', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'number', number, 'direction', direction, 'amount', amount::text, 'currency', currency,
        'moved_at', moved_at, 'reason', reason) order by moved_at desc) from (select * from public.buyer_funds where company_id = p_company and buyer_id = v_buyer
        and status = 'active' order by moved_at desc limit 30) f), '[]'::jsonb),
    'month', v_perf,
    'zones', coalesce((select jsonb_agg(jsonb_build_object('zone_id', uz.zone_id, 'zone', z.name, 'primary', uz.is_primary, 'kind', uz.assignment_kind, 'planned_end', uz.planned_end))
        from public.user_zones uz join public.zones z on z.id = uz.zone_id where uz.company_id = p_company and uz.user_id = v_buyer and uz.status = 'active'), '[]'::jsonb),
    'alerts', coalesce((select jsonb_agg(a) from jsonb_array_elements(public.staff_alerts(p_company)) a where a ->> 'buyer_id' = v_buyer::text), '[]'::jsonb));
end;
$$;

create or replace function public.staff_dashboard(p_company uuid, p_from date default null, p_to date default null, p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from date := coalesce(p_from, date_trunc('month', current_date)::date);
  v_to date := coalesce(p_to, current_date);
  v_perf jsonb;
begin
  if not app.staff_scope_all(p_company) then
    raise exception 'Permission « staff.read » requise.' using errcode = '42501';
  end if;
  v_perf := public.buyer_performance(p_company, v_from, v_to, p_filters) -> 'buyers';
  return jsonb_build_object('from', v_from, 'to', v_to,
    'active_buyers', (select count(*) from public.employees where company_id = p_company and category = 'acheteur' and status = 'active'),
    'active_employees', (select count(*) from public.employees where company_id = p_company and status = 'active'),
    'budgets', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'amount', s::text)) from (
        select currency, sum(amount) s from public.buyer_budgets where company_id = p_company and status = 'active' group by currency) t), '[]'::jsonb),
    'funds_remitted', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'amount', s::text)) from (
        select currency, sum(amount) s from public.buyer_funds where company_id = p_company and status = 'active' and direction = 'remit'
          and moved_at::date between v_from and v_to group by currency) t), '[]'::jsonb),
    'purchases', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'amount', s::text, 'kg', kg::text)) from (
        select currency, sum(total_amount) s, sum(net_kg) kg from public.purchases where company_id = p_company and status = 'validated'
          and purchased_at::date between v_from and v_to group by currency) t), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'validated', ok::text, 'pending', wait::text)) from (
        select currency, coalesce(sum(amount) filter (where status = 'validated'), 0) ok, coalesce(sum(amount) filter (where status = 'pending'), 0) wait
        from public.finance_entries where company_id = p_company and buyer_id is not null and entry_date between v_from and v_to group by currency) t), '[]'::jsonb),
    'to_justify', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'amount', s::text)) from (
        select c.currency, sum(greatest(c.to_justify, 0)) s from public.employees e cross join lateral app.buyer_cash(p_company, e.user_id) c
        where e.company_id = p_company and e.user_id is not null group by c.currency) t), '[]'::jsonb),
    'advances_open', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'amount', s::text, 'count', n)) from (
        select currency, sum(remaining_amount) s, count(*) n from public.supplier_advances where company_id = p_company and status = 'active'
          and remaining_amount > 0 group by currency) t), '[]'::jsonb),
    'buyers', coalesce((select jsonb_agg(jsonb_build_object('buyer_id', x ->> 'buyer_id', 'name', x ->> 'name', 'rank', x -> 'rank', 'score', x -> 'score',
        'kg', x -> 'stats' ->> 'kg', 'by_currency', x -> 'stats' -> 'by_currency',
        'overrun', (select jsonb_agg(c) from jsonb_array_elements(x -> 'cash') c where (c ->> 'overrun')::numeric > 0)))
        from jsonb_array_elements(v_perf) x), '[]'::jsonb),
    'alerts', public.staff_alerts(p_company));
end;
$$;

create or replace function public.staff_report(p_company uuid, p_kind text, p_from date default null, p_to date default null, p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from date := coalesce(p_from, date_trunc('month', current_date)::date);
  v_to date := coalesce(p_to, current_date);
  v_buyer uuid := nullif(p_filters ->> 'buyer_id', '')::uuid;
  v_zone uuid := nullif(p_filters ->> 'zone_id', '')::uuid;
  v_depot uuid := nullif(p_filters ->> 'depot_id', '')::uuid;
  v_perf jsonb;
  v_title text;
  v_cols jsonb;
  v_rows jsonb;
begin
  if not (app.staff_scope_all(p_company) or (v_buyer = auth.uid() and app.is_member(p_company))) then
    raise exception 'Permission « staff.read » requise.' using errcode = '42501';
  end if;
  if p_kind in ('individual', 'comparison', 'objectives', 'purchases') then
    v_perf := public.buyer_performance(p_company, v_from, v_to, p_filters) -> 'buyers';
  end if;
  if p_kind = 'individual' then
    if v_buyer is null then raise exception 'Choisissez un acheteur.' using errcode = '22023'; end if;
    v_title := 'Rapport individuel de l''acheteur';
    v_cols := '["Indicateur","Valeur"]';
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from jsonb_array_elements(v_perf) x cross join lateral (values
      (jsonb_build_array('Acheteur', x ->> 'name')), (jsonb_build_array('Achats', x -> 'stats' ->> 'purchases')),
      (jsonb_build_array('Quantité (kg)', x -> 'stats' ->> 'kg')), (jsonb_build_array('Fournisseurs servis', x -> 'stats' ->> 'suppliers')),
      (jsonb_build_array('Nouveaux fournisseurs', x -> 'stats' ->> 'new_suppliers')), (jsonb_build_array('Avances accordées', x -> 'stats' ->> 'advances')),
      (jsonb_build_array('Livré au dépôt (kg)', x -> 'stats' ->> 'delivered_kg')), (jsonb_build_array('Écart livré (kg)', x -> 'stats' ->> 'gap_kg')),
      (jsonb_build_array('Achats au-dessus du prix max', x -> 'stats' ->> 'above_max')), (jsonb_build_array('Score global', x ->> 'score')),
      (jsonb_build_array('Rang', x ->> 'rank'))) v(r);
    select v_rows || coalesce(jsonb_agg(jsonb_build_array('Montant et prix moyen (' || (c ->> 'currency') || ')', (c ->> 'amount') || ' — ' || coalesce(c ->> 'avg_price', '') || ' / kg')), '[]'::jsonb)
      into v_rows from jsonb_array_elements(v_perf) x cross join lateral jsonb_array_elements(x -> 'stats' -> 'by_currency') c;
    select v_rows || coalesce(jsonb_agg(jsonb_build_array('Fonds (' || (c ->> 'currency') || ') : reçu / justifié / rendu / à justifier',
        (c ->> 'received') || ' / ' || (c ->> 'justified') || ' / ' || (c ->> 'returned') || ' / ' || (c ->> 'to_justify'))), '[]'::jsonb)
      into v_rows from jsonb_array_elements(v_perf) x cross join lateral jsonb_array_elements(x -> 'cash') c;
  elsif p_kind = 'purchases' or p_kind = 'comparison' then
    v_title := case p_kind when 'purchases' then 'Achats par acheteur' else 'Comparaison des performances' end;
    v_cols := '["Rang","Acheteur","Achats","Kg","Montants","Fournisseurs","Livré (kg)","Au-dessus du max","Volume","Prix","Qualité","Livraisons","Dépenses","Justification","Score"]';
    select coalesce(jsonb_agg(jsonb_build_array(x ->> 'rank', x ->> 'name', x -> 'stats' ->> 'purchases', x -> 'stats' ->> 'kg',
        (select string_agg((c ->> 'amount') || ' ' || (c ->> 'currency'), ' + ') from jsonb_array_elements(x -> 'stats' -> 'by_currency') c),
        x -> 'stats' ->> 'suppliers', x -> 'stats' ->> 'delivered_kg', x -> 'stats' ->> 'above_max', x -> 'components' ->> 'volume', x -> 'components' ->> 'price',
        x -> 'components' ->> 'quality', x -> 'components' ->> 'delivery', x -> 'components' ->> 'expenses', x -> 'components' ->> 'justification', x ->> 'score')
        order by (x ->> 'rank')::int), '[]'::jsonb) into v_rows from jsonb_array_elements(v_perf) x;
  elsif p_kind = 'objectives' then
    v_title := 'Rapport des objectifs';
    v_cols := '["Acheteur","Objectif","Période","Objectif sur la période","Réalisé","Réalisation %","Écart"]';
    select coalesce(jsonb_agg(jsonb_build_array(x ->> 'name', o ->> 'metric', o ->> 'period', o ->> 'target', o ->> 'actual', o ->> 'pct', o ->> 'gap')), '[]'::jsonb)
      into v_rows from jsonb_array_elements(v_perf) x cross join lateral jsonb_array_elements(x -> 'objectives') o;
  elsif p_kind = 'expenses' then
    v_title := 'Dépenses par acheteur';
    v_cols := '["Date","Numéro","Acheteur","Catégorie","Montant","Devise","Motif","Statut"]';
    select coalesce(jsonb_agg(jsonb_build_array(e.entry_date::text, e.number, coalesce(pr.full_name, ''), c.label, e.amount::text, e.currency, coalesce(e.notes, ''), e.status)
        order by e.entry_date), '[]'::jsonb) into v_rows
    from public.finance_entries e join public.finance_categories c on c.id = e.category_id left join public.profiles pr on pr.id = e.buyer_id
    where e.company_id = p_company and e.buyer_id is not null and e.entry_date between v_from and v_to and (v_buyer is null or e.buyer_id = v_buyer)
      and (v_zone is null or e.zone_id = v_zone) and (v_depot is null or e.depot_id = v_depot);
  elsif p_kind = 'budgets' then
    v_title := 'Budgets attribués';
    v_cols := '["Attribué le","Acheteur","Montant","Utilisé (achats et avances)","Restant","Devise","Motif","Statut"]';
    select coalesce(jsonb_agg(jsonb_build_array(b.allocated_on::text, coalesce(pr.full_name, ''), b.amount::text, b.used_amount::text, b.remaining_amount::text, b.currency, b.reason, b.status)
        order by b.allocated_on), '[]'::jsonb) into v_rows
    from public.buyer_budgets b left join public.profiles pr on pr.id = b.buyer_id
    where b.company_id = p_company and (v_buyer is null or b.buyer_id = v_buyer) and b.allocated_on <= v_to and (b.status = 'active' or b.allocated_on >= v_from);
  elsif p_kind = 'funds' then
    v_title := 'Fonds remis et justifiés';
    v_cols := '["Acheteur","Devise","Reçu","Achats payés","Avances","Dépenses validées","Retourné","À justifier","Budget","Dépassement"]';
    select coalesce(jsonb_agg(jsonb_build_array(e.full_name, c.currency, c.received::text, c.purchases_paid::text, c.advances::text, c.expenses_validated::text,
        c.returned::text, c.to_justify::text, c.allocated::text, c.overrun::text)), '[]'::jsonb) into v_rows
    from public.employees e cross join lateral app.buyer_cash(p_company, e.user_id) c
    where e.company_id = p_company and e.user_id is not null and (v_buyer is null or e.user_id = v_buyer) and (v_zone is null or e.zone_id = v_zone);
  elsif p_kind = 'advances' then
    v_title := 'Avances fournisseurs par acheteur';
    v_cols := '["Date","Numéro","Acheteur","Fournisseur","Montant","Régularisé","Restant","Devise"]';
    select coalesce(jsonb_agg(jsonb_build_array(a.advance_date::text, a.number, coalesce(pr.full_name, ''), s.name, a.amount::text, a.settled_amount::text,
        a.remaining_amount::text, a.currency) order by a.advance_date), '[]'::jsonb) into v_rows
    from public.supplier_advances a join public.suppliers s on s.id = a.supplier_id left join public.profiles pr on pr.id = a.given_by
    where a.company_id = p_company and a.status = 'active' and a.advance_date between v_from and v_to and (v_buyer is null or a.given_by = v_buyer)
      and (v_zone is null or s.zone_id = v_zone);
  elsif p_kind = 'commissions' then
    v_title := 'Rapport des commissions';
    v_cols := '["Acheteur","Règle","Du","Au","Base (kg)","Montant","Devise","Statut","Payée"]';
    select coalesce(jsonb_agg(jsonb_build_array(coalesce(pr.full_name, ''), r.name, c.period_start::text, c.period_end::text, c.base_kg::text, c.amount::text, c.currency,
        case c.status when 'calculated' then 'prévisionnelle' when 'validated' then 'validée' else 'rejetée' end,
        case when ps.status = 'validated' and coalesce(fe.balance, 1) = 0 then 'oui' else 'non' end) order by c.period_start), '[]'::jsonb) into v_rows
    from public.commissions c join public.commission_rules r on r.id = c.rule_id left join public.profiles pr on pr.id = c.buyer_id
    left join public.payslips ps on ps.id = c.payslip_id left join public.finance_entries fe on fe.id = ps.entry_id
    where c.company_id = p_company and c.period_start <= v_to and c.period_end >= v_from and (v_buyer is null or c.buyer_id = v_buyer);
  elsif p_kind = 'payroll' then
    if not app.has_permission(p_company, 'staff.payroll') then raise exception 'Permission « staff.payroll » requise.' using errcode = '42501'; end if;
    v_title := 'Rapport des salaires';
    v_cols := '["Fiche","Employé","Du","Au","Base","Primes","Commissions","Retenues","Avances","Net","Payé","Reste","Devise","Statut"]';
    select coalesce(jsonb_agg(jsonb_build_array(p.number, e.full_name, p.period_start::text, p.period_end::text, p.base_salary::text, p.bonuses::text, p.commissions::text,
        p.deductions::text, p.salary_advances::text, p.net_amount::text, coalesce(fe.paid_amount, 0)::text, coalesce(fe.balance, p.net_amount)::text, p.currency, p.status)
        order by p.period_start), '[]'::jsonb) into v_rows
    from public.payslips p join public.employees e on e.id = p.employee_id left join public.finance_entries fe on fe.id = p.entry_id
    where p.company_id = p_company and p.period_start <= v_to and p.period_end >= v_from and p.status <> 'cancelled';
  elsif p_kind = 'zones' then
    v_title := 'Rapport par zone d''approvisionnement';
    v_cols := '["Zone","Achats","Kg","Montant","Devise","Prix moyen / kg","Acheteurs","Fournisseurs"]';
    select coalesce(jsonb_agg(jsonb_build_array(coalesce(z.name, 'Sans zone'), t.n::text, t.kg::text, t.amt::text, t.currency, round(t.amt / nullif(t.kg, 0), 4)::text,
        t.buyers::text, t.suppliers::text) order by z.name), '[]'::jsonb) into v_rows
    from (select zone_id, currency, count(*) n, sum(net_kg) kg, sum(total_amount) amt, count(distinct buyer_id) buyers, count(distinct supplier_id) suppliers
          from public.purchases where company_id = p_company and status = 'validated' and purchased_at::date between v_from and v_to
            and (v_zone is null or zone_id = v_zone) and (v_buyer is null or buyer_id = v_buyer) and (v_depot is null or depot_id = v_depot)
          group by zone_id, currency) t left join public.zones z on z.id = t.zone_id;
  else
    raise exception 'Rapport inconnu : %', p_kind using errcode = '22023';
  end if;
  return jsonb_build_object('title', v_title, 'columns', v_cols, 'rows', v_rows, 'from', v_from, 'to', v_to);
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.save_employee(uuid, uuid, jsonb)', 'public.set_employee_status(uuid, text, text)',
    'public.assign_buyer_zone(uuid, uuid, uuid, boolean, uuid, text, date, text)', 'public.cancel_buyer_funds(uuid, text)',
    'public.save_staff_settings(uuid, jsonb)', 'public.save_objective(uuid, jsonb)', 'public.archive_objective(uuid)',
    'public.save_commission_rule(uuid, uuid, jsonb)', 'public.calculate_commissions(uuid, date, date)', 'public.validate_commission(uuid, boolean, text)',
    'public.create_payslip(uuid, jsonb)', 'public.validate_payslip(uuid)', 'public.cancel_payslip(uuid, text)',
    'public.buyer_performance(uuid, date, date, jsonb)', 'public.staff_alerts(uuid)', 'public.buyer_summary(uuid, uuid)',
    'public.staff_dashboard(uuid, date, date, jsonb)', 'public.staff_report(uuid, text, date, date, jsonb)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
