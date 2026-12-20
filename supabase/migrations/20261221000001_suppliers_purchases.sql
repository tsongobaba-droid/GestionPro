-- =====================================================================
-- CACAO PROFIT — Migration 11 (Prompt 4) : fournisseurs, zones détaillées,
-- caisses, avances fournisseurs, achats de cacao, régularisations, paiements.
--
-- Principes :
--  * Toute écriture passe par des fonctions serveur (aucun INSERT/UPDATE direct
--    depuis l'application) : calculs, prix, permissions et soldes revérifiés ici.
--  * Rien n'est supprimé : annulation avec motif, historique dans audit_logs.
--  * Les identifiants des opérations hors connexion sont générés par le téléphone
--    (idempotence assurée par sync_operations).
--  * Montant total = round((brut − tare) × prix, 2) ; solde = total − avance − payé,
--    garantis par des contraintes CHECK (impossible d'enregistrer une incohérence).
--  * Une avance versée est une créance sur le fournisseur, PAS une dépense.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Permission « avances » et rôles de départ
-- ---------------------------------------------------------------------
insert into public.permissions (code, module, description, read_only, sort) values
  ('advances.manage', 'achats', 'Remettre et régulariser des avances aux fournisseurs', false, 59)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_code)
select r.id, 'advances.manage'
from public.roles r
where r.is_system and r.code in ('administrateur', 'gestionnaire', 'responsable_financier', 'acheteur')
on conflict do nothing;

-- Le gestionnaire peut aussi corriger les achats de ses équipes.
insert into public.role_permissions (role_id, permission_code)
select r.id, 'purchases.update'
from public.roles r
where r.is_system and r.code = 'gestionnaire'
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 2. Types
-- ---------------------------------------------------------------------
create type public.supplier_category as enum ('producteur', 'collecteur', 'intermediaire', 'commercant', 'autre');
create type public.payment_method   as enum ('especes', 'banque', 'mobile_money', 'autre');
create type public.purchase_mode    as enum ('terrain', 'depot', 'livraison', 'autre');
create type public.cocoa_quality    as enum ('bonne', 'moyenne', 'mauvaise');
create type public.purchase_status  as enum ('validated', 'pending_approval', 'rejected', 'cancelled');
create type public.cash_account_kind as enum ('caisse', 'banque', 'mobile_money');

-- ---------------------------------------------------------------------
-- 3. Zones : informations complètes (Prompt 4 §3)
-- ---------------------------------------------------------------------
alter table public.zones
  add column code                  text check (code is null or code ~ '^[A-Za-z0-9_-]{1,20}$'),
  add column responsible_id        uuid,
  add column default_depot_id      uuid,
  add column transport_cost_per_kg numeric(18,4) check (transport_cost_per_kg is null or transport_cost_per_kg >= 0),
  add column transport_currency    public.currency_code,
  add constraint zones_responsible_fk foreign key (company_id, responsible_id)
    references public.company_users (company_id, user_id),
  add constraint zones_depot_fk foreign key (company_id, default_depot_id)
    references public.depots (company_id, id),
  add constraint zones_transport_currency_chk check ((transport_cost_per_kg is null) = (transport_currency is null));
create unique index zones_company_code_key on public.zones (company_id, upper(code)) where code is not null;

grant insert (code, responsible_id, default_depot_id, transport_cost_per_kg, transport_currency) on public.zones to authenticated;
grant update (code, responsible_id, default_depot_id, transport_cost_per_kg, transport_currency) on public.zones to authenticated;

-- ---------------------------------------------------------------------
-- 4. Numérotation automatique (par entreprise, type et année)
-- ---------------------------------------------------------------------
create table public.company_counters (
  company_id uuid not null references public.companies (id) on delete cascade,
  kind       text not null,
  year       int  not null,
  last_value int  not null default 0,
  primary key (company_id, kind, year)
);
alter table public.company_counters enable row level security;
grant all on public.company_counters to service_role;

create or replace function app.next_number(p_company uuid, p_kind text, p_prefix text, p_yearly boolean default true)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_year int := case when p_yearly then extract(year from now())::int else 0 end;
  v_n int;
begin
  insert into public.company_counters (company_id, kind, year, last_value)
  values (p_company, p_kind, v_year, 1)
  on conflict (company_id, kind, year) do update set last_value = public.company_counters.last_value + 1
  returning last_value into v_n;
  return p_prefix || case when p_yearly then v_year::text || '-' else '' end || lpad(v_n::text, 5, '0');
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Caisses et comptes (détaillés au module finances)
-- ---------------------------------------------------------------------
create table public.cash_accounts (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 2 and 80),
  kind       public.cash_account_kind not null default 'caisse',
  currency   public.currency_code not null,
  status     public.record_status not null default 'active',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, id)
);
create unique index cash_accounts_name_key on public.cash_accounts (company_id, lower(name));

-- ---------------------------------------------------------------------
-- 6. Fournisseurs et producteurs (Prompt 4 §2)
-- ---------------------------------------------------------------------
create table public.suppliers (
  id                uuid primary key, -- généré par le téléphone (création possible hors ligne)
  company_id        uuid not null references public.companies (id) on delete cascade,
  code              text not null,
  name              text not null check (char_length(btrim(name)) between 2 and 120),
  phone             text check (phone is null or phone ~ '^[0-9+ ().-]{6,25}$'),
  address           text check (address is null or char_length(address) <= 200),
  zone_id           uuid,
  category          public.supplier_category not null default 'producteur',
  notes             text check (notes is null or char_length(notes) <= 1000),
  status            public.record_status not null default 'active',
  status_reason     text,
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  client_created_at timestamptz,
  unique (company_id, id),
  unique (company_id, code),
  foreign key (company_id, zone_id) references public.zones (company_id, id)
);
create index suppliers_company_name_idx on public.suppliers (company_id, lower(name));
create index suppliers_company_phone_idx on public.suppliers (company_id, phone);

-- ---------------------------------------------------------------------
-- 7. Avances aux fournisseurs (Prompt 4 §4)
-- ---------------------------------------------------------------------
create table public.supplier_advances (
  id                uuid primary key,
  company_id        uuid not null references public.companies (id) on delete cascade,
  number            text not null,
  supplier_id       uuid not null,
  advance_date      date not null,
  amount            numeric(18,2) not null check (amount > 0),
  currency          public.currency_code not null,
  method            public.payment_method not null,
  method_label      text check (method_label is null or char_length(method_label) <= 60),
  account_id        uuid,
  given_by          uuid not null,
  reason            text not null check (char_length(btrim(reason)) between 3 and 300),
  receipt_ref       text check (receipt_ref is null or char_length(receipt_ref) <= 60),
  notes             text check (notes is null or char_length(notes) <= 500),
  settled_amount    numeric(18,2) not null default 0 check (settled_amount >= 0),
  remaining_amount  numeric(18,2) generated always as (amount - settled_amount) stored,
  budget_id         uuid references public.buyer_budgets (id),
  status            text not null default 'active' check (status in ('active', 'cancelled')),
  created_at        timestamptz not null default now(),
  client_created_at timestamptz,
  cancelled_at      timestamptz,
  cancelled_by      uuid references auth.users (id) on delete set null,
  cancel_reason     text,
  unique (company_id, id),
  unique (company_id, number),
  -- Une avance ne peut jamais être déduite au-delà de son montant.
  check (settled_amount <= amount),
  check ((status = 'cancelled') = (cancelled_at is not null)),
  foreign key (company_id, supplier_id) references public.suppliers (company_id, id),
  foreign key (company_id, given_by) references public.company_users (company_id, user_id),
  foreign key (company_id, account_id) references public.cash_accounts (company_id, id)
);
create index supplier_advances_supplier_idx on public.supplier_advances (company_id, supplier_id, advance_date);

