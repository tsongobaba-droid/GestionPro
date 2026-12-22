-- =====================================================================
-- CACAO PROFIT — Migration 16 (Prompt 8) : finance et trésorerie.
-- Caisses, banques, Mobile Money, recettes, dépenses, dettes, créances,
-- emprunts, transferts, clôtures, rapprochements, résultats, alertes.
--
-- Principes :
--  * Un solde n'est JAMAIS saisi : solde = solde initial + mouvements validés.
--    Les mouvements viennent d'une seule source chacun :
--      - paiements d'achats (purchase_payments) et avances (supplier_advances),
--      - encaissements des ventes (sale_payments),
--      - mouvements financiers de ce module (finance_movements).
--    La finance LIT les trois premiers : rien n'est recopié, donc rien n'est
--    compté deux fois.
--  * Une dépense non payée ne touche pas la trésorerie (elle est une dette).
--  * Une entrée d'argent n'est pas un revenu (emprunt, apport, créance
--    récupérée) et une sortie n'est pas une charge (avance, remboursement
--    d'emprunt, transfert interne).
--  * La devise d'origine est conservée ; une conversion garde son taux et sa
--    date et n'est jamais recalculée.
--  * Une clôture validée est figée ; l'écart est régularisé par un mouvement
--    tracé, jamais par une modification du solde.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Permissions
-- ---------------------------------------------------------------------
insert into public.permissions (code, module, description, read_only, sort) values
  ('finance.receipts',     'finances', 'Enregistrer les recettes', false, 65),
  ('finance.balances',     'finances', 'Consulter les soldes', true, 66),
  ('finance.cash',         'finances', 'Gérer les caisses', false, 67),
  ('finance.banks',        'finances', 'Gérer les comptes bancaires', false, 68),
  ('finance.mobile_money', 'finances', 'Gérer les comptes Mobile Money', false, 69),
  ('finance.debts',        'finances', 'Gérer les dettes et les emprunts', false, 70),
  ('finance.receivables',  'finances', 'Gérer les créances', false, 71),
  ('finance.close',        'finances', 'Clôturer une caisse', false, 72)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_code)
select r.id, x.code
from public.roles r
join (values
  ('administrateur', 'finance.receipts'), ('administrateur', 'finance.balances'), ('administrateur', 'finance.cash'),
  ('administrateur', 'finance.banks'), ('administrateur', 'finance.mobile_money'), ('administrateur', 'finance.debts'),
  ('administrateur', 'finance.receivables'), ('administrateur', 'finance.close'),
  ('responsable_financier', 'finance.receipts'), ('responsable_financier', 'finance.balances'), ('responsable_financier', 'finance.cash'),
  ('responsable_financier', 'finance.banks'), ('responsable_financier', 'finance.mobile_money'), ('responsable_financier', 'finance.debts'),
  ('responsable_financier', 'finance.receivables'), ('responsable_financier', 'finance.close'),
  ('gestionnaire', 'finance.read'), ('gestionnaire', 'finance.balances')
) as x(role_code, code) on x.role_code = r.code
where r.is_system
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 2. Caisses, banques et Mobile Money : compléments (table existante)
--    Aucune donnée d'accès bancaire (code, mot de passe) n'est stockée.
-- ---------------------------------------------------------------------
alter table public.cash_accounts
  add column code            text check (code is null or char_length(btrim(code)) between 1 and 20),
  add column manager_id      uuid,
  add column location        text check (location is null or char_length(location) <= 120),
  add column opening_balance numeric(18,2) not null default 0 check (opening_balance >= 0),
  add column opening_date    date not null default current_date,
  add column bank_name       text check (bank_name is null or char_length(bank_name) <= 80),
  add column holder_name     text check (holder_name is null or char_length(holder_name) <= 120),
  add column account_ref     text check (account_ref is null or char_length(account_ref) <= 40),
  add column operator        text check (operator is null or char_length(operator) <= 40),
  add column low_balance     numeric(18,2) check (low_balance is null or low_balance >= 0),
  add column notes           text check (notes is null or char_length(notes) <= 500),
  add constraint cash_accounts_manager_fk foreign key (company_id, manager_id) references public.company_users (company_id, user_id);
create unique index cash_accounts_code_key on public.cash_accounts (company_id, upper(code)) where code is not null;

-- ---------------------------------------------------------------------
-- 3. Catégories de recettes et dépenses (système + personnalisées)
-- ---------------------------------------------------------------------
create table public.finance_categories (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid references public.companies (id) on delete cascade, -- null = catégorie système
  kind        text not null check (kind in ('income', 'expense')),
  code        text not null check (code ~ '^[a-z0-9_]{2,40}$'),
  label       text not null check (char_length(btrim(label)) between 2 and 80),
  grp         text not null,
  pl_line     text not null check (pl_line in ('purchase', 'logistics', 'drying_storage', 'operating', 'financial', 'none')),
  managed_by  text check (managed_by in ('purchases', 'sales', 'loans')),
  status      public.record_status not null default 'active',
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now()
);
create unique index finance_categories_system_key on public.finance_categories (code) where company_id is null;
create unique index finance_categories_company_key on public.finance_categories (company_id, code) where company_id is not null;

insert into public.finance_categories (company_id, kind, code, label, grp, pl_line, managed_by) values
  (null, 'income', 'vente', 'Paiement des ventes', 'vente', 'none', 'sales'),
  (null, 'income', 'remboursement_creance', 'Remboursement d''une créance', 'recuperation', 'none', null),
  (null, 'income', 'apport_capital', 'Apport de capital', 'financement', 'none', null),
  (null, 'income', 'emprunt_recu', 'Emprunt reçu', 'financement', 'none', 'loans'),
  (null, 'income', 'remboursement_avance', 'Remboursement d''une avance fournisseur', 'recuperation', 'none', null),
  (null, 'income', 'autre_recette', 'Autre recette', 'autre', 'none', null),
  (null, 'expense', 'achat_cacao', 'Achat de cacao', 'achat', 'purchase', 'purchases'),
  (null, 'expense', 'paiement_fournisseur', 'Paiement des fournisseurs', 'achat', 'purchase', 'purchases'),
  (null, 'expense', 'avance_regularisee', 'Règlement des avances régularisées', 'achat', 'purchase', 'purchases'),
  (null, 'expense', 'transport', 'Transport', 'logistique', 'logistics', null),
  (null, 'expense', 'chargement', 'Chargement', 'logistique', 'logistics', null),
  (null, 'expense', 'dechargement', 'Déchargement', 'logistique', 'logistics', null),
  (null, 'expense', 'manutention', 'Manutention', 'logistique', 'logistics', null),
  (null, 'expense', 'carburant', 'Carburant', 'logistique', 'logistics', null),
  (null, 'expense', 'entretien_vehicule', 'Entretien des véhicules', 'logistique', 'logistics', null),
  (null, 'expense', 'sechage', 'Séchage', 'sechage_stockage', 'drying_storage', null),
  (null, 'expense', 'gardiennage', 'Gardiennage', 'sechage_stockage', 'drying_storage', null),
  (null, 'expense', 'location_depot', 'Location de dépôt', 'sechage_stockage', 'drying_storage', null),
  (null, 'expense', 'entretien_installations', 'Entretien des installations', 'sechage_stockage', 'drying_storage', null),
  (null, 'expense', 'emballages', 'Emballages et sacs', 'sechage_stockage', 'drying_storage', null),
  (null, 'expense', 'salaires', 'Salaires', 'fonctionnement', 'operating', null),
  (null, 'expense', 'communication', 'Communication', 'fonctionnement', 'operating', null),
  (null, 'expense', 'hebergement', 'Hébergement', 'fonctionnement', 'operating', null),
  (null, 'expense', 'restauration', 'Restauration', 'fonctionnement', 'operating', null),
  (null, 'expense', 'fournitures', 'Fournitures', 'fonctionnement', 'operating', null),
  (null, 'expense', 'electricite', 'Électricité', 'fonctionnement', 'operating', null),
  (null, 'expense', 'administratif', 'Autres charges administratives', 'fonctionnement', 'operating', null),
  (null, 'expense', 'frais_bancaires', 'Frais bancaires', 'financier', 'financial', null),
  (null, 'expense', 'interets', 'Intérêts', 'financier', 'financial', 'loans'),
  (null, 'expense', 'frais_mobile_money', 'Frais Mobile Money', 'financier', 'financial', null),
  (null, 'expense', 'frais_financiers', 'Autres frais financiers', 'financier', 'financial', null),
  (null, 'expense', 'remboursement_client', 'Remboursement à un client', 'autre', 'none', null),
  (null, 'expense', 'autre_depense', 'Autre dépense', 'autre', 'operating', null);

