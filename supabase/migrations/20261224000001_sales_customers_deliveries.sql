-- =====================================================================
-- CACAO PROFIT — Migration 15 (Prompt 7) : clients, prix de vente,
-- commandes, ventes, paiements clients, créances, livraisons, retours,
-- rentabilité, tableau de bord et rapports commerciaux.
--
-- Principes :
--  * Une commande n'est pas une vente, une réservation n'est pas une sortie :
--    seule une vente VALIDÉE fait sortir le cacao du stock (mouvement sale_out
--    dans le journal du Prompt 6, sous verrou du dépôt).
--  * Une vente qui dépasse le stock disponible n'est jamais validée en silence :
--    elle reste en brouillon avec le motif du blocage.
--  * Le prix appliqué est figé sur la vente ; changer un prix de référence ne
--    modifie jamais les ventes passées.
--  * Une vente à crédit n'est pas une recette : seuls les paiements reçus le
--    sont. Chaque paiement est unique (identifiant du téléphone) et ne peut
--    jamais dépasser le solde.
--  * Un retour n'est remis en stock qu'après contrôle (décision « réintégration »).
--  * Marge = chiffre d'affaires net − coût de revient ; les coûts déjà inclus
--    dans le coût des lots (séchage, transports affectés) ne sont jamais
--    rajoutés. Un coût inconnu donne une marge « inconnue », jamais fictive.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Permissions
-- ---------------------------------------------------------------------
insert into public.permissions (code, module, description, read_only, sort) values
  ('customers.manage', 'ventes', 'Créer et modifier les clients', false, 85),
  ('sales.prices',     'ventes', 'Définir les prix de vente de référence', false, 86),
  ('sales.payments',   'ventes', 'Encaisser les paiements des clients', false, 87),
  ('sales.deliveries', 'ventes', 'Gérer les livraisons et les retours', false, 88),
  ('sales.margins',    'ventes', 'Consulter les coûts de revient et les marges', true, 89)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_code)
select r.id, x.code
from public.roles r
join (values
  ('administrateur', 'customers.manage'), ('administrateur', 'sales.prices'), ('administrateur', 'sales.payments'),
  ('administrateur', 'sales.deliveries'), ('administrateur', 'sales.margins'),
  ('gestionnaire', 'sales.read'), ('gestionnaire', 'sales.create'), ('gestionnaire', 'customers.manage'),
  ('gestionnaire', 'sales.deliveries'), ('gestionnaire', 'sales.margins'),
  ('responsable_financier', 'sales.payments'), ('responsable_financier', 'sales.margins'),
  ('magasinier', 'sales.read'), ('magasinier', 'sales.deliveries')
) as x(role_code, code) on x.role_code = r.code
where r.is_system
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 2. Types
-- ---------------------------------------------------------------------
create type public.customer_kind    as enum ('particulier', 'commercant', 'exportateur', 'entreprise', 'autre');
create type public.sale_price_kind  as enum ('indicative', 'usual', 'exceptional', 'negotiated');
create type public.sale_status      as enum ('draft', 'validated', 'cancelled');
create type public.order_status     as enum ('draft', 'pending', 'confirmed', 'partially_prepared', 'ready',
                                             'partially_delivered', 'delivered', 'cancelled');
create type public.delivery_status  as enum ('preparing', 'ready', 'shipped', 'in_transit', 'partially_delivered',
                                             'delivered', 'dispute', 'cancelled');
create type public.return_reason    as enum ('quality', 'humidity', 'quantity', 'damaged', 'commercial', 'other');
create type public.return_decision  as enum ('pending', 'reintegrate', 'quarantine', 'recheck', 'loss', 'refund', 'credit_note');