-- ---------------------------------------------------------------------
-- 8. Achats de cacao (Prompt 4 §5-6)
-- ---------------------------------------------------------------------
create table public.purchases (
  id                uuid primary key,
  company_id        uuid not null references public.companies (id) on delete cascade,
  number            text not null,
  purchased_at      timestamptz not null,
  supplier_id       uuid not null,
  zone_id           uuid,
  buyer_id          uuid not null,
  depot_id          uuid,
  mode              public.purchase_mode not null default 'terrain',
  gross_kg          numeric(14,3) not null check (gross_kg > 0),
  tare_kg           numeric(14,3) not null default 0 check (tare_kg >= 0),
  net_kg            numeric(14,3) generated always as (gross_kg - tare_kg) stored,
  unit              text not null default 'kg' check (unit = 'kg'),
  humidity_pct      numeric(5,2) check (humidity_pct is null or humidity_pct between 0 and 100),
  quality           public.cocoa_quality,
  impurities        boolean not null default false,
  quality_notes     text check (quality_notes is null or char_length(quality_notes) <= 500),
  unit_price        numeric(18,4) not null check (unit_price > 0),
  currency          public.currency_code not null,
  total_amount      numeric(18,2) not null,
  advance_applied   numeric(18,2) not null default 0 check (advance_applied >= 0),
  paid_amount       numeric(18,2) not null default 0 check (paid_amount >= 0),
  balance           numeric(18,2) generated always as (total_amount - advance_applied - paid_amount) stored,
  status            public.purchase_status not null default 'validated',
  price_level       text not null check (price_level in ('no_rule', 'ok', 'above_indicative', 'above_max')),
  price_rule_id     uuid references public.price_rules (id),
  indicative_price  numeric(18,2),
  max_price         numeric(18,2),
  approval_id       uuid unique references public.price_approvals (id),
  notes             text check (notes is null or char_length(notes) <= 1000),
  attachments       text[] not null default '{}',
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  client_created_at timestamptz,
  cancelled_at      timestamptz,
  cancelled_by      uuid references auth.users (id) on delete set null,
  cancel_reason     text,
  unique (company_id, id),
  unique (company_id, number),
  check (gross_kg > tare_kg),
  -- Formules du cahier des charges, garanties par la base.
  check (total_amount = round((gross_kg - tare_kg) * unit_price, 2)),
  check (advance_applied + paid_amount <= total_amount),
  check ((status = 'cancelled') = (cancelled_at is not null)),
  foreign key (company_id, supplier_id) references public.suppliers (company_id, id),
  foreign key (company_id, zone_id) references public.zones (company_id, id),
  foreign key (company_id, buyer_id) references public.company_users (company_id, user_id),
  foreign key (company_id, depot_id) references public.depots (company_id, id)
);
create index purchases_company_date_idx on public.purchases (company_id, purchased_at desc);
create index purchases_supplier_idx on public.purchases (company_id, supplier_id, purchased_at desc);
create index purchases_buyer_idx on public.purchases (company_id, buyer_id, purchased_at desc);

-- Imputation d'une avance sur un achat (chaque régularisation est une ligne distincte).
create table public.advance_regularizations (
  id            uuid primary key,
  company_id    uuid not null references public.companies (id) on delete cascade,
  advance_id    uuid not null,
  purchase_id   uuid not null,
  amount        numeric(18,2) not null check (amount > 0),
  status        text not null default 'active' check (status in ('active', 'cancelled')),
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  cancelled_at  timestamptz,
  cancelled_by  uuid references auth.users (id) on delete set null,
  cancel_reason text,
  check ((status = 'cancelled') = (cancelled_at is not null)),
  foreign key (company_id, advance_id) references public.supplier_advances (company_id, id),
  foreign key (company_id, purchase_id) references public.purchases (company_id, id)
);
-- Une même avance n'est imputée qu'une fois sur un même achat.
create unique index advance_regularizations_pair_key on public.advance_regularizations (advance_id, purchase_id)
  where status = 'active';
create index advance_regularizations_purchase_idx on public.advance_regularizations (purchase_id);

-- Paiements d'un achat : chaque paiement est une opération distincte (Prompt 4 §8).
create table public.purchase_payments (
  id                uuid primary key,
  company_id        uuid not null references public.companies (id) on delete cascade,
  purchase_id       uuid not null,
  paid_at           timestamptz not null,
  amount            numeric(18,2) not null check (amount > 0),
  currency          public.currency_code not null,
  -- Conversion éventuelle vers la devise de l'achat : taux et date conservés, jamais recalculés.
  exchange_rate     numeric(20,8) check (exchange_rate is null or exchange_rate > 0),
  rate_date         date,
  amount_applied    numeric(18,2) not null check (amount_applied > 0),
  method            public.payment_method not null,
  method_label      text check (method_label is null or char_length(method_label) <= 60),
  account_id        uuid,
  paid_by           uuid not null,
  reference         text check (reference is null or char_length(reference) <= 60),
  notes             text check (notes is null or char_length(notes) <= 500),
  budget_id         uuid references public.buyer_budgets (id),
  status            text not null default 'active' check (status in ('active', 'cancelled')),
  created_at        timestamptz not null default now(),
  client_created_at timestamptz,
  cancelled_at      timestamptz,
  cancelled_by      uuid references auth.users (id) on delete set null,
  cancel_reason     text,
  check ((status = 'cancelled') = (cancelled_at is not null)),
  check ((exchange_rate is null) = (rate_date is null)),
  foreign key (company_id, purchase_id) references public.purchases (company_id, id),
  foreign key (company_id, paid_by) references public.company_users (company_id, user_id),
  foreign key (company_id, account_id) references public.cash_accounts (company_id, id)
);
create index purchase_payments_purchase_idx on public.purchase_payments (purchase_id, paid_at);

-- ---------------------------------------------------------------------
-- 9. Déclencheurs : dates, verrou d'entreprise, audit
-- ---------------------------------------------------------------------
create trigger cash_accounts_updated_at before update on public.cash_accounts for each row execute function app.set_updated_at();
create trigger suppliers_updated_at before update on public.suppliers for each row execute function app.set_updated_at();
create trigger purchases_updated_at before update on public.purchases for each row execute function app.set_updated_at();

create trigger cash_accounts_company_lock before update on public.cash_accounts for each row execute function app.prevent_company_change();
create trigger suppliers_company_lock before update on public.suppliers for each row execute function app.prevent_company_change();
create trigger supplier_advances_company_lock before update on public.supplier_advances for each row execute function app.prevent_company_change();
create trigger purchases_company_lock before update on public.purchases for each row execute function app.prevent_company_change();
create trigger advance_regularizations_company_lock before update on public.advance_regularizations for each row execute function app.prevent_company_change();
create trigger purchase_payments_company_lock before update on public.purchase_payments for each row execute function app.prevent_company_change();

create trigger audit_cash_accounts after insert or update or delete on public.cash_accounts for each row execute function app.audit_row();
create trigger audit_suppliers after insert or update or delete on public.suppliers for each row execute function app.audit_row();
create trigger audit_supplier_advances after insert or update or delete on public.supplier_advances for each row execute function app.audit_row();
create trigger audit_purchases after insert or update or delete on public.purchases for each row execute function app.audit_row();
create trigger audit_advance_regularizations after insert or update or delete on public.advance_regularizations for each row execute function app.audit_row();
create trigger audit_purchase_payments after insert or update or delete on public.purchase_payments for each row execute function app.audit_row();