-- ---------------------------------------------------------------------
-- 4. Réglages financiers (seuils d'alerte et de validation)
-- ---------------------------------------------------------------------
create table public.finance_settings (
  company_id         uuid primary key references public.companies (id) on delete cascade,
  approval_usd       numeric(18,2) check (approval_usd is null or approval_usd > 0),
  approval_cdf       numeric(18,2) check (approval_cdf is null or approval_cdf > 0),
  large_expense_usd  numeric(18,2) check (large_expense_usd is null or large_expense_usd > 0),
  large_expense_cdf  numeric(18,2) check (large_expense_cdf is null or large_expense_cdf > 0),
  due_soon_days      int not null default 7 check (due_soon_days between 1 and 90),
  advance_age_days   int not null default 30 check (advance_age_days between 1 and 365),
  updated_by         uuid references auth.users (id) on delete set null,
  updated_at         timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 5. Recettes et dépenses (engagements) : la trésorerie ne bouge qu'au paiement
-- ---------------------------------------------------------------------
create table public.finance_entries (
  id                uuid primary key, -- identifiant du téléphone (hors connexion, sans doublon)
  company_id        uuid not null references public.companies (id) on delete cascade,
  number            text not null,
  kind              text not null check (kind in ('income', 'expense')),
  category_id       uuid not null references public.finance_categories (id),
  entry_date        date not null,
  due_date          date,
  amount            numeric(18,2) not null check (amount > 0),
  currency          public.currency_code not null,
  paid_amount       numeric(18,2) not null default 0 check (paid_amount >= 0),
  balance           numeric(18,2) generated always as (amount - paid_amount) stored,
  depot_id          uuid,
  counterparty      text check (counterparty is null or char_length(counterparty) <= 120),
  origin_type       text check (origin_type in ('purchase', 'lot', 'transport', 'transfer', 'sale', 'sale_return', 'advance', 'other')),
  origin_id         uuid,
  responsible_id    uuid not null,
  attachment        text check (attachment is null or char_length(attachment) <= 300),
  notes             text check (notes is null or char_length(notes) <= 500),
  status            text not null default 'validated' check (status in ('pending', 'validated', 'rejected', 'cancelled')),
  validated_by      uuid references auth.users (id) on delete set null,
  validated_at      timestamptz,
  cancel_reason     text,
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  client_created_at timestamptz,
  unique (company_id, id),
  unique (company_id, number),
  check (paid_amount <= amount),
  check ((origin_type is null) = (origin_id is null)),
  check (status not in ('rejected', 'cancelled') or cancel_reason is not null),
  foreign key (company_id, depot_id) references public.depots (company_id, id),
  foreign key (company_id, responsible_id) references public.company_users (company_id, user_id)
);
create index finance_entries_company_date_idx on public.finance_entries (company_id, entry_date desc);
create index finance_entries_origin_idx on public.finance_entries (company_id, origin_type, origin_id);

-- ---------------------------------------------------------------------
-- 6. Dettes et autres créances (hors fournisseurs d'achats, clients et avances,
--    déjà suivis dans leurs modules)
-- ---------------------------------------------------------------------
create table public.finance_obligations (
  id                uuid primary key,
  company_id        uuid not null references public.companies (id) on delete cascade,
  number            text not null,
  direction         text not null check (direction in ('payable', 'receivable')),
  kind              text not null check (kind in ('supplier', 'transport', 'operating', 'other_payable', 'loan_granted', 'other_receivable')),
  counterparty      text not null check (char_length(btrim(counterparty)) between 2 and 120),
  origin            text check (origin is null or char_length(origin) <= 200),
  initial_amount    numeric(18,2) not null check (initial_amount > 0),
  currency          public.currency_code not null,
  opened_at         date not null,
  due_date          date,
  settled_amount    numeric(18,2) not null default 0 check (settled_amount >= 0),
  balance           numeric(18,2) generated always as (initial_amount - settled_amount) stored,
  terms             text check (terms is null or char_length(terms) <= 300),
  interest_rate     numeric(6,3) check (interest_rate is null or interest_rate between 0 and 100),
  status            text not null default 'active' check (status in ('active', 'cancelled')),
  cancel_reason     text,
  notes             text check (notes is null or char_length(notes) <= 500),
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  client_created_at timestamptz,
  unique (company_id, id),
  unique (company_id, number),
  check (settled_amount <= initial_amount),
  check ((direction = 'payable') = (kind in ('supplier', 'transport', 'operating', 'other_payable')))
);
create index finance_obligations_company_idx on public.finance_obligations (company_id, direction, due_date);

-- ---------------------------------------------------------------------
-- 7. Emprunts et financements (capital et intérêts distingués)
-- ---------------------------------------------------------------------
create table public.loans (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies (id) on delete cascade,
  number           text not null,
  source_kind      text not null check (source_kind in ('equity', 'bank', 'individual', 'partner', 'other')),
  lender           text not null check (char_length(btrim(lender)) between 2 and 120),
  principal        numeric(18,2) not null check (principal > 0),
  currency         public.currency_code not null,
  received_at      date not null,
  account_id       uuid,
  interest_rate    numeric(6,3) check (interest_rate is null or interest_rate between 0 and 100),
  duration_months  int check (duration_months is null or duration_months between 1 and 360),
  guarantees       text check (guarantees is null or char_length(guarantees) <= 300),
  documents        text check (documents is null or char_length(documents) <= 300),
  principal_repaid numeric(18,2) not null default 0 check (principal_repaid >= 0),
  interest_paid    numeric(18,2) not null default 0 check (interest_paid >= 0),
  fees_paid        numeric(18,2) not null default 0 check (fees_paid >= 0),
  balance          numeric(18,2) generated always as (principal - principal_repaid) stored,
  status           text not null default 'active' check (status in ('active', 'cancelled')),
  cancel_reason    text,
  notes            text check (notes is null or char_length(notes) <= 500),
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, number),
  check (principal_repaid <= principal),
  -- Des fonds propres ne se remboursent pas : ce ne sont pas des dettes.
  check (source_kind <> 'equity' or principal_repaid = 0),
  foreign key (company_id, account_id) references public.cash_accounts (company_id, id)
);

create table public.finance_installments (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies (id) on delete cascade,
  loan_id       uuid,
  obligation_id uuid,
  due_date      date not null,
  principal     numeric(18,2) not null check (principal >= 0),
  interest      numeric(18,2) not null default 0 check (interest >= 0),
  created_at    timestamptz not null default now(),
  check ((loan_id is null) <> (obligation_id is null)),
  check (principal + interest > 0),
  foreign key (company_id, loan_id) references public.loans (company_id, id) on delete cascade,
  foreign key (company_id, obligation_id) references public.finance_obligations (company_id, id) on delete cascade
);
create index finance_installments_due_idx on public.finance_installments (company_id, due_date);

-- ---------------------------------------------------------------------
-- 8. Transferts internes, clôtures de caisse, rapprochements bancaires
-- ---------------------------------------------------------------------
create table public.finance_transfers (
  id                uuid primary key,
  company_id        uuid not null references public.companies (id) on delete cascade,
  number            text not null,
  from_account_id   uuid not null,
  to_account_id     uuid not null,
  amount            numeric(18,2) not null check (amount > 0),
  currency          public.currency_code not null,
  to_amount         numeric(18,2) not null check (to_amount > 0),
  to_currency       public.currency_code not null,
  exchange_rate     numeric(20,8) check (exchange_rate is null or exchange_rate > 0),
  rate_date         date,
  fee               numeric(18,2) not null default 0 check (fee >= 0),
  fee_entry_id      uuid,
  transferred_at    timestamptz not null,
  reference         text check (reference is null or char_length(reference) <= 60),
  notes             text check (notes is null or char_length(notes) <= 500),
  status            text not null default 'validated' check (status in ('validated', 'cancelled')),
  cancel_reason     text,
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  client_created_at timestamptz,
  unique (company_id, id),
  unique (company_id, number),
  check (from_account_id <> to_account_id),
  check ((currency = to_currency) = (exchange_rate is null)),
  check (currency <> to_currency or amount = to_amount),
  foreign key (company_id, from_account_id) references public.cash_accounts (company_id, id),
  foreign key (company_id, to_account_id) references public.cash_accounts (company_id, id),
  foreign key (company_id, fee_entry_id) references public.finance_entries (company_id, id)
);

create table public.cash_closings (
  id                uuid primary key,
  company_id        uuid not null references public.companies (id) on delete cascade,
  number            text not null,
  account_id        uuid not null,
  period_start      date not null,
  closing_date      date not null,
  opening_balance   numeric(18,2) not null,
  total_in          numeric(18,2) not null check (total_in >= 0),
  total_out         numeric(18,2) not null check (total_out >= 0),
  theoretical       numeric(18,2) not null,
  declared          numeric(18,2) not null check (declared >= 0),
  gap               numeric(18,2) generated always as (declared - theoretical) stored,
  justification     text check (justification is null or char_length(justification) <= 500),
  status            text not null default 'submitted' check (status in ('submitted', 'validated', 'rejected')),
  closed_by         uuid not null,
  validated_by      uuid references auth.users (id) on delete set null,
  validated_at      timestamptz,
  review_notes      text,
  created_at        timestamptz not null default now(),
  client_created_at timestamptz,
  unique (company_id, id),
  unique (company_id, number),
  check (period_start <= closing_date),
  check (theoretical = opening_balance + total_in - total_out),
  check (declared = theoretical or justification is not null),
  foreign key (company_id, account_id) references public.cash_accounts (company_id, id),
  foreign key (company_id, closed_by) references public.company_users (company_id, user_id)
);
create unique index cash_closings_day_key on public.cash_closings (account_id, closing_date) where status <> 'rejected';

create table public.bank_reconciliations (
  id                uuid primary key default gen_random_uuid(),
  company_id        uuid not null references public.companies (id) on delete cascade,
  account_id        uuid not null,
  statement_date    date not null,
  statement_balance numeric(18,2) not null,
  book_balance      numeric(18,2) not null,
  gap               numeric(18,2) generated always as (statement_balance - book_balance) stored,
  notes             text check (notes is null or char_length(notes) <= 500),
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  check (statement_balance = book_balance or notes is not null),
  foreign key (company_id, account_id) references public.cash_accounts (company_id, id)
);

-- ---------------------------------------------------------------------
-- 9. Mouvements financiers propres à ce module (une ligne = un mouvement d'argent)
-- ---------------------------------------------------------------------
create table public.finance_movements (
  id                uuid primary key,
  company_id        uuid not null references public.companies (id) on delete cascade,
  account_id        uuid not null,
  direction         text not null check (direction in ('in', 'out')),
  amount            numeric(18,2) not null check (amount > 0),
  currency          public.currency_code not null,
  moved_at          timestamptz not null,
  source            text not null check (source in ('entry', 'obligation', 'loan', 'transfer', 'closing')),
  entry_id          uuid,
  obligation_id     uuid,
  loan_id           uuid,
  transfer_id       uuid,
  closing_id        uuid,
  -- Montant imputé dans la devise de l'opération d'origine (conversion explicite, jamais recalculée).
  applied_amount    numeric(18,2) not null check (applied_amount > 0),
  exchange_rate     numeric(20,8) check (exchange_rate is null or exchange_rate > 0),
  rate_date         date,
  principal_part    numeric(18,2) check (principal_part is null or principal_part >= 0),
  interest_part     numeric(18,2) check (interest_part is null or interest_part >= 0),
  fees_part         numeric(18,2) check (fees_part is null or fees_part >= 0),
  reference         text check (reference is null or char_length(reference) <= 60),
  notes             text check (notes is null or char_length(notes) <= 500),
  -- Mouvement arrivé (hors connexion) qui rend le solde négatif : conflit signalé, jamais caché.
  conflict          boolean not null default false,
  status            text not null default 'active' check (status in ('active', 'cancelled')),
  cancel_reason     text,
  cancelled_at      timestamptz,
  cancelled_by      uuid references auth.users (id) on delete set null,
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  client_created_at timestamptz,
  unique (company_id, id),
  check ((status = 'cancelled') = (cancelled_at is not null)),
  check ((exchange_rate is null) = (rate_date is null)),
  check (num_nonnulls(entry_id, obligation_id, loan_id, transfer_id, closing_id) = 1),
  check ((source = 'entry') = (entry_id is not null) and (source = 'obligation') = (obligation_id is not null)
     and (source = 'loan') = (loan_id is not null) and (source = 'transfer') = (transfer_id is not null)
     and (source = 'closing') = (closing_id is not null)),
  foreign key (company_id, account_id) references public.cash_accounts (company_id, id),
  foreign key (company_id, entry_id) references public.finance_entries (company_id, id),
  foreign key (company_id, obligation_id) references public.finance_obligations (company_id, id),
  foreign key (company_id, loan_id) references public.loans (company_id, id),
  foreign key (company_id, transfer_id) references public.finance_transfers (company_id, id),
  foreign key (company_id, closing_id) references public.cash_closings (company_id, id)
);
create index finance_movements_account_idx on public.finance_movements (account_id, moved_at);
create index finance_movements_entry_idx on public.finance_movements (entry_id) where entry_id is not null;

-- ---------------------------------------------------------------------
-- 10. Déclencheurs : verrou d'entreprise, audit, clôture figée
-- ---------------------------------------------------------------------
create trigger finance_settings_updated_at before update on public.finance_settings for each row execute function app.set_updated_at();

create trigger finance_entries_company_lock before update on public.finance_entries for each row execute function app.prevent_company_change();
create trigger finance_obligations_company_lock before update on public.finance_obligations for each row execute function app.prevent_company_change();
create trigger loans_company_lock before update on public.loans for each row execute function app.prevent_company_change();
create trigger finance_transfers_company_lock before update on public.finance_transfers for each row execute function app.prevent_company_change();
create trigger cash_closings_company_lock before update on public.cash_closings for each row execute function app.prevent_company_change();
create trigger finance_movements_company_lock before update on public.finance_movements for each row execute function app.prevent_company_change();

-- Catégories système insérées plus haut, avant ce déclencheur : seules les catégories d'entreprise sont journalisées.
create trigger audit_finance_categories after insert or update or delete on public.finance_categories for each row execute function app.audit_row();
create trigger audit_finance_settings after insert or update on public.finance_settings for each row execute function app.audit_row();
create trigger audit_finance_entries after insert or update or delete on public.finance_entries for each row execute function app.audit_row();
create trigger audit_finance_obligations after insert or update or delete on public.finance_obligations for each row execute function app.audit_row();
create trigger audit_loans after insert or update or delete on public.loans for each row execute function app.audit_row();
create trigger audit_finance_installments after insert or update or delete on public.finance_installments for each row execute function app.audit_row();
create trigger audit_finance_transfers after insert or update or delete on public.finance_transfers for each row execute function app.audit_row();
create trigger audit_cash_closings after insert or update or delete on public.cash_closings for each row execute function app.audit_row();
create trigger audit_bank_reconciliations after insert or update or delete on public.bank_reconciliations for each row execute function app.audit_row();
create trigger audit_finance_movements after insert or update or delete on public.finance_movements for each row execute function app.audit_row();

-- Une clôture validée ne se modifie jamais (une correction = un mouvement tracé).
create or replace function app.freeze_validated_closing()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status in ('validated', 'rejected') then
    raise exception 'Clôture déjà %: elle ne peut plus être modifiée.', case old.status when 'validated' then 'validée' else 'rejetée' end
      using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger cash_closings_frozen before update on public.cash_closings for each row execute function app.freeze_validated_closing();
create trigger cash_closings_no_delete before delete on public.cash_closings for each row execute function app.freeze_validated_closing();

-- ---------------------------------------------------------------------
-- 11. Sécurité : lecture seule pour le téléphone, écritures par fonctions contrôlées
-- ---------------------------------------------------------------------
create or replace function app.has_finance_access(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission(p_company, 'finance.read') or app.has_permission(p_company, 'finance.balances');
$$;

alter table public.finance_categories   enable row level security;
alter table public.finance_settings     enable row level security;
alter table public.finance_entries      enable row level security;
alter table public.finance_obligations  enable row level security;
alter table public.loans                enable row level security;
alter table public.finance_installments enable row level security;
alter table public.finance_transfers    enable row level security;
alter table public.cash_closings        enable row level security;
alter table public.bank_reconciliations enable row level security;
alter table public.finance_movements    enable row level security;

create policy finance_categories_select on public.finance_categories for select to authenticated
  using (company_id is null or app.is_member(company_id));
create policy finance_settings_select on public.finance_settings for select to authenticated using (app.is_member(company_id));
-- Celui qui saisit une dépense (ex. un acheteur qui paie du carburant) voit ses propres saisies.
create policy finance_entries_select on public.finance_entries for select to authenticated
  using (app.has_finance_access(company_id) or (app.is_member(company_id) and (created_by = auth.uid() or responsible_id = auth.uid())));
create policy finance_obligations_select on public.finance_obligations for select to authenticated using (app.has_finance_access(company_id));
create policy loans_select on public.loans for select to authenticated using (app.has_finance_access(company_id));
create policy finance_installments_select on public.finance_installments for select to authenticated using (app.has_finance_access(company_id));
create policy finance_transfers_select on public.finance_transfers for select to authenticated
  using (app.has_finance_access(company_id) or (app.is_member(company_id) and created_by = auth.uid()));
create policy cash_closings_select on public.cash_closings for select to authenticated
  using (app.has_finance_access(company_id) or (app.is_member(company_id) and closed_by = auth.uid()));
create policy bank_reconciliations_select on public.bank_reconciliations for select to authenticated using (app.has_finance_access(company_id));
create policy finance_movements_select on public.finance_movements for select to authenticated
  using (app.has_finance_access(company_id) or (app.is_member(company_id) and created_by = auth.uid()));

grant select on public.finance_categories, public.finance_settings, public.finance_entries, public.finance_obligations, public.loans,
  public.finance_installments, public.finance_transfers, public.cash_closings, public.bank_reconciliations, public.finance_movements
  to authenticated;
grant all on public.finance_categories, public.finance_settings, public.finance_entries, public.finance_obligations, public.loans,
  public.finance_installments, public.finance_transfers, public.cash_closings, public.bank_reconciliations, public.finance_movements
  to service_role;

-- ---------------------------------------------------------------------
-- 12. Grand livre unique : chaque mouvement d'argent vient d'UNE seule source
-- ---------------------------------------------------------------------
-- nature : sale_payment, supplier_payment, advance, income, expense, obligation_in, obligation_out,
--          loan_in, loan_out, transfer_in, transfer_out, closing_in, closing_out.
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

-- Solde d'un compte à une date (fin de journée) ou aujourd'hui.
create or replace function app.account_balance(p_account uuid, p_at timestamptz default null)
returns numeric language sql stable security definer set search_path = '' as $$
  select a.opening_balance + coalesce((select sum(case when l.direction = 'in' then l.amount else -l.amount end)
    from app.account_ledger(a.company_id) l where l.account_id = a.id and (p_at is null or l.moved_at <= p_at)), 0)
  from public.cash_accounts a where a.id = p_account;
$$;

create or replace function app.account_permission(p_kind public.cash_account_kind)
returns text language sql immutable set search_path = '' as $$
  select case p_kind when 'caisse' then 'finance.cash' when 'banque' then 'finance.banks' else 'finance.mobile_money' end;
$$;

create or replace function app.last_closing_date(p_account uuid)
returns date language sql stable security definer set search_path = '' as $$
  select max(closing_date) from public.cash_closings where account_id = p_account and status = 'validated';
$$;

create or replace function app.resolve_category(p_company uuid, p_code text)
returns public.finance_categories language sql stable security definer set search_path = '' as $$
  select * from public.finance_categories
  where code = p_code and status = 'active' and (company_id = p_company or company_id is null)
  order by company_id nulls last limit 1;
$$;

create or replace function app.finance_threshold(p_company uuid, p_currency public.currency_code, p_kind text)
returns numeric language sql stable security definer set search_path = '' as $$
  select case p_kind
    when 'approval' then case p_currency when 'USD' then approval_usd else approval_cdf end
    else case p_currency when 'USD' then large_expense_usd else large_expense_cdf end end
  from public.finance_settings where company_id = p_company;
$$;

-- Taux USD→CDF valable à une date (le plus récent ≤ date) ; null si aucun.
create or replace function app.usd_rate_on(p_company uuid, p_at date)
returns table (rate numeric, rate_date date) language sql stable security definer set search_path = '' as $$
  select r.rate, r.rate_date from public.exchange_rates r
  where r.company_id = p_company and r.from_currency = 'USD' and r.to_currency = 'CDF' and r.cancelled_at is null
    and r.rate_date <= coalesce(p_at, current_date)
  order by r.rate_date desc, r.created_at desc limit 1;
$$;

-- Insertion contrôlée d'un mouvement : compte actif, bonne devise, période non clôturée, conflit signalé.
create or replace function app.insert_finance_movement(
  p_company uuid, p_id uuid, p_account uuid, p_direction text, p_amount numeric, p_moved_at timestamptz, p_source text,
  p_parent uuid, p_applied numeric, p_rate numeric, p_rate_date date, p_reference text, p_notes text,
  p_principal numeric default null, p_interest numeric default null, p_fees numeric default null, p_client_at timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_a public.cash_accounts;
  v_closed date;
  v_balance numeric;
begin
  perform app.assert_money(p_amount, 'Montant');
  select * into v_a from public.cash_accounts where id = p_account and company_id = p_company for update;
  if v_a.id is null then
    raise exception 'Caisse ou compte introuvable.' using errcode = 'P0002';
  end if;
  if v_a.status <> 'active' then
    raise exception 'Le compte « % » n''est pas actif.', v_a.name using errcode = '22023';
  end if;
  v_closed := app.last_closing_date(p_account);
  if v_closed is not null and p_moved_at::date <= v_closed then
    raise exception 'Le compte « % » est clôturé jusqu''au % : enregistrez l''opération à une date postérieure.', v_a.name, to_char(v_closed, 'DD/MM/YYYY')
      using errcode = '22023';
  end if;
  v_balance := app.account_balance(p_account);
  insert into public.finance_movements (id, company_id, account_id, direction, amount, currency, moved_at, source,
    entry_id, obligation_id, loan_id, transfer_id, closing_id, applied_amount, exchange_rate, rate_date,
    principal_part, interest_part, fees_part, reference, notes, conflict, created_by, client_created_at)
  values (p_id, p_company, p_account, p_direction, p_amount, v_a.currency, coalesce(p_moved_at, now()), p_source,
    case when p_source = 'entry' then p_parent end, case when p_source = 'obligation' then p_parent end,
    case when p_source = 'loan' then p_parent end, case when p_source = 'transfer' then p_parent end,
    case when p_source = 'closing' then p_parent end, coalesce(p_applied, p_amount), p_rate, p_rate_date,
    p_principal, p_interest, p_fees, nullif(btrim(p_reference), ''), nullif(btrim(p_notes), ''),
    -- Une sortie qui rend le solde négatif (souvent envoyée hors connexion) est enregistrée mais signalée.
    p_direction = 'out' and v_balance - p_amount < 0, auth.uid(), p_client_at);
end;
$$;

-- Montant dans la devise du compte → montant imputé dans la devise de l'opération (taux conservé).
create or replace function app.applied_amount(p_company uuid, p_amount numeric, p_from public.currency_code, p_to public.currency_code,
  p_at date, p_rate numeric, out applied numeric, out rate numeric, out rate_date date)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_from = p_to then
    applied := p_amount; rate := null; rate_date := null; return;
  end if;
  if p_rate is not null then
    if p_rate <= 0 then raise exception 'Taux de change invalide.' using errcode = '22023'; end if;
    rate := p_rate; rate_date := coalesce(p_at, current_date);
  else
    select r.rate, r.rate_date into rate, rate_date from app.usd_rate_on(p_company, p_at) r;
    if rate is null then
      raise exception 'Aucun taux de change USD→FC enregistré à cette date : saisissez le taux.' using errcode = '22023';
    end if;
  end if;
  applied := round(case when p_from = 'USD' then p_amount * rate else p_amount / rate end, 2);
end;
$$;

-- ---------------------------------------------------------------------
-- 13. Recalculs : montants payés toujours dérivés des mouvements
-- ---------------------------------------------------------------------
create or replace function app.refresh_entry(p_entry uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_e public.finance_entries;
  v_code text;
begin
  update public.finance_entries e set paid_amount = coalesce((select sum(m.applied_amount) from public.finance_movements m
    where m.entry_id = e.id and m.status = 'active'), 0)
  where e.id = p_entry returning * into v_e;
  select code into v_code from public.finance_categories where id = v_e.category_id;
  if v_code = 'remboursement_avance' and v_e.origin_type = 'advance' then
    perform app.refresh_advance(v_e.origin_id);
  end if;
end;
$$;

-- Avance : régularisée par des achats OU remboursée en argent par le fournisseur (recette liée).
create or replace function app.refresh_advance(p_advance uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.supplier_advances a set
    settled_amount = coalesce((select sum(r.amount) from public.advance_regularizations r
                               where r.advance_id = a.id and r.status = 'active'), 0)
                   + coalesce((select sum(e.paid_amount) from public.finance_entries e
                               join public.finance_categories c on c.id = e.category_id
                               where e.origin_type = 'advance' and e.origin_id = a.id and e.status = 'validated'
                                 and c.code = 'remboursement_avance'), 0)
  where a.id = p_advance;
end;
$$;

create or replace function app.refresh_obligation(p_obligation uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.finance_obligations o set settled_amount = coalesce((select sum(m.applied_amount) from public.finance_movements m
    where m.obligation_id = o.id and m.status = 'active'
      and m.direction = case o.direction when 'payable' then 'out' else 'in' end), 0)
  where o.id = p_obligation;
end;
$$;

create or replace function app.refresh_loan(p_loan uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.loans l set
    principal_repaid = coalesce((select sum(m.principal_part) from public.finance_movements m where m.loan_id = l.id and m.status = 'active' and m.direction = 'out'), 0),
    interest_paid = coalesce((select sum(m.interest_part) from public.finance_movements m where m.loan_id = l.id and m.status = 'active' and m.direction = 'out'), 0),
    fees_paid = coalesce((select sum(m.fees_part) from public.finance_movements m where m.loan_id = l.id and m.status = 'active' and m.direction = 'out'), 0)
  where l.id = p_loan;
end;
$$;

-- ---------------------------------------------------------------------
-- 14. Recettes et dépenses
-- ---------------------------------------------------------------------
create or replace function app.check_entry_origin(p_company uuid, p_type text, p_id uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_ok boolean;
begin
  if p_type is null or p_type = 'other' then return; end if;
  v_ok := case p_type
    when 'purchase' then exists (select 1 from public.purchases where id = p_id and company_id = p_company)
    when 'lot' then exists (select 1 from public.drying_lots where id = p_id and company_id = p_company)
    when 'transport' then exists (select 1 from public.transports where id = p_id and company_id = p_company)
    when 'transfer' then exists (select 1 from public.finance_transfers where id = p_id and company_id = p_company)
                       or exists (select 1 from public.stock_transfers where id = p_id and company_id = p_company)
    when 'sale' then exists (select 1 from public.sales where id = p_id and company_id = p_company)
    when 'sale_return' then exists (select 1 from public.sale_returns where id = p_id and company_id = p_company)
    when 'advance' then exists (select 1 from public.supplier_advances where id = p_id and company_id = p_company)
    else false end;
  if not v_ok then
    raise exception 'Opération d''origine introuvable dans cette entreprise.' using errcode = 'P0002';
  end if;
end;
$$;

create or replace function app.pay_entry(p_company uuid, p_id uuid, p_entry uuid, p_account uuid, p_amount numeric,
  p_moved_at timestamptz, p_reference text, p_notes text, p_rate numeric, p_client_at timestamptz, p_at_creation boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_e public.finance_entries;
  v_a public.cash_accounts;
  v_conv record;
begin
  select * into v_e from public.finance_entries where id = p_entry and company_id = p_company for update;
  if v_e.id is null then
    raise exception 'Recette ou dépense introuvable.' using errcode = 'P0002';
  end if;
  if not (app.has_permission(p_company, 'finance.payments')
          or (p_at_creation and app.has_permission(p_company, case v_e.kind when 'income' then 'finance.receipts' else 'finance.expenses' end))) then
    raise exception 'Permission « finance.payments » requise pour payer.' using errcode = '42501';
  end if;
  if v_e.status <> 'validated' then
    raise exception 'Opération % : paiement impossible.', case v_e.status when 'pending' then 'en attente de validation' else 'annulée ou rejetée' end
      using errcode = '22023';
  end if;
  select * into v_a from public.cash_accounts where id = p_account and company_id = p_company;
  if v_a.id is null then
    raise exception 'Choisissez la caisse ou le compte utilisé.' using errcode = '22023';
  end if;
  select * into v_conv from app.applied_amount(p_company, p_amount, v_a.currency, v_e.currency, coalesce(p_moved_at, now())::date, p_rate);
  if v_conv.applied > v_e.balance then
    raise exception 'Le paiement (%) dépasse le reste dû (% %).', v_conv.applied, v_e.balance, v_e.currency using errcode = '22023';
  end if;
  perform app.insert_finance_movement(p_company, p_id, p_account, case v_e.kind when 'income' then 'in' else 'out' end, p_amount,
    p_moved_at, 'entry', v_e.id, v_conv.applied, v_conv.rate, v_conv.rate_date, p_reference, p_notes, null, null, null, p_client_at);
  perform app.refresh_entry(v_e.id);
  return 'Paiement enregistré.';
end;
$$;

create or replace function app.op_finance_entry_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_kind text := p_payload ->> 'kind';
  v_cat public.finance_categories;
  v_amount numeric := (p_payload ->> 'amount')::numeric;
  v_currency public.currency_code := (p_payload ->> 'currency')::public.currency_code;
  v_origin_type text := nullif(p_payload ->> 'origin_type', '');
  v_origin uuid := nullif(p_payload ->> 'origin_id', '')::uuid;
  v_status text := 'validated';
  v_threshold numeric;
  v_adv public.supplier_advances;
  v_pay jsonb := p_payload -> 'payment';
begin
  if v_kind not in ('income', 'expense') then
    raise exception 'Type invalide : recette ou dépense.' using errcode = '22023';
  end if;
  perform app.assert_permission(auth.uid(), p_company, case v_kind when 'income' then 'finance.receipts' else 'finance.expenses' end);
  perform app.assert_money(v_amount, 'Montant');
  v_cat := app.resolve_category(p_company, p_payload ->> 'category');
  if v_cat.id is null or v_cat.kind <> v_kind then
    raise exception 'Catégorie invalide pour une %.', case v_kind when 'income' then 'recette' else 'dépense' end using errcode = '22023';
  end if;
  -- Ce qui est tenu par un autre module ne se saisit pas ici : sinon il serait compté deux fois.
  if v_cat.managed_by = 'purchases' then
    raise exception 'Les achats et paiements fournisseurs s''enregistrent dans l''écran des achats.' using errcode = '22023';
  elsif v_cat.managed_by = 'sales' then
    raise exception 'Les paiements des ventes s''enregistrent sur la vente.' using errcode = '22023';
  elsif v_cat.managed_by = 'loans' then
    raise exception 'Les emprunts et leurs intérêts s''enregistrent dans l''écran des emprunts.' using errcode = '22023';
  end if;
  if (v_origin_type is null) <> (v_origin is null) then
    raise exception 'Opération d''origine incomplète.' using errcode = '22023';
  end if;
  perform app.check_entry_origin(p_company, v_origin_type, v_origin);
  if v_cat.code = 'remboursement_avance' then
    if v_origin_type is distinct from 'advance' then
      raise exception 'Indiquez l''avance remboursée par le fournisseur.' using errcode = '22023';
    end if;
    select * into v_adv from public.supplier_advances where id = v_origin for update;
    if v_adv.status <> 'active' or v_adv.currency <> v_currency then
      raise exception 'Avance annulée ou devise différente.' using errcode = '22023';
    end if;
    if v_amount > v_adv.remaining_amount then
      raise exception 'Le remboursement dépasse le reste de l''avance (% %).', v_adv.remaining_amount, v_adv.currency using errcode = '22023';
    end if;
  end if;
  -- Dépense importante : validation d'un responsable avant tout paiement.
  if v_kind = 'expense' then
    v_threshold := app.finance_threshold(p_company, v_currency, 'approval');
    if v_threshold is not null and v_amount >= v_threshold and not app.has_permission(p_company, 'finance.validate') then
      v_status := 'pending';
    end if;
  end if;
  insert into public.finance_entries (id, company_id, number, kind, category_id, entry_date, due_date, amount, currency, depot_id,
    counterparty, origin_type, origin_id, responsible_id, attachment, notes, status, validated_by, validated_at, created_by, client_created_at)
  values (v_id, p_company, app.next_number(p_company, 'finance_' || v_kind, case v_kind when 'income' then 'RCT-' else 'DEP-' end),
    v_kind, v_cat.id, coalesce((p_payload ->> 'entry_date')::date, current_date), nullif(p_payload ->> 'due_date', '')::date,
    v_amount, v_currency, nullif(p_payload ->> 'depot_id', '')::uuid, nullif(btrim(p_payload ->> 'counterparty'), ''),
    v_origin_type, v_origin, coalesce(nullif(p_payload ->> 'responsible_id', '')::uuid, auth.uid()),
    nullif(btrim(p_payload ->> 'attachment'), ''), nullif(btrim(p_payload ->> 'notes'), ''), v_status,
    case when v_status = 'validated' then auth.uid() end, case when v_status = 'validated' then now() end,
    auth.uid(), nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  if v_pay is not null and jsonb_typeof(v_pay) = 'object' then
    if v_status = 'pending' then
      return 'Dépense enregistrée en attente de validation : le paiement n''a pas été effectué.';
    end if;
    perform app.pay_entry(p_company, coalesce(nullif(v_pay ->> 'id', '')::uuid, gen_random_uuid()), v_id,
      (v_pay ->> 'account_id')::uuid, (v_pay ->> 'amount')::numeric, coalesce((v_pay ->> 'moved_at')::timestamptz, now()),
      v_pay ->> 'reference', null, nullif(v_pay ->> 'exchange_rate', '')::numeric,
      nullif(p_payload ->> 'client_created_at', '')::timestamptz, true);
    return case v_kind when 'income' then 'Recette enregistrée et encaissée.' else 'Dépense enregistrée et payée.' end;
  end if;
  return case when v_status = 'pending' then 'Dépense enregistrée en attente de validation.'
              when v_kind = 'income' then 'Recette enregistrée (non encore encaissée).'
              else 'Dépense enregistrée, non payée : la trésorerie ne change pas.' end;
end;
$$;

create or replace function app.op_finance_entry_pay(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
begin
  return app.pay_entry(p_company, (p_payload ->> 'id')::uuid, (p_payload ->> 'entry_id')::uuid, (p_payload ->> 'account_id')::uuid,
    (p_payload ->> 'amount')::numeric, coalesce((p_payload ->> 'moved_at')::timestamptz, now()), p_payload ->> 'reference',
    p_payload ->> 'notes', nullif(p_payload ->> 'exchange_rate', '')::numeric, nullif(p_payload ->> 'client_created_at', '')::timestamptz);
end;
$$;

-- ---------------------------------------------------------------------
-- 15. Transferts internes (ni recette ni dépense ; frais = dépense séparée)
-- ---------------------------------------------------------------------
create or replace function app.op_finance_transfer_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_from public.cash_accounts;
  v_to public.cash_accounts;
  v_amount numeric := (p_payload ->> 'amount')::numeric;
  v_fee numeric := coalesce(nullif(p_payload ->> 'fee', '')::numeric, 0);
  v_at timestamptz := coalesce((p_payload ->> 'transferred_at')::timestamptz, now());
  v_to_amount numeric;
  v_rate numeric;
  v_rate_date date;
  v_fee_entry uuid;
  v_number text;
  v_cat public.finance_categories;
begin
  perform app.assert_permission(auth.uid(), p_company, 'finance.payments');
  perform app.assert_money(v_amount, 'Montant du transfert');
  if v_fee < 0 then
    raise exception 'Frais invalides.' using errcode = '22023';
  end if;
  select * into v_from from public.cash_accounts where id = (p_payload ->> 'from_account_id')::uuid and company_id = p_company;
  select * into v_to from public.cash_accounts where id = (p_payload ->> 'to_account_id')::uuid and company_id = p_company;
  if v_from.id is null or v_to.id is null then
    raise exception 'Compte source ou destinataire introuvable.' using errcode = 'P0002';
  end if;
  if v_from.id = v_to.id then
    raise exception 'Choisissez deux comptes différents.' using errcode = '22023';
  end if;
  if v_from.currency = v_to.currency then
    v_to_amount := v_amount;
  else
    v_rate := nullif(p_payload ->> 'exchange_rate', '')::numeric;
    if v_rate is null then
      select r.rate, r.rate_date into v_rate, v_rate_date from app.usd_rate_on(p_company, v_at::date) r;
    else
      v_rate_date := v_at::date;
    end if;
    if v_rate is null or v_rate <= 0 then
      raise exception 'Taux de change obligatoire pour un transfert entre devises.' using errcode = '22023';
    end if;
    v_to_amount := round(case when v_from.currency = 'USD' then v_amount * v_rate else v_amount / v_rate end, 2);
  end if;
  v_number := app.next_number(p_company, 'finance_transfer', 'VIR-');
  insert into public.finance_transfers (id, company_id, number, from_account_id, to_account_id, amount, currency, to_amount, to_currency,
    exchange_rate, rate_date, fee, transferred_at, reference, notes, created_by, client_created_at)
  values (v_id, p_company, v_number, v_from.id, v_to.id, v_amount, v_from.currency, v_to_amount, v_to.currency, v_rate, v_rate_date,
    v_fee, v_at, nullif(btrim(p_payload ->> 'reference'), ''), nullif(btrim(p_payload ->> 'notes'), ''), auth.uid(),
    nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  perform app.insert_finance_movement(p_company, gen_random_uuid(), v_from.id, 'out', v_amount, v_at, 'transfer', v_id, v_amount,
    null, null, v_number, 'Vers ' || v_to.name);
  perform app.insert_finance_movement(p_company, gen_random_uuid(), v_to.id, 'in', v_to_amount, v_at, 'transfer', v_id, v_to_amount,
    v_rate, v_rate_date, v_number, 'Depuis ' || v_from.name);
  -- Frais : une vraie dépense financière, payée depuis le compte source, liée au transfert.
  if v_fee > 0 then
    v_cat := app.resolve_category(p_company, case v_from.kind when 'banque' then 'frais_bancaires'
                                                              when 'mobile_money' then 'frais_mobile_money' else 'frais_financiers' end);
    v_fee_entry := gen_random_uuid();
    insert into public.finance_entries (id, company_id, number, kind, category_id, entry_date, amount, currency, counterparty,
      origin_type, origin_id, responsible_id, notes, status, validated_by, validated_at, created_by)
    values (v_fee_entry, p_company, app.next_number(p_company, 'finance_expense', 'DEP-'), 'expense', v_cat.id, v_at::date, v_fee,
      v_from.currency, coalesce(v_from.operator, v_from.bank_name), 'transfer', v_id, auth.uid(), 'Frais du transfert ' || v_number,
      'validated', auth.uid(), now(), auth.uid());
    perform app.insert_finance_movement(p_company, gen_random_uuid(), v_from.id, 'out', v_fee, v_at, 'entry', v_fee_entry, v_fee,
      null, null, v_number, 'Frais du transfert');
    perform app.refresh_entry(v_fee_entry);
    update public.finance_transfers set fee_entry_id = v_fee_entry where id = v_id;
  end if;
  return 'Transfert ' || v_number || ' enregistré.';
end;
$$;

-- ---------------------------------------------------------------------
-- 16. Dettes, autres créances, emprunts
-- ---------------------------------------------------------------------
create or replace function app.op_finance_obligation_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_dir text := p_payload ->> 'direction';
  v_amount numeric := (p_payload ->> 'amount')::numeric;
  v_currency public.currency_code := (p_payload ->> 'currency')::public.currency_code;
  v_account uuid := nullif(p_payload ->> 'account_id', '')::uuid;
  v_number text;
  v_opened date := coalesce((p_payload ->> 'opened_at')::date, current_date);
begin
  perform app.assert_permission(auth.uid(), p_company, case v_dir when 'payable' then 'finance.debts' else 'finance.receivables' end);
  perform app.assert_money(v_amount, 'Montant');
  v_number := app.next_number(p_company, 'finance_' || v_dir, case v_dir when 'payable' then 'DET-' else 'CRE-' end);
  insert into public.finance_obligations (id, company_id, number, direction, kind, counterparty, origin, initial_amount, currency,
    opened_at, due_date, terms, interest_rate, notes, created_by, client_created_at)
  values (v_id, p_company, v_number, v_dir, p_payload ->> 'kind', btrim(p_payload ->> 'counterparty'), nullif(btrim(p_payload ->> 'origin'), ''),
    v_amount, v_currency, v_opened, nullif(p_payload ->> 'due_date', '')::date, nullif(btrim(p_payload ->> 'terms'), ''),
    nullif(p_payload ->> 'interest_rate', '')::numeric, nullif(btrim(p_payload ->> 'notes'), ''), auth.uid(),
    nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  -- Prêt accordé payé depuis une caisse : l'argent sort maintenant, la créance reste à récupérer.
  if v_dir = 'receivable' and v_account is not null then
    perform app.assert_permission(auth.uid(), p_company, 'finance.payments');
    perform app.assert_account(p_company, v_account, v_currency);
    perform app.insert_finance_movement(p_company, gen_random_uuid(), v_account, 'out', v_amount, v_opened::timestamptz, 'obligation',
      v_id, v_amount, null, null, v_number, 'Versement du prêt');
  end if;
  return case v_dir when 'payable' then 'Dette ' else 'Créance ' end || v_number || ' enregistrée.';
end;
$$;

create or replace function app.op_finance_obligation_pay(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_o public.finance_obligations;
  v_a public.cash_accounts;
  v_conv record;
  v_amount numeric := (p_payload ->> 'amount')::numeric;
  v_at timestamptz := coalesce((p_payload ->> 'moved_at')::timestamptz, now());
begin
  perform app.assert_permission(auth.uid(), p_company, 'finance.payments');
  select * into v_o from public.finance_obligations where id = (p_payload ->> 'obligation_id')::uuid and company_id = p_company for update;
  if v_o.id is null or v_o.status <> 'active' then
    raise exception 'Dette ou créance introuvable ou annulée.' using errcode = 'P0002';
  end if;
  select * into v_a from public.cash_accounts where id = (p_payload ->> 'account_id')::uuid and company_id = p_company;
  if v_a.id is null then
    raise exception 'Choisissez la caisse ou le compte.' using errcode = '22023';
  end if;
  select * into v_conv from app.applied_amount(p_company, v_amount, v_a.currency, v_o.currency, v_at::date, nullif(p_payload ->> 'exchange_rate', '')::numeric);
  if v_conv.applied > v_o.balance then
    raise exception 'Le montant (%) dépasse le reste dû (% %).', v_conv.applied, v_o.balance, v_o.currency using errcode = '22023';
  end if;
  perform app.insert_finance_movement(p_company, (p_payload ->> 'id')::uuid, v_a.id, case v_o.direction when 'payable' then 'out' else 'in' end,
    v_amount, v_at, 'obligation', v_o.id, v_conv.applied, v_conv.rate, v_conv.rate_date, p_payload ->> 'reference', p_payload ->> 'notes',
    null, null, null, nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  perform app.refresh_obligation(v_o.id);
  return case v_o.direction when 'payable' then 'Remboursement enregistré.' else 'Encaissement enregistré.' end;
end;
$$;

create or replace function app.op_finance_loan_repay(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_l public.loans;
  v_principal numeric := coalesce(nullif(p_payload ->> 'principal', '')::numeric, 0);
  v_interest numeric := coalesce(nullif(p_payload ->> 'interest', '')::numeric, 0);
  v_fees numeric := coalesce(nullif(p_payload ->> 'fees', '')::numeric, 0);
  v_account uuid := (p_payload ->> 'account_id')::uuid;
begin
  perform app.assert_permission(auth.uid(), p_company, 'finance.debts');
  perform app.assert_permission(auth.uid(), p_company, 'finance.payments');
  select * into v_l from public.loans where id = (p_payload ->> 'loan_id')::uuid and company_id = p_company for update;
  if v_l.id is null or v_l.status <> 'active' then
    raise exception 'Emprunt introuvable ou annulé.' using errcode = 'P0002';
  end if;
  if v_l.source_kind = 'equity' then
    raise exception 'Des fonds propres ne se remboursent pas.' using errcode = '22023';
  end if;
  if v_principal < 0 or v_interest < 0 or v_fees < 0 or v_principal + v_interest + v_fees <= 0 then
    raise exception 'Montants du remboursement invalides.' using errcode = '22023';
  end if;
  if v_principal > v_l.balance then
    raise exception 'Le capital remboursé dépasse le capital restant (% %).', v_l.balance, v_l.currency using errcode = '22023';
  end if;
  perform app.assert_account(p_company, v_account, v_l.currency);
  perform app.insert_finance_movement(p_company, (p_payload ->> 'id')::uuid, v_account, 'out', v_principal + v_interest + v_fees,
    coalesce((p_payload ->> 'moved_at')::timestamptz, now()), 'loan', v_l.id, v_principal + v_interest + v_fees, null, null,
    p_payload ->> 'reference', p_payload ->> 'notes', v_principal, v_interest, v_fees, nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  perform app.refresh_loan(v_l.id);
  return 'Remboursement d''emprunt enregistré (capital ' || v_principal || ', intérêts ' || v_interest || ').';
end;
$$;

-- ---------------------------------------------------------------------
-- 17. Clôture de caisse
-- ---------------------------------------------------------------------
create or replace function app.closing_totals(p_account uuid, p_start date, p_end date,
  out opening numeric, out total_in numeric, out total_out numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.cash_accounts where id = p_account;
  opening := app.account_balance(p_account, (p_start::timestamp - interval '1 microsecond') at time zone 'UTC');
  select coalesce(sum(amount) filter (where direction = 'in'), 0), coalesce(sum(amount) filter (where direction = 'out'), 0)
    into total_in, total_out
  from app.account_ledger(v_company) l
  where l.account_id = p_account and (l.moved_at at time zone 'UTC')::date between p_start and p_end;
end;
$$;

create or replace function app.op_finance_closing_submit(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_a public.cash_accounts;
  v_date date := coalesce((p_payload ->> 'closing_date')::date, current_date);
  v_start date;
  v_t record;
  v_declared numeric := (p_payload ->> 'declared')::numeric;
  v_just text := nullif(btrim(p_payload ->> 'justification'), '');
  v_number text;
begin
  perform app.assert_permission(auth.uid(), p_company, 'finance.close');
  select * into v_a from public.cash_accounts where id = (p_payload ->> 'account_id')::uuid and company_id = p_company;
  if v_a.id is null then
    raise exception 'Caisse introuvable.' using errcode = 'P0002';
  end if;
  if v_declared is null or v_declared < 0 then
    raise exception 'Solde physique invalide.' using errcode = '22023';
  end if;
  v_start := coalesce(app.last_closing_date(v_a.id) + 1, v_a.opening_date);
  if v_date < v_start then
    raise exception 'Cette période est déjà clôturée (jusqu''au %).', to_char(v_start - 1, 'DD/MM/YYYY') using errcode = '22023';
  end if;
  select * into v_t from app.closing_totals(v_a.id, v_start, v_date);
  if v_declared <> v_t.opening + v_t.total_in - v_t.total_out and v_just is null then
    raise exception 'Écart de caisse de % % : justification obligatoire.', v_declared - (v_t.opening + v_t.total_in - v_t.total_out), v_a.currency
      using errcode = '22023';
  end if;
  v_number := app.next_number(p_company, 'cash_closing', 'CLO-');
  insert into public.cash_closings (id, company_id, number, account_id, period_start, closing_date, opening_balance, total_in, total_out,
    theoretical, declared, justification, closed_by, client_created_at)
  values ((p_payload ->> 'id')::uuid, p_company, v_number, v_a.id, v_start, v_date, v_t.opening, v_t.total_in, v_t.total_out,
    v_t.opening + v_t.total_in - v_t.total_out, v_declared, v_just, auth.uid(), nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  return 'Clôture ' || v_number || ' soumise à validation.';
end;
$$;

-- ---------------------------------------------------------------------
-- 18. Aiguillage des opérations hors connexion (types précédents conservés)
-- ---------------------------------------------------------------------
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
    else raise exception 'Type d''opération inconnu : %', p_type using errcode = '22023';
  end case;
end;
$$;

-- ---------------------------------------------------------------------
-- 19. Fonctions en ligne : comptes, catégories, réglages
-- ---------------------------------------------------------------------
create or replace function public.save_finance_account(p_company uuid, p_account uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_a public.cash_accounts;
  v_kind public.cash_account_kind;
  v_id uuid := p_account;
begin
  if v_id is null then
    v_kind := (p_data ->> 'kind')::public.cash_account_kind;
    perform app.assert_permission(auth.uid(), p_company, app.account_permission(v_kind));
    insert into public.cash_accounts (company_id, name, kind, currency, code, manager_id, location, opening_balance, opening_date,
      bank_name, holder_name, account_ref, operator, low_balance, notes, created_by)
    values (p_company, btrim(p_data ->> 'name'), v_kind, (p_data ->> 'currency')::public.currency_code, nullif(btrim(p_data ->> 'code'), ''),
      nullif(p_data ->> 'manager_id', '')::uuid, nullif(btrim(p_data ->> 'location'), ''), coalesce(nullif(p_data ->> 'opening_balance', '')::numeric, 0),
      coalesce(nullif(p_data ->> 'opening_date', '')::date, current_date), nullif(btrim(p_data ->> 'bank_name'), ''),
      nullif(btrim(p_data ->> 'holder_name'), ''), nullif(btrim(p_data ->> 'account_ref'), ''), nullif(btrim(p_data ->> 'operator'), ''),
      nullif(p_data ->> 'low_balance', '')::numeric, nullif(btrim(p_data ->> 'notes'), ''), auth.uid())
    returning id into v_id;
    return v_id;
  end if;
  select * into v_a from public.cash_accounts where id = v_id and company_id = p_company for update;
  if v_a.id is null then
    raise exception 'Compte introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), p_company, app.account_permission(v_a.kind));
  -- Le solde initial, la devise et le type ne changent plus : toute correction passe par un mouvement.
  if (p_data ? 'opening_balance' and (p_data ->> 'opening_balance')::numeric is distinct from v_a.opening_balance)
     or (p_data ? 'currency' and p_data ->> 'currency' <> v_a.currency::text)
     or (p_data ? 'kind' and p_data ->> 'kind' <> v_a.kind::text) then
    raise exception 'Le solde initial, la devise et le type d''un compte ne se modifient pas : enregistrez un mouvement.' using errcode = '22023';
  end if;
  update public.cash_accounts set
    name = coalesce(nullif(btrim(p_data ->> 'name'), ''), name),
    code = case when p_data ? 'code' then nullif(btrim(p_data ->> 'code'), '') else code end,
    manager_id = case when p_data ? 'manager_id' then nullif(p_data ->> 'manager_id', '')::uuid else manager_id end,
    location = case when p_data ? 'location' then nullif(btrim(p_data ->> 'location'), '') else location end,
    bank_name = case when p_data ? 'bank_name' then nullif(btrim(p_data ->> 'bank_name'), '') else bank_name end,
    holder_name = case when p_data ? 'holder_name' then nullif(btrim(p_data ->> 'holder_name'), '') else holder_name end,
    account_ref = case when p_data ? 'account_ref' then nullif(btrim(p_data ->> 'account_ref'), '') else account_ref end,
    operator = case when p_data ? 'operator' then nullif(btrim(p_data ->> 'operator'), '') else operator end,
    low_balance = case when p_data ? 'low_balance' then nullif(p_data ->> 'low_balance', '')::numeric else low_balance end,
    notes = case when p_data ? 'notes' then nullif(btrim(p_data ->> 'notes'), '') else notes end,
    status = coalesce(nullif(p_data ->> 'status', '')::public.record_status, status)
  where id = v_id;
  return v_id;
end;
$$;

-- L'ancien enregistrement simplifié (Prompt 4) reste disponible et suit les mêmes règles.
create or replace function public.save_cash_account(
  p_company uuid, p_account uuid, p_name text, p_kind public.cash_account_kind, p_currency public.currency_code,
  p_status public.record_status default 'active'
)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if p_account is null then
    return public.save_finance_account(p_company, null, jsonb_build_object('name', p_name, 'kind', p_kind, 'currency', p_currency));
  end if;
  return public.save_finance_account(p_company, p_account, jsonb_build_object('name', p_name, 'status', p_status));
end;
$$;

create or replace function public.save_finance_category(p_company uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform app.assert_permission(auth.uid(), p_company, 'finance.update');
  if exists (select 1 from public.finance_categories where company_id is null and code = p_data ->> 'code') then
    raise exception 'Ce code existe déjà parmi les catégories prévues.' using errcode = '23505';
  end if;
  insert into public.finance_categories (company_id, kind, code, label, grp, pl_line, created_by)
  values (p_company, p_data ->> 'kind', p_data ->> 'code', btrim(p_data ->> 'label'), coalesce(p_data ->> 'grp', 'autre'),
    coalesce(p_data ->> 'pl_line', case p_data ->> 'kind' when 'income' then 'none' else 'operating' end), auth.uid())
  on conflict (company_id, code) where company_id is not null do update set label = excluded.label, grp = excluded.grp,
    pl_line = excluded.pl_line, status = 'active'
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.save_finance_settings(p_company uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.assert_permission(auth.uid(), p_company, 'finance.validate');
  insert into public.finance_settings (company_id, approval_usd, approval_cdf, large_expense_usd, large_expense_cdf, due_soon_days,
    advance_age_days, updated_by)
  values (p_company, nullif(p_data ->> 'approval_usd', '')::numeric, nullif(p_data ->> 'approval_cdf', '')::numeric,
    nullif(p_data ->> 'large_expense_usd', '')::numeric, nullif(p_data ->> 'large_expense_cdf', '')::numeric,
    coalesce(nullif(p_data ->> 'due_soon_days', '')::int, 7), coalesce(nullif(p_data ->> 'advance_age_days', '')::int, 30), auth.uid())
  on conflict (company_id) do update set approval_usd = excluded.approval_usd, approval_cdf = excluded.approval_cdf,
    large_expense_usd = excluded.large_expense_usd, large_expense_cdf = excluded.large_expense_cdf,
    due_soon_days = excluded.due_soon_days, advance_age_days = excluded.advance_age_days, updated_by = auth.uid();
end;
$$;

-- ---------------------------------------------------------------------
-- 20. Validations et annulations (toujours motivées et tracées)
-- ---------------------------------------------------------------------
create or replace function public.validate_finance_entry(p_entry uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_e public.finance_entries;
begin
  select * into v_e from public.finance_entries where id = p_entry for update;
  if v_e.id is null then
    raise exception 'Opération introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_e.company_id, 'finance.validate');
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
end;
$$;

create or replace function public.cancel_finance_movement(p_movement uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_m public.finance_movements;
  v_closed date;
begin
  select * into v_m from public.finance_movements where id = p_movement for update;
  if v_m.id is null or v_m.status <> 'active' then
    raise exception 'Mouvement introuvable ou déjà annulé.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_m.company_id, 'finance.update');
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Motif obligatoire.' using errcode = '22023';
  end if;
  if v_m.source in ('transfer', 'closing') then
    raise exception 'Annulez le transfert lui-même ; un écart de clôture validé ne s''annule pas.' using errcode = '22023';
  end if;
  v_closed := app.last_closing_date(v_m.account_id);
  if v_closed is not null and v_m.moved_at::date <= v_closed then
    raise exception 'Période clôturée : enregistrez plutôt une opération de correction.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.finance_movements set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = btrim(p_reason)
  where id = p_movement;
  if v_m.entry_id is not null then perform app.refresh_entry(v_m.entry_id); end if;
  if v_m.obligation_id is not null then perform app.refresh_obligation(v_m.obligation_id); end if;
  if v_m.loan_id is not null then perform app.refresh_loan(v_m.loan_id); end if;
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
  perform app.assert_permission(auth.uid(), v_e.company_id, 'finance.update');
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Motif obligatoire.' using errcode = '22023';
  end if;
  if exists (select 1 from public.finance_movements where entry_id = p_entry and status = 'active') then
    raise exception 'Des paiements existent : annulez-les d''abord.' using errcode = '22023';
  end if;
  if exists (select 1 from public.finance_transfers where fee_entry_id = p_entry and status = 'validated') then
    raise exception 'Frais d''un transfert : annulez le transfert.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.finance_entries set status = 'cancelled', cancel_reason = btrim(p_reason) where id = p_entry;
end;
$$;

create or replace function public.cancel_finance_transfer(p_transfer uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_t public.finance_transfers;
  v_m record;
begin
  select * into v_t from public.finance_transfers where id = p_transfer for update;
  if v_t.id is null or v_t.status <> 'validated' then
    raise exception 'Transfert introuvable ou déjà annulé.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_t.company_id, 'finance.update');
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Motif obligatoire.' using errcode = '22023';
  end if;
  for v_m in select * from public.finance_movements where (transfer_id = p_transfer or entry_id = v_t.fee_entry_id) and status = 'active' loop
    if app.last_closing_date(v_m.account_id) >= v_m.moved_at::date then
      raise exception 'Un des comptes est clôturé pour cette date.' using errcode = '22023';
    end if;
  end loop;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.finance_movements set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = btrim(p_reason)
  where (transfer_id = p_transfer or (v_t.fee_entry_id is not null and entry_id = v_t.fee_entry_id)) and status = 'active';
  if v_t.fee_entry_id is not null then
    perform app.refresh_entry(v_t.fee_entry_id);
    update public.finance_entries set status = 'cancelled', cancel_reason = btrim(p_reason) where id = v_t.fee_entry_id;
  end if;
  update public.finance_transfers set status = 'cancelled', cancel_reason = btrim(p_reason) where id = p_transfer;
end;
$$;

create or replace function public.cancel_finance_obligation(p_obligation uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_o public.finance_obligations;
begin
  select * into v_o from public.finance_obligations where id = p_obligation for update;
  if v_o.id is null or v_o.status <> 'active' then
    raise exception 'Dette ou créance introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_o.company_id, case v_o.direction when 'payable' then 'finance.debts' else 'finance.receivables' end);
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Motif obligatoire.' using errcode = '22023';
  end if;
  if exists (select 1 from public.finance_movements where obligation_id = p_obligation and status = 'active') then
    raise exception 'Des mouvements d''argent existent : annulez-les d''abord.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.finance_obligations set status = 'cancelled', cancel_reason = btrim(p_reason) where id = p_obligation;
end;
$$;

-- ---------------------------------------------------------------------
-- 21. Emprunts (en ligne) : réception de l'argent et échéancier
-- ---------------------------------------------------------------------
create or replace function public.create_loan(p_company uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := gen_random_uuid();
  v_number text;
  v_principal numeric := (p_data ->> 'principal')::numeric;
  v_currency public.currency_code := (p_data ->> 'currency')::public.currency_code;
  v_account uuid := nullif(p_data ->> 'account_id', '')::uuid;
  v_received date := coalesce(nullif(p_data ->> 'received_at', '')::date, current_date);
  v_rate numeric := coalesce(nullif(p_data ->> 'interest_rate', '')::numeric, 0);
  v_months int := nullif(p_data ->> 'duration_months', '')::int;
  v_first date := nullif(p_data ->> 'first_due', '')::date;
  v_remaining numeric;
  v_part numeric;
  v_cap numeric;
  i int;
  x jsonb;
begin
  perform app.assert_permission(auth.uid(), p_company, 'finance.debts');
  perform app.assert_money(v_principal, 'Montant reçu');
  v_number := app.next_number(p_company, 'loan', 'EMP-');
  insert into public.loans (id, company_id, number, source_kind, lender, principal, currency, received_at, account_id, interest_rate,
    duration_months, guarantees, documents, notes, created_by)
  values (v_id, p_company, v_number, p_data ->> 'source_kind', btrim(p_data ->> 'lender'), v_principal, v_currency, v_received, v_account,
    nullif(p_data ->> 'interest_rate', '')::numeric, v_months, nullif(btrim(p_data ->> 'guarantees'), ''),
    nullif(btrim(p_data ->> 'documents'), ''), nullif(btrim(p_data ->> 'notes'), ''), auth.uid());
  if v_account is not null then
    perform app.assert_account(p_company, v_account, v_currency);
    perform app.insert_finance_movement(p_company, gen_random_uuid(), v_account, 'in', v_principal, v_received::timestamptz, 'loan', v_id,
      v_principal, null, null, v_number, case when p_data ->> 'source_kind' = 'equity' then 'Apport en fonds propres' else 'Emprunt reçu' end);
  end if;
  -- Échéancier : fourni ligne par ligne, ou calculé à capital constant.
  if jsonb_typeof(p_data -> 'schedule') = 'array' then
    for x in select * from jsonb_array_elements(p_data -> 'schedule') loop
      insert into public.finance_installments (company_id, loan_id, due_date, principal, interest)
      values (p_company, v_id, (x ->> 'due_date')::date, coalesce((x ->> 'principal')::numeric, 0), coalesce((x ->> 'interest')::numeric, 0));
    end loop;
  elsif v_months is not null and v_first is not null and p_data ->> 'source_kind' <> 'equity' then
    v_remaining := v_principal;
    v_part := round(v_principal / v_months, 2);
    for i in 0 .. v_months - 1 loop
      v_cap := case when i = v_months - 1 then v_remaining else v_part end;
      insert into public.finance_installments (company_id, loan_id, due_date, principal, interest)
      values (p_company, v_id, (v_first + make_interval(months => i))::date, v_cap, round(v_remaining * v_rate / 100 / 12, 2));
      v_remaining := v_remaining - v_cap;
    end loop;
  end if;
  return v_id;
end;
$$;

create or replace function public.cancel_loan(p_loan uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_l public.loans;
begin
  select * into v_l from public.loans where id = p_loan for update;
  if v_l.id is null or v_l.status <> 'active' then
    raise exception 'Emprunt introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_l.company_id, 'finance.debts');
  if exists (select 1 from public.finance_movements where loan_id = p_loan and direction = 'out' and status = 'active') then
    raise exception 'Des remboursements existent : annulez-les d''abord.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.finance_movements set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = btrim(p_reason)
  where loan_id = p_loan and status = 'active';
  update public.loans set status = 'cancelled', cancel_reason = btrim(p_reason) where id = p_loan;
end;
$$;

-- ---------------------------------------------------------------------
-- 22. Validation d'une clôture ; rapprochement bancaire
-- ---------------------------------------------------------------------
create or replace function public.validate_cash_closing(p_closing uuid, p_approve boolean, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_c public.cash_closings;
  v_t record;
  v_theoretical numeric;
  v_gap numeric;
begin
  select * into v_c from public.cash_closings where id = p_closing for update;
  if v_c.id is null then
    raise exception 'Clôture introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_c.company_id, 'finance.validate');
  if v_c.status <> 'submitted' then
    raise exception 'Clôture déjà traitée.' using errcode = '22023';
  end if;
  if not p_approve then
    if coalesce(btrim(p_notes), '') = '' then
      raise exception 'Motif du rejet obligatoire.' using errcode = '22023';
    end if;
    update public.cash_closings set status = 'rejected', validated_by = auth.uid(), validated_at = now(), review_notes = btrim(p_notes)
    where id = p_closing;
    return jsonb_build_object('status', 'rejected');
  end if;
  -- Des opérations ont pu arriver (synchronisation) depuis la saisie : on recalcule avant de figer.
  select * into v_t from app.closing_totals(v_c.account_id, v_c.period_start, v_c.closing_date);
  v_theoretical := v_t.opening + v_t.total_in - v_t.total_out;
  v_gap := v_c.declared - v_theoretical;
  if v_gap <> 0 and coalesce(v_c.justification, btrim(p_notes), '') = '' then
    raise exception 'Écart de % : justification obligatoire.', v_gap using errcode = '22023';
  end if;
  update public.cash_closings set opening_balance = v_t.opening, total_in = v_t.total_in, total_out = v_t.total_out,
    theoretical = v_theoretical, justification = coalesce(justification, nullif(btrim(p_notes), ''))
  where id = p_closing;
  -- L'écart justifié est régularisé par un mouvement tracé : le solde suit l'argent réellement compté.
  if v_gap <> 0 then
    perform app.insert_finance_movement(v_c.company_id, gen_random_uuid(), v_c.account_id, case when v_gap > 0 then 'in' else 'out' end,
      abs(v_gap), (v_c.closing_date::timestamp + interval '23 hours 59 minutes') at time zone 'UTC', 'closing', v_c.id, abs(v_gap),
      null, null, v_c.number, 'Écart de caisse constaté à la clôture');
  end if;
  update public.cash_closings set status = 'validated', validated_by = auth.uid(), validated_at = now(), review_notes = nullif(btrim(p_notes), '')
  where id = p_closing;
  return jsonb_build_object('status', 'validated', 'theoretical', v_theoretical::text, 'gap', v_gap::text);
end;
$$;

create or replace function public.save_bank_reconciliation(p_account uuid, p_date date, p_statement_balance numeric, p_notes text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_a public.cash_accounts;
  v_book numeric;
begin
  select * into v_a from public.cash_accounts where id = p_account;
  if v_a.id is null then
    raise exception 'Compte introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_a.company_id, app.account_permission(v_a.kind));
  v_book := app.account_balance(p_account, (p_date::timestamp + interval '1 day' - interval '1 microsecond') at time zone 'UTC');
  if p_statement_balance <> v_book and coalesce(btrim(p_notes), '') = '' then
    raise exception 'Écart de % avec le relevé : expliquez-le (frais non saisis, opération en cours…).', p_statement_balance - v_book
      using errcode = '22023';
  end if;
  insert into public.bank_reconciliations (company_id, account_id, statement_date, statement_balance, book_balance, notes, created_by)
  values (v_a.company_id, p_account, p_date, p_statement_balance, v_book, nullif(btrim(p_notes), ''), auth.uid());
  return jsonb_build_object('book_balance', v_book::text, 'gap', (p_statement_balance - v_book)::text);
end;
$$;

-- ---------------------------------------------------------------------
-- 23. Lecture : comptes avec soldes, journal d'un compte
-- ---------------------------------------------------------------------
create or replace function app.can_see_balance(p_company uuid, p_account uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_finance_access(p_company)
      or exists (select 1 from public.cash_accounts where id = p_account and manager_id = auth.uid());
$$;

create or replace function public.finance_accounts(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_member(p_company) then
    raise exception 'Accès refusé.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'code', a.code, 'kind', a.kind, 'currency', a.currency,
      'status', a.status, 'manager_id', a.manager_id, 'location', a.location, 'opening_balance', a.opening_balance::text,
      'opening_date', a.opening_date, 'bank_name', a.bank_name, 'holder_name', a.holder_name, 'account_ref', a.account_ref,
      'operator', a.operator, 'low_balance', a.low_balance::text, 'notes', a.notes,
      'balance', case when app.can_see_balance(p_company, a.id) then app.account_balance(a.id)::text end,
      'last_closing', app.last_closing_date(a.id),
      'conflicts', (select count(*) from public.finance_movements m where m.account_id = a.id and m.status = 'active' and m.conflict))
    order by a.kind, a.name) from public.cash_accounts a where a.company_id = p_company), '[]'::jsonb);
end;
$$;

create or replace function public.account_journal(p_account uuid, p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_a public.cash_accounts;
  v_from date;
  v_opening numeric;
begin
  select * into v_a from public.cash_accounts where id = p_account;
  if v_a.id is null or not app.can_see_balance(v_a.company_id, p_account) then
    raise exception 'Compte introuvable ou accès refusé.' using errcode = '42501';
  end if;
  v_from := coalesce(p_from, v_a.opening_date);
  v_opening := app.account_balance(p_account, (v_from::timestamp - interval '1 microsecond') at time zone 'UTC');
  return jsonb_build_object('account', v_a.name, 'currency', v_a.currency, 'from', v_from, 'to', coalesce(p_to, current_date),
    'opening', v_opening::text, 'closing', (v_opening + coalesce((select sum(case when direction = 'in' then amount else -amount end)
        from app.account_ledger(v_a.company_id) l where l.account_id = p_account
          and (l.moved_at at time zone 'UTC')::date between v_from and coalesce(p_to, current_date)), 0))::text,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'moved_at', x.moved_at, 'direction', x.direction, 'amount', x.amount::text,
        'nature', x.nature, 'number', x.number, 'label', x.label, 'conflict', x.conflict, 'balance', x.running::text) order by x.moved_at, x.created_at)
      from (select l.*, v_opening + sum(case when l.direction = 'in' then l.amount else -l.amount end)
              over (order by l.moved_at, l.created_at rows unbounded preceding) as running
            from app.account_ledger(v_a.company_id) l where l.account_id = p_account
              and (l.moved_at at time zone 'UTC')::date between v_from and coalesce(p_to, current_date)) x), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------
-- 24. Compte de résultat (par devise, jamais de mélange FC/USD sans taux)
-- ---------------------------------------------------------------------
create or replace function public.income_statement(p_company uuid, p_from date default null, p_to date default null, p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from date := coalesce(p_from, '1900-01-01');
  v_to date := coalesce(p_to, current_date);
  v_depot uuid := nullif(p_filters ->> 'depot_id', '')::uuid;
  v_rows jsonb;
  v_rate record;
begin
  if not (app.has_permission(p_company, 'finance.read') or app.has_permission(p_company, 'reports.financial')) then
    raise exception 'Permission « finance.read » requise.' using errcode = '42501';
  end if;
  with s as (
    select sa.id, sa.currency, app.sale_margin_data(sa.id) as m
    from public.sales sa where sa.company_id = p_company and sa.status = 'validated' and sa.sold_at::date between v_from and v_to
      and (v_depot is null or sa.depot_id = v_depot)
  ), sc as (
    select s.currency, (s.m ->> 'kind') as kind, (s.m ->> 'revenue')::numeric as revenue, (s.m ->> 'cocoa_cost')::numeric as cocoa,
      (s.m ->> 'direct_costs')::numeric as direct, nullif(s.m -> 'cost' ->> 'cost_per_kg', '')::numeric as cpk, s.m -> 'cost' -> 'breakdown' as b
    from s
  ), parts as (
    select currency, kind, revenue, cocoa is null as unknown,
      case when cocoa is null then 0 when b is null or jsonb_typeof(b) <> 'object' or coalesce(cpk, 0) = 0 then cocoa
           else round(cocoa * (b ->> 'acquisition')::numeric / cpk, 2) end as acq,
      case when cocoa is null or b is null or jsonb_typeof(b) <> 'object' or coalesce(cpk, 0) = 0 then 0 else round(cocoa * (b ->> 'drying')::numeric / cpk, 2) end as dry,
      case when cocoa is null or b is null or jsonb_typeof(b) <> 'object' or coalesce(cpk, 0) = 0 then 0 else round(cocoa * (b ->> 'transport')::numeric / cpk, 2) end as tr,
      case when cocoa is null or b is null or jsonb_typeof(b) <> 'object' or coalesce(cpk, 0) = 0 then 0 else round(cocoa * (b ->> 'other')::numeric / cpk, 2) end as oth,
      coalesce(direct, 0) as direct
    from sc
  ), charges as (
    -- Charges de la période (engagées, payées ou non) ; celles liées à un lot, un achat ou un transport
    -- sont déjà dans le coût du cacao : elles ne sont pas comptées une seconde fois.
    select e.currency, c.pl_line, sum(e.amount) as amount
    from public.finance_entries e join public.finance_categories c on c.id = e.category_id
    where e.company_id = p_company and e.kind = 'expense' and e.status = 'validated' and e.entry_date between v_from and v_to
      and (v_depot is null or e.depot_id = v_depot)
      and coalesce(e.origin_type, 'other') not in ('lot', 'purchase', 'transport')
      and c.pl_line in ('logistics', 'drying_storage', 'operating', 'financial')
    group by e.currency, c.pl_line
  ), interests as (
    select l.currency, sum(coalesce(m.interest_part, 0) + coalesce(m.fees_part, 0)) as amount
    from public.finance_movements m join public.loans l on l.id = m.loan_id
    where m.company_id = p_company and m.status = 'active' and m.direction = 'out' and m.moved_at::date between v_from and v_to
    group by l.currency
  ), cur as (
    select currency from parts union select currency from charges union select currency from interests
  ), lines as (
    select cur.currency,
      coalesce((select sum(revenue) from parts p where p.currency = cur.currency and not p.unknown), 0) as revenue,
      coalesce((select sum(revenue) from parts p where p.currency = cur.currency and p.unknown), 0) as revenue_unknown,
      (select count(*) from parts p where p.currency = cur.currency and p.unknown) as unknown_count,
      coalesce((select sum(acq) from parts p where p.currency = cur.currency), 0) as acq,
      coalesce((select sum(dry) from parts p where p.currency = cur.currency), 0) as dry,
      coalesce((select sum(tr + direct) from parts p where p.currency = cur.currency and not p.unknown), 0) as tr,
      coalesce((select sum(oth) from parts p where p.currency = cur.currency), 0)
        + coalesce((select sum(amount) from charges ch where ch.currency = cur.currency and ch.pl_line in ('logistics', 'drying_storage')), 0) as other,
      coalesce((select sum(amount) from charges ch where ch.currency = cur.currency and ch.pl_line = 'operating'), 0) as operating,
      coalesce((select sum(amount) from charges ch where ch.currency = cur.currency and ch.pl_line = 'financial'), 0)
        + coalesce((select sum(amount) from interests i where i.currency = cur.currency), 0) as financial,
      -- Réalisé : seulement les ventes livrées dont les coûts sont définitifs.
      coalesce((select sum(revenue) from parts p where p.currency = cur.currency and p.kind = 'actual'), 0) as r_revenue,
      coalesce((select sum(acq + dry + tr + oth + direct) from parts p where p.currency = cur.currency and p.kind = 'actual'), 0) as r_cost,
      -- Prévisionnel : commandes confirmées non livrées, au prix négocié, moins le coût moyen actuel.
      coalesce((select sum(app.order_remaining_kg(o.id) * (o.negotiated_price - c.cost))
        from public.sales_orders o
        cross join lateral (select nullif(app.average_cost_per_kg(p_company, o.state, o.currency, current_date) ->> 'cost_per_kg', '')::numeric as cost) c
        where o.company_id = p_company and o.currency = cur.currency and o.status in ('confirmed', 'partially_prepared', 'ready', 'partially_delivered')
          and o.negotiated_price is not null and c.cost is not null), 0) as forecast_extra
    from cur
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'currency', currency,
      'revenue', revenue::text, 'cocoa_acquisition', acq::text, 'drying', dry::text, 'transport', tr::text, 'other_attributable', other::text,
      'cost_of_sales', (acq + dry + tr + other)::text, 'gross_margin', (revenue - acq - dry - tr - other)::text,
      'operating', operating::text, 'operating_result', (revenue - acq - dry - tr - other - operating)::text,
      'financial', financial::text, 'net_result', (revenue - acq - dry - tr - other - operating - financial)::text,
      'realized_net', (r_revenue - r_cost - operating - financial)::text, 'realized_revenue', r_revenue::text,
      'forecast_net', (revenue - acq - dry - tr - other - operating - financial + forecast_extra)::text, 'forecast_orders_margin', forecast_extra::text,
      'unknown_cost_sales', unknown_count, 'unknown_cost_revenue', revenue_unknown::text) order by currency), '[]'::jsonb)
  into v_rows from lines;
  select * into v_rate from app.usd_rate_on(p_company, v_to);
  return jsonb_build_object('from', v_from, 'to', v_to, 'by_currency', v_rows,
    'rate', case when v_rate.rate is not null then jsonb_build_object('usd_cdf', v_rate.rate::text, 'date', v_rate.rate_date) end,
    'notes', jsonb_build_array(
      'Résultat provisoire : toutes les ventes validées de la période, avec leurs coûts connus (estimés ou définitifs).',
      'Résultat réalisé : seulement les ventes livrées dont les coûts sont définitifs.',
      'Résultat prévisionnel : provisoire + marge attendue des commandes confirmées non livrées.',
      'Les ventes dont le coût du cacao est inconnu ne sont pas comptées : leur montant est indiqué à part.',
      'Les dépenses liées à un lot, un achat ou un transport sont déjà dans le coût du cacao : elles ne sont pas comptées deux fois.'));
end;
$$;

-- ---------------------------------------------------------------------
-- 25. Tableau de bord, alertes, rapports
-- ---------------------------------------------------------------------
create or replace function public.finance_alerts(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.finance_settings;
  v_due int;
  v_adv int;
  v jsonb := '[]'::jsonb;
begin
  if not app.has_finance_access(p_company) then
    raise exception 'Permission « finance.read » requise.' using errcode = '42501';
  end if;
  select * into v_s from public.finance_settings where company_id = p_company;
  v_due := coalesce(v_s.due_soon_days, 7);
  v_adv := coalesce(v_s.advance_age_days, 30);
  select v || coalesce(jsonb_agg(x), '[]'::jsonb) into v from (
    select jsonb_build_object('kind', case when b < 0 then 'negative_balance' else 'low_balance' end, 'level', case when b < 0 then 'error' else 'warning' end,
      'text', case when b < 0 then 'Solde négatif sur « ' || name || ' » (' || b || ' ' || currency || ') : opérations en conflit à vérifier.'
                   else 'Solde faible sur « ' || name || ' » : ' || b || ' ' || currency || '.' end, 'ref', id) as x
    from (select a.id, a.name, a.currency, a.low_balance, app.account_balance(a.id) as b from public.cash_accounts a
          where a.company_id = p_company and a.status = 'active') t
    where b < 0 or (low_balance is not null and b < low_balance)
    union all
    select jsonb_build_object('kind', 'large_expense', 'level', 'info', 'text', 'Dépense importante ' || e.number || ' : ' || e.amount || ' ' || e.currency || '.', 'ref', e.id)
    from public.finance_entries e
    where e.company_id = p_company and e.kind = 'expense' and e.status = 'validated' and e.entry_date >= current_date - 7
      and e.amount >= coalesce(case e.currency when 'USD' then v_s.large_expense_usd else v_s.large_expense_cdf end, 'infinity'::numeric)
    union all
    select jsonb_build_object('kind', case when due < current_date then 'debt_overdue' else 'debt_due' end,
      'level', case when due < current_date then 'error' else 'warning' end,
      'text', label || case when due < current_date then ' en retard depuis le ' else ' à payer avant le ' end || to_char(due, 'DD/MM/YYYY') || ' : ' || bal || ' ' || cur || '.', 'ref', id)
    from (
      select o.id, 'Dette ' || o.number || ' (' || o.counterparty || ')' as label, o.due_date as due, o.balance as bal, o.currency::text as cur
      from public.finance_obligations o where o.company_id = p_company and o.direction = 'payable' and o.status = 'active' and o.balance > 0 and o.due_date is not null
      union all
      select e.id, 'Dépense ' || e.number, e.due_date, e.balance, e.currency::text from public.finance_entries e
      where e.company_id = p_company and e.kind = 'expense' and e.status = 'validated' and e.balance > 0 and e.due_date is not null
      union all
      select l.id, 'Échéance de l''emprunt ' || l.number, i.due_date, i.principal + i.interest, l.currency::text
      from public.finance_installments i join public.loans l on l.id = i.loan_id
      where i.company_id = p_company and l.status = 'active' and l.balance > 0
        and (select coalesce(sum(i2.principal), 0) from public.finance_installments i2 where i2.loan_id = l.id and i2.due_date <= i.due_date) > l.principal_repaid
    ) d where due <= current_date + v_due
    union all
    select jsonb_build_object('kind', 'receivable_overdue', 'level', 'warning', 'text', 'Créance client en retard : ' || c.name || ', ' || r.balance || ' ' || r.currency || '.', 'ref', r.sale_id)
    from public.customer_receivables r join public.customers c on c.id = r.customer_id
    where r.company_id = p_company and r.balance > 0 and r.due_date < current_date
    union all
    select jsonb_build_object('kind', 'payment_expected', 'level', 'info', 'text', 'Paiement attendu de ' || c.name || ' avant le ' || to_char(r.due_date, 'DD/MM/YYYY') || ' : ' || r.balance || ' ' || r.currency || '.', 'ref', r.sale_id)
    from public.customer_receivables r join public.customers c on c.id = r.customer_id
    where r.company_id = p_company and r.balance > 0 and r.due_date between current_date and current_date + v_due
    union all
    select jsonb_build_object('kind', 'receivable_overdue', 'level', 'warning', 'text', 'Créance ' || o.number || ' (' || o.counterparty || ') en retard : ' || o.balance || ' ' || o.currency || '.', 'ref', o.id)
    from public.finance_obligations o where o.company_id = p_company and o.direction = 'receivable' and o.status = 'active' and o.balance > 0 and o.due_date < current_date
    union all
    select jsonb_build_object('kind', 'advance_open', 'level', 'warning', 'text', 'Avance ' || a.number || ' (' || s.name || ') non régularisée depuis ' || (current_date - a.advance_date) || ' jours : ' || a.remaining_amount || ' ' || a.currency || '.', 'ref', a.id)
    from public.supplier_advances a join public.suppliers s on s.id = a.supplier_id
    where a.company_id = p_company and a.status = 'active' and a.remaining_amount > 0 and a.advance_date < current_date - v_adv
    union all
    select jsonb_build_object('kind', 'closing_gap', 'level', 'warning', 'text', 'Écart de ' || cl.gap || ' ' || a.currency || ' à la clôture ' || cl.number || ' (' || a.name || ').', 'ref', cl.id)
    from public.cash_closings cl join public.cash_accounts a on a.id = cl.account_id
    where cl.company_id = p_company and cl.gap <> 0 and (cl.status = 'submitted' or cl.validated_at > now() - interval '30 days')
    union all
    select jsonb_build_object('kind', 'pending_validation', 'level', 'info', 'text', x.n || ' ' || x.label || ' en attente de validation.', 'ref', null)
    from (select count(*) as n, 'dépense(s)' as label from public.finance_entries where company_id = p_company and status = 'pending'
          union all select count(*), 'clôture(s) de caisse' from public.cash_closings where company_id = p_company and status = 'submitted') x
    where x.n > 0
    union all
    select jsonb_build_object('kind', 'budget_exceeded', 'level', 'warning', 'text', 'Budget presque épuisé : reste ' || b.remaining_amount || ' ' || b.currency || ' sur ' || b.amount || '.', 'ref', b.id)
    from public.buyer_budgets b where b.company_id = p_company and b.status = 'active' and b.remaining_amount <= b.amount * 0.1
    union all
    -- Opérations arrivées après la clôture de leur journée (souvent synchronisées tard) : à revoir.
    select jsonb_build_object('kind', 'after_closing', 'level', 'warning', 'text', 'Opération ' || coalesce(l.number, '') || ' du ' || to_char(l.moved_at, 'DD/MM/YYYY') || ' enregistrée après la clôture de « ' || a.name || ' ».', 'ref', l.id)
    from app.account_ledger(p_company) l join public.cash_accounts a on a.id = l.account_id
    join public.cash_closings cl on cl.account_id = l.account_id and cl.status = 'validated'
      and l.moved_at::date between cl.period_start and cl.closing_date and l.created_at > cl.validated_at
    where l.nature not like 'closing%'
  ) q;
  return v;
end;
$$;

create or replace function public.finance_dashboard(p_company uuid, p_from date default null, p_to date default null, p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from date := coalesce(p_from, date_trunc('month', current_date)::date);
  v_to date := coalesce(p_to, current_date);
  v_account uuid := nullif(p_filters ->> 'account_id', '')::uuid;
  v_currency text := nullif(p_filters ->> 'currency', '');
  v_kind text := nullif(p_filters ->> 'kind', '');
  v_resp uuid := nullif(p_filters ->> 'responsible_id', '')::uuid;
  v_depot uuid := nullif(p_filters ->> 'depot_id', '')::uuid;
begin
  if not app.has_finance_access(p_company) then
    raise exception 'Permission « finance.read » requise.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'from', v_from, 'to', v_to,
    'balances', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'currency', currency, 'balance', b::text, 'count', n))
      from (select a.kind, a.currency, sum(app.account_balance(a.id)) as b, count(*) as n from public.cash_accounts a
            where a.company_id = p_company and a.status = 'active' and (v_account is null or a.id = v_account)
              and (v_currency is null or a.currency::text = v_currency) and (v_kind is null or a.kind::text = v_kind)
              and (v_resp is null or a.manager_id = v_resp)
            group by a.kind, a.currency) t), '[]'::jsonb),
    'flows', coalesce((select jsonb_agg(jsonb_build_object('nature', nature, 'currency', currency, 'amount', amt::text))
      from (select l.nature, l.currency, sum(l.amount) as amt from app.account_ledger(p_company) l
            join public.cash_accounts a on a.id = l.account_id
            where (l.moved_at at time zone 'UTC')::date between v_from and v_to and (v_account is null or l.account_id = v_account)
              and (v_currency is null or l.currency::text = v_currency) and (v_kind is null or a.kind::text = v_kind)
            group by l.nature, l.currency) t), '[]'::jsonb),
    -- Sorties payées en espèces sans caisse indiquée : elles ne figurent dans aucun solde.
    'unassigned_out', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'amount', amt::text)) from (
        select currency, sum(amount) amt from (
          select pp.currency, pp.amount from public.purchase_payments pp where pp.company_id = p_company and pp.status = 'active' and pp.account_id is null
            and pp.paid_at::date between v_from and v_to
          union all select a.currency, a.amount from public.supplier_advances a where a.company_id = p_company and a.status = 'active' and a.account_id is null
            and a.advance_date between v_from and v_to) u group by currency) t), '[]'::jsonb),
    'receivables', coalesce((select jsonb_agg(jsonb_build_object('type', type, 'currency', currency, 'amount', amt::text)) from (
        select 'customers' as type, currency, sum(balance) as amt from public.customer_receivables where company_id = p_company and balance > 0 group by currency
        union all select 'advances', currency, sum(remaining_amount) from public.supplier_advances where company_id = p_company and status = 'active' and remaining_amount > 0 group by currency
        union all select 'other', currency, sum(balance) from public.finance_obligations where company_id = p_company and direction = 'receivable' and status = 'active' and balance > 0 group by currency
      ) t), '[]'::jsonb),
    'debts', coalesce((select jsonb_agg(jsonb_build_object('type', type, 'currency', currency, 'amount', amt::text, 'count', n)) from (
        select 'purchases' as type, currency, sum(balance) as amt, count(*) as n from public.purchases where company_id = p_company and status = 'validated' and balance > 0
          and (v_depot is null or depot_id = v_depot) group by currency
        union all select 'expenses', currency, sum(balance), count(*) from public.finance_entries where company_id = p_company and kind = 'expense' and status = 'validated' and balance > 0
          and (v_depot is null or depot_id = v_depot) group by currency
        union all select 'other', currency, sum(balance), count(*) from public.finance_obligations where company_id = p_company and direction = 'payable' and status = 'active' and balance > 0 group by currency
        union all select 'loans', currency, sum(balance), count(*) from public.loans where company_id = p_company and status = 'active' and source_kind <> 'equity' and balance > 0 group by currency
      ) t), '[]'::jsonb),
    'pending_entries', (select count(*) from public.finance_entries where company_id = p_company and status = 'pending'),
    'stock_value', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'amount', c::text))
      from (select currency, sum(cost) c from app.stock_cost_layers(p_company) group by currency) t), '[]'::jsonb),
    'result', (public.income_statement(p_company, v_from, v_to, jsonb_build_object('depot_id', v_depot)) -> 'by_currency'),
    -- Évolution : trésorerie de fin de journée sur la période (par devise).
    'evolution', coalesce((select jsonb_agg(jsonb_build_object('date', d, 'currency', cur, 'balance', bal::text) order by d, cur) from (
        select g.d::date as d, a.currency as cur,
          sum(a.opening_balance + coalesce((select sum(case when l.direction = 'in' then l.amount else -l.amount end) from app.account_ledger(p_company) l
            where l.account_id = a.id and (l.moved_at at time zone 'UTC')::date <= g.d::date), 0)) as bal
        from generate_series(greatest(v_from, v_to - 60), v_to, interval '1 day') g(d)
        cross join public.cash_accounts a
        where a.company_id = p_company and a.status = 'active' and (v_account is null or a.id = v_account)
          and (v_currency is null or a.currency::text = v_currency) and (v_kind is null or a.kind::text = v_kind)
        group by g.d, a.currency) t), '[]'::jsonb),
    'alerts', public.finance_alerts(p_company),
    'explanations', jsonb_build_object(
      'treasury', 'Trésorerie : argent réellement disponible dans les caisses, banques et Mobile Money.',
      'revenue', 'Chiffre d''affaires : montant des ventes, payées ou non. Ce n''est pas un bénéfice.',
      'profit', 'Bénéfice : ventes − coût du cacao vendu − charges. Il peut être positif avec une caisse vide (ventes à crédit, stock).',
      'receivables', 'Créances : argent que l''on vous doit (clients, avances, prêts accordés), pas encore en caisse.',
      'debts', 'Dettes : argent que vous devez (fournisseurs, dépenses non payées, emprunts).',
      'stock', 'Valeur du stock : ce que le cacao en stock a coûté ; il devient argent une fois vendu et payé.'));
end;
$$;

create or replace function public.finance_report(p_company uuid, p_kind text, p_from date default null, p_to date default null,
  p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from date := coalesce(p_from, '1900-01-01');
  v_to date := coalesce(p_to, current_date);
  v_account uuid := nullif(p_filters ->> 'account_id', '')::uuid;
  v_currency text := nullif(p_filters ->> 'currency', '');
  v_cols jsonb;
  v_rows jsonb;
  v_title text;
begin
  if not (app.has_permission(p_company, 'finance.read') or app.has_permission(p_company, 'reports.financial')) then
    raise exception 'Permission « finance.read » requise.' using errcode = '42501';
  end if;
  if p_kind in ('cash_journal', 'bank_journal', 'mobile_journal', 'treasury') then
    v_title := case p_kind when 'cash_journal' then 'Journal de caisse' when 'bank_journal' then 'Journal bancaire'
                           when 'mobile_journal' then 'Journal Mobile Money' else 'Rapport de trésorerie' end;
    v_cols := '["Date","Compte","Pièce","Libellé","Entrée","Sortie","Devise","Nature"]';
    select coalesce(jsonb_agg(jsonb_build_array(to_char(l.moved_at, 'YYYY-MM-DD'), a.name, coalesce(l.number, ''), coalesce(l.label, ''),
        case when l.direction = 'in' then l.amount::text else '' end, case when l.direction = 'out' then l.amount::text else '' end,
        l.currency, l.nature) order by l.moved_at, l.created_at), '[]'::jsonb) into v_rows
    from app.account_ledger(p_company) l join public.cash_accounts a on a.id = l.account_id
    where (l.moved_at at time zone 'UTC')::date between v_from and v_to and (v_account is null or a.id = v_account)
      and (v_currency is null or l.currency::text = v_currency)
      and (p_kind = 'treasury' or a.kind::text = case p_kind when 'cash_journal' then 'caisse' when 'bank_journal' then 'banque' else 'mobile_money' end);
  elsif p_kind in ('receipts', 'expenses') then
    v_title := case p_kind when 'receipts' then 'Rapport des recettes' else 'Rapport des dépenses' end;
    v_cols := '["Date","Numéro","Catégorie","Tiers","Montant","Payé","Reste","Devise","Statut"]';
    select coalesce(jsonb_agg(jsonb_build_array(e.entry_date::text, e.number, c.label, coalesce(e.counterparty, ''), e.amount::text, e.paid_amount::text,
        e.balance::text, e.currency, e.status) order by e.entry_date, e.number), '[]'::jsonb) into v_rows
    from public.finance_entries e join public.finance_categories c on c.id = e.category_id
    where e.company_id = p_company and e.kind = case p_kind when 'receipts' then 'income' else 'expense' end
      and e.entry_date between v_from and v_to and (v_currency is null or e.currency::text = v_currency);
    -- Les recettes de ventes et les paiements fournisseurs viennent de leurs modules (lus, jamais recopiés).
    if p_kind = 'receipts' then
      select v_rows || coalesce(jsonb_agg(jsonb_build_array(sp.paid_at::date::text, sp.receipt_number, 'Paiement des ventes', c.name, sp.amount::text,
          sp.amount::text, '0', sp.currency, 'encaissé') order by sp.paid_at), '[]'::jsonb) into v_rows
      from public.sale_payments sp join public.sales s on s.id = sp.sale_id join public.customers c on c.id = s.customer_id
      where sp.company_id = p_company and sp.status = 'active' and sp.paid_at::date between v_from and v_to and (v_currency is null or sp.currency::text = v_currency);
    else
      select v_rows || coalesce(jsonb_agg(jsonb_build_array(pp.paid_at::date::text, p.number, 'Paiement des fournisseurs', s.name, pp.amount::text,
          pp.amount::text, '0', pp.currency, 'payé') order by pp.paid_at), '[]'::jsonb) into v_rows
      from public.purchase_payments pp join public.purchases p on p.id = pp.purchase_id join public.suppliers s on s.id = p.supplier_id
      where pp.company_id = p_company and pp.status = 'active' and pp.paid_at::date between v_from and v_to and (v_currency is null or pp.currency::text = v_currency);
    end if;
  elsif p_kind = 'supplier_payments' then
    v_title := 'Paiements fournisseurs';
    v_cols := '["Achat","Date","Fournisseur","Montant total","Avance déduite","Payé à la livraison","Autres paiements","Total payé","Reste","Devise"]';
    select coalesce(jsonb_agg(jsonb_build_array(p.number, p.purchased_at::date::text, s.name, p.total_amount::text, p.advance_applied::text,
        coalesce(f.first_amt, 0)::text, (p.paid_amount - coalesce(f.first_amt, 0))::text, (p.advance_applied + p.paid_amount)::text, p.balance::text, p.currency)
        order by p.purchased_at), '[]'::jsonb) into v_rows
    from public.purchases p join public.suppliers s on s.id = p.supplier_id
    left join lateral (select sum(x.amount_applied) as first_amt from public.purchase_payments x
                       where x.purchase_id = p.id and x.status = 'active' and x.paid_at::date = p.purchased_at::date) f on true
    where p.company_id = p_company and p.status = 'validated' and p.purchased_at::date between v_from and v_to
      and (v_currency is null or p.currency::text = v_currency);
  elsif p_kind = 'customer_payments' then
    v_title := 'Encaissements clients';
    v_cols := '["Date","Reçu","Client","Vente","Montant","Devise","Mode"]';
    select coalesce(jsonb_agg(jsonb_build_array(sp.paid_at::date::text, sp.receipt_number, c.name, s.number, sp.amount::text, sp.currency, sp.method)
        order by sp.paid_at), '[]'::jsonb) into v_rows
    from public.sale_payments sp join public.sales s on s.id = sp.sale_id join public.customers c on c.id = s.customer_id
    where sp.company_id = p_company and sp.status = 'active' and sp.paid_at::date between v_from and v_to and (v_currency is null or sp.currency::text = v_currency);
  elsif p_kind = 'advances' then
    v_title := 'Rapport des avances';
    v_cols := '["Date","Numéro","Fournisseur","Montant","Régularisé","Restant","Devise","Âge (jours)"]';
    select coalesce(jsonb_agg(jsonb_build_array(a.advance_date::text, a.number, s.name, a.amount::text, a.settled_amount::text, a.remaining_amount::text,
        a.currency, (current_date - a.advance_date)::text) order by a.advance_date), '[]'::jsonb) into v_rows
    from public.supplier_advances a join public.suppliers s on s.id = a.supplier_id
    where a.company_id = p_company and a.status = 'active' and a.advance_date between v_from and v_to and (v_currency is null or a.currency::text = v_currency);
  elsif p_kind in ('debts', 'receivables') then
    v_title := case p_kind when 'debts' then 'Rapport des dettes' else 'Rapport des créances' end;
    v_cols := '["Type","Numéro","Tiers","Montant initial","Réglé","Reste","Devise","Échéance"]';
    if p_kind = 'debts' then
      select coalesce(jsonb_agg(r order by r ->> 7), '[]'::jsonb) into v_rows from (
        select jsonb_build_array('Fournisseur (achat)', p.number, s.name, p.total_amount::text, (p.advance_applied + p.paid_amount)::text, p.balance::text, p.currency, '') as r
        from public.purchases p join public.suppliers s on s.id = p.supplier_id where p.company_id = p_company and p.status = 'validated' and p.balance > 0
        union all select jsonb_build_array('Dépense non payée', e.number, coalesce(e.counterparty, ''), e.amount::text, e.paid_amount::text, e.balance::text, e.currency, coalesce(e.due_date::text, ''))
        from public.finance_entries e where e.company_id = p_company and e.kind = 'expense' and e.status = 'validated' and e.balance > 0
        union all select jsonb_build_array('Dette', o.number, o.counterparty, o.initial_amount::text, o.settled_amount::text, o.balance::text, o.currency, coalesce(o.due_date::text, ''))
        from public.finance_obligations o where o.company_id = p_company and o.direction = 'payable' and o.status = 'active' and o.balance > 0
        union all select jsonb_build_array('Emprunt', l.number, l.lender, l.principal::text, l.principal_repaid::text, l.balance::text, l.currency, '')
        from public.loans l where l.company_id = p_company and l.status = 'active' and l.source_kind <> 'equity' and l.balance > 0) q
      where v_currency is null or r ->> 6 = v_currency;
    else
      select coalesce(jsonb_agg(r order by r ->> 7), '[]'::jsonb) into v_rows from (
        select jsonb_build_array('Client', s.number, c.name, r.initial_amount::text, (r.paid_amount + r.credited_amount)::text, r.balance::text, r.currency, coalesce(r.due_date::text, '')) as r
        from public.customer_receivables r join public.sales s on s.id = r.sale_id join public.customers c on c.id = r.customer_id
        where r.company_id = p_company and r.balance > 0
        union all select jsonb_build_array('Avance fournisseur', a.number, su.name, a.amount::text, a.settled_amount::text, a.remaining_amount::text, a.currency, '')
        from public.supplier_advances a join public.suppliers su on su.id = a.supplier_id where a.company_id = p_company and a.status = 'active' and a.remaining_amount > 0
        union all select jsonb_build_array(case o.kind when 'loan_granted' then 'Prêt accordé' else 'Autre créance' end, o.number, o.counterparty, o.initial_amount::text,
          o.settled_amount::text, o.balance::text, o.currency, coalesce(o.due_date::text, ''))
        from public.finance_obligations o where o.company_id = p_company and o.direction = 'receivable' and o.status = 'active' and o.balance > 0) q
      where v_currency is null or r ->> 6 = v_currency;
    end if;
  elsif p_kind = 'loans' then
    v_title := 'Rapport des emprunts';
    v_cols := '["Numéro","Source","Prêteur","Capital","Capital remboursé","Intérêts payés","Frais","Reste","Devise","Reçu le"]';
    select coalesce(jsonb_agg(jsonb_build_array(l.number, l.source_kind, l.lender, l.principal::text, l.principal_repaid::text, l.interest_paid::text,
        l.fees_paid::text, l.balance::text, l.currency, l.received_at::text) order by l.received_at), '[]'::jsonb) into v_rows
    from public.loans l where l.company_id = p_company and l.status = 'active' and (v_currency is null or l.currency::text = v_currency);
  elsif p_kind = 'transfers' then
    v_title := 'Rapport des transferts';
    v_cols := '["Date","Numéro","De","Vers","Montant","Devise","Reçu","Devise reçue","Frais","Statut"]';
    select coalesce(jsonb_agg(jsonb_build_array(t.transferred_at::date::text, t.number, af.name, at.name, t.amount::text, t.currency, t.to_amount::text,
        t.to_currency, t.fee::text, t.status) order by t.transferred_at), '[]'::jsonb) into v_rows
    from public.finance_transfers t join public.cash_accounts af on af.id = t.from_account_id join public.cash_accounts at on at.id = t.to_account_id
    where t.company_id = p_company and t.transferred_at::date between v_from and v_to;
  elsif p_kind = 'results' then
    v_title := 'Rapport des résultats';
    v_cols := '["Devise","Chiffre d''affaires","Coût du cacao","Séchage","Transport","Autres coûts","Marge brute","Charges de fonctionnement","Résultat d''exploitation","Charges financières","Résultat net estimé","Résultat réalisé"]';
    select coalesce(jsonb_agg(jsonb_build_array(x ->> 'currency', x ->> 'revenue', x ->> 'cocoa_acquisition', x ->> 'drying', x ->> 'transport',
        x ->> 'other_attributable', x ->> 'gross_margin', x ->> 'operating', x ->> 'operating_result', x ->> 'financial', x ->> 'net_result', x ->> 'realized_net')), '[]'::jsonb)
      into v_rows from jsonb_array_elements(public.income_statement(p_company, v_from, v_to, p_filters) -> 'by_currency') x;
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
    'public.save_finance_account(uuid, uuid, jsonb)',
    'public.save_finance_category(uuid, jsonb)',
    'public.save_finance_settings(uuid, jsonb)',
    'public.validate_finance_entry(uuid, boolean, text)',
    'public.cancel_finance_movement(uuid, text)',
    'public.cancel_finance_entry(uuid, text)',
    'public.cancel_finance_transfer(uuid, text)',
    'public.cancel_finance_obligation(uuid, text)',
    'public.create_loan(uuid, jsonb)',
    'public.cancel_loan(uuid, text)',
    'public.validate_cash_closing(uuid, boolean, text)',
    'public.save_bank_reconciliation(uuid, date, numeric, text)',
    'public.finance_accounts(uuid)',
    'public.account_journal(uuid, date, date)',
    'public.income_statement(uuid, date, date, jsonb)',
    'public.finance_alerts(uuid)',
    'public.finance_dashboard(uuid, date, date, jsonb)',
    'public.finance_report(uuid, text, date, date, jsonb)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