-- ---------------------------------------------------------------------
-- 3. Tables
-- ---------------------------------------------------------------------
create table public.customers (
  id                uuid primary key, -- généré par le téléphone (création possible hors connexion)
  company_id        uuid not null references public.companies (id) on delete cascade,
  code              text not null,
  name              text not null check (char_length(btrim(name)) between 2 and 120),
  kind              public.customer_kind not null default 'commercant',
  phone             text check (phone is null or char_length(phone) <= 40),
  address           text check (address is null or char_length(address) <= 200),
  country           text check (country is null or char_length(country) <= 60),
  city              text check (city is null or char_length(city) <= 80),
  email             text check (email is null or (char_length(email) <= 120 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  contact_person    text check (contact_person is null or char_length(contact_person) <= 120),
  currency          public.currency_code not null default 'USD',
  payment_terms     text check (payment_terms is null or char_length(payment_terms) <= 200),
  payment_days      int not null default 0 check (payment_days between 0 and 365),
  credit_limit      numeric(18,2) check (credit_limit is null or credit_limit >= 0),
  status            public.record_status not null default 'active',
  status_reason     text,
  notes             text check (notes is null or char_length(notes) <= 1000),
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  client_created_at timestamptz,
  unique (company_id, id),
  unique (company_id, code)
);
create index customers_name_idx on public.customers (company_id, lower(name));

create table public.sale_prices (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies (id) on delete cascade,
  kind          public.sale_price_kind not null,
  price         numeric(18,4) not null check (price > 0),
  currency      public.currency_code not null,
  quality       public.cocoa_quality,
  state         public.stock_state check (state is null or state in ('wet', 'dry')),
  max_humidity  numeric(5,2) check (max_humidity is null or max_humidity between 0 and 100),
  zone_id       uuid,
  customer_id   uuid,
  min_kg        numeric(14,3) check (min_kg is null or min_kg > 0),
  valid_from    date not null default current_date,
  valid_to      date,
  notes         text check (notes is null or char_length(notes) <= 300),
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  cancelled_at  timestamptz,
  cancelled_by  uuid references auth.users (id) on delete set null,
  cancel_reason text,
  check (valid_to is null or valid_to >= valid_from),
  check (kind <> 'negotiated' or customer_id is not null),
  foreign key (company_id, zone_id) references public.zones (company_id, id),
  foreign key (company_id, customer_id) references public.customers (company_id, id)
);
create index sale_prices_company_idx on public.sale_prices (company_id, currency) where cancelled_at is null;

create table public.sales_orders (
  id                uuid primary key,
  company_id        uuid not null references public.companies (id) on delete cascade,
  number            text not null,
  customer_id       uuid not null,
  ordered_at        timestamptz not null default now(),
  depot_id          uuid,
  state             public.stock_state not null default 'dry' check (state in ('wet', 'dry')),
  quality           public.cocoa_quality,
  quantity_kg       numeric(14,3) not null check (quantity_kg > 0),
  negotiated_price  numeric(18,4) check (negotiated_price is null or negotiated_price > 0),
  currency          public.currency_code not null,
  expected_delivery date,
  payment_terms     text check (payment_terms is null or char_length(payment_terms) <= 200),
  notes             text check (notes is null or char_length(notes) <= 1000),
  status            public.order_status not null default 'draft',
  status_reason     text,
  reservation_id    uuid references public.stock_reservations (id),
  created_by        uuid references auth.users (id) on delete set null,
  confirmed_at      timestamptz,
  confirmed_by      uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  client_created_at timestamptz,
  unique (company_id, id),
  unique (company_id, number),
  foreign key (company_id, customer_id) references public.customers (company_id, id),
  foreign key (company_id, depot_id) references public.depots (company_id, id)
);
create index sales_orders_company_idx on public.sales_orders (company_id, ordered_at desc);

create table public.sales (
  id                  uuid primary key,
  company_id          uuid not null references public.companies (id) on delete cascade,
  number              text not null,
  sold_at             timestamptz not null default now(),
  customer_id         uuid not null,
  depot_id            uuid not null,
  seller_id           uuid not null,
  order_id            uuid,
  state               public.stock_state not null default 'dry' check (state in ('wet', 'dry')),
  quality             public.cocoa_quality,
  humidity_pct        numeric(5,2) check (humidity_pct is null or humidity_pct between 0 and 100),
  quantity_kg         numeric(14,3) not null check (quantity_kg > 0),
  unit_price          numeric(18,4) not null check (unit_price > 0),
  currency            public.currency_code not null,
  gross_amount        numeric(18,2) not null check (gross_amount > 0),
  discount            numeric(18,2) not null default 0 check (discount >= 0),
  extra_fees          numeric(18,2) not null default 0 check (extra_fees >= 0),
  transport_cost      numeric(18,2) not null default 0 check (transport_cost >= 0),
  net_amount          numeric(18,2) not null check (net_amount > 0),
  paid_amount         numeric(18,2) not null default 0 check (paid_amount >= 0),
  credited_amount     numeric(18,2) not null default 0 check (credited_amount >= 0),
  balance             numeric(18,2) not null check (balance >= 0),
  payment_status      text not null default 'unpaid' check (payment_status in ('unpaid', 'partial', 'paid')),
  due_date            date,
  reference_price     numeric(18,4),
  reference_kind      public.sale_price_kind,
  snapshot_cost_per_kg numeric(18,4),
  snapshot_note       text,
  status              public.sale_status not null default 'draft',
  blocked_reason      text,
  notes               text check (notes is null or char_length(notes) <= 1000),
  created_by          uuid references auth.users (id) on delete set null,
  validated_at        timestamptz,
  validated_by        uuid references auth.users (id) on delete set null,
  cancelled_at        timestamptz,
  cancelled_by        uuid references auth.users (id) on delete set null,
  cancel_reason       text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  client_created_at   timestamptz,
  unique (company_id, id),
  unique (company_id, number),
  check (discount <= gross_amount),
  check (net_amount = gross_amount - discount + extra_fees),
  check ((status = 'cancelled') = (cancelled_at is not null)),
  check ((status = 'validated') = (validated_at is not null) or status = 'cancelled'),
  foreign key (company_id, customer_id) references public.customers (company_id, id),
  foreign key (company_id, depot_id) references public.depots (company_id, id),
  foreign key (company_id, seller_id) references public.company_users (company_id, user_id),
  foreign key (company_id, order_id) references public.sales_orders (company_id, id)
);
create index sales_company_idx on public.sales (company_id, sold_at desc);
create index sales_customer_idx on public.sales (customer_id, sold_at desc);
create index sales_order_idx on public.sales (order_id) where order_id is not null;

create table public.sale_lots (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  sale_id     uuid not null,
  lot_id      uuid not null,
  quantity_kg numeric(14,3) not null check (quantity_kg > 0),
  unique (sale_id, lot_id),
  foreign key (company_id, sale_id) references public.sales (company_id, id) on delete cascade,
  foreign key (company_id, lot_id) references public.drying_lots (company_id, id)
);
create index sale_lots_lot_idx on public.sale_lots (lot_id);

create table public.sale_payments (
  id                uuid primary key,
  company_id        uuid not null references public.companies (id) on delete cascade,
  sale_id           uuid not null,
  receipt_number    text not null,
  paid_at           timestamptz not null,
  amount            numeric(18,2) not null check (amount > 0),
  currency          public.currency_code not null,
  exchange_rate     numeric(20,8) check (exchange_rate is null or exchange_rate > 0),
  rate_date         date,
  amount_applied    numeric(18,2) not null check (amount_applied > 0),
  method            public.payment_method not null,
  method_label      text check (method_label is null or char_length(method_label) <= 60),
  account_id        uuid,
  received_by       uuid not null,
  reference         text check (reference is null or char_length(reference) <= 60),
  notes             text check (notes is null or char_length(notes) <= 500),
  status            text not null default 'active' check (status in ('active', 'cancelled')),
  created_at        timestamptz not null default now(),
  client_created_at timestamptz,
  cancelled_at      timestamptz,
  cancelled_by      uuid references auth.users (id) on delete set null,
  cancel_reason     text,
  unique (company_id, receipt_number),
  check ((status = 'cancelled') = (cancelled_at is not null)),
  check ((exchange_rate is null) = (rate_date is null)),
  foreign key (company_id, sale_id) references public.sales (company_id, id),
  foreign key (company_id, received_by) references public.company_users (company_id, user_id),
  foreign key (company_id, account_id) references public.cash_accounts (company_id, id)
);
create index sale_payments_sale_idx on public.sale_payments (sale_id, paid_at);
create index sale_payments_company_idx on public.sale_payments (company_id, paid_at desc);

-- Créance client : créée automatiquement dès qu'une vente validée garde un solde.
create table public.customer_receivables (
  sale_id         uuid primary key,
  company_id      uuid not null references public.companies (id) on delete cascade,
  customer_id     uuid not null,
  initial_amount  numeric(18,2) not null check (initial_amount >= 0),
  paid_amount     numeric(18,2) not null default 0,
  credited_amount numeric(18,2) not null default 0,
  balance         numeric(18,2) not null check (balance >= 0),
  currency        public.currency_code not null,
  due_date        date,
  disputed        boolean not null default false,
  dispute_reason  text,
  settled_at      timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  foreign key (company_id, sale_id) references public.sales (company_id, id) on delete cascade,
  foreign key (company_id, customer_id) references public.customers (company_id, id)
);
create index customer_receivables_customer_idx on public.customer_receivables (customer_id) where balance > 0;

create table public.receivable_reminders (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  sale_id     uuid not null references public.customer_receivables (sale_id) on delete cascade,
  reminded_at timestamptz not null default now(),
  channel     text not null default 'appel' check (channel in ('appel', 'sms', 'visite', 'email', 'autre')),
  notes       text check (notes is null or char_length(notes) <= 500),
  created_by  uuid references auth.users (id) on delete set null
);

create table public.deliveries (
  id                   uuid primary key,
  company_id           uuid not null references public.companies (id) on delete cascade,
  number               text not null,
  sale_id              uuid not null,
  depot_id             uuid not null,
  status               public.delivery_status not null default 'preparing',
  departed_at          timestamptz,
  expected_at          timestamptz,
  delivered_at         timestamptz,
  carrier              text check (carrier is null or char_length(carrier) <= 120),
  vehicle              text check (vehicle is null or char_length(vehicle) <= 60),
  driver               text check (driver is null or char_length(driver) <= 120),
  shipped_kg           numeric(14,3) not null check (shipped_kg > 0),
  received_kg          numeric(14,3) check (received_kg is null or received_kg >= 0),
  gap_kg               numeric(14,3) generated always as (case when received_kg is null then null else shipped_kg - received_kg end) stored,
  gap_reason           text,
  transport_cost       numeric(18,2) not null default 0 check (transport_cost >= 0),
  currency             public.currency_code,
  documents            text[] not null default '{}',
  receiver_name        text check (receiver_name is null or char_length(receiver_name) <= 120),
  receipt_confirmation text check (receipt_confirmation is null or char_length(receipt_confirmation) <= 300),
  notes                text check (notes is null or char_length(notes) <= 1000),
  status_reason        text,
  created_by           uuid references auth.users (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  client_created_at    timestamptz,
  unique (company_id, number),
  check (received_kg is null or received_kg <= shipped_kg),
  check (transport_cost = 0 or currency is not null),
  foreign key (company_id, sale_id) references public.sales (company_id, id),
  foreign key (company_id, depot_id) references public.depots (company_id, id)
);
create index deliveries_sale_idx on public.deliveries (sale_id);
create index deliveries_company_idx on public.deliveries (company_id, created_at desc);

create table public.sale_returns (
  id                uuid primary key,
  company_id        uuid not null references public.companies (id) on delete cascade,
  number            text not null,
  sale_id           uuid not null,
  depot_id          uuid not null,
  quantity_kg       numeric(14,3) not null check (quantity_kg > 0),
  reason            public.return_reason not null,
  reason_text       text check (reason_text is null or char_length(reason_text) <= 500),
  returned_at       timestamptz not null default now(),
  condition         text check (condition is null or char_length(condition) <= 300),
  decision          public.return_decision not null default 'pending',
  decision_notes    text check (decision_notes is null or char_length(decision_notes) <= 500),
  amount            numeric(18,2) check (amount is null or amount > 0),
  credit_number     text,
  decided_by        uuid references auth.users (id) on delete set null,
  decided_at        timestamptz,
  status            text not null default 'active' check (status in ('active', 'cancelled')),
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  client_created_at timestamptz,
  unique (company_id, number),
  check ((decision in ('refund', 'credit_note')) = (amount is not null)),
  foreign key (company_id, sale_id) references public.sales (company_id, id),
  foreign key (company_id, depot_id) references public.depots (company_id, id)
);
create index sale_returns_sale_idx on public.sale_returns (sale_id);

-- Traçabilité dans le journal du stock.
alter table public.stock_movements
  add column sale_id        uuid,
  add column sale_return_id uuid,
  add constraint stock_movements_sale_fk foreign key (company_id, sale_id) references public.sales (company_id, id),
  add constraint stock_movements_sale_return_fk foreign key (sale_return_id) references public.sale_returns (id);
create index stock_movements_sale_idx on public.stock_movements (sale_id) where sale_id is not null;

-- ---------------------------------------------------------------------
-- 4. Déclencheurs : dates, verrou d'entreprise, audit
-- ---------------------------------------------------------------------
create trigger customers_updated_at before update on public.customers for each row execute function app.set_updated_at();
create trigger sales_orders_updated_at before update on public.sales_orders for each row execute function app.set_updated_at();
create trigger sales_updated_at before update on public.sales for each row execute function app.set_updated_at();
create trigger customer_receivables_updated_at before update on public.customer_receivables for each row execute function app.set_updated_at();
create trigger deliveries_updated_at before update on public.deliveries for each row execute function app.set_updated_at();
create trigger sale_returns_updated_at before update on public.sale_returns for each row execute function app.set_updated_at();

create trigger customers_company_lock before update on public.customers for each row execute function app.prevent_company_change();
create trigger sale_prices_company_lock before update on public.sale_prices for each row execute function app.prevent_company_change();
create trigger sales_orders_company_lock before update on public.sales_orders for each row execute function app.prevent_company_change();
create trigger sales_company_lock before update on public.sales for each row execute function app.prevent_company_change();
create trigger sale_payments_company_lock before update on public.sale_payments for each row execute function app.prevent_company_change();
create trigger customer_receivables_company_lock before update on public.customer_receivables for each row execute function app.prevent_company_change();
create trigger deliveries_company_lock before update on public.deliveries for each row execute function app.prevent_company_change();
create trigger sale_returns_company_lock before update on public.sale_returns for each row execute function app.prevent_company_change();

create trigger audit_customers after insert or update or delete on public.customers for each row execute function app.audit_row();
create trigger audit_sale_prices after insert or update or delete on public.sale_prices for each row execute function app.audit_row();
create trigger audit_sales_orders after insert or update or delete on public.sales_orders for each row execute function app.audit_row();
create trigger audit_sales after insert or update or delete on public.sales for each row execute function app.audit_row();
create trigger audit_sale_lots after insert or update or delete on public.sale_lots for each row execute function app.audit_row();
create trigger audit_sale_payments after insert or update or delete on public.sale_payments for each row execute function app.audit_row();
create trigger audit_customer_receivables after insert or update or delete on public.customer_receivables for each row execute function app.audit_row();
create trigger audit_receivable_reminders after insert or update or delete on public.receivable_reminders for each row execute function app.audit_row();
create trigger audit_deliveries after insert or update or delete on public.deliveries for each row execute function app.audit_row();
create trigger audit_sale_returns after insert or update or delete on public.sale_returns for each row execute function app.audit_row();

-- ---------------------------------------------------------------------
-- 5. Portée de lecture (RLS)
-- ---------------------------------------------------------------------
create or replace function app.has_sales_access(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission(p_company, 'sales.read') or app.has_permission(p_company, 'sales.create')
      or app.has_permission(p_company, 'sales.validate') or app.has_permission(p_company, 'customers.manage')
      or app.has_permission(p_company, 'sales.deliveries') or app.has_permission(p_company, 'sales.payments');
$$;
-- Une vente est visible par les utilisateurs commerciaux ayant accès à son dépôt, et par son vendeur.
create or replace function app.can_see_sale(p_company uuid, p_depot uuid, p_seller uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_sales_access(p_company)
     and (p_seller = auth.uid() or p_depot is null or app.can_access_depot(p_company, p_depot));
$$;

alter table public.customers            enable row level security;
alter table public.sale_prices          enable row level security;
alter table public.sales_orders         enable row level security;
alter table public.sales                enable row level security;
alter table public.sale_lots            enable row level security;
alter table public.sale_payments        enable row level security;
alter table public.customer_receivables enable row level security;
alter table public.receivable_reminders enable row level security;
alter table public.deliveries           enable row level security;
alter table public.sale_returns         enable row level security;

create policy customers_select on public.customers for select to authenticated using (app.has_sales_access(company_id));
create policy sale_prices_select on public.sale_prices for select to authenticated using (app.has_sales_access(company_id));
create policy sales_orders_select on public.sales_orders for select to authenticated
  using (app.can_see_sale(company_id, depot_id, created_by));
create policy sales_select on public.sales for select to authenticated
  using (app.can_see_sale(company_id, depot_id, seller_id));
create policy sale_lots_select on public.sale_lots for select to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id and app.can_see_sale(s.company_id, s.depot_id, s.seller_id)));
create policy sale_payments_select on public.sale_payments for select to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id and app.can_see_sale(s.company_id, s.depot_id, s.seller_id)));
create policy customer_receivables_select on public.customer_receivables for select to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id and app.can_see_sale(s.company_id, s.depot_id, s.seller_id)));
create policy receivable_reminders_select on public.receivable_reminders for select to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id and app.can_see_sale(s.company_id, s.depot_id, s.seller_id)));
create policy deliveries_select on public.deliveries for select to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id and app.can_see_sale(s.company_id, s.depot_id, s.seller_id)));
create policy sale_returns_select on public.sale_returns for select to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id and app.can_see_sale(s.company_id, s.depot_id, s.seller_id)));

grant select on public.customers, public.sale_prices, public.sales_orders, public.sales, public.sale_lots, public.sale_payments,
  public.customer_receivables, public.receivable_reminders, public.deliveries, public.sale_returns to authenticated;
grant all on public.customers, public.sale_prices, public.sales_orders, public.sales, public.sale_lots, public.sale_payments,
  public.customer_receivables, public.receivable_reminders, public.deliveries, public.sale_returns to service_role;

-- ---------------------------------------------------------------------
-- 6. Journal du stock : références de vente et de retour
-- ---------------------------------------------------------------------
create or replace function app.insert_movement(
  p_company uuid, p_depot uuid, p_state public.stock_state, p_kind public.stock_movement_kind, p_qty numeric,
  p_source text, p_moved_at timestamptz, p_refs jsonb default '{}'::jsonb, p_op uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_qty is null or p_qty = 0 then
    return;
  end if;
  insert into public.stock_movements (company_id, depot_id, state, kind, quantity_kg, moved_at, source_key, op_id,
    purchase_id, lot_id, allocation_id, transfer_id, inventory_id, reservation_id, sale_id, sale_return_id,
    reference, notes, reason, attachment, created_by)
  values (p_company, p_depot, p_state, p_kind, round(p_qty, 3), coalesce(p_moved_at, now()), p_source, p_op,
    nullif(p_refs ->> 'purchase_id', '')::uuid, nullif(p_refs ->> 'lot_id', '')::uuid, nullif(p_refs ->> 'allocation_id', '')::uuid,
    nullif(p_refs ->> 'transfer_id', '')::uuid, nullif(p_refs ->> 'inventory_id', '')::uuid, nullif(p_refs ->> 'reservation_id', '')::uuid,
    nullif(p_refs ->> 'sale_id', '')::uuid, nullif(p_refs ->> 'sale_return_id', '')::uuid,
    left(nullif(btrim(p_refs ->> 'reference'), ''), 120), left(nullif(btrim(p_refs ->> 'notes'), ''), 500),
    left(nullif(btrim(p_refs ->> 'reason'), ''), 500), nullif(p_refs ->> 'attachment', ''), auth.uid());
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Noyau commercial
-- ---------------------------------------------------------------------
create or replace function app.assert_any_permission(p_company uuid, p_codes text[])
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from unnest(p_codes) c where app.has_permission(p_company, c)) then
    raise exception 'Permission « % » requise.', p_codes[1] using errcode = '42501';
  end if;
end;
$$;

-- Conversion USD ↔ CDF au dernier taux enregistré à la date donnée (null si aucun taux).
create or replace function app.convert_amount(p_company uuid, p_amount numeric, p_from public.currency_code,
  p_to public.currency_code, p_at date)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare
  v_rate numeric;