-- ---------------------------------------------------------------------
-- 10. Portée de lecture
-- ---------------------------------------------------------------------
-- Achats : tous (purchases.read), les siens, ou ceux des acheteurs supervisés.
create or replace function app.can_see_buyer_ops(p_company uuid, p_buyer uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission(p_company, 'purchases.read')
      or (p_buyer = auth.uid() and app.is_member(p_company))
      or app.supervises(p_company, p_buyer);
$$;

create or replace function app.can_see_suppliers(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission(p_company, 'suppliers.read')
      or app.has_permission(p_company, 'purchases.create')
      or app.has_permission(p_company, 'advances.manage');
$$;

alter table public.cash_accounts           enable row level security;
alter table public.suppliers               enable row level security;
alter table public.supplier_advances       enable row level security;
alter table public.purchases               enable row level security;
alter table public.advance_regularizations enable row level security;
alter table public.purchase_payments       enable row level security;

create policy cash_accounts_select on public.cash_accounts for select to authenticated
  using (app.is_member(company_id));
create policy suppliers_select on public.suppliers for select to authenticated
  using (app.can_see_suppliers(company_id));
create policy supplier_advances_select on public.supplier_advances for select to authenticated
  using (app.has_permission(company_id, 'finance.read') or app.has_permission(company_id, 'purchases.read')
         or (app.can_see_suppliers(company_id) and (app.has_permission(company_id, 'advances.manage')
                                                    or app.has_permission(company_id, 'purchases.create'))));
create policy purchases_select on public.purchases for select to authenticated
  using (app.can_see_buyer_ops(company_id, buyer_id));
create policy advance_regularizations_select on public.advance_regularizations for select to authenticated
  using (exists (select 1 from public.purchases p where p.id = purchase_id and app.can_see_buyer_ops(p.company_id, p.buyer_id))
         or app.has_permission(company_id, 'advances.manage'));
create policy purchase_payments_select on public.purchase_payments for select to authenticated
  using (exists (select 1 from public.purchases p where p.id = purchase_id and app.can_see_buyer_ops(p.company_id, p.buyer_id))
         or app.has_permission(company_id, 'finance.read'));

grant select on public.cash_accounts, public.suppliers, public.supplier_advances, public.purchases,
  public.advance_regularizations, public.purchase_payments to authenticated;
grant all on public.cash_accounts, public.suppliers, public.supplier_advances, public.purchases,
  public.advance_regularizations, public.purchase_payments to service_role;

-- ---------------------------------------------------------------------
-- 11. Recalcul des soldes (source unique, sans doublon)
-- ---------------------------------------------------------------------
create or replace function app.refresh_purchase(p_purchase uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.purchases p set
    advance_applied = coalesce((select sum(r.amount) from public.advance_regularizations r
                                where r.purchase_id = p.id and r.status = 'active'), 0),
    paid_amount     = coalesce((select sum(x.amount_applied) from public.purchase_payments x
                                where x.purchase_id = p.id and x.status = 'active'), 0)
  where p.id = p_purchase;
end;
$$;

create or replace function app.refresh_advance(p_advance uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.supplier_advances a set
    settled_amount = coalesce((select sum(r.amount) from public.advance_regularizations r
                               where r.advance_id = a.id and r.status = 'active'), 0)
  where a.id = p_advance;
end;
$$;

-- Budget consommé = paiements d'achats + avances versées par l'acheteur sur ce budget.
create or replace function app.refresh_budget(p_budget uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_budget is null then
    return;
  end if;
  update public.buyer_budgets b set
    used_amount = coalesce((select sum(x.amount) from public.purchase_payments x
                            where x.budget_id = b.id and x.status = 'active'), 0)
                + coalesce((select sum(a.amount) from public.supplier_advances a
                            where a.budget_id = b.id and a.status = 'active'), 0)
  where b.id = p_budget;
end;
$$;

-- Budget à imputer : le plus ancien budget actif qui a encore du disponible, sinon le plus récent.
create or replace function app.pick_budget(p_company uuid, p_user uuid, p_currency public.currency_code)
returns uuid language sql stable security definer set search_path = '' as $$
  select id from (
    (select id, 0 as rank, allocated_on, created_at from public.buyer_budgets
     where company_id = p_company and buyer_id = p_user and currency = p_currency and status = 'active'
       and remaining_amount > 0
     order by allocated_on, created_at limit 1)
    union all
    (select id, 1, allocated_on, created_at from public.buyer_budgets
     where company_id = p_company and buyer_id = p_user and currency = p_currency and status = 'active'
     order by allocated_on desc, created_at desc limit 1)
  ) t order by rank limit 1;
$$;

-- ---------------------------------------------------------------------
-- 12. Contrôles communs
-- ---------------------------------------------------------------------
create or replace function app.assert_money(p_value numeric, p_label text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_value is null or p_value <= 0 or p_value <> round(p_value, 2) then
    raise exception '% invalide (positif, 2 décimales maximum).', p_label using errcode = '22023';
  end if;
end;
$$;

create or replace function app.assert_account(p_company uuid, p_account uuid, p_currency public.currency_code)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_account is null then
    return;
  end if;
  if not exists (select 1 from public.cash_accounts where id = p_account and company_id = p_company
                 and status = 'active' and currency = p_currency) then
    raise exception 'Caisse ou compte invalide pour cette devise.' using errcode = '22023';
  end if;
end;
$$;

-- Imputation d'une avance (avec verrous : jamais deux fois le même argent).
create or replace function app.regularize_advance(
  p_company uuid, p_id uuid, p_advance uuid, p_purchase uuid, p_amount numeric
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_a public.supplier_advances;
  v_p public.purchases;
begin
  perform app.assert_money(p_amount, 'Montant de l''avance imputée');
  select * into v_p from public.purchases where id = p_purchase and company_id = p_company for update;
  select * into v_a from public.supplier_advances where id = p_advance and company_id = p_company for update;
  if v_p.id is null or v_a.id is null then
    raise exception 'Avance ou achat introuvable.' using errcode = 'P0002';
  end if;
  if v_p.status in ('cancelled', 'rejected') then
    raise exception 'Achat annulé ou refusé : imputation impossible.' using errcode = '22023';
  end if;
  if v_a.status <> 'active' then
    raise exception 'Avance annulée.' using errcode = '22023';
  end if;
  if v_a.supplier_id <> v_p.supplier_id then
    raise exception 'L''avance appartient à un autre fournisseur.' using errcode = '22023';
  end if;
  if v_a.currency <> v_p.currency then
    raise exception 'L''avance est en %, l''achat en % : imputation impossible.', v_a.currency, v_p.currency
      using errcode = '22023';
  end if;
  if p_amount > v_a.remaining_amount then
    raise exception 'Montant supérieur au reliquat de l''avance (%).', v_a.remaining_amount using errcode = '22023';
  end if;
  if p_amount > v_p.balance then
    raise exception 'Montant supérieur au solde de l''achat (%).', v_p.balance using errcode = '22023';
  end if;
  if exists (select 1 from public.advance_regularizations where advance_id = p_advance and purchase_id = p_purchase
             and status = 'active') then
    raise exception 'Cette avance est déjà imputée sur cet achat.' using errcode = '22023';
  end if;
  insert into public.advance_regularizations (id, company_id, advance_id, purchase_id, amount, created_by)
  values (coalesce(p_id, gen_random_uuid()), p_company, p_advance, p_purchase, p_amount, auth.uid());
  perform app.refresh_advance(p_advance);
  perform app.refresh_purchase(p_purchase);
end;
$$;

-- Paiement d'un achat (conversion éventuelle au taux enregistré du jour, conservé).
create or replace function app.record_payment(p_company uuid, p_payload jsonb, p_purchase uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_p public.purchases;
  v_amount numeric := (p_payload ->> 'amount')::numeric;
  v_currency public.currency_code;
  v_paid_at timestamptz := coalesce((p_payload ->> 'paid_at')::timestamptz, now());
  v_rate numeric;
  v_rate_date date;
  v_applied numeric;
  v_budget uuid;
  v_account uuid := nullif(p_payload ->> 'account_id', '')::uuid;
begin
  perform app.assert_money(v_amount, 'Montant payé');
  select * into v_p from public.purchases where id = p_purchase and company_id = p_company for update;
  if v_p.id is null then
    raise exception 'Achat introuvable.' using errcode = 'P0002';
  end if;
  if v_p.status in ('cancelled', 'rejected') then
    raise exception 'Achat annulé ou refusé : paiement impossible.' using errcode = '22023';
  end if;
  v_currency := coalesce(nullif(p_payload ->> 'currency', '')::public.currency_code, v_p.currency);
  if v_currency = v_p.currency then
    v_applied := v_amount;
  else
    -- Taux du jour enregistré par l'entreprise (USD → CDF), jamais recalculé ensuite.
    select rate, rate_date into v_rate, v_rate_date from public.exchange_rates
    where company_id = p_company and from_currency = 'USD' and to_currency = 'CDF' and cancelled_at is null
      and rate_date <= v_paid_at::date
    order by rate_date desc, created_at desc limit 1;
    if v_rate is null then
      raise exception 'Aucun taux de change enregistré : impossible de convertir % en %.', v_currency, v_p.currency
        using errcode = '22023';
    end if;
    v_applied := round(case when v_currency = 'USD' then v_amount * v_rate else v_amount / v_rate end, 2);
  end if;
  if v_applied > v_p.balance then
    raise exception 'Le paiement (% %) dépasse le solde restant (% %).', v_applied, v_p.currency, v_p.balance, v_p.currency
      using errcode = '22023';
  end if;
  perform app.assert_account(p_company, v_account, v_currency);
  v_budget := app.pick_budget(p_company, auth.uid(), v_currency);
  insert into public.purchase_payments (id, company_id, purchase_id, paid_at, amount, currency, exchange_rate, rate_date,
                                        amount_applied, method, method_label, account_id, paid_by, reference, notes,
                                        budget_id, client_created_at)
  values (coalesce(nullif(p_payload ->> 'id', '')::uuid, gen_random_uuid()), p_company, p_purchase, v_paid_at, v_amount,
          v_currency, v_rate, v_rate_date, v_applied,
          coalesce(nullif(p_payload ->> 'method', '')::public.payment_method, 'especes'),
          nullif(btrim(p_payload ->> 'method_label'), ''), v_account, auth.uid(),
          nullif(btrim(p_payload ->> 'reference'), ''), nullif(btrim(p_payload ->> 'notes'), ''),
          v_budget, nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  perform app.refresh_purchase(p_purchase);
  perform app.refresh_budget(v_budget);
end;
$$;

-- ---------------------------------------------------------------------
-- 13. Opérations synchronisées (hors connexion)
-- ---------------------------------------------------------------------
create or replace function app.op_supplier_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_zone uuid := nullif(p_payload ->> 'zone_id', '')::uuid;
  v_code text;
begin
  perform app.assert_permission(auth.uid(), p_company, 'suppliers.create');
  if v_zone is not null and not app.can_access_zone(p_company, v_zone) then
    raise exception 'Zone non autorisée.' using errcode = '42501';
  end if;
  v_code := app.next_number(p_company, 'supplier', 'F-', false);
  insert into public.suppliers (id, company_id, code, name, phone, address, zone_id, category, notes, created_by,
                                client_created_at)
  values ((p_payload ->> 'id')::uuid, p_company, v_code, btrim(p_payload ->> 'name'),
          nullif(btrim(p_payload ->> 'phone'), ''), nullif(btrim(p_payload ->> 'address'), ''), v_zone,
          coalesce(nullif(p_payload ->> 'category', '')::public.supplier_category, 'producteur'),
          nullif(btrim(p_payload ->> 'notes'), ''), auth.uid(),
          nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  return 'Fournisseur ' || v_code || ' enregistré.';
end;
$$;

create or replace function app.op_advance_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_supplier uuid := (p_payload ->> 'supplier_id')::uuid;
  v_amount numeric := (p_payload ->> 'amount')::numeric;
  v_currency public.currency_code := (p_payload ->> 'currency')::public.currency_code;
  v_account uuid := nullif(p_payload ->> 'account_id', '')::uuid;
  v_budget uuid;
  v_number text;
begin
  perform app.assert_permission(auth.uid(), p_company, 'advances.manage');
  perform app.assert_money(v_amount, 'Montant de l''avance');
  if not exists (select 1 from public.suppliers where id = v_supplier and company_id = p_company and status = 'active') then
    raise exception 'Fournisseur introuvable ou inactif.' using errcode = 'P0002';
  end if;
  perform app.assert_account(p_company, v_account, v_currency);
  v_budget := app.pick_budget(p_company, auth.uid(), v_currency);
  v_number := app.next_number(p_company, 'advance', 'AV-');
  insert into public.supplier_advances (id, company_id, number, supplier_id, advance_date, amount, currency, method,
                                        method_label, account_id, given_by, reason, receipt_ref, notes, budget_id,
                                        client_created_at)
  values ((p_payload ->> 'id')::uuid, p_company, v_number, v_supplier,
          coalesce((p_payload ->> 'advance_date')::date, current_date), v_amount, v_currency,
          coalesce(nullif(p_payload ->> 'method', '')::public.payment_method, 'especes'),
          nullif(btrim(p_payload ->> 'method_label'), ''), v_account, auth.uid(), btrim(p_payload ->> 'reason'),
          nullif(btrim(p_payload ->> 'receipt_ref'), ''), nullif(btrim(p_payload ->> 'notes'), ''), v_budget,
          nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  perform app.refresh_budget(v_budget);
  return 'Avance ' || v_number || ' enregistrée.';
end;
$$;

create or replace function app.op_purchase_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_supplier uuid := (p_payload ->> 'supplier_id')::uuid;
  v_zone uuid := nullif(p_payload ->> 'zone_id', '')::uuid;
  v_depot uuid := nullif(p_payload ->> 'depot_id', '')::uuid;
  v_buyer uuid := coalesce(nullif(p_payload ->> 'buyer_id', '')::uuid, auth.uid());
  v_gross numeric := (p_payload ->> 'gross_kg')::numeric;
  v_tare numeric := coalesce(nullif(p_payload ->> 'tare_kg', '')::numeric, 0);
  v_price numeric := (p_payload ->> 'unit_price')::numeric;
  v_currency public.currency_code := (p_payload ->> 'currency')::public.currency_code;
  v_humidity numeric := nullif(p_payload ->> 'humidity_pct', '')::numeric;
  v_at timestamptz := coalesce((p_payload ->> 'purchased_at')::timestamptz, now());
  v_rule public.price_rules;
  v_policy text;
  v_level text := 'no_rule';
  v_status public.purchase_status := 'validated';
  v_approval uuid := nullif(p_payload ->> 'approval_id', '')::uuid;
  v_a public.price_approvals;
  v_number text;
  v_item jsonb;
  v_msg text;
begin
  perform app.assert_permission(auth.uid(), p_company, 'purchases.create');
  if v_buyer <> auth.uid() then
    perform app.assert_permission(auth.uid(), p_company, 'purchases.update');
  end if;
  if not exists (select 1 from public.company_users where company_id = p_company and user_id = v_buyer and status = 'active') then
    raise exception 'Acheteur inactif ou introuvable.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.suppliers where id = v_supplier and company_id = p_company and status = 'active') then
    raise exception 'Fournisseur introuvable ou inactif.' using errcode = 'P0002';
  end if;
  if v_zone is not null and not app.can_access_zone(p_company, v_zone) then
    raise exception 'Zone non autorisée.' using errcode = '42501';
  end if;
  if v_depot is not null and not app.can_access_depot(p_company, v_depot) then
    raise exception 'Dépôt non autorisé.' using errcode = '42501';
  end if;
  -- Poids (3 décimales) et prix (4 décimales) : le poids net doit être positif.
  if v_gross is null or v_gross <= 0 or v_gross <> round(v_gross, 3) or v_tare < 0 or v_tare <> round(v_tare, 3) then
    raise exception 'Poids invalide.' using errcode = '22023';
  end if;
  if v_gross <= v_tare then
    raise exception 'Le poids net doit être positif (la tare dépasse le poids brut).' using errcode = '22023';
  end if;
  if v_price is null or v_price <= 0 or v_price <> round(v_price, 4) then
    raise exception 'Prix unitaire invalide.' using errcode = '22023';
  end if;
  if v_humidity is not null and (v_humidity < 0 or v_humidity > 100 or v_humidity <> round(v_humidity, 2)) then
    raise exception 'Taux d''humidité invalide (0 à 100 %%).' using errcode = '22023';
  end if;
  if v_at > now() + interval '1 day' then
    raise exception 'Date d''achat dans le futur.' using errcode = '22023';
  end if;

  -- Contrôle du prix : recalculé par le serveur avec les règles de la zone (Prompt 4 §6).
  select max_price_policy into v_policy from public.company_settings where company_id = p_company;
  v_rule := app.applicable_price_rule(p_company, v_buyer, v_zone, v_currency, v_at::date);
  if v_rule.id is not null then
    v_level := case when v_price > v_rule.max_price then 'above_max'
                    when v_price > v_rule.indicative_price then 'above_indicative' else 'ok' end;
  end if;
  if v_level = 'above_max' then
    if v_policy = 'block' then
      raise exception 'Prix supérieur au maximum autorisé (% %) : achat interdit.', v_rule.max_price, v_currency
        using errcode = '22023';
    elsif v_policy = 'approval' then
      if v_approval is not null then
        select * into v_a from public.price_approvals where id = v_approval and company_id = p_company;
        if v_a.id is null or v_a.status <> 'approved' or v_a.requested_by <> v_buyer or v_a.currency <> v_currency
           or v_a.requested_price < v_price or v_a.zone_id is distinct from v_zone then
          raise exception 'Approbation exceptionnelle invalide pour cet achat.' using errcode = '22023';
        end if;
        if exists (select 1 from public.purchases where approval_id = v_approval) then
          raise exception 'Cette approbation a déjà été utilisée pour un autre achat.' using errcode = '22023';
        end if;
      else
        if char_length(coalesce(btrim(p_payload ->> 'justification'), '')) < 3 then
          raise exception 'Prix au-dessus du maximum : une justification est obligatoire.' using errcode = '22023';
        end if;
        v_approval := coalesce(nullif(p_payload ->> 'approval_request_id', '')::uuid, gen_random_uuid());
        insert into public.price_approvals (id, company_id, requested_by, zone_id, rule_id, currency, requested_price,
                                            max_price, quantity_kg, justification, context, client_created_at)
        values (v_approval, p_company, v_buyer, v_zone, v_rule.id, v_currency, v_price, v_rule.max_price,
                v_gross - v_tare, btrim(p_payload ->> 'justification'), jsonb_build_object('purchase_id', v_id),
                nullif(p_payload ->> 'client_created_at', '')::timestamptz);
        v_status := 'pending_approval';
      end if;
    end if;
  end if;

  v_number := app.next_number(p_company, 'purchase', 'ACH-');
  insert into public.purchases (id, company_id, number, purchased_at, supplier_id, zone_id, buyer_id, depot_id, mode,
                                gross_kg, tare_kg, humidity_pct, quality, impurities, quality_notes, unit_price,
                                currency, total_amount, status, price_level, price_rule_id, indicative_price,
                                max_price, approval_id, notes, created_by, client_created_at)
  values (v_id, p_company, v_number, v_at, v_supplier, v_zone, v_buyer, v_depot,
          coalesce(nullif(p_payload ->> 'mode', '')::public.purchase_mode, 'terrain'),
          v_gross, v_tare, v_humidity, nullif(p_payload ->> 'quality', '')::public.cocoa_quality,
          coalesce((p_payload ->> 'impurities')::boolean, false), nullif(btrim(p_payload ->> 'quality_notes'), ''),
          v_price, v_currency, round((v_gross - v_tare) * v_price, 2), v_status, v_level, v_rule.id,
          v_rule.indicative_price, v_rule.max_price, v_approval, nullif(btrim(p_payload ->> 'notes'), ''), auth.uid(),
          nullif(p_payload ->> 'client_created_at', '')::timestamptz);

  -- Avances imputées puis paiements saisis avec l'achat.
  for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'advances', '[]'::jsonb)) loop
    perform app.regularize_advance(p_company, nullif(v_item ->> 'id', '')::uuid, (v_item ->> 'advance_id')::uuid, v_id,
                                   (v_item ->> 'amount')::numeric);
  end loop;
  for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'payments', '[]'::jsonb)) loop
    perform app.record_payment(p_company, v_item || jsonb_build_object('paid_at', coalesce(v_item ->> 'paid_at', v_at::text)), v_id);
  end loop;

  v_msg := 'Achat ' || v_number || ' enregistré';
  return v_msg || case v_status when 'pending_approval' then ' — en attente d''approbation du prix.' else '.' end;
end;
$$;

create or replace function app.op_payment_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_purchase uuid := (p_payload ->> 'purchase_id')::uuid;
  v_buyer uuid;
begin
  select buyer_id into v_buyer from public.purchases where id = v_purchase and company_id = p_company;
  if v_buyer is null then
    raise exception 'Achat introuvable.' using errcode = 'P0002';
  end if;
  if not (app.has_permission(p_company, 'finance.payments')
          or (v_buyer = auth.uid() and app.has_permission(p_company, 'purchases.create'))) then
    raise exception 'Permission « finance.payments » requise.' using errcode = '42501';
  end if;
  perform app.record_payment(p_company, p_payload, v_purchase);
  return 'Paiement enregistré.';
end;
$$;

create or replace function app.op_advance_regularize(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_purchase uuid := (p_payload ->> 'purchase_id')::uuid;
  v_buyer uuid;
begin
  select buyer_id into v_buyer from public.purchases where id = v_purchase and company_id = p_company;
  if v_buyer is null then
    raise exception 'Achat introuvable.' using errcode = 'P0002';
  end if;
  if not (app.has_permission(p_company, 'advances.manage')
          or (v_buyer = auth.uid() and app.has_permission(p_company, 'purchases.create'))) then
    raise exception 'Permission « advances.manage » requise.' using errcode = '42501';
  end if;
  perform app.regularize_advance(p_company, nullif(p_payload ->> 'id', '')::uuid, (p_payload ->> 'advance_id')::uuid,
                                 v_purchase, (p_payload ->> 'amount')::numeric);
  return 'Avance régularisée.';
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
    else raise exception 'Type d''opération inconnu : %', p_type using errcode = '22023';
  end case;
end;
$$;

-- ---------------------------------------------------------------------
-- 14. Fonctions en ligne : fournisseurs, corrections, annulations
-- ---------------------------------------------------------------------
create or replace function public.update_supplier(
  p_supplier uuid, p_name text, p_phone text, p_address text, p_zone uuid,
  p_category public.supplier_category, p_notes text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.suppliers where id = p_supplier;
  if v_company is null then
    raise exception 'Fournisseur introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_company, 'suppliers.update');
  if p_zone is not null and not app.can_access_zone(v_company, p_zone) then
    raise exception 'Zone non autorisée.' using errcode = '42501';
  end if;
  update public.suppliers set name = btrim(p_name), phone = nullif(btrim(p_phone), ''),
    address = nullif(btrim(p_address), ''), zone_id = p_zone, category = p_category, notes = nullif(btrim(p_notes), '')
  where id = p_supplier;
end;
$$;

create or replace function public.set_supplier_status(p_supplier uuid, p_status public.record_status, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.suppliers where id = p_supplier;
  if v_company is null then
    raise exception 'Fournisseur introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_company, 'suppliers.archive');
  if p_status <> 'active' and coalesce(btrim(p_reason), '') = '' then
    raise exception 'Le motif est obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', coalesce(btrim(p_reason), ''), true);
  update public.suppliers set status = p_status, status_reason = nullif(btrim(p_reason), '') where id = p_supplier;
end;
$$;

create or replace function public.save_cash_account(
  p_company uuid, p_account uuid, p_name text, p_kind public.cash_account_kind, p_currency public.currency_code,
  p_status public.record_status default 'active'
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_account;
begin
  perform app.assert_permission(auth.uid(), p_company, 'finance.update');
  if v_id is null then
    insert into public.cash_accounts (company_id, name, kind, currency, created_by)
    values (p_company, btrim(p_name), p_kind, p_currency, auth.uid()) returning id into v_id;
  else
    update public.cash_accounts set name = btrim(p_name), kind = p_kind, status = coalesce(p_status, 'active')
    where id = v_id and company_id = p_company;
    if not found then
      raise exception 'Compte introuvable.' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end;
$$;

-- Correction d'un achat : motif obligatoire, montants et prix recontrôlés, sans doublon.
create or replace function public.correct_purchase(
  p_purchase uuid, p_gross numeric, p_tare numeric, p_unit_price numeric, p_humidity numeric,
  p_quality public.cocoa_quality, p_impurities boolean, p_quality_notes text, p_notes text, p_reason text
)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_p public.purchases;
  v_total numeric;
  v_rule public.price_rules;
  v_policy text;
  v_level text := 'no_rule';
  v_status public.purchase_status := 'validated';
  v_a public.price_approvals;
  v_approval uuid;
begin
  select * into v_p from public.purchases where id = p_purchase for update;
  if v_p.id is null or v_p.status = 'cancelled' then
    raise exception 'Achat introuvable ou annulé.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_p.company_id, 'purchases.update');
  if char_length(coalesce(btrim(p_reason), '')) < 3 then
    raise exception 'Le motif de la correction est obligatoire.' using errcode = '22023';
  end if;
  if p_gross is null or p_gross <= 0 or p_gross <> round(p_gross, 3) or coalesce(p_tare, 0) < 0
     or coalesce(p_tare, 0) <> round(coalesce(p_tare, 0), 3) or p_gross <= coalesce(p_tare, 0) then
    raise exception 'Poids invalide : le poids net doit être positif.' using errcode = '22023';
  end if;
  if p_unit_price is null or p_unit_price <= 0 or p_unit_price <> round(p_unit_price, 4) then
    raise exception 'Prix unitaire invalide.' using errcode = '22023';
  end if;
  v_total := round((p_gross - coalesce(p_tare, 0)) * p_unit_price, 2);
  if v_total < v_p.advance_applied + v_p.paid_amount then
    raise exception 'Le nouveau montant (%) est inférieur à l''avance et aux paiements déjà enregistrés (%). Annulez d''abord un paiement.',
      v_total, v_p.advance_applied + v_p.paid_amount using errcode = '22023';
  end if;

  -- Le prix est recontrôlé avec les règles en vigueur à la date de l'achat.
  select max_price_policy into v_policy from public.company_settings where company_id = v_p.company_id;
  v_rule := app.applicable_price_rule(v_p.company_id, v_p.buyer_id, v_p.zone_id, v_p.currency, v_p.purchased_at::date);
  if v_rule.id is not null then
    v_level := case when p_unit_price > v_rule.max_price then 'above_max'
                    when p_unit_price > v_rule.indicative_price then 'above_indicative' else 'ok' end;
  end if;
  v_approval := v_p.approval_id;
  if v_level = 'above_max' and v_policy = 'block' then
    raise exception 'Prix supérieur au maximum autorisé : correction refusée.' using errcode = '22023';
  elsif v_level = 'above_max' and v_policy = 'approval' then
    select * into v_a from public.price_approvals where id = v_p.approval_id;
    if v_a.id is not null and v_a.status = 'approved' and v_a.requested_price >= p_unit_price then
      v_status := 'validated';
    elsif v_a.id is not null and v_a.status = 'pending' then
      update public.price_approvals set requested_price = p_unit_price where id = v_a.id;
      v_status := 'pending_approval';
    else
      v_approval := gen_random_uuid();
      update public.purchases set approval_id = null where id = p_purchase;
      insert into public.price_approvals (id, company_id, requested_by, zone_id, rule_id, currency, requested_price,
                                          max_price, quantity_kg, justification, context)
      values (v_approval, v_p.company_id, v_p.buyer_id, v_p.zone_id, v_rule.id, v_p.currency, p_unit_price,
              v_rule.max_price, p_gross - coalesce(p_tare, 0), btrim(p_reason),
              jsonb_build_object('purchase_id', p_purchase, 'correction', true));
      v_status := 'pending_approval';
    end if;
  elsif v_p.approval_id is not null then
    update public.price_approvals set status = 'cancelled' where id = v_p.approval_id and status = 'pending';
  end if;

  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.purchases set gross_kg = p_gross, tare_kg = coalesce(p_tare, 0), unit_price = p_unit_price,
    total_amount = v_total, humidity_pct = p_humidity, quality = p_quality, impurities = coalesce(p_impurities, false),
    quality_notes = nullif(btrim(p_quality_notes), ''), notes = nullif(btrim(p_notes), ''), status = v_status,
    price_level = v_level, price_rule_id = v_rule.id, indicative_price = v_rule.indicative_price,
    max_price = v_rule.max_price, approval_id = v_approval
  where id = p_purchase;
  return case v_status when 'pending_approval' then 'Achat corrigé — en attente d''approbation du prix.' else 'Achat corrigé.' end;
end;
$$;

-- Annulation d'un achat : ses paiements et imputations d'avances sont annulés avec lui
-- (les avances retrouvent leur reliquat, les budgets sont recalculés).
create or replace function public.cancel_purchase(p_purchase uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_p public.purchases;
  v_r record;
begin
  select * into v_p from public.purchases where id = p_purchase for update;
  if v_p.id is null or v_p.status = 'cancelled' then
    raise exception 'Achat introuvable ou déjà annulé.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_p.company_id, 'purchases.cancel');
  if char_length(coalesce(btrim(p_reason), '')) < 3 then
    raise exception 'Le motif de l''annulation est obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  for v_r in update public.advance_regularizations set status = 'cancelled', cancelled_at = now(),
               cancelled_by = auth.uid(), cancel_reason = btrim(p_reason)
             where purchase_id = p_purchase and status = 'active' returning advance_id loop
    perform app.refresh_advance(v_r.advance_id);
  end loop;
  for v_r in update public.purchase_payments set status = 'cancelled', cancelled_at = now(),
               cancelled_by = auth.uid(), cancel_reason = btrim(p_reason)
             where purchase_id = p_purchase and status = 'active' returning budget_id loop
    perform app.refresh_budget(v_r.budget_id);
  end loop;
  update public.price_approvals set status = 'cancelled' where id = v_p.approval_id and status = 'pending';
  update public.purchases set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
    cancel_reason = btrim(p_reason), advance_applied = 0, paid_amount = 0
  where id = p_purchase;
end;
$$;

create or replace function public.cancel_payment(p_payment uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_x public.purchase_payments;
begin
  select * into v_x from public.purchase_payments where id = p_payment and status = 'active';
  if v_x.id is null then
    raise exception 'Paiement introuvable ou déjà annulé.' using errcode = 'P0002';
  end if;
  if not (app.has_permission(v_x.company_id, 'finance.update') or app.has_permission(v_x.company_id, 'purchases.update')) then
    raise exception 'Permission « finance.update » requise.' using errcode = '42501';
  end if;
  if char_length(coalesce(btrim(p_reason), '')) < 3 then
    raise exception 'Le motif est obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.purchase_payments set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
    cancel_reason = btrim(p_reason) where id = p_payment;
  perform app.refresh_purchase(v_x.purchase_id);
  perform app.refresh_budget(v_x.budget_id);
end;
$$;

create or replace function public.cancel_regularization(p_regularization uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_r public.advance_regularizations;
begin
  select * into v_r from public.advance_regularizations where id = p_regularization and status = 'active';
  if v_r.id is null then
    raise exception 'Régularisation introuvable ou déjà annulée.' using errcode = 'P0002';
  end if;
  if not (app.has_permission(v_r.company_id, 'advances.manage') or app.has_permission(v_r.company_id, 'purchases.update')) then
    raise exception 'Permission « advances.manage » requise.' using errcode = '42501';
  end if;
  if char_length(coalesce(btrim(p_reason), '')) < 3 then
    raise exception 'Le motif est obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.advance_regularizations set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
    cancel_reason = btrim(p_reason) where id = p_regularization;
  perform app.refresh_advance(v_r.advance_id);
  perform app.refresh_purchase(v_r.purchase_id);
end;
$$;

create or replace function public.cancel_advance(p_advance uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_a public.supplier_advances;
begin
  select * into v_a from public.supplier_advances where id = p_advance and status = 'active' for update;
  if v_a.id is null then
    raise exception 'Avance introuvable ou déjà annulée.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_a.company_id, 'advances.manage');
  if v_a.settled_amount > 0 then
    raise exception 'Avance déjà régularisée : annulez d''abord ses régularisations.' using errcode = '22023';
  end if;
  if char_length(coalesce(btrim(p_reason), '')) < 3 then
    raise exception 'Le motif est obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.supplier_advances set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
    cancel_reason = btrim(p_reason) where id = p_advance;
  perform app.refresh_budget(v_a.budget_id);
end;
$$;

-- Approbation d'un prix : l'achat lié devient validé (approuvé) ou refusé.
create or replace function public.decide_price_approval(p_approval uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_a public.price_approvals;
begin
  select * into v_a from public.price_approvals where id = p_approval;
  if not found or v_a.status <> 'pending' then
    raise exception 'Demande introuvable ou déjà traitée.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_a.company_id, 'prices.approve');
  if v_a.requested_by = auth.uid() then
    raise exception 'Vous ne pouvez pas approuver votre propre demande.' using errcode = '42501';
  end if;
  if not p_approve and coalesce(btrim(p_reason), '') = '' then
    raise exception 'Le motif du refus est obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', coalesce(btrim(p_reason), ''), true);
  update public.price_approvals
     set status = case when p_approve then 'approved'::public.approval_status else 'rejected'::public.approval_status end,
         decided_by = auth.uid(), decided_at = now(), decision_reason = nullif(btrim(p_reason), '')
   where id = p_approval;
  update public.purchases
     set status = case when p_approve then 'validated'::public.purchase_status else 'rejected'::public.purchase_status end
   where approval_id = p_approval and status = 'pending_approval';
end;
$$;

-- Justificatif (photo, document) : chemin dans le stockage privé « purchase-documents ».
create or replace function public.add_purchase_attachment(p_purchase uuid, p_path text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_p public.purchases;
begin
  select * into v_p from public.purchases where id = p_purchase;
  if v_p.id is null then
    raise exception 'Achat introuvable.' using errcode = 'P0002';
  end if;
  if not (app.has_permission(v_p.company_id, 'purchases.update')
          or (v_p.buyer_id = auth.uid() and app.has_permission(v_p.company_id, 'purchases.create'))) then
    raise exception 'Permission refusée.' using errcode = '42501';
  end if;
  if p_path is null or p_path not like v_p.company_id::text || '/' || v_p.id::text || '/%' then
    raise exception 'Chemin de fichier invalide.' using errcode = '22023';
  end if;
  update public.purchases set attachments = array_append(attachments, p_path)
  where id = p_purchase and not (p_path = any (attachments)) and cardinality(attachments) < 10;
end;
$$;

-- ---------------------------------------------------------------------
-- 15. Lectures : fiche fournisseur, situation des acheteurs, tableau de bord
-- ---------------------------------------------------------------------
create or replace function public.supplier_summary(p_supplier uuid)
returns table (currency public.currency_code, deliveries bigint, quantity_kg numeric, total_amount numeric,
               advance_applied numeric, paid_amount numeric, balance numeric, advances_given numeric,
               advances_outstanding numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.suppliers where id = p_supplier;
  if v_company is null or not app.can_see_suppliers(v_company) then
    raise exception 'Fournisseur introuvable.' using errcode = 'P0002';
  end if;
  return query
  with p as (
    select x.currency, count(*) as deliveries, sum(x.net_kg) as qty, sum(x.total_amount) as total,
           sum(x.advance_applied) as adv, sum(x.paid_amount) as paid, sum(x.balance) as bal
    from public.purchases x
    where x.supplier_id = p_supplier and x.status <> 'cancelled' and app.can_see_buyer_ops(x.company_id, x.buyer_id)
    group by x.currency
  ), a as (
    select y.currency, sum(y.amount) as given, sum(y.remaining_amount) as outstanding
    from public.supplier_advances y where y.supplier_id = p_supplier and y.status = 'active'
    group by y.currency
  )
  select coalesce(p.currency, a.currency), coalesce(p.deliveries, 0), coalesce(p.qty, 0), coalesce(p.total, 0),
         coalesce(p.adv, 0), coalesce(p.paid, 0), coalesce(p.bal, 0), coalesce(a.given, 0), coalesce(a.outstanding, 0)
  from p full join a on a.currency = p.currency
  order by 1;
end;
$$;

-- Situation d'un acheteur (Prompt 4 §7), par devise.
create or replace function public.buyer_situation(p_company uuid, p_buyer uuid)
returns table (currency public.currency_code, initial_budget numeric, additional_allocations numeric,
               entrusted numeric, purchases_value numeric, purchases_paid numeric, advances_given numeric,
               field_expenses numeric, available numeric, overrun numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (app.has_permission(p_company, 'budgets.read') or (p_buyer = auth.uid() and app.is_member(p_company))
          or app.supervises(p_company, p_buyer)) then
    raise exception 'Accès refusé.' using errcode = '42501';
  end if;
  return query
  with b as (
    select bb.currency, bb.amount, row_number() over (partition by bb.currency order by bb.allocated_on, bb.created_at) as rn,
           bb.id
    from public.buyer_budgets bb
    where bb.company_id = p_company and bb.buyer_id = p_buyer and bb.status = 'active'
  ), bt as (
    select b.currency, sum(b.amount) filter (where rn = 1) as initial, coalesce(sum(b.amount) filter (where rn > 1), 0) as extra,
           sum(b.amount) as total, array_agg(b.id) as ids
    from b group by b.currency
  )
  select bt.currency, bt.initial, bt.extra, bt.total,
         coalesce((select sum(p.total_amount) from public.purchases p where p.company_id = p_company and p.buyer_id = p_buyer
                   and p.currency = bt.currency and p.status <> 'cancelled'), 0),
         coalesce((select sum(x.amount) from public.purchase_payments x where x.budget_id = any (bt.ids) and x.status = 'active'), 0),
         coalesce((select sum(a.amount) from public.supplier_advances a where a.budget_id = any (bt.ids) and a.status = 'active'), 0),
         0::numeric, -- dépenses de terrain : module finances
         greatest(bt.total - coalesce((select sum(used_amount) from public.buyer_budgets where id = any (bt.ids)), 0), 0),
         greatest(coalesce((select sum(used_amount) from public.buyer_budgets where id = any (bt.ids)), 0) - bt.total, 0)
  from bt order by 1;
end;
$$;

create or replace function public.purchase_dashboard(
  p_company uuid, p_from date default null, p_to date default null, p_zone uuid default null,
  p_supplier uuid default null, p_buyer uuid default null, p_depot uuid default null,
  p_currency public.currency_code default null, p_payment_status text default null
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  if not app.is_member(p_company) then
    raise exception 'Accès refusé à cette entreprise.' using errcode = '42501';
  end if;
  with f as (
    select p.*, case when p.advance_applied + p.paid_amount = 0 then 'unpaid'
                     when p.balance = 0 then 'paid' else 'partial' end as pay_status
    from public.purchases p
    where p.company_id = p_company and p.status <> 'cancelled'
      and app.can_see_buyer_ops(p.company_id, p.buyer_id)
      and (p_from is null or p.purchased_at::date >= p_from)
      and (p_to is null or p.purchased_at::date <= p_to)
      and (p_zone is null or p.zone_id = p_zone)
      and (p_supplier is null or p.supplier_id = p_supplier)
      and (p_buyer is null or p.buyer_id = p_buyer)
      and (p_depot is null or p.depot_id = p_depot)
      and (p_currency is null or p.currency = p_currency)
  ), g as (
    select * from f where p_payment_status is null or pay_status = p_payment_status
  )
  select jsonb_build_object(
    'count', (select count(*) from g),
    'quantity_kg', (select coalesce(sum(net_kg), 0)::text from g),
    'pending_approval', (select count(*) from g where status = 'pending_approval'),
    'by_currency', coalesce((select jsonb_agg(jsonb_build_object(
        'currency', currency, 'count', n, 'quantity_kg', qty::text, 'total', total::text, 'paid', paid::text,
        'advance', adv::text, 'balance', bal::text,
        'average_price', case when qty > 0 then round(total / qty, 4)::text end) order by currency)
      from (select currency, count(*) n, sum(net_kg) qty, sum(total_amount) total, sum(paid_amount) paid,
                   sum(advance_applied) adv, sum(balance) bal from g group by currency) c), '[]'::jsonb),
    'advances_outstanding', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'amount', amt::text))
      from (select currency, sum(remaining_amount) amt from public.supplier_advances
            where company_id = p_company and status = 'active' and remaining_amount > 0
              and (p_supplier is null or supplier_id = p_supplier) and (p_currency is null or currency = p_currency)
              and (app.has_permission(p_company, 'purchases.read') or app.has_permission(p_company, 'finance.read')
                   or given_by = auth.uid())
            group by currency) a), '[]'::jsonb),
    'by_zone', coalesce((select jsonb_agg(jsonb_build_object('id', zone_id, 'name', coalesce(z.name, 'Sans zone'),
        'quantity_kg', qty::text) order by qty desc)
      from (select zone_id, sum(net_kg) qty from g group by zone_id) t left join public.zones z on z.id = t.zone_id), '[]'::jsonb),
    'by_supplier', coalesce((select jsonb_agg(jsonb_build_object('id', supplier_id, 'name', s.name, 'quantity_kg', qty::text)
        order by qty desc)
      from (select supplier_id, sum(net_kg) qty from g group by supplier_id order by 2 desc limit 10) t
      join public.suppliers s on s.id = t.supplier_id), '[]'::jsonb),
    'by_buyer', coalesce((select jsonb_agg(jsonb_build_object('id', buyer_id, 'name', coalesce(pr.full_name, '—'),
        'quantity_kg', qty::text) order by qty desc)
      from (select buyer_id, sum(net_kg) qty from g group by buyer_id) t left join public.profiles pr on pr.id = t.buyer_id), '[]'::jsonb),
    'price_trend', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'currency', currency,
        'average_price', round(total / qty, 4)::text) order by d, currency)
      from (select purchased_at::date d, currency, sum(total_amount) total, sum(net_kg) qty from g
            group by 1, 2 order by 1 desc limit 60) t), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------
-- 16. Justificatifs : stockage privé « purchase-documents/<entreprise>/<achat>/… »
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('purchase-documents', 'purchase-documents', false, 3145728,
        array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create policy purchase_documents_select on storage.objects for select to authenticated
  using (bucket_id = 'purchase-documents' and exists (
    select 1 from public.purchases p
    where p.id = app.try_uuid((storage.foldername(name))[2])
      and p.company_id = app.try_uuid((storage.foldername(name))[1])
      and app.can_see_buyer_ops(p.company_id, p.buyer_id)));

create policy purchase_documents_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'purchase-documents' and exists (
    select 1 from public.purchases p
    where p.id = app.try_uuid((storage.foldername(name))[2])
      and p.company_id = app.try_uuid((storage.foldername(name))[1])
      and (app.has_permission(p.company_id, 'purchases.update')
           or (p.buyer_id = auth.uid() and app.has_permission(p.company_id, 'purchases.create')))));

-- ---------------------------------------------------------------------
-- 17. Droits d'exécution
-- ---------------------------------------------------------------------
revoke all on function app.next_number(uuid, text, text, boolean), app.refresh_purchase(uuid), app.refresh_advance(uuid),
  app.refresh_budget(uuid), app.pick_budget(uuid, uuid, public.currency_code), app.assert_money(numeric, text),
  app.assert_account(uuid, uuid, public.currency_code), app.regularize_advance(uuid, uuid, uuid, uuid, numeric),
  app.record_payment(uuid, jsonb, uuid), app.op_supplier_create(uuid, jsonb), app.op_advance_create(uuid, jsonb),
  app.op_purchase_create(uuid, jsonb), app.op_payment_create(uuid, jsonb), app.op_advance_regularize(uuid, jsonb),
  app.apply_op(text, uuid, jsonb) from public;
revoke all on function app.can_see_buyer_ops(uuid, uuid), app.can_see_suppliers(uuid) from public;
grant execute on function app.can_see_buyer_ops(uuid, uuid), app.can_see_suppliers(uuid) to authenticated, service_role;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.update_supplier(uuid, text, text, text, uuid, public.supplier_category, text)',
    'public.set_supplier_status(uuid, public.record_status, text)',
    'public.save_cash_account(uuid, uuid, text, public.cash_account_kind, public.currency_code, public.record_status)',
    'public.correct_purchase(uuid, numeric, numeric, numeric, numeric, public.cocoa_quality, boolean, text, text, text)',
    'public.cancel_purchase(uuid, text)',
    'public.cancel_payment(uuid, text)',
    'public.cancel_regularization(uuid, text)',
    'public.cancel_advance(uuid, text)',
    'public.decide_price_approval(uuid, boolean, text)',
    'public.add_purchase_attachment(uuid, text)',
    'public.supplier_summary(uuid)',
    'public.buyer_situation(uuid, uuid)',
    'public.purchase_dashboard(uuid, date, date, uuid, uuid, uuid, uuid, public.currency_code, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