begin
  if p_amount is null then return null; end if;
  if p_from = p_to then return p_amount; end if;
  select rate into v_rate from public.exchange_rates
  where company_id = p_company and from_currency = 'USD' and to_currency = 'CDF' and cancelled_at is null
    and rate_date <= coalesce(p_at, current_date)
  order by rate_date desc, created_at desc limit 1;
  if v_rate is null then return null; end if;
  return case when p_from = 'USD' then p_amount * v_rate else p_amount / v_rate end;
end;
$$;

-- Prix de référence applicable (la règle la plus précise gagne ; le prix indicatif n'est qu'informatif).
create or replace function app.sale_reference_price(p_company uuid, p_customer uuid, p_quality public.cocoa_quality,
  p_state public.stock_state, p_humidity numeric, p_zone uuid, p_qty numeric, p_currency public.currency_code, p_at date)
returns table (price numeric, kind public.sale_price_kind)
language sql stable security definer set search_path = '' as $$
  select r.price, r.kind from public.sale_prices r
  where r.company_id = p_company and r.cancelled_at is null and r.kind <> 'indicative' and r.currency = p_currency
    and r.valid_from <= p_at and (r.valid_to is null or r.valid_to >= p_at)
    and (r.customer_id is null or r.customer_id = p_customer)
    and (r.quality is null or r.quality = p_quality)
    and (r.state is null or r.state = p_state)
    and (r.zone_id is null or r.zone_id = p_zone)
    and (r.min_kg is null or p_qty >= r.min_kg)
    and (r.max_humidity is null or (p_humidity is not null and p_humidity <= r.max_humidity))
  order by (case when r.customer_id is not null then 1000 else 0 end)
         + (case r.kind when 'negotiated' then 500 when 'exceptional' then 300 else 0 end)
         + (case when r.quality is not null then 50 else 0 end) + (case when r.state is not null then 40 else 0 end)
         + (case when r.zone_id is not null then 30 else 0 end) + (case when r.max_humidity is not null then 20 else 0 end)
         + (case when r.min_kg is not null then 10 else 0 end) desc,
         r.valid_from desc
  limit 1;
$$;

-- Encours d'un client dans une devise (créances non soldées).
create or replace function app.customer_outstanding(p_customer uuid, p_currency public.currency_code, p_except uuid default null)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(balance), 0) from public.customer_receivables
  where customer_id = p_customer and currency = p_currency and (p_except is null or sale_id <> p_except);
$$;

-- Recalcule payé, avoirs, solde et statut ; tient la créance à jour (jamais de double comptage).
create or replace function app.refresh_sale(p_sale uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_s public.sales;
  v_paid numeric;
  v_credit numeric;
  v_balance numeric;
begin
  select * into v_s from public.sales where id = p_sale for update;
  if v_s.id is null then return; end if;
  select coalesce(sum(amount_applied), 0) into v_paid from public.sale_payments where sale_id = p_sale and status = 'active';
  select coalesce(sum(amount), 0) into v_credit from public.sale_returns
  where sale_id = p_sale and status = 'active' and decision in ('refund', 'credit_note');
  v_balance := greatest(v_s.net_amount - v_paid - v_credit, 0);
  update public.sales set paid_amount = v_paid, credited_amount = v_credit, balance = v_balance,
    payment_status = case when v_balance = 0 then 'paid' when v_paid > 0 then 'partial' else 'unpaid' end
  where id = p_sale;
  if v_s.status = 'validated' then
    if exists (select 1 from public.customer_receivables where sale_id = p_sale) then
      update public.customer_receivables set paid_amount = v_paid, credited_amount = v_credit, balance = v_balance,
        due_date = v_s.due_date, settled_at = case when v_balance = 0 then coalesce(settled_at, now()) else null end
      where sale_id = p_sale;
    elsif v_balance > 0 then
      insert into public.customer_receivables (sale_id, company_id, customer_id, initial_amount, paid_amount, credited_amount,
        balance, currency, due_date)
      values (p_sale, v_s.company_id, v_s.customer_id, v_s.net_amount, v_paid, v_credit, v_balance, v_s.currency, v_s.due_date);
    end if;
  elsif v_s.status = 'cancelled' then
    update public.customer_receivables set balance = 0, settled_at = coalesce(settled_at, now()) where sale_id = p_sale;
  end if;
end;
$$;

-- Coût moyen actuel du kg (humide : achats entrés ; sec : lots séchés) converti dans la devise demandée.
create or replace function app.average_cost_per_kg(p_company uuid, p_state public.stock_state, p_currency public.currency_code, p_at date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_kg numeric;
  v_cost numeric := 0;
  v_conv numeric;
  v_converted boolean := false;
  r record;
begin
  select sum(kg) into v_kg from (
    select distinct origin_id, quantity_kg as kg from app.stock_cost_layers(p_company)
    where stage = case when p_state = 'wet' then 'wet' else 'dry' end) z;
  if coalesce(v_kg, 0) <= 0 then
    return jsonb_build_object('cost_per_kg', null, 'note', 'Aucun stock valorisé : coût inconnu.');
  end if;
  for r in select currency, sum(cost) as cost from app.stock_cost_layers(p_company)
           where stage = case when p_state = 'wet' then 'wet' else 'dry' end group by currency loop
    v_conv := app.convert_amount(p_company, r.cost, r.currency, p_currency, p_at);
    if v_conv is null then
      return jsonb_build_object('cost_per_kg', null, 'note', 'Coûts en ' || r.currency || ' sans taux de change enregistré : coût inconnu.');
    end if;
    v_converted := v_converted or r.currency <> p_currency;
    v_cost := v_cost + v_conv;
  end loop;
  return jsonb_build_object('cost_per_kg', round(v_cost / v_kg, 4)::text,
    'note', 'Coût moyen du stock ' || case when p_state = 'wet' then 'humide (achats)' else 'sec (lots séchés)' end
            || case when v_converted then ', converti au taux enregistré' else '' end || '.');
end;
$$;

/*
 * Coût de revient du kg vendu, dans la devise de la vente.
 * - Vente rattachée à des lots : coût complet des lots (achats + frais du lot, y compris les transports
 *   affectés au lot) / poids sec, pondéré par les kg pris dans chaque lot. Définitif si tous les lots sont clôturés.
 * - Sinon : coût moyen figé au moment de la validation (provisoire).
 */
create or replace function app.sale_cost(p_sale uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.sales;
  v_kg numeric := 0;
  v_tot jsonb := jsonb_build_object('acquisition', 0, 'drying', 0, 'transport', 0, 'other', 0);
  v_final boolean := true;
  v_conv numeric;
  v_part text;
  v_converted boolean := false;
  l record;
  c record;
begin
  select * into v_s from public.sales where id = p_sale;
  if not exists (select 1 from public.sale_lots where sale_id = p_sale) then
    return jsonb_build_object('basis', case when v_s.snapshot_cost_per_kg is null then 'none' else 'average' end,
      'cost_per_kg', v_s.snapshot_cost_per_kg::text, 'final', false, 'breakdown', null,
      'note', coalesce(v_s.snapshot_note, 'Coût moyen non disponible.'));
  end if;
  for l in select sl.quantity_kg, d.id as lot_id, d.final_kg, d.status from public.sale_lots sl
           join public.drying_lots d on d.id = sl.lot_id where sl.sale_id = p_sale loop
    if l.final_kg is null or l.final_kg <= 0 then
      return jsonb_build_object('basis', 'lots', 'cost_per_kg', null, 'final', false, 'breakdown', null,
        'note', 'Un lot n''a pas encore de poids final : coût inconnu.');
    end if;
    v_final := v_final and l.status = 'closed';
    for c in
      select 'acquisition' as part, p.currency, sum(round(a.quantity_kg * p.unit_price, 2)) as amount
      from public.lot_purchases a join public.purchases p on p.id = a.purchase_id
      where a.lot_id = l.lot_id and a.status = 'active' group by p.currency
      union all
      select case when lc.transport_allocation_id is not null or lc.category in ('transport', 'chargement', 'dechargement') then 'transport'
                  when lc.category in ('sechage', 'main_oeuvre') then 'drying' else 'other' end,
             lc.currency, sum(lc.amount)
      from public.lot_costs lc where lc.lot_id = l.lot_id and lc.status = 'active' group by 1, 2
    loop
      v_conv := app.convert_amount(v_s.company_id, c.amount, c.currency, v_s.currency, v_s.sold_at::date);
      if v_conv is null then
        return jsonb_build_object('basis', 'lots', 'cost_per_kg', null, 'final', false, 'breakdown', null,
          'note', 'Coûts du lot en ' || c.currency || ' sans taux de change enregistré : coût inconnu.');
      end if;
      v_converted := v_converted or c.currency <> v_s.currency;
      v_part := c.part;
      v_tot := jsonb_set(v_tot, array[v_part], to_jsonb((v_tot ->> v_part)::numeric + v_conv * l.quantity_kg / l.final_kg));
    end loop;
    v_kg := v_kg + l.quantity_kg;
  end loop;
  return jsonb_build_object('basis', 'lots', 'final', v_final,
    'cost_per_kg', round(((v_tot ->> 'acquisition')::numeric + (v_tot ->> 'drying')::numeric + (v_tot ->> 'transport')::numeric
                          + (v_tot ->> 'other')::numeric) / v_kg, 4)::text,
    'breakdown', jsonb_build_object(
      'acquisition', round((v_tot ->> 'acquisition')::numeric / v_kg, 4)::text,
      'drying', round((v_tot ->> 'drying')::numeric / v_kg, 4)::text,
      'transport', round((v_tot ->> 'transport')::numeric / v_kg, 4)::text,
      'other', round((v_tot ->> 'other')::numeric / v_kg, 4)::text),
    'note', 'Coût complet des lots vendus' || case when v_final then ' (lots clôturés : définitif)' else ' (lots non clôturés : provisoire)' end
            || case when v_converted then ', converti au taux enregistré' else '' end || '.');
end;
$$;

-- Marge d'une vente (même règle que le cœur TypeScript saleMargin).
create or replace function app.sale_margin_data(p_sale uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.sales;
  v_cost jsonb;
  v_reint numeric;
  v_delivery_cost numeric;
  v_revenue numeric;
  v_direct numeric;
  v_cocoa numeric;
  v_margin numeric;
  v_left numeric;
  v_open int;
  v_actual boolean;
begin
  select * into v_s from public.sales where id = p_sale;
  if v_s.id is null or v_s.status <> 'validated' then
    return null;
  end if;
  v_cost := app.sale_cost(p_sale);
  select coalesce(sum(quantity_kg), 0) into v_reint from public.sale_returns
  where sale_id = p_sale and status = 'active' and decision = 'reintegrate';
  select coalesce(sum(app.convert_amount(v_s.company_id, transport_cost, coalesce(currency, v_s.currency), v_s.currency, v_s.sold_at::date)), 0)
    into v_delivery_cost from public.deliveries where sale_id = p_sale and status <> 'cancelled' and transport_cost > 0;
  select v_s.quantity_kg - coalesce(sum(case when status = 'cancelled' then 0 when status = 'partially_delivered' then received_kg else shipped_kg end), 0),
         count(*) filter (where status in ('preparing', 'ready', 'shipped', 'in_transit', 'dispute'))
    into v_left, v_open from public.deliveries where sale_id = p_sale;
  v_revenue := v_s.net_amount - v_s.credited_amount;
  v_direct := v_s.transport_cost + v_delivery_cost;
  if v_cost ->> 'cost_per_kg' is null then
    return jsonb_build_object('revenue', v_revenue::text, 'cocoa_cost', null, 'direct_costs', round(v_direct, 2)::text,
      'margin', null, 'margin_pct', null, 'kind', 'estimated', 'complete', false, 'cost', v_cost,
      'note', 'Coût de revient inconnu : la marge ne peut pas encore être calculée.');
  end if;
  v_cocoa := round((v_s.quantity_kg - v_reint) * (v_cost ->> 'cost_per_kg')::numeric, 2);
  v_margin := v_revenue - v_cocoa - round(v_direct, 2);
  v_actual := (v_cost ->> 'final')::boolean and v_left <= 0 and v_open = 0;
  return jsonb_build_object('revenue', v_revenue::text, 'cocoa_cost', v_cocoa::text, 'direct_costs', round(v_direct, 2)::text,
    'margin', v_margin::text, 'margin_pct', case when v_revenue > 0 then round(v_margin / v_revenue * 100, 2)::text end,
    'kind', case when v_actual then 'actual' else 'estimated' end, 'complete', v_actual, 'cost', v_cost,
    'note', case when v_actual then 'Marge réelle : coûts définitifs et vente livrée.'
                 when not (v_cost ->> 'final')::boolean then 'Marge estimée : coût de revient provisoire.'
                 else 'Marge estimée : la livraison n''est pas terminée.' end);
end;
$$;

-- Quantité d'un lot déjà vendue (ventes non annulées).
create or replace function app.lot_sold_kg(p_lot uuid, p_except_sale uuid default null)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(sl.quantity_kg), 0) from public.sale_lots sl join public.sales s on s.id = sl.sale_id
  where sl.lot_id = p_lot and s.status <> 'cancelled' and (p_except_sale is null or s.id <> p_except_sale);
$$;

/*
 * Validation d'une vente : contrôles, sortie du stock sous verrou, créance.
 * Renvoie null si la vente est validée, sinon le motif du blocage (la vente reste en brouillon).
 * Les erreurs de sécurité (permission, dépôt) lèvent une exception.
 */
create or replace function app.try_validate_sale(p_sale uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_s public.sales;
  v_c public.customers;
  v_o public.sales_orders;
  v_res public.stock_reservations;
  v_ref record;
  v_avail numeric;
  v_out numeric;
  v_lots numeric;
  v_avg jsonb;
  l record;
  v_can_override boolean;
begin
  select * into v_s from public.sales where id = p_sale for update;
  if v_s.id is null then
    raise exception 'Vente introuvable.' using errcode = 'P0002';
  end if;
  if v_s.status <> 'draft' then
    raise exception 'La vente % n''est plus un brouillon (statut : %).', v_s.number, v_s.status using errcode = '22023';
  end if;
  perform app.assert_any_permission(v_s.company_id, array['sales.create', 'sales.validate']);
  if not app.can_access_depot(v_s.company_id, v_s.depot_id) then
    raise exception 'Dépôt non autorisé.' using errcode = '42501';
  end if;
  v_can_override := app.has_permission(v_s.company_id, 'sales.validate');
  select * into v_c from public.customers where id = v_s.customer_id;
  if v_c.status <> 'active' then
    return 'Client ' || v_c.name || ' inactif.';
  end if;
  -- Prix : sous le prix de référence, un responsable (sales.validate) doit valider.
  select * into v_ref from app.sale_reference_price(v_s.company_id, v_s.customer_id, v_s.quality, v_s.state, v_s.humidity_pct,
    (select zone_id from public.depots where id = v_s.depot_id), v_s.quantity_kg, v_s.currency, v_s.sold_at::date);
  update public.sales set reference_price = v_ref.price, reference_kind = v_ref.kind where id = p_sale;
  if v_ref.price is not null and v_s.unit_price < v_ref.price and not v_can_override then
    return 'Prix ' || v_s.unit_price || ' inférieur au prix de référence (' || v_ref.price || ') : validation par un responsable requise.';
  end if;
  -- Crédit autorisé.
  if v_c.credit_limit is not null and v_s.balance > 0
     and app.customer_outstanding(v_c.id, v_s.currency, p_sale) + v_s.balance > v_c.credit_limit and not v_can_override then
    return 'Limite de crédit du client dépassée (' || v_c.credit_limit || ' ' || v_s.currency || ') : validation par un responsable requise.';
  end if;
  -- Lots (traçabilité) : la somme doit égaler la quantité vendue, sans dépasser le poids sec de chaque lot.
  select coalesce(sum(quantity_kg), 0) into v_lots from public.sale_lots where sale_id = p_sale;
  if v_lots > 0 then
    if v_lots <> v_s.quantity_kg then
      return 'La somme des lots (' || v_lots || ' kg) ne correspond pas à la quantité vendue (' || v_s.quantity_kg || ' kg).';
    end if;
    for l in select sl.lot_id, sl.quantity_kg, d.number, d.final_kg, d.status from public.sale_lots sl
             join public.drying_lots d on d.id = sl.lot_id where sl.sale_id = p_sale loop
      if l.status = 'cancelled' or l.final_kg is null then
        return 'Le lot ' || coalesce(l.number, '?') || ' n''a pas de poids sec final.';
      end if;
      if app.lot_sold_kg(l.lot_id, p_sale) + l.quantity_kg > l.final_kg then
        return 'Le lot ' || l.number || ' n''a plus que ' || greatest(l.final_kg - app.lot_sold_kg(l.lot_id, p_sale), 0) || ' kg à vendre.';
      end if;
    end loop;
  end if;
  -- Stock : jamais de validation silencieuse au-delà du disponible (verrou du dépôt).
  if v_s.order_id is not null then
    select * into v_o from public.sales_orders where id = v_s.order_id;
    if v_o.reservation_id is not null then
      select * into v_res from public.stock_reservations where id = v_o.reservation_id and status = 'active'
        and depot_id = v_s.depot_id and state = v_s.state for update;
    end if;
  end if;
  perform app.lock_depot_stock(v_s.depot_id);
  v_avail := app.stock_level(v_s.depot_id, v_s.state) - app.stock_reserved(v_s.depot_id, v_s.state, v_res.id);
  if v_s.quantity_kg > v_avail then
    return 'Stock insuffisant au dépôt ' || app.depot_label(v_s.depot_id) || ' : ' || greatest(v_avail, 0) || ' kg disponibles, '
           || v_s.quantity_kg || ' kg demandés.';
  end if;
  perform app.insert_movement(v_s.company_id, v_s.depot_id, v_s.state, 'sale_out', -v_s.quantity_kg, 'sale:' || v_s.id::text,
    v_s.sold_at, jsonb_build_object('sale_id', v_s.id, 'reservation_id', v_res.id, 'reference', 'Vente ' || v_s.number), v_s.id);
  if v_res.id is not null then
    v_out := least(v_res.quantity_kg, v_s.quantity_kg);
    if v_res.quantity_kg - v_out <= 0 then
      update public.stock_reservations set status = 'consumed', closed_at = now(), closed_by = auth.uid(),
        close_reason = 'Vente ' || v_s.number where id = v_res.id;
    else
      update public.stock_reservations set quantity_kg = quantity_kg - v_out where id = v_res.id;
    end if;
  end if;
  -- Coût moyen figé (sans lots) : la marge ne bouge plus avec le stock.
  if v_lots = 0 then
    v_avg := app.average_cost_per_kg(v_s.company_id, v_s.state, v_s.currency, v_s.sold_at::date);
    update public.sales set snapshot_cost_per_kg = nullif(v_avg ->> 'cost_per_kg', '')::numeric, snapshot_note = v_avg ->> 'note'
    where id = p_sale;
  end if;
  update public.sales set status = 'validated', validated_at = now(), validated_by = auth.uid(), blocked_reason = null
  where id = p_sale;
  perform app.refresh_sale(p_sale);
  return null;
end;
$$;

-- Paiement d'une vente (conversion au taux enregistré du jour, conservé ; jamais au-delà du solde).
create or replace function app.record_sale_payment(p_company uuid, p_payload jsonb, p_sale uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_s public.sales;
  v_amount numeric := (p_payload ->> 'amount')::numeric;
  v_currency public.currency_code;
  v_paid_at timestamptz := coalesce(nullif(p_payload ->> 'paid_at', '')::timestamptz, now());
  v_rate numeric;
  v_rate_date date;
  v_applied numeric;
  v_account uuid := nullif(p_payload ->> 'account_id', '')::uuid;
  v_number text;
begin
  perform app.assert_money(v_amount, 'Montant payé');
  select * into v_s from public.sales where id = p_sale and company_id = p_company for update;
  if v_s.id is null then
    raise exception 'Vente introuvable.' using errcode = 'P0002';
  end if;
  if v_s.status = 'cancelled' then
    raise exception 'Vente annulée : paiement impossible.' using errcode = '22023';
  end if;
  v_currency := coalesce(nullif(p_payload ->> 'currency', '')::public.currency_code, v_s.currency);
  if v_currency = v_s.currency then
    v_applied := v_amount;
  else
    select rate, rate_date into v_rate, v_rate_date from public.exchange_rates
    where company_id = p_company and from_currency = 'USD' and to_currency = 'CDF' and cancelled_at is null
      and rate_date <= v_paid_at::date order by rate_date desc, created_at desc limit 1;
    if v_rate is null then
      raise exception 'Aucun taux de change enregistré : impossible de convertir % en %.', v_currency, v_s.currency using errcode = '22023';
    end if;
    v_applied := round(case when v_currency = 'USD' then v_amount * v_rate else v_amount / v_rate end, 2);
  end if;
  if v_applied > v_s.balance then
    raise exception 'Le paiement (% %) dépasse le solde restant (% %).', v_applied, v_s.currency, v_s.balance, v_s.currency
      using errcode = '22023';
  end if;
  perform app.assert_account(p_company, v_account, v_currency);
  v_number := app.next_number(p_company, 'sale_receipt', 'REC-');
  insert into public.sale_payments (id, company_id, sale_id, receipt_number, paid_at, amount, currency, exchange_rate, rate_date,
    amount_applied, method, method_label, account_id, received_by, reference, notes, client_created_at)
  values (coalesce(nullif(p_payload ->> 'id', '')::uuid, gen_random_uuid()), p_company, p_sale, v_number, v_paid_at, v_amount,
    v_currency, v_rate, v_rate_date, v_applied, coalesce(nullif(p_payload ->> 'method', '')::public.payment_method, 'especes'),
    nullif(btrim(p_payload ->> 'method_label'), ''), v_account, auth.uid(), nullif(btrim(p_payload ->> 'reference'), ''),
    nullif(btrim(p_payload ->> 'notes'), ''), nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  perform app.refresh_sale(p_sale);
  return 'Reçu ' || v_number || ' : ' || v_amount || ' ' || v_currency || '.';
end;
$$;

-- Commande : quantité encore à vendre (ventes non annulées déduites).
create or replace function app.order_remaining_kg(p_order uuid, p_except_sale uuid default null)
returns numeric language sql stable security definer set search_path = '' as $$
  select o.quantity_kg - coalesce((select sum(s.quantity_kg) from public.sales s where s.order_id = o.id and s.status <> 'cancelled'
                                    and (p_except_sale is null or s.id <> p_except_sale)), 0)
  from public.sales_orders o where o.id = p_order;
$$;

-- Avancement automatique d'une commande selon les livraisons de ses ventes.
create or replace function app.refresh_order(p_order uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sales_orders;
  v_delivered numeric;
begin
  select * into v_o from public.sales_orders where id = p_order for update;
  if v_o.id is null or v_o.status in ('cancelled', 'draft', 'pending') then return; end if;
  select coalesce(sum(d.received_kg) filter (where d.status in ('delivered', 'partially_delivered', 'dispute')), 0)
    into v_delivered from public.deliveries d join public.sales s on s.id = d.sale_id
  where s.order_id = p_order and s.status = 'validated';
  if v_delivered >= v_o.quantity_kg then
    update public.sales_orders set status = 'delivered' where id = p_order;
  elsif v_delivered > 0 then
    update public.sales_orders set status = 'partially_delivered' where id = p_order;
  end if;
  if v_delivered >= v_o.quantity_kg and v_o.reservation_id is not null then
    update public.stock_reservations set status = 'released', closed_at = now(), closed_by = auth.uid(),
      close_reason = 'Commande ' || v_o.number || ' livrée' where id = v_o.reservation_id and status = 'active';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Opérations synchronisées (hors connexion possible)
-- ---------------------------------------------------------------------
create or replace function app.op_customer_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
begin
  perform app.assert_any_permission(p_company, array['customers.manage', 'sales.create']);
  v_code := app.next_number(p_company, 'customer', 'CLI-', false);
  insert into public.customers (id, company_id, code, name, kind, phone, address, country, city, email, contact_person, currency,
    payment_terms, payment_days, credit_limit, notes, created_by, client_created_at)
  values ((p_payload ->> 'id')::uuid, p_company, v_code, btrim(p_payload ->> 'name'),
    coalesce(nullif(p_payload ->> 'kind', ''), 'commercant')::public.customer_kind,
    nullif(btrim(p_payload ->> 'phone'), ''), nullif(btrim(p_payload ->> 'address'), ''), nullif(btrim(p_payload ->> 'country'), ''),
    nullif(btrim(p_payload ->> 'city'), ''), nullif(lower(btrim(p_payload ->> 'email')), ''), nullif(btrim(p_payload ->> 'contact_person'), ''),
    coalesce(nullif(p_payload ->> 'currency', ''), 'USD')::public.currency_code, nullif(btrim(p_payload ->> 'payment_terms'), ''),
    coalesce(nullif(p_payload ->> 'payment_days', '')::int, 0), nullif(p_payload ->> 'credit_limit', '')::numeric,
    nullif(btrim(p_payload ->> 'notes'), ''), auth.uid(), nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  return 'Client ' || v_code || ' enregistré.';
end;
$$;

create or replace function app.op_order_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_number text;
  v_depot uuid := nullif(p_payload ->> 'depot_id', '')::uuid;
  v_customer uuid := (p_payload ->> 'customer_id')::uuid;
begin
  perform app.assert_permission(auth.uid(), p_company, 'sales.create');
  if not exists (select 1 from public.customers where id = v_customer and company_id = p_company and status = 'active') then
    raise exception 'Client introuvable ou inactif.' using errcode = 'P0002';
  end if;
  if v_depot is not null and not app.can_access_depot(p_company, v_depot) then
    raise exception 'Dépôt non autorisé.' using errcode = '42501';
  end if;
  v_number := app.next_number(p_company, 'sales_order', 'CMD-');
  insert into public.sales_orders (id, company_id, number, customer_id, ordered_at, depot_id, state, quality, quantity_kg,
    negotiated_price, currency, expected_delivery, payment_terms, notes, status, created_by, client_created_at)
  values ((p_payload ->> 'id')::uuid, p_company, v_number, v_customer,
    coalesce(nullif(p_payload ->> 'ordered_at', '')::timestamptz, now()), v_depot,
    coalesce(nullif(p_payload ->> 'state', ''), 'dry')::public.stock_state, nullif(p_payload ->> 'quality', '')::public.cocoa_quality,
    (p_payload ->> 'quantity_kg')::numeric, nullif(p_payload ->> 'negotiated_price', '')::numeric,
    coalesce(nullif(p_payload ->> 'currency', ''), 'USD')::public.currency_code, nullif(p_payload ->> 'expected_delivery', '')::date,
    nullif(btrim(p_payload ->> 'payment_terms'), ''), nullif(btrim(p_payload ->> 'notes'), ''),
    case when coalesce((p_payload ->> 'submit')::boolean, true) then 'pending' else 'draft' end::public.order_status,
    auth.uid(), nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  return 'Commande ' || v_number || ' enregistrée (ce n''est pas encore une vente).';
end;
$$;

-- Étapes manuelles d'une commande ; la confirmation peut réserver du stock (jamais une sortie).
create or replace function app.op_order_status(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sales_orders;
  v_to public.order_status := (p_payload ->> 'status')::public.order_status;
  v_reason text := nullif(btrim(p_payload ->> 'reason'), '');
  v_res uuid;
  v_name text;
  v_ok boolean;
begin
  perform app.assert_permission(auth.uid(), p_company, 'sales.create');
  select * into v_o from public.sales_orders where id = (p_payload ->> 'order_id')::uuid and company_id = p_company for update;
  if v_o.id is null then
    raise exception 'Commande introuvable.' using errcode = 'P0002';
  end if;
  v_ok := case v_o.status
    when 'draft' then v_to in ('pending', 'confirmed', 'cancelled')
    when 'pending' then v_to in ('confirmed', 'draft', 'cancelled')
    when 'confirmed' then v_to in ('partially_prepared', 'ready', 'cancelled')
    when 'partially_prepared' then v_to in ('ready', 'cancelled')
    when 'ready' then v_to in ('partially_prepared', 'cancelled')
    else false end;
  if not v_ok then
    raise exception 'Passage de « % » à « % » impossible pour la commande %.', v_o.status, v_to, v_o.number using errcode = '22023';
  end if;
  if v_to = 'cancelled' then
    if v_reason is null or char_length(v_reason) < 3 then
      raise exception 'Motif d''annulation obligatoire.' using errcode = '22023';
    end if;
    if exists (select 1 from public.sales where order_id = v_o.id and status <> 'cancelled') then
      raise exception 'Des ventes sont liées à cette commande : annulez-les d''abord.' using errcode = '22023';
    end if;
    update public.stock_reservations set status = 'released', closed_at = now(), closed_by = auth.uid(),
      close_reason = 'Commande ' || v_o.number || ' annulée' where id = v_o.reservation_id and status = 'active';
  end if;
  if v_to = 'confirmed' then
    if coalesce((p_payload ->> 'reserve')::boolean, false) then
      if v_o.depot_id is null then
        raise exception 'Choisissez le dépôt de la commande pour réserver du stock.' using errcode = '22023';
      end if;
      perform app.assert_depot_permission(p_company, v_o.depot_id, 'stock.exits');
      perform app.assert_available(v_o.depot_id, v_o.state, v_o.quantity_kg);
      select name into v_name from public.customers where id = v_o.customer_id;
      v_res := gen_random_uuid();
      insert into public.stock_reservations (id, company_id, depot_id, state, quantity_kg, customer, reference, expires_on, created_by)
      values (v_res, p_company, v_o.depot_id, v_o.state, v_o.quantity_kg, left(v_name, 120), 'Commande ' || v_o.number,
              v_o.expected_delivery, auth.uid());
    end if;
    update public.sales_orders set confirmed_at = now(), confirmed_by = auth.uid(), reservation_id = coalesce(v_res, reservation_id)
    where id = v_o.id;
  end if;
  perform set_config('app.audit_reason', coalesce(v_reason, ''), true);
  update public.sales_orders set status = v_to, status_reason = coalesce(v_reason, status_reason) where id = v_o.id;
  return 'Commande ' || v_o.number || ' : ' || v_to || case when v_res is not null then ' (stock réservé)' else '' end || '.';
end;
$$;

/*
 * Vente : enregistrée en brouillon avec les montants recalculés par le serveur. Si « validate » est
 * demandé, elle est validée seulement si tous les contrôles passent ; sinon elle reste en brouillon avec
 * le motif (jamais validée en silence). Un paiement remis au moment de la vente est enregistré.
 */
create or replace function app.op_sale_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_customer uuid := (p_payload ->> 'customer_id')::uuid;
  v_depot uuid := (p_payload ->> 'depot_id')::uuid;
  v_order uuid := nullif(p_payload ->> 'order_id', '')::uuid;
  v_qty numeric := (p_payload ->> 'quantity_kg')::numeric;
  v_price numeric := (p_payload ->> 'unit_price')::numeric;
  v_discount numeric := coalesce(nullif(p_payload ->> 'discount', '')::numeric, 0);
  v_fees numeric := coalesce(nullif(p_payload ->> 'extra_fees', '')::numeric, 0);
  v_transport numeric := coalesce(nullif(p_payload ->> 'transport_cost', '')::numeric, 0);
  v_sold_at timestamptz := coalesce(nullif(p_payload ->> 'sold_at', '')::timestamptz, now());
  v_c public.customers;
  v_o public.sales_orders;
  v_gross numeric;
  v_number text;
  v_block text;
  v_lot jsonb;
  v_msg text;
begin
  perform app.assert_permission(auth.uid(), p_company, 'sales.create');
  select * into v_c from public.customers where id = v_customer and company_id = p_company;
  if v_c.id is null then
    raise exception 'Client introuvable.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.depots where id = v_depot and company_id = p_company) then
    raise exception 'Dépôt introuvable.' using errcode = 'P0002';
  end if;
  if not app.can_access_depot(p_company, v_depot) then
    raise exception 'Dépôt non autorisé.' using errcode = '42501';
  end if;
  if v_qty is null or v_qty <= 0 or v_qty <> round(v_qty, 3) then
    raise exception 'Quantité vendue invalide (positive, 3 décimales au plus).' using errcode = '22023';
  end if;
  if v_price is null or v_price <= 0 or v_price <> round(v_price, 4) then
    raise exception 'Prix unitaire invalide.' using errcode = '22023';
  end if;
  perform app.assert_cost(v_discount, 'Remise');
  perform app.assert_cost(v_fees, 'Frais supplémentaires');
  perform app.assert_cost(v_transport, 'Coût de transport');
  v_gross := round(v_qty * v_price, 2);
  if v_discount > v_gross then
    raise exception 'La remise ne peut pas dépasser le montant brut.' using errcode = '22023';
  end if;
  if v_order is not null then
    select * into v_o from public.sales_orders where id = v_order and company_id = p_company for update;
    if v_o.id is null or v_o.customer_id <> v_customer then
      raise exception 'Commande introuvable ou d''un autre client.' using errcode = '22023';
    end if;
    if v_o.status not in ('confirmed', 'partially_prepared', 'ready', 'partially_delivered') then
      raise exception 'La commande % doit être confirmée avant la vente (statut : %).', v_o.number, v_o.status using errcode = '22023';
    end if;
    if v_qty > app.order_remaining_kg(v_order) then
      raise exception 'Quantité supérieure au reste de la commande (% kg).', app.order_remaining_kg(v_order) using errcode = '22023';
    end if;
  end if;
  v_number := app.next_number(p_company, 'sale', 'VTE-');
  insert into public.sales (id, company_id, number, sold_at, customer_id, depot_id, seller_id, order_id, state, quality, humidity_pct,
    quantity_kg, unit_price, currency, gross_amount, discount, extra_fees, transport_cost, net_amount, balance, due_date, notes,
    created_by, client_created_at)
  values (v_id, p_company, v_number, v_sold_at, v_customer, v_depot, coalesce(nullif(p_payload ->> 'seller_id', '')::uuid, auth.uid()),
    v_order, coalesce(nullif(p_payload ->> 'state', ''), 'dry')::public.stock_state, nullif(p_payload ->> 'quality', '')::public.cocoa_quality,
    nullif(p_payload ->> 'humidity_pct', '')::numeric, v_qty, v_price,
    coalesce(nullif(p_payload ->> 'currency', ''), v_c.currency::text)::public.currency_code,
    v_gross, v_discount, v_fees, v_transport, v_gross - v_discount + v_fees, v_gross - v_discount + v_fees,
    coalesce(nullif(p_payload ->> 'due_date', '')::date, v_sold_at::date + v_c.payment_days),
    nullif(btrim(p_payload ->> 'notes'), ''), auth.uid(), nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  for v_lot in select * from jsonb_array_elements(coalesce(p_payload -> 'lots', '[]'::jsonb)) loop
    if not exists (select 1 from public.drying_lots where id = (v_lot ->> 'lot_id')::uuid and company_id = p_company) then
      raise exception 'Lot introuvable.' using errcode = 'P0002';
    end if;
    insert into public.sale_lots (company_id, sale_id, lot_id, quantity_kg)
    values (p_company, v_id, (v_lot ->> 'lot_id')::uuid, (v_lot ->> 'quantity_kg')::numeric);
  end loop;
  v_msg := 'Vente ' || v_number || ' enregistrée';
  if jsonb_typeof(p_payload -> 'payment') = 'object' and nullif(p_payload -> 'payment' ->> 'amount', '') is not null then
    v_msg := v_msg || ' ; ' || app.record_sale_payment(p_company, (p_payload -> 'payment')
      || jsonb_build_object('client_created_at', p_payload ->> 'client_created_at'), v_id);
  end if;
  if coalesce((p_payload ->> 'validate')::boolean, true) then
    v_block := app.try_validate_sale(v_id);
    if v_block is null then
      return v_msg || ' et validée (stock diminué).';
    end if;
    update public.sales set blocked_reason = v_block where id = v_id;
    return v_msg || ' EN BROUILLON — validation bloquée : ' || v_block;
  end if;
  return v_msg || ' en brouillon.';
end;
$$;

create or replace function app.op_sale_validate(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (p_payload ->> 'sale_id')::uuid;
  v_block text;
begin
  if not exists (select 1 from public.sales where id = v_id and company_id = p_company) then
    raise exception 'Vente introuvable.' using errcode = 'P0002';
  end if;
  v_block := app.try_validate_sale(v_id);
  if v_block is not null then
    raise exception 'Validation refusée : %', v_block using errcode = '22023';
  end if;
  return 'Vente ' || (select number from public.sales where id = v_id) || ' validée (stock diminué).';
end;
$$;

create or replace function app.op_sale_payment(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform app.assert_any_permission(p_company, array['sales.payments', 'finance.payments']);
  return app.record_sale_payment(p_company, p_payload, (p_payload ->> 'sale_id')::uuid);
end;
$$;

create or replace function app.op_delivery_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_s public.sales;
  v_qty numeric := (p_payload ->> 'shipped_kg')::numeric;
  v_left numeric;
  v_status public.delivery_status := coalesce(nullif(p_payload ->> 'status', ''), 'preparing')::public.delivery_status;
  v_number text;
  v_cost numeric := coalesce(nullif(p_payload ->> 'transport_cost', '')::numeric, 0);
begin
  perform app.assert_permission(auth.uid(), p_company, 'sales.deliveries');
  select * into v_s from public.sales where id = (p_payload ->> 'sale_id')::uuid and company_id = p_company for update;
  if v_s.id is null or v_s.status <> 'validated' then
    raise exception 'Seule une vente validée peut être livrée.' using errcode = '22023';
  end if;
  if not app.can_access_depot(p_company, v_s.depot_id) then
    raise exception 'Dépôt non autorisé.' using errcode = '42501';
  end if;
  if v_status not in ('preparing', 'ready', 'shipped') then
    raise exception 'Statut initial invalide.' using errcode = '22023';
  end if;
  if v_qty is null or v_qty <= 0 or v_qty <> round(v_qty, 3) then
    raise exception 'Quantité expédiée invalide.' using errcode = '22023';
  end if;
  select v_s.quantity_kg - coalesce(sum(case when status = 'cancelled' then 0 when status = 'partially_delivered' then received_kg else shipped_kg end), 0)
    into v_left from public.deliveries where sale_id = v_s.id;
  if v_qty > v_left then
    raise exception 'Quantité supérieure au reste à livrer (% kg).', greatest(v_left, 0) using errcode = '22023';
  end if;
  perform app.assert_cost(v_cost, 'Coût du transport');
  v_number := app.next_number(p_company, 'delivery', 'LIV-');
  insert into public.deliveries (id, company_id, number, sale_id, depot_id, status, departed_at, expected_at, carrier, vehicle, driver,
    shipped_kg, transport_cost, currency, notes, created_by, client_created_at)
  values ((p_payload ->> 'id')::uuid, p_company, v_number, v_s.id, v_s.depot_id, v_status,
    case when v_status = 'shipped' then coalesce(nullif(p_payload ->> 'departed_at', '')::timestamptz, now()) end,
    nullif(p_payload ->> 'expected_at', '')::timestamptz, nullif(btrim(p_payload ->> 'carrier'), ''),
    nullif(btrim(p_payload ->> 'vehicle'), ''), nullif(btrim(p_payload ->> 'driver'), ''), v_qty, v_cost,
    case when v_cost > 0 then coalesce(nullif(p_payload ->> 'currency', ''), v_s.currency::text)::public.currency_code end,
    nullif(btrim(p_payload ->> 'notes'), ''), auth.uid(), nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  return 'Livraison ' || v_number || ' enregistrée (' || v_qty || ' kg).';
end;
$$;

-- Étapes de livraison et réception par le client (écart → motif obligatoire, litige ou reste à livrer).
create or replace function app.op_delivery_update(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_d public.deliveries;
  v_to public.delivery_status := nullif(p_payload ->> 'status', '')::public.delivery_status;
  v_received numeric := nullif(p_payload ->> 'received_kg', '')::numeric;
  v_outcome text := coalesce(nullif(p_payload ->> 'outcome', ''), 'dispute');
  v_reason text := nullif(btrim(coalesce(p_payload ->> 'gap_reason', p_payload ->> 'reason')), '');
  v_ok boolean;
  v_order uuid;
begin
  perform app.assert_permission(auth.uid(), p_company, 'sales.deliveries');
  select * into v_d from public.deliveries where id = (p_payload ->> 'delivery_id')::uuid and company_id = p_company for update;
  if v_d.id is null then
    raise exception 'Livraison introuvable.' using errcode = 'P0002';
  end if;
  if v_received is not null then
    if v_d.status not in ('shipped', 'in_transit', 'dispute') then
      raise exception 'La livraison % doit être expédiée avant la réception.', v_d.number using errcode = '22023';
    end if;
    if v_received < 0 or v_received > v_d.shipped_kg or v_received <> round(v_received, 3) then
      raise exception 'Quantité reçue invalide (0 à % kg).', v_d.shipped_kg using errcode = '22023';
    end if;
    if v_received < v_d.shipped_kg and (v_reason is null or char_length(v_reason) < 3) then
      raise exception 'Écart de % kg : motif obligatoire.', v_d.shipped_kg - v_received using errcode = '22023';
    end if;
    v_to := case when v_received = v_d.shipped_kg then 'delivered'
                 when v_outcome = 'remainder_later' then 'partially_delivered' else 'dispute' end;
    update public.deliveries set received_kg = v_received, gap_reason = v_reason, status = v_to,
      delivered_at = coalesce(nullif(p_payload ->> 'delivered_at', '')::timestamptz, now()),
      receiver_name = coalesce(nullif(btrim(p_payload ->> 'receiver_name'), ''), receiver_name),
      receipt_confirmation = coalesce(nullif(btrim(p_payload ->> 'receipt_confirmation'), ''), receipt_confirmation)
    where id = v_d.id;
  elsif v_to is not null then
    v_ok := case v_d.status
      when 'preparing' then v_to in ('ready', 'shipped', 'cancelled')
      when 'ready' then v_to in ('preparing', 'shipped', 'cancelled')
      when 'shipped' then v_to in ('in_transit')
      else false end;
    if not v_ok then
      raise exception 'Passage de « % » à « % » impossible pour la livraison %.', v_d.status, v_to, v_d.number using errcode = '22023';
    end if;
    if v_to = 'cancelled' and (v_reason is null or char_length(v_reason) < 3) then
      raise exception 'Motif d''annulation obligatoire.' using errcode = '22023';
    end if;
    update public.deliveries set status = v_to, status_reason = coalesce(v_reason, status_reason),
      departed_at = case when v_to = 'shipped' then coalesce(nullif(p_payload ->> 'departed_at', '')::timestamptz, now()) else departed_at end
    where id = v_d.id;
  end if;
  -- Informations complémentaires (transport, justificatifs).
  update public.deliveries set
    carrier = coalesce(nullif(btrim(p_payload ->> 'carrier'), ''), carrier),
    vehicle = coalesce(nullif(btrim(p_payload ->> 'vehicle'), ''), vehicle),
    driver = coalesce(nullif(btrim(p_payload ->> 'driver'), ''), driver),
    transport_cost = coalesce(nullif(p_payload ->> 'transport_cost', '')::numeric, transport_cost),
    currency = coalesce(nullif(p_payload ->> 'currency', '')::public.currency_code, currency),
    documents = case when p_payload ? 'document' then array_append(documents, p_payload ->> 'document') else documents end,
    notes = coalesce(nullif(btrim(p_payload ->> 'notes'), ''), notes)
  where id = v_d.id;
  select order_id into v_order from public.sales where id = v_d.sale_id;
  if v_order is not null then
    perform app.refresh_order(v_order);
  end if;
  return 'Livraison ' || v_d.number || ' mise à jour.';
end;
$$;

-- Retour : enregistré « en attente de contrôle » ; il ne revient jamais seul dans le stock.
create or replace function app.op_return_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_s public.sales;
  v_qty numeric := (p_payload ->> 'quantity_kg')::numeric;
  v_done numeric;
  v_number text;
  v_depot uuid;
begin
  perform app.assert_any_permission(p_company, array['sales.deliveries', 'sales.create']);
  select * into v_s from public.sales where id = (p_payload ->> 'sale_id')::uuid and company_id = p_company for update;
  if v_s.id is null or v_s.status <> 'validated' then
    raise exception 'Seule une vente validée peut faire l''objet d''un retour.' using errcode = '22023';
  end if;
  v_depot := coalesce(nullif(p_payload ->> 'depot_id', '')::uuid, v_s.depot_id);
  if not app.can_access_depot(p_company, v_depot) then
    raise exception 'Dépôt non autorisé.' using errcode = '42501';
  end if;
  select coalesce(sum(quantity_kg), 0) into v_done from public.sale_returns where sale_id = v_s.id and status = 'active';
  if v_qty is null or v_qty <= 0 or v_qty <> round(v_qty, 3) or v_qty > v_s.quantity_kg - v_done then
    raise exception 'Quantité retournée invalide (au plus % kg).', v_s.quantity_kg - v_done using errcode = '22023';
  end if;
  v_number := app.next_number(p_company, 'sale_return', 'RET-');
  insert into public.sale_returns (id, company_id, number, sale_id, depot_id, quantity_kg, reason, reason_text, returned_at, condition,
    created_by, client_created_at)
  values ((p_payload ->> 'id')::uuid, p_company, v_number, v_s.id, v_depot, v_qty,
    coalesce(nullif(p_payload ->> 'reason', ''), 'other')::public.return_reason, nullif(btrim(p_payload ->> 'reason_text'), ''),
    coalesce(nullif(p_payload ->> 'returned_at', '')::timestamptz, now()), nullif(btrim(p_payload ->> 'condition'), ''),
    auth.uid(), nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  return 'Retour ' || v_number || ' enregistré : en attente de contrôle (pas remis en stock).';
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Distribution des opérations hors connexion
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
    else raise exception 'Type d''opération inconnu : %', p_type using errcode = '22023';
  end case;
end;
$$;

-- ---------------------------------------------------------------------
-- 10. Fonctions en ligne : clients, prix, brouillons, annulations, retours, créances
-- ---------------------------------------------------------------------
create or replace function public.update_customer(p_customer uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_c public.customers;
begin
  select * into v_c from public.customers where id = p_customer;
  if v_c.id is null then
    raise exception 'Client introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_c.company_id, 'customers.manage');
  update public.customers set
    name = coalesce(nullif(btrim(p_data ->> 'name'), ''), name),
    kind = coalesce(nullif(p_data ->> 'kind', '')::public.customer_kind, kind),
    phone = case when p_data ? 'phone' then nullif(btrim(p_data ->> 'phone'), '') else phone end,
    address = case when p_data ? 'address' then nullif(btrim(p_data ->> 'address'), '') else address end,
    country = case when p_data ? 'country' then nullif(btrim(p_data ->> 'country'), '') else country end,
    city = case when p_data ? 'city' then nullif(btrim(p_data ->> 'city'), '') else city end,
    email = case when p_data ? 'email' then nullif(lower(btrim(p_data ->> 'email')), '') else email end,
    contact_person = case when p_data ? 'contact_person' then nullif(btrim(p_data ->> 'contact_person'), '') else contact_person end,
    currency = coalesce(nullif(p_data ->> 'currency', '')::public.currency_code, currency),
    payment_terms = case when p_data ? 'payment_terms' then nullif(btrim(p_data ->> 'payment_terms'), '') else payment_terms end,
    payment_days = coalesce(nullif(p_data ->> 'payment_days', '')::int, payment_days),
    credit_limit = case when p_data ? 'credit_limit' then nullif(p_data ->> 'credit_limit', '')::numeric else credit_limit end,
    notes = case when p_data ? 'notes' then nullif(btrim(p_data ->> 'notes'), '') else notes end
  where id = p_customer;
end;
$$;

create or replace function public.set_customer_status(p_customer uuid, p_active boolean, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.customers where id = p_customer;
  if v_company is null then
    raise exception 'Client introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_company, 'customers.manage');
  if char_length(coalesce(btrim(p_reason), '')) < 3 then
    raise exception 'Le motif est obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.customers set status = case when p_active then 'active' else 'suspended' end::public.record_status,
    status_reason = btrim(p_reason) where id = p_customer;
end;
$$;

create or replace function public.save_sale_price(p_company uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := gen_random_uuid();
begin
  perform app.assert_permission(auth.uid(), p_company, 'sales.prices');
  insert into public.sale_prices (id, company_id, kind, price, currency, quality, state, max_humidity, zone_id, customer_id, min_kg,
    valid_from, valid_to, notes, created_by)
  values (v_id, p_company, (p_data ->> 'kind')::public.sale_price_kind, (p_data ->> 'price')::numeric,
    (p_data ->> 'currency')::public.currency_code, nullif(p_data ->> 'quality', '')::public.cocoa_quality,
    nullif(p_data ->> 'state', '')::public.stock_state, nullif(p_data ->> 'max_humidity', '')::numeric,
    nullif(p_data ->> 'zone_id', '')::uuid, nullif(p_data ->> 'customer_id', '')::uuid, nullif(p_data ->> 'min_kg', '')::numeric,
    coalesce(nullif(p_data ->> 'valid_from', '')::date, current_date), nullif(p_data ->> 'valid_to', '')::date,
    nullif(btrim(p_data ->> 'notes'), ''), auth.uid());
  return v_id;
end;
$$;

create or replace function public.cancel_sale_price(p_price uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.sale_prices where id = p_price and cancelled_at is null;
  if v_company is null then
    raise exception 'Prix introuvable ou déjà retiré.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_company, 'sales.prices');
  update public.sale_prices set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = nullif(btrim(p_reason), '')
  where id = p_price;
end;
$$;

-- Modification d'un brouillon avant validation (prix, remise, frais, quantité…).
create or replace function public.update_sale_draft(p_sale uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_s public.sales;
  v_qty numeric;
  v_price numeric;
  v_discount numeric;
  v_fees numeric;
  v_gross numeric;
begin
  select * into v_s from public.sales where id = p_sale for update;
  if v_s.id is null then
    raise exception 'Vente introuvable.' using errcode = 'P0002';
  end if;
  if v_s.status <> 'draft' then
    raise exception 'Seul un brouillon se modifie : une vente validée se corrige par retour ou annulation.' using errcode = '22023';
  end if;
  if not (app.has_permission(v_s.company_id, 'sales.update') or (v_s.created_by = auth.uid() and app.has_permission(v_s.company_id, 'sales.create'))) then
    raise exception 'Permission « sales.update » requise.' using errcode = '42501';
  end if;
  v_qty := coalesce(nullif(p_data ->> 'quantity_kg', '')::numeric, v_s.quantity_kg);
  v_price := coalesce(nullif(p_data ->> 'unit_price', '')::numeric, v_s.unit_price);
  v_discount := coalesce(nullif(p_data ->> 'discount', '')::numeric, v_s.discount);
  v_fees := coalesce(nullif(p_data ->> 'extra_fees', '')::numeric, v_s.extra_fees);
  if v_qty <= 0 or v_qty <> round(v_qty, 3) or v_price <= 0 or v_price <> round(v_price, 4) then
    raise exception 'Quantité ou prix invalide.' using errcode = '22023';
  end if;
  perform app.assert_cost(v_discount, 'Remise');
  perform app.assert_cost(v_fees, 'Frais supplémentaires');
  v_gross := round(v_qty * v_price, 2);
  if v_discount > v_gross then
    raise exception 'La remise ne peut pas dépasser le montant brut.' using errcode = '22023';
  end if;
  if v_gross - v_discount + v_fees < v_s.paid_amount then
    raise exception 'Le nouveau montant serait inférieur aux paiements déjà reçus (%).', v_s.paid_amount using errcode = '22023';
  end if;
  update public.sales set quantity_kg = v_qty, unit_price = v_price, discount = v_discount, extra_fees = v_fees,
    gross_amount = v_gross, net_amount = v_gross - v_discount + v_fees,
    transport_cost = coalesce(nullif(p_data ->> 'transport_cost', '')::numeric, transport_cost),
    due_date = coalesce(nullif(p_data ->> 'due_date', '')::date, due_date),
    notes = case when p_data ? 'notes' then nullif(btrim(p_data ->> 'notes'), '') else notes end,
    blocked_reason = null
  where id = p_sale;
  if exists (select 1 from public.sale_lots where sale_id = p_sale) and v_qty <> v_s.quantity_kg then
    raise exception 'La vente est rattachée à des lots : modifiez la quantité en recréant la vente.' using errcode = '22023';
  end if;
  perform app.refresh_sale(p_sale);
end;
$$;

-- Annulation traçable : la sortie de stock est compensée par une régularisation, jamais effacée.
create or replace function public.cancel_sale(p_sale uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_s public.sales;
begin
  select * into v_s from public.sales where id = p_sale for update;
  if v_s.id is null or v_s.status = 'cancelled' then
    raise exception 'Vente introuvable ou déjà annulée.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_s.company_id, 'sales.cancel');
  if char_length(coalesce(btrim(p_reason), '')) < 3 then
    raise exception 'Le motif est obligatoire.' using errcode = '22023';
  end if;
  if exists (select 1 from public.sale_payments where sale_id = p_sale and status = 'active') then
    raise exception 'Des paiements sont enregistrés : annulez-les (ou remboursez) d''abord.' using errcode = '22023';
  end if;
  if exists (select 1 from public.deliveries where sale_id = p_sale and status not in ('cancelled', 'preparing', 'ready')) then
    raise exception 'Du cacao a déjà été expédié : enregistrez un retour plutôt qu''une annulation.' using errcode = '22023';
  end if;
  if exists (select 1 from public.sale_returns where sale_id = p_sale and status = 'active') then
    raise exception 'Des retours sont enregistrés sur cette vente.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  if v_s.status = 'validated' then
    perform app.lock_depot_stock(v_s.depot_id);
    perform app.insert_movement(v_s.company_id, v_s.depot_id, v_s.state, 'correction', v_s.quantity_kg,
      'sale:' || v_s.id::text || ':cancel', now(),
      jsonb_build_object('sale_id', v_s.id, 'reference', 'Annulation vente ' || v_s.number, 'reason', btrim(p_reason)));
  end if;
  update public.deliveries set status = 'cancelled', status_reason = 'Vente annulée' where sale_id = p_sale and status <> 'cancelled';
  update public.sales set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = btrim(p_reason)
  where id = p_sale;
  perform app.refresh_sale(p_sale);
end;
$$;

create or replace function public.cancel_sale_payment(p_payment uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_x public.sale_payments;
begin
  select * into v_x from public.sale_payments where id = p_payment and status = 'active';
  if v_x.id is null then
    raise exception 'Paiement introuvable ou déjà annulé.' using errcode = 'P0002';
  end if;
  perform app.assert_any_permission(v_x.company_id, array['finance.update', 'sales.validate']);
  if char_length(coalesce(btrim(p_reason), '')) < 3 then
    raise exception 'Le motif est obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.sale_payments set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = btrim(p_reason)
  where id = p_payment;
  perform app.refresh_sale(v_x.sale_id);
end;
$$;

-- Décision sur un retour (après contrôle). Seule la réintégration remet le cacao en stock.
create or replace function public.decide_return(p_return uuid, p_decision public.return_decision, p_notes text default null,
  p_amount numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_r public.sale_returns;
  v_s public.sales;
begin
  select * into v_r from public.sale_returns where id = p_return and status = 'active' for update;
  if v_r.id is null then
    raise exception 'Retour introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_r.company_id, 'sales.validate');
  if v_r.decision not in ('pending', 'quarantine', 'recheck') then
    raise exception 'Une décision définitive a déjà été prise pour le retour %.', v_r.number using errcode = '22023';
  end if;
  if p_decision = 'pending' then
    raise exception 'Choisissez une décision.' using errcode = '22023';
  end if;
  select * into v_s from public.sales where id = v_r.sale_id for update;
  if p_decision in ('refund', 'credit_note') then
    perform app.assert_money(p_amount, 'Montant');
    if p_amount > v_s.net_amount - v_s.credited_amount then
      raise exception 'Montant supérieur à ce qui reste facturé (%).', v_s.net_amount - v_s.credited_amount using errcode = '22023';
    end if;
  elsif p_amount is not null then
    raise exception 'Un montant n''est attendu que pour un remboursement ou un avoir.' using errcode = '22023';
  end if;
  if p_decision in ('loss', 'reintegrate', 'refund', 'credit_note') and char_length(coalesce(btrim(p_notes), '')) < 3
     and p_decision = 'loss' then
    raise exception 'Expliquez la perte.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', coalesce(btrim(p_notes), ''), true);
  update public.sale_returns set decision = p_decision, decision_notes = nullif(btrim(p_notes), ''), amount = p_amount,
    decided_by = auth.uid(), decided_at = now(),
    credit_number = case when p_decision = 'credit_note' then app.next_number(v_r.company_id, 'credit_note', 'AVO-') end
  where id = p_return;
  if p_decision = 'reintegrate' then
    perform app.lock_depot_stock(v_r.depot_id);
    perform app.insert_movement(v_r.company_id, v_r.depot_id, v_s.state, 'return_in', v_r.quantity_kg,
      'sale_return:' || v_r.id::text, now(),
      jsonb_build_object('sale_id', v_s.id, 'sale_return_id', v_r.id, 'reference', 'Retour ' || v_r.number || ' (vente ' || v_s.number || ')',
                         'reason', coalesce(nullif(btrim(p_notes), ''), 'Contrôlé et accepté')));
  end if;
  perform app.refresh_sale(v_s.id);
end;
$$;

create or replace function public.set_receivable_dispute(p_sale uuid, p_disputed boolean, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.customer_receivables where sale_id = p_sale;
  if v_company is null then
    raise exception 'Créance introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_any_permission(v_company, array['sales.validate', 'finance.validate']);
  if char_length(coalesce(btrim(p_reason), '')) < 3 then
    raise exception 'Le motif est obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.customer_receivables set disputed = p_disputed, dispute_reason = btrim(p_reason) where sale_id = p_sale;
end;
$$;

create or replace function public.add_receivable_reminder(p_sale uuid, p_channel text, p_notes text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.customer_receivables where sale_id = p_sale and balance > 0;
  if v_company is null then
    raise exception 'Créance introuvable ou déjà réglée.' using errcode = 'P0002';
  end if;
  perform app.assert_any_permission(v_company, array['sales.payments', 'finance.payments', 'sales.create']);
  insert into public.receivable_reminders (company_id, sale_id, channel, notes, created_by)
  values (v_company, p_sale, coalesce(nullif(p_channel, ''), 'appel'), nullif(btrim(p_notes), ''), auth.uid());
end;
$$;

-- ---------------------------------------------------------------------
-- 11. Lectures : marge, traçabilité, relevé, tableau de bord, rapports
-- ---------------------------------------------------------------------
create or replace function public.sale_margin(p_sale uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.sales;
begin
  select * into v_s from public.sales where id = p_sale;
  if v_s.id is null or not app.can_see_sale(v_s.company_id, v_s.depot_id, v_s.seller_id) then
    raise exception 'Vente introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_s.company_id, 'sales.margins');
  return app.sale_margin_data(p_sale);
end;
$$;

-- Du client final jusqu'au cacao acheté : lots → achats → fournisseurs.
create or replace function public.sale_traceability(p_sale uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.sales;
begin
  select * into v_s from public.sales where id = p_sale;
  if v_s.id is null or not app.can_see_sale(v_s.company_id, v_s.depot_id, v_s.seller_id) then
    raise exception 'Vente introuvable.' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'lots', coalesce((select jsonb_agg(jsonb_build_object('lot_id', d.id, 'number', d.number, 'quantity_kg', sl.quantity_kg::text,
        'final_kg', d.final_kg::text, 'status', d.status,
        'purchases', coalesce((select jsonb_agg(jsonb_build_object('purchase_id', p.id, 'number', p.number, 'purchased_at', p.purchased_at,
            'supplier', s.name, 'supplier_code', s.code, 'quantity_kg', a.quantity_kg::text) order by p.purchased_at)
          from public.lot_purchases a join public.purchases p on p.id = a.purchase_id join public.suppliers s on s.id = p.supplier_id
          where a.lot_id = d.id and a.status = 'active'), '[]'::jsonb)) order by d.number)
      from public.sale_lots sl join public.drying_lots d on d.id = sl.lot_id where sl.sale_id = p_sale), '[]'::jsonb),
    'depot', app.depot_label(v_s.depot_id),
    'note', case when exists (select 1 from public.sale_lots where sale_id = p_sale) then null
                 else 'Vente prise dans le stock du dépôt sans lot précisé : l''origine exacte n''est pas tracée.' end);
end;
$$;

create or replace function public.customer_statement(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_c public.customers;
begin
  select * into v_c from public.customers where id = p_customer;
  if v_c.id is null or not app.has_sales_access(v_c.company_id) then
    raise exception 'Client introuvable.' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'sales', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'number', s.number, 'sold_at', s.sold_at, 'quantity_kg', s.quantity_kg::text,
        'net_amount', s.net_amount::text, 'paid_amount', s.paid_amount::text, 'credited_amount', s.credited_amount::text,
        'balance', s.balance::text, 'currency', s.currency, 'due_date', s.due_date) order by s.sold_at)
      from public.sales s where s.customer_id = p_customer and s.status = 'validated'
        and app.can_see_sale(s.company_id, s.depot_id, s.seller_id)), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('receipt_number', p.receipt_number, 'paid_at', p.paid_at, 'amount', p.amount::text,
        'currency', p.currency, 'amount_applied', p.amount_applied::text, 'method', p.method, 'sale_number', s.number) order by p.paid_at)
      from public.sale_payments p join public.sales s on s.id = p.sale_id
      where s.customer_id = p_customer and p.status = 'active' and app.can_see_sale(s.company_id, s.depot_id, s.seller_id)), '[]'::jsonb),
    'totals', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'billed', billed::text, 'paid', paid::text,
        'credited', credited::text, 'balance', balance::text))
      from (select s.currency, sum(s.net_amount) billed, sum(s.paid_amount) paid, sum(s.credited_amount) credited, sum(s.balance) balance
            from public.sales s where s.customer_id = p_customer and s.status = 'validated'
              and app.can_see_sale(s.company_id, s.depot_id, s.seller_id) group by s.currency) t), '[]'::jsonb));
end;
$$;

-- Filtres communs du tableau de bord et des rapports.
create or replace function app.sales_in_scope(p_company uuid, p_from date, p_to date, p_filters jsonb)
returns setof public.sales language sql stable security definer set search_path = '' as $$
  select s.* from public.sales s
  where s.company_id = p_company and s.status = 'validated'
    and s.sold_at::date between coalesce(p_from, '1900-01-01') and coalesce(p_to, '2999-12-31')
    and app.can_see_sale(s.company_id, s.depot_id, s.seller_id)
    and (nullif(p_filters ->> 'depot_id', '') is null or s.depot_id = (p_filters ->> 'depot_id')::uuid)
    and (nullif(p_filters ->> 'customer_id', '') is null or s.customer_id = (p_filters ->> 'customer_id')::uuid)
    and (nullif(p_filters ->> 'seller_id', '') is null or s.seller_id = (p_filters ->> 'seller_id')::uuid)
    and (nullif(p_filters ->> 'quality', '') is null or s.quality = (p_filters ->> 'quality')::public.cocoa_quality)
    and (nullif(p_filters ->> 'currency', '') is null or s.currency = (p_filters ->> 'currency')::public.currency_code)
    and (nullif(p_filters ->> 'lot_id', '') is null
         or exists (select 1 from public.sale_lots sl where sl.sale_id = s.id and sl.lot_id = (p_filters ->> 'lot_id')::uuid));
$$;

create or replace function public.sales_dashboard(p_company uuid, p_from date default null, p_to date default null,
  p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_margins boolean;
  v_rows jsonb;
begin
  if not app.has_sales_access(p_company) then
    raise exception 'Permission « sales.read » requise.' using errcode = '42501';
  end if;
  v_margins := app.has_permission(p_company, 'sales.margins');
  with s as (select * from app.sales_in_scope(p_company, p_from, p_to, coalesce(p_filters, '{}'::jsonb))),
  m as (select s.id, s.currency, case when v_margins then app.sale_margin_data(s.id) end as d from s),
  left_kg as (select s.id, s.quantity_kg - coalesce((select sum(case when d.status = 'cancelled' then 0
                when d.status = 'partially_delivered' then d.received_kg else d.shipped_kg end) from public.deliveries d where d.sale_id = s.id), 0) as kg
              from s),
  per as (
    select s.currency,
      count(*) as sales_count, sum(s.quantity_kg) as kg, sum(s.net_amount - s.credited_amount) as revenue,
      sum(s.paid_amount) as collected, sum(s.balance) as receivables,
      count(*) filter (where s.balance > 0) as credit_sales, count(*) filter (where s.balance = 0) as paid_sales,
      count(*) filter (where (select kg from left_kg where left_kg.id = s.id) > 0) as awaiting_delivery,
      coalesce(sum((select coalesce(sum(r.quantity_kg), 0) from public.sale_returns r where r.sale_id = s.id and r.status = 'active')), 0) as returned_kg
    from s group by s.currency)
  select coalesce(jsonb_agg(jsonb_build_object('currency', per.currency, 'sales_count', per.sales_count, 'kg', per.kg::text,
      'revenue', per.revenue::text, 'avg_price', case when per.kg > 0 then round(per.revenue / per.kg, 4)::text end,
      'collected', per.collected::text, 'receivables', per.receivables::text, 'credit_sales', per.credit_sales,
      'paid_sales', per.paid_sales, 'awaiting_delivery', per.awaiting_delivery, 'returned_kg', per.returned_kg::text,
      'margin_estimated', case when v_margins then (select sum((m.d ->> 'margin')::numeric) from m where m.currency = per.currency
                                                       and m.d ->> 'kind' = 'estimated')::text end,
      'margin_actual', case when v_margins then (select sum((m.d ->> 'margin')::numeric) from m where m.currency = per.currency
                                                    and m.d ->> 'kind' = 'actual')::text end,
      'margin_unknown', case when v_margins then (select count(*) from m where m.currency = per.currency and m.d ->> 'margin' is null) end)), '[]'::jsonb)
    into v_rows from per;
  return jsonb_build_object('by_currency', v_rows, 'margins_visible', v_margins,
    'cash_in_period', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'amount', amount::text)) from (
        select p.currency, sum(p.amount) as amount from public.sale_payments p join public.sales s on s.id = p.sale_id
        where p.company_id = p_company and p.status = 'active'
          and p.paid_at::date between coalesce(p_from, '1900-01-01') and coalesce(p_to, '2999-12-31')
          and app.can_see_sale(s.company_id, s.depot_id, s.seller_id) group by p.currency) t), '[]'::jsonb),
    'note', 'Le chiffre d''affaires n''est pas un bénéfice ; les ventes à crédit ne sont comptées en encaissements qu''une fois payées.');
end;
$$;

create or replace function public.sales_report(p_company uuid, p_from date, p_to date, p_group text default 'month',
  p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_trunc text := case when p_group in ('day', 'week', 'month', 'year') then p_group else 'month' end;
  v_margins boolean;
begin
  if not app.has_sales_access(p_company) then
    raise exception 'Permission « sales.read » requise.' using errcode = '42501';
  end if;
  v_margins := app.has_permission(p_company, 'sales.margins');
  return (
    with s as (select * from app.sales_in_scope(p_company, p_from, p_to, coalesce(p_filters, '{}'::jsonb)))
    select jsonb_build_object(
      'periods', coalesce((select jsonb_agg(x order by x ->> 'period', x ->> 'currency') from (
          select jsonb_build_object('period', to_char(date_trunc(v_trunc, s.sold_at), case v_trunc when 'year' then 'YYYY' when 'month' then 'YYYY-MM' else 'YYYY-MM-DD' end),
            'currency', s.currency, 'count', count(*), 'kg', sum(s.quantity_kg)::text, 'revenue', sum(s.net_amount - s.credited_amount)::text,
            'avg_price', round(sum(s.net_amount - s.credited_amount) / nullif(sum(s.quantity_kg), 0), 4)::text,
            'margin', case when v_margins then sum((app.sale_margin_data(s.id) ->> 'margin')::numeric)::text end) as x
          from s group by date_trunc(v_trunc, s.sold_at), s.currency) q), '[]'::jsonb),
      'top_customers', coalesce((select jsonb_agg(x) from (
          select jsonb_build_object('customer_id', c.id, 'name', c.name, 'code', c.code, 'currency', s.currency, 'count', count(*),
            'kg', sum(s.quantity_kg)::text, 'revenue', sum(s.net_amount - s.credited_amount)::text, 'balance', sum(s.balance)::text) as x
          from s join public.customers c on c.id = s.customer_id group by c.id, c.name, c.code, s.currency
          order by sum(s.net_amount - s.credited_amount) desc limit 20) q), '[]'::jsonb),
      'by_quality', coalesce((select jsonb_agg(x) from (select jsonb_build_object('quality', coalesce(s.quality::text, 'non précisée'), 'currency', s.currency,
            'kg', sum(s.quantity_kg)::text, 'revenue', sum(s.net_amount - s.credited_amount)::text,
            'avg_price', round(sum(s.net_amount - s.credited_amount) / nullif(sum(s.quantity_kg), 0), 4)::text) as x
          from s group by s.quality, s.currency) q), '[]'::jsonb),
      'by_depot', coalesce((select jsonb_agg(x) from (select jsonb_build_object('depot', app.depot_label(s.depot_id), 'currency', s.currency,
            'kg', sum(s.quantity_kg)::text, 'revenue', sum(s.net_amount - s.credited_amount)::text) as x
          from s group by s.depot_id, s.currency) q), '[]'::jsonb),
      'by_seller', coalesce((select jsonb_agg(x) from (select jsonb_build_object('seller_id', s.seller_id,
            'name', coalesce((select full_name from public.profiles where id = s.seller_id), '?'), 'currency', s.currency,
            'count', count(*), 'kg', sum(s.quantity_kg)::text, 'revenue', sum(s.net_amount - s.credited_amount)::text) as x
          from s group by s.seller_id, s.currency) q), '[]'::jsonb),
      'debtors', coalesce((select jsonb_agg(x) from (
          select jsonb_build_object('customer_id', c.id, 'name', c.name, 'phone', c.phone, 'currency', r.currency,
            'balance', sum(r.balance)::text, 'oldest_due', min(r.due_date),
            'overdue', sum(r.balance) filter (where r.due_date < current_date)::text, 'disputed', bool_or(r.disputed)) as x
          from public.customer_receivables r join public.customers c on c.id = r.customer_id join public.sales sa on sa.id = r.sale_id
          where r.company_id = p_company and r.balance > 0 and app.can_see_sale(sa.company_id, sa.depot_id, sa.seller_id)
          group by c.id, c.name, c.phone, r.currency order by sum(r.balance) desc) q), '[]'::jsonb),
      'late_deliveries', coalesce((select jsonb_agg(jsonb_build_object('delivery_id', d.id, 'number', d.number, 'sale_number', sa.number,
            'customer', c.name, 'expected_at', d.expected_at, 'status', d.status, 'shipped_kg', d.shipped_kg::text))
          from public.deliveries d join public.sales sa on sa.id = d.sale_id join public.customers c on c.id = sa.customer_id
          where d.company_id = p_company and d.expected_at < now() and d.status in ('preparing', 'ready', 'shipped', 'in_transit')
            and app.can_see_sale(sa.company_id, sa.depot_id, sa.seller_id)), '[]'::jsonb),
      'margins', case when v_margins then coalesce((select jsonb_agg(x order by x ->> 'sold_at' desc) from (
          select jsonb_build_object('sale_id', s.id, 'number', s.number, 'sold_at', s.sold_at, 'currency', s.currency,
            'customer', (select name from public.customers where id = s.customer_id)) || coalesce(app.sale_margin_data(s.id), '{}'::jsonb) as x
          from s) q), '[]'::jsonb) end,
      'margins_visible', v_margins));
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.update_customer(uuid, jsonb)',
    'public.set_customer_status(uuid, boolean, text)',
    'public.save_sale_price(uuid, jsonb)',
    'public.cancel_sale_price(uuid, text)',
    'public.update_sale_draft(uuid, jsonb)',
    'public.cancel_sale(uuid, text)',
    'public.cancel_sale_payment(uuid, text)',
    'public.decide_return(uuid, public.return_decision, text, numeric)',
    'public.set_receivable_dispute(uuid, boolean, text)',
    'public.add_receivable_reminder(uuid, text, text)',
    'public.sale_margin(uuid)',
    'public.sale_traceability(uuid)',
    'public.customer_statement(uuid)',
    'public.sales_dashboard(uuid, date, date, jsonb)',
    'public.sales_report(uuid, date, date, text, jsonb)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
