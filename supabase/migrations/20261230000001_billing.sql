-- =====================================================================
-- CACAO PROFIT — Migration 21 (Prompt 13) : abonnements, tarification, paiements,
-- factures et administration commerciale KING TECH SOLUTIONS.
--
-- Principes :
--  * formules, prix (FC et USD, mensuel → annuel), limites et fonctionnalités définis EN BASE par
--    KING TECH SOLUTIONS : aucun prix dans le code ; aucun prix n'est inventé par cette migration ;
--  * le prix et les conditions sont figés au moment de la souscription (une hausse de tarif ne
--    change jamais un abonnement ou un paiement passé) ;
--  * l'abonnement est porté par l'entreprise (ou le compte individuel) : ses utilisateurs ne paient pas ;
--  * contrôle des fonctionnalités et des limites CÔTÉ SERVEUR (app.has_permission_for, déclencheurs) ;
--  * un paiement déclaré reste « en attente » tant qu'un administrateur autorisé (ou un prestataire
--    fiable, côté serveur) ne l'a pas confirmé ; double confirmation et double paiement impossibles ;
--  * à l'expiration : période de tolérance, puis consultation seule ; AUCUNE donnée supprimée ;
--  * l'administration KING TECH ne voit pas les données opérationnelles des clients.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Formules : limites, fonctionnalités, conditions (prix dans plan_prices)
-- ---------------------------------------------------------------------
alter table public.plans
  add column active              boolean not null default true,
  add column is_public           boolean not null default true,
  add column audience            text not null default 'all' check (audience in ('all', 'individual', 'company')),
  add column max_users           int check (max_users is null or max_users >= 1),
  add column max_depots          int check (max_depots is null or max_depots >= 0),
  add column max_zones           int check (max_zones is null or max_zones >= 0),
  add column max_purchases_month int check (max_purchases_month is null or max_purchases_month >= 0),
  -- NULL = toutes les permissions ; sinon la liste incluse. excluded_features retire des permissions.
  add column features            text[],
  add column excluded_features   text[] not null default '{}',
  add column conditions          text check (conditions is null or char_length(conditions) <= 2000),
  add column support_level       text not null default 'standard' check (support_level in ('standard', 'priority')),
  add column updated_at          timestamptz not null default now(),
  add column updated_by          uuid references auth.users (id) on delete set null;

-- Valeurs de départ (modifiables dans l'administration) : limites indicatives, aucun prix.
update public.plans set description = 'Période d’essai gratuite : toutes les fonctionnalités', is_public = false where code = 'essai';
update public.plans set description = 'Petits acheteurs et débutants : achats, fournisseurs, un dépôt, suivi simple',
  max_users = 3, max_depots = 1, max_zones = 2,
  features = array['company.read', 'company.update', 'company.settings', 'subscription.manage', 'users.read', 'users.create', 'users.update',
    'users.deactivate', 'zones.manage', 'depots.manage', 'suppliers.read', 'suppliers.create', 'suppliers.update', 'suppliers.archive',
    'purchases.read', 'purchases.create', 'purchases.update', 'purchases.cancel', 'purchases.validate', 'prices.manage', 'prices.approve',
    'advances.manage', 'stock.read', 'stock.entries', 'stock.exits', 'stock.inventory', 'finance.read', 'finance.expenses', 'finance.cash',
    'finance.balances', 'exchange_rates.manage', 'reports.operational', 'reports.dashboard', 'audit.read', 'devices.manage']
  where code = 'starter';
update public.plans set description = 'Négociants professionnels : plusieurs dépôts, zones et acheteurs, séchage, ventes, finance complète',
  max_users = 25, max_depots = 10, max_zones = 30,
  excluded_features = array['roles.manage', 'permissions.manage', 'intelligence.analyses', 'intelligence.recommendations',
    'staff.performance', 'analytics.settings']
  where code = 'business';
update public.plans set description = 'Grandes entreprises : tout CACAO PROFIT, Intelligence avancée, analyses, assistance prioritaire',
  max_users = 200, max_depots = 100, max_zones = 500, support_level = 'priority'
  where code = 'premium';

create table public.plan_prices (
  id         uuid primary key default gen_random_uuid(),
  plan_code  text not null references public.plans (code) on update cascade,
  period     text not null check (period in ('month', 'quarter', 'semester', 'year')),
  currency   public.currency_code not null,
  amount     numeric(18,2) not null check (amount >= 0),
  active     boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  unique (plan_code, period, currency)
);

-- Historique des modifications tarifaires (qui, quand, avant → après).
create table public.plan_price_history (
  id         bigint generated always as identity primary key,
  plan_code  text not null,
  period     text not null,
  currency   public.currency_code not null,
  old_amount numeric(18,2),
  new_amount numeric(18,2),
  old_active boolean,
  new_active boolean,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create or replace function app.plan_price_history_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.plan_price_history (plan_code, period, currency, old_amount, new_amount, old_active, new_active, changed_by)
  values (new.plan_code, new.period, new.currency, case when tg_op = 'UPDATE' then old.amount end, new.amount,
          case when tg_op = 'UPDATE' then old.active end, new.active, auth.uid());
  return null;
end;
$$;
create trigger plan_prices_history after insert or update on public.plan_prices for each row execute function app.plan_price_history_trg();

-- ---------------------------------------------------------------------
-- 2. Réglages commerciaux, moyens de paiement, administrateurs KING TECH
-- ---------------------------------------------------------------------
create table public.billing_settings (
  id              boolean primary key default true check (id),
  trial_days      int not null default 30 check (trial_days between 0 and 365),
  trial_plan      text not null default 'essai' references public.plans (code) on update cascade,
  grace_days      int not null default 7 check (grace_days between 0 and 90),
  notice_days     int not null default 7 check (notice_days between 1 and 60),
  seller_name     text not null default 'KING TECH SOLUTIONS',
  seller_address  text,
  seller_phone    text,
  seller_email    text,
  seller_tax_id   text,
  invoice_footer  text,
  updated_at      timestamptz not null default now(),
  updated_by      uuid references auth.users (id) on delete set null
);
insert into public.billing_settings (id) values (true);

create table public.billing_payment_methods (
  code         text primary key check (code ~ '^[a-z_]+$'),
  label        text not null check (char_length(label) between 2 and 80),
  kind         text not null default 'manual' check (kind in ('manual', 'provider')),
  instructions text check (instructions is null or char_length(instructions) <= 1000),
  provider     text, -- nom du prestataire seulement ; les clés restent dans les secrets du serveur
  needs_reference boolean not null default true,
  active       boolean not null default true,
  sort         int not null default 0,
  updated_at   timestamptz not null default now()
);
insert into public.billing_payment_methods (code, label, instructions, needs_reference, sort) values
  ('mobile_money',  'Mobile Money',      'Les numéros de paiement seront communiqués par KING TECH SOLUTIONS.', true, 1),
  ('bank_transfer', 'Virement bancaire', 'Les coordonnées bancaires seront communiquées par KING TECH SOLUTIONS.', true, 2),
  ('bank_deposit',  'Dépôt bancaire',    'Indiquez le numéro du bordereau de dépôt.', true, 3),
  ('cash',          'Espèces',           'Paiement remis à un représentant de KING TECH SOLUTIONS contre reçu.', false, 4);

-- Permissions de l'administration commerciale (distinctes des permissions des entreprises clientes).
alter table public.platform_admins
  add column permissions text[] not null default array['billing.read', 'billing.plans', 'billing.payments', 'billing.promotions',
    'billing.settings', 'billing.subscriptions']
    check (permissions <@ array['billing.read', 'billing.plans', 'billing.payments', 'billing.promotions', 'billing.settings', 'billing.subscriptions']),
  add column full_name text;

create or replace function app.platform_can(p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid() and p_permission = any (permissions));
$$;
create or replace function app.platform_assert(p_permission text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.platform_can(p_permission) then
    raise exception 'Fonction réservée à l''administration KING TECH SOLUTIONS (permission « % »).', p_permission using errcode = '42501';
  end if;
end;
$$;

-- Journal des actions de l'administration commerciale (tarifs, validations, suspensions…).
create table public.billing_admin_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid,
  action      text not null,
  target_type text not null,
  target_id   text,
  company_id  uuid references public.companies (id) on delete set null,
  details     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create or replace function app.billing_log(p_action text, p_type text, p_id text, p_company uuid, p_details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.billing_admin_log (actor_id, action, target_type, target_id, company_id, details)
  values (auth.uid(), p_action, p_type, p_id, p_company, coalesce(p_details, '{}'::jsonb));
$$;

-- ---------------------------------------------------------------------
-- 3. Promotions, commandes d'abonnement, paiements, factures
-- ---------------------------------------------------------------------
create table public.billing_promotions (
  id                      uuid primary key default gen_random_uuid(),
  code                    text not null unique check (code ~ '^[A-Z0-9_-]{3,30}$'),
  description             text not null check (char_length(description) between 2 and 300),
  kind                    text not null check (kind in ('percent', 'fixed')),
  value                   numeric(18,2) not null check (value > 0),
  currency                public.currency_code,
  starts_at               timestamptz not null default now(),
  ends_at                 timestamptz,
  max_uses                int check (max_uses is null or max_uses > 0),
  per_company_uses        int not null default 1 check (per_company_uses >= 1),
  plans                   text[],
  periods                 text[],
  companies               uuid[],
  first_subscription_only boolean not null default false,
  status                  text not null default 'active' check (status in ('active', 'inactive')),
  created_by              uuid references auth.users (id) on delete set null,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  check (kind <> 'percent' or value <= 100),
  check (kind <> 'fixed' or currency is not null),
  check (ends_at is null or ends_at > starts_at)
);

-- Une ligne par période souscrite (essai, souscription, renouvellement, changement de formule).
-- Prix, réduction et conditions figés à la souscription.
create table public.billing_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  number        text not null unique,
  company_id    uuid not null references public.companies (id) on delete cascade,
  plan_code     text not null references public.plans (code) on update cascade,
  plan_name     text not null,
  period        text check (period in ('month', 'quarter', 'semester', 'year')),
  currency      public.currency_code,
  list_price    numeric(18,2) not null default 0 check (list_price >= 0),
  discount      numeric(18,2) not null default 0 check (discount >= 0),
  amount_due    numeric(18,2) not null default 0 check (amount_due >= 0),
  promotion_id  uuid references public.billing_promotions (id),
  promo_code    text,
  conditions    jsonb not null default '{}'::jsonb,
  kind          text not null check (kind in ('trial', 'new', 'renewal', 'change')),
  status        text not null check (status in ('trial', 'pending_payment', 'paid', 'cancelled')),
  auto_renew    boolean not null default false,
  period_start  timestamptz,
  period_end    timestamptz,
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  paid_at       timestamptz,
  cancelled_at  timestamptz,
  cancel_reason text,
  check (amount_due = list_price - discount),
  check ((status = 'trial') = (kind = 'trial'))
);
create index billing_subscriptions_company on public.billing_subscriptions (company_id, created_at desc);
-- Une seule commande en attente de paiement par client.
create unique index billing_subscriptions_one_pending on public.billing_subscriptions (company_id) where status = 'pending_payment';

create table public.billing_payments (
  id             uuid primary key default gen_random_uuid(),
  number         text not null unique,
  company_id     uuid not null references public.companies (id) on delete cascade,
  subscription_id uuid not null references public.billing_subscriptions (id),
  amount         numeric(18,2) not null check (amount > 0),
  currency       public.currency_code not null,
  method         text not null references public.billing_payment_methods (code),
  reference      text check (reference is null or char_length(btrim(reference)) between 3 and 80),
  paid_on        date not null default current_date,
  proof_path     text,
  payer_note     text check (payer_note is null or char_length(payer_note) <= 500),
  status         text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected', 'failed', 'refunded', 'cancelled')),
  source         text not null default 'manual' check (source in ('manual', 'provider')),
  provider       text,
  provider_ref   text,
  declared_by    uuid references auth.users (id) on delete set null,
  validated_by   uuid references auth.users (id) on delete set null,
  validated_at   timestamptz,
  reject_reason  text,
  refunded_by    uuid references auth.users (id) on delete set null,
  refunded_at    timestamptz,
  refund_reason  text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index billing_payments_company on public.billing_payments (company_id, created_at desc);
create index billing_payments_status on public.billing_payments (status, created_at);
-- Pas de double paiement : une seule transaction en cours ou confirmée par commande et par référence.
create unique index billing_payments_one_per_order on public.billing_payments (subscription_id) where status in ('pending', 'confirmed');
create unique index billing_payments_reference on public.billing_payments (method, lower(btrim(reference)))
  where reference is not null and status in ('pending', 'confirmed', 'refunded');
create unique index billing_payments_provider_ref on public.billing_payments (provider, provider_ref) where provider_ref is not null;

create table public.billing_invoices (
  id                uuid primary key default gen_random_uuid(),
  number            text not null unique,
  receipt_number    text not null unique,
  company_id        uuid not null references public.companies (id) on delete cascade,
  subscription_id   uuid not null unique references public.billing_subscriptions (id),
  payment_id        uuid unique references public.billing_payments (id),
  seller            jsonb not null,
  customer          jsonb not null,
  plan_name         text not null,
  period            text,
  period_start      timestamptz not null,
  period_end        timestamptz not null,
  list_price        numeric(18,2) not null,
  discount          numeric(18,2) not null,
  amount            numeric(18,2) not null,
  currency          public.currency_code,
  method_label      text,
  payment_reference text,
  paid_at           timestamptz not null,
  payment_status    text not null default 'confirmed' check (payment_status in ('confirmed', 'refunded')),
  status            text not null default 'issued' check (status in ('issued', 'cancelled')),
  status_reason     text,
  issued_at         timestamptz not null default now()
);
-- Une facture émise ne se modifie pas : seuls l'annulation (motivée) et le remboursement sont permis.
create or replace function app.invoice_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'Une facture émise ne peut pas être supprimée.' using errcode = '42501'; end if;
  if (to_jsonb(new) - 'status' - 'status_reason' - 'payment_status') <> (to_jsonb(old) - 'status' - 'status_reason' - 'payment_status') then
    raise exception 'Une facture émise ne peut pas être modifiée.' using errcode = '42501';
  end if;
  if new.status = 'cancelled' and old.status = 'issued' and coalesce(btrim(new.status_reason), '') = '' then
    raise exception 'Motif d''annulation obligatoire.' using errcode = '22023';
  end if;
  if old.status = 'cancelled' and new.status <> 'cancelled' then raise exception 'Une facture annulée le reste.' using errcode = '42501'; end if;
  return new;
end;
$$;
create trigger billing_invoices_immutable before update or delete on public.billing_invoices for each row execute function app.invoice_immutable();

-- Numérotation unique par année : FAC-2026-00001, REC-…, PAY-…, ABO-…
create table public.billing_counters (
  kind text not null,
  year int not null,
  last int not null default 0,
  primary key (kind, year)
);
create or replace function app.billing_number(p_kind text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_year int := extract(year from now())::int;
  v int;
begin
  insert into public.billing_counters (kind, year, last) values (p_kind, v_year, 1)
  on conflict (kind, year) do update set last = public.billing_counters.last + 1
  returning last into v;
  return p_kind || '-' || v_year || '-' || lpad(v::text, 5, '0');
end;
$$;

-- État courant (une ligne par entreprise, table existante) : période, prix figé, commande en cours.
alter table public.company_subscriptions
  add column billing_period  text check (billing_period is null or billing_period in ('month', 'quarter', 'semester', 'year')),
  add column currency        public.currency_code,
  add column price_amount    numeric(18,2),
  add column subscription_id uuid references public.billing_subscriptions (id),
  add column auto_renew      boolean not null default false,
  add column status_reason   text;

create trigger billing_payments_updated_at before update on public.billing_payments for each row execute function app.set_updated_at();
create trigger billing_promotions_updated_at before update on public.billing_promotions for each row execute function app.set_updated_at();

-- ---------------------------------------------------------------------
-- 4. Contrôle des fonctionnalités selon la formule (côté serveur)
-- ---------------------------------------------------------------------
create or replace function app.company_plan(p_company uuid)
returns public.plans language sql stable security definer set search_path = '' as $$
  select p.* from public.company_subscriptions s join public.plans p on p.code = s.plan_code where s.company_id = p_company;
$$;

-- La formule de l'entreprise inclut-elle cette permission ? (consulter et payer son abonnement : toujours)
create or replace function app.plan_allows(p_company uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_permission in ('company.read', 'subscription.manage')
    or coalesce((select (p.features is null or p_permission = any (p.features)) and not (p_permission = any (p.excluded_features))
                 from public.company_subscriptions s join public.plans p on p.code = s.plan_code
                 where s.company_id = p_company), true);
$$;

-- Tolérance après l'échéance : l'entreprise reste inscriptible pendant grace_days, puis consultation seule.
create or replace function app.company_writable(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.companies c
    join public.company_subscriptions s on s.company_id = c.id
    where c.id = p_company and c.deleted_at is null and c.status = 'active'
      and s.status in ('trial', 'active', 'past_due')
      and (s.current_period_end is null
           or s.current_period_end + make_interval(days => (select grace_days from public.billing_settings)) > now())
  );
$$;

create or replace function app.has_permission_for(p_user uuid, p_company uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_user is not null
    and exists (select 1 from public.companies where id = p_company and deleted_at is null)
    and p_permission = any (app.member_permissions(p_user, p_company))
    and app.plan_allows(p_company, p_permission)
    and (exists (select 1 from public.permissions where code = p_permission and read_only)
         or app.company_writable(p_company));
$$;

create or replace function app.assert_permission(p_actor uuid, p_company uuid, p_permission text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null then
    raise exception 'Authentification requise.' using errcode = '42501';
  end if;
  if not app.has_permission_for(p_actor, p_company, p_permission) then
    if app.is_member(p_company) and not app.company_writable(p_company) then
      raise exception 'Espace en lecture seule (entreprise ou abonnement inactif).' using errcode = '42501';
    end if;
    if app.is_member(p_company) and p_permission = any (app.member_permissions(p_actor, p_company)) and not app.plan_allows(p_company, p_permission) then
      raise exception 'Cette fonctionnalité n''est pas incluse dans votre formule (%). Passez à une formule supérieure dans « Abonnement ».',
        (app.company_plan(p_company)).name using errcode = '42501';
    end if;
    raise exception 'Permission « % » requise.', p_permission using errcode = '42501';
  end if;
end;
$$;

-- L'application n'affiche que les fonctionnalités de la formule.
create or replace function public.my_companies()
returns table (
  company_id          uuid,
  company_name        text,
  company_type        public.company_type,
  default_currency    public.currency_code,
  company_status      public.company_status,
  logo_path           text,
  role_id             uuid,
  role_code           text,
  role_name           text,
  is_owner            boolean,
  permissions         text[],
  writable            boolean,
  plan_code           text,
  subscription_status public.subscription_status
)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, c.type, c.default_currency, c.status, c.logo_path,
         r.id, r.code, r.name, app.is_owner_role(r.id),
         array(select x from unnest(app.member_permissions(auth.uid(), c.id)) x where app.plan_allows(c.id, x)),
         app.company_writable(c.id),
         s.plan_code, s.status
  from public.company_users cu
  join public.companies c on c.id = cu.company_id and c.deleted_at is null
  join public.roles r on r.id = cu.role_id
  left join public.company_subscriptions s on s.company_id = c.id
  where cu.user_id = auth.uid() and cu.status = 'active'
  order by c.name;
$$;

-- Peut gérer l'abonnement de l'entreprise, même expirée (pour pouvoir renouveler) : propriétaire ou délégué.
create or replace function app.billing_can_manage(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (select 1 from public.companies where id = p_company and deleted_at is null)
    and 'subscription.manage' = any (app.member_permissions(auth.uid(), p_company));
$$;
create or replace function app.billing_assert_manage(p_company uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.billing_can_manage(p_company) then
    raise exception 'Seul le propriétaire (ou une personne autorisée) gère l''abonnement de l''entreprise.' using errcode = '42501';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Limites de la formule (utilisateurs, dépôts, zones, achats du mois) — messages clairs
-- ---------------------------------------------------------------------
create or replace function app.plan_usage(p_company uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'users', (select count(*) from public.company_users where company_id = p_company and status = 'active'),
    'depots', (select count(*) from public.depots where company_id = p_company and status = 'active'),
    'zones', (select count(*) from public.zones where company_id = p_company and status = 'active'),
    'purchases_month', (select count(*) from public.purchases where company_id = p_company and status <> 'cancelled'
                          and created_at >= date_trunc('month', now())));
$$;

create or replace function app.plan_limit_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  p public.plans := app.company_plan(new.company_id);
  v_max int;
  v_used int;
  v_what text;
begin
  if p.code is null then return new; end if;
  if tg_table_name = 'company_users' then
    if new.status <> 'active' or (tg_op = 'UPDATE' and old.status = 'active') then return new; end if;
    v_max := p.max_users; v_what := 'utilisateurs actifs';
    select count(*) into v_used from public.company_users where company_id = new.company_id and status = 'active' and user_id <> new.user_id;
  elsif tg_table_name = 'depots' then
    if new.status <> 'active' or (tg_op = 'UPDATE' and old.status = 'active') then return new; end if;
    v_max := p.max_depots; v_what := 'dépôts actifs';
    select count(*) into v_used from public.depots where company_id = new.company_id and status = 'active' and id <> new.id;
  elsif tg_table_name = 'zones' then
    if new.status <> 'active' or (tg_op = 'UPDATE' and old.status = 'active') then return new; end if;
    v_max := p.max_zones; v_what := 'zones actives';
    select count(*) into v_used from public.zones where company_id = new.company_id and status = 'active' and id <> new.id;
  elsif tg_table_name = 'purchases' then
    if tg_op = 'UPDATE' then return new; end if;
    v_max := p.max_purchases_month; v_what := 'achats ce mois-ci';
    select count(*) into v_used from public.purchases where company_id = new.company_id and status <> 'cancelled'
      and created_at >= date_trunc('month', now());
  end if;
  if v_max is not null and v_used >= v_max then
    raise exception 'Limite de votre formule % atteinte : % % au maximum. Passez à une formule supérieure dans « Abonnement ».',
      p.name, v_max, v_what using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger company_users_plan_limit before insert or update of status on public.company_users for each row execute function app.plan_limit_trg();
create trigger depots_plan_limit before insert or update of status on public.depots for each row execute function app.plan_limit_trg();
create trigger zones_plan_limit before insert or update of status on public.zones for each row execute function app.plan_limit_trg();
create trigger purchases_plan_limit before insert on public.purchases for each row execute function app.plan_limit_trg();

-- ---------------------------------------------------------------------
-- 6. Période d'essai des nouvelles entreprises (durée et formule réglées par KING TECH SOLUTIONS)
-- ---------------------------------------------------------------------
create or replace function app.subscription_trial_start_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  s public.billing_settings;
begin
  if new.status = 'trial' and new.current_period_end is null then
    select * into s from public.billing_settings;
    new.plan_code := s.trial_plan;
    new.current_period_end := now() + make_interval(days => s.trial_days);
  end if;
  return new;
end;
$$;
create trigger company_subscriptions_trial_start before insert on public.company_subscriptions
  for each row execute function app.subscription_trial_start_trg();

create or replace function app.billing_trial_history(p_company uuid, p_plan text, p_start timestamptz, p_end timestamptz)
returns void language sql security definer set search_path = '' as $$
  insert into public.billing_subscriptions (number, company_id, plan_code, plan_name, kind, status, period_start, period_end, created_by, created_at)
  select app.billing_number('ABO'), p_company, p.code, p.name, 'trial', 'trial', p_start, p_end, auth.uid(), p_start
  from public.plans p where p.code = p_plan;
$$;
create or replace function app.subscription_trial_history_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'trial' then
    perform app.billing_trial_history(new.company_id, new.plan_code, new.started_at, new.current_period_end);
  end if;
  return null;
end;
$$;
create trigger company_subscriptions_trial_history after insert on public.company_subscriptions
  for each row execute function app.subscription_trial_history_trg();

-- Entreprises déjà en essai avant ce module : historique repris, échéance inchangée (sans limite si aucune).
select app.billing_trial_history(company_id, plan_code, started_at, current_period_end)
from public.company_subscriptions where status = 'trial';

-- ---------------------------------------------------------------------
-- 7. Règles internes : durée, code promotionnel, activation, facture
-- ---------------------------------------------------------------------
create or replace function app.period_months(p_period text)
returns int language sql immutable set search_path = '' as $$
  select case p_period when 'month' then 1 when 'quarter' then 3 when 'semester' then 6 when 'year' then 12 end;
$$;

create or replace function app.billing_owners(p_company uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select app.notif_recipients(p_company, array['subscription.manage']);
$$;

-- Contrôle d'un code (mêmes règles que promoRefusal dans @cacao/core) ; p_lock réserve la ligne contre
-- deux utilisations simultanées. Renvoie la réduction. Une commande annulée libère son utilisation.
create or replace function app.promo_discount(p_company uuid, p_code text, p_plan text, p_period text, p_currency public.currency_code,
                                              p_price numeric, p_lock boolean, out promotion_id uuid, out discount numeric)
language plpgsql security definer set search_path = '' as $$
declare
  p public.billing_promotions;
begin
  if p_lock then
    select * into p from public.billing_promotions where code = upper(btrim(p_code)) for update;
  else
    select * into p from public.billing_promotions where code = upper(btrim(p_code));
  end if;
  if p.id is null or p.status <> 'active' then raise exception 'Code promotionnel inconnu ou inactif.' using errcode = '22023'; end if;
  if p.starts_at > now() then raise exception 'Ce code n''est pas encore valable.' using errcode = '22023'; end if;
  if p.ends_at is not null and p.ends_at < now() then raise exception 'Ce code a expiré.' using errcode = '22023'; end if;
  if p.max_uses is not null and (select count(*) from public.billing_subscriptions b where b.promotion_id = p.id and b.status in ('pending_payment', 'paid')) >= p.max_uses then
    raise exception 'Ce code a atteint son nombre maximum d''utilisations.' using errcode = '22023';
  end if;
  if cardinality(p.plans) > 0 and not (p_plan = any (p.plans)) then raise exception 'Ce code ne s''applique pas à cette formule.' using errcode = '22023'; end if;
  if cardinality(p.periods) > 0 and not (p_period = any (p.periods)) then raise exception 'Ce code ne s''applique pas à cette durée.' using errcode = '22023'; end if;
  if cardinality(p.companies) > 0 and not (p_company = any (p.companies)) then raise exception 'Ce code est réservé à d''autres clients.' using errcode = '22023'; end if;
  if (select count(*) from public.billing_subscriptions b where b.promotion_id = p.id and b.company_id = p_company and b.status in ('pending_payment', 'paid')) >= p.per_company_uses then
    raise exception 'Vous avez déjà utilisé ce code.' using errcode = '22023';
  end if;
  if p.kind = 'fixed' and p.currency <> p_currency then raise exception 'Ce code ne s''applique pas à cette devise.' using errcode = '22023'; end if;
  if p.first_subscription_only and exists (select 1 from public.billing_subscriptions b where b.company_id = p_company and b.status = 'paid') then
    raise exception 'Ce code est réservé au premier abonnement.' using errcode = '22023';
  end if;
  promotion_id := p.id;
  discount := least(p_price, case p.kind when 'percent' then round(p_price * p.value / 100, 2) else p.value end);
end;
$$;

-- Active la période payée et émet la facture (une seule fois : la commande doit être « en attente »).
-- Même formule payée à l'avance : l'échéance est prolongée ; sinon la période commence maintenant.
create or replace function app.billing_activate(p_order uuid, p_payment uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  o public.billing_subscriptions;
  c public.company_subscriptions;
  pay public.billing_payments;
  co public.companies;
  s public.billing_settings;
  v_start timestamptz := now();
  v_end timestamptz;
  v_invoice uuid;
begin
  select * into o from public.billing_subscriptions where id = p_order for update;
  if o.id is null or o.status <> 'pending_payment' then
    raise exception 'Cette commande n''est plus en attente de paiement.' using errcode = 'P0001';
  end if;
  select * into c from public.company_subscriptions where company_id = o.company_id for update;
  if c.plan_code = o.plan_code and c.status in ('active', 'past_due') and c.current_period_end > now() then
    v_start := c.current_period_end;
  end if;
  v_end := v_start + make_interval(months => app.period_months(o.period));

  update public.billing_subscriptions set status = 'paid', paid_at = now(), period_start = v_start, period_end = v_end where id = o.id;
  update public.company_subscriptions set plan_code = o.plan_code, status = 'active', current_period_end = v_end, billing_period = o.period,
    currency = o.currency, price_amount = o.amount_due, subscription_id = o.id, auto_renew = o.auto_renew, status_reason = null, updated_by = auth.uid()
  where company_id = o.company_id;

  select * into pay from public.billing_payments where id = p_payment;
  select * into co from public.companies where id = o.company_id;
  select * into s from public.billing_settings;
  insert into public.billing_invoices (number, receipt_number, company_id, subscription_id, payment_id, seller, customer, plan_name, period,
    period_start, period_end, list_price, discount, amount, currency, method_label, payment_reference, paid_at)
  values (app.billing_number('FAC'), app.billing_number('REC'), o.company_id, o.id, pay.id,
    jsonb_build_object('name', s.seller_name, 'address', s.seller_address, 'phone', s.seller_phone, 'email', s.seller_email, 'tax_id', s.seller_tax_id, 'footer', s.invoice_footer),
    jsonb_build_object('name', co.name, 'type', co.type, 'manager', co.manager_name, 'phone', co.phone, 'email', co.email, 'address', co.address, 'city', co.city, 'country', co.country),
    o.plan_name, o.period, v_start, v_end, o.list_price, o.discount, o.amount_due, o.currency,
    (select label from public.billing_payment_methods where code = pay.method), pay.reference, coalesce(pay.paid_on::timestamptz, now()))
  returning id into v_invoice;
  perform app.notif_resolve(o.company_id, d.dedup_key) from (select distinct dedup_key from public.notifications
    where company_id = o.company_id and code in ('subscription.expiring', 'subscription.expired') and status in ('unread', 'read', 'acknowledged')) d;
  perform app.notify(o.company_id, 'subscription.active', 'admin', 'info', 'Abonnement actif : ' || o.plan_name,
    'Votre abonnement est actif jusqu''au ' || to_char(v_end, 'DD/MM/YYYY') || '. La facture et le reçu sont disponibles dans « Abonnement ».',
    'subscription', null, app.billing_owners(o.company_id), 'subscription.active:' || o.id);
  return v_invoice;
end;
$$;

-- Confirmation d'un paiement (administrateur ou prestataire vérifié) : verrou, une seule fois.
create or replace function app.billing_confirm(p_payment uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  p public.billing_payments;
  o public.billing_subscriptions;
  v_invoice uuid;
begin
  select * into p from public.billing_payments where id = p_payment for update;
  if p.id is null then raise exception 'Paiement introuvable.' using errcode = 'P0002'; end if;
  if p.status <> 'pending' then raise exception 'Ce paiement a déjà été traité (statut : %).', p.status using errcode = 'P0001'; end if;
  select * into o from public.billing_subscriptions where id = p.subscription_id;
  if p.amount <> o.amount_due or p.currency <> o.currency then
    raise exception 'Le montant du paiement ne correspond pas à la commande.' using errcode = '22023';
  end if;
  update public.billing_payments set status = 'confirmed', validated_by = auth.uid(), validated_at = now() where id = p.id;
  v_invoice := app.billing_activate(o.id, p.id);
  return (select number from public.billing_invoices where id = v_invoice);
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Espace client : catalogue, situation, souscription, paiement déclaré
-- (accessible même si l'abonnement est expiré, pour pouvoir renouveler)
-- ---------------------------------------------------------------------
create or replace function app.plan_json(p public.plans, p_all_prices boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(p) - 'updated_by' || jsonb_build_object('prices', coalesce((
    select jsonb_agg(jsonb_build_object('period', x.period, 'currency', x.currency, 'amount', x.amount::text, 'active', x.active)
                     order by x.currency, app.period_months(x.period))
    from public.plan_prices x where x.plan_code = p.code and (p_all_prices or x.active)), '[]'::jsonb));
$$;

create or replace function public.billing_overview(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.company_subscriptions;
  p public.plans := app.company_plan(p_company);
  s public.billing_settings;
  v_manage boolean := app.billing_can_manage(p_company);
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  select * into c from public.company_subscriptions where company_id = p_company;
  select * into s from public.billing_settings;
  return jsonb_build_object(
    'can_manage', v_manage, 'writable', app.company_writable(p_company),
    'subscription', jsonb_build_object('plan_code', c.plan_code, 'plan_name', p.name, 'status', c.status, 'started_at', c.started_at,
      'current_period_end', c.current_period_end, 'billing_period', c.billing_period, 'currency', c.currency, 'price_amount', c.price_amount::text,
      'auto_renew', c.auto_renew, 'status_reason', c.status_reason,
      'has_pending_order', exists (select 1 from public.billing_subscriptions b where b.company_id = p_company and b.status = 'pending_payment')),
    'usage', app.plan_usage(p_company),
    'limits', jsonb_build_object('users', p.max_users, 'depots', p.max_depots, 'zones', p.max_zones, 'purchases_month', p.max_purchases_month),
    'settings', jsonb_build_object('grace_days', s.grace_days, 'notice_days', s.notice_days, 'seller_name', s.seller_name, 'seller_phone', s.seller_phone, 'seller_email', s.seller_email),
    'auto_renew_available', exists (select 1 from public.billing_payment_methods where kind = 'provider' and active),
    'plans', (select coalesce(jsonb_agg(app.plan_json(x, false) order by x.sort), '[]'::jsonb) from public.plans x
              where x.active and x.is_public and (x.audience = 'all' or x.audience = (select case type when 'individuel' then 'individual' else 'company' end
                                                                                     from public.companies where id = p_company))),
    'methods', (select coalesce(jsonb_agg(jsonb_build_object('code', m.code, 'label', m.label, 'kind', m.kind, 'instructions', m.instructions,
                  'needs_reference', m.needs_reference) order by m.sort), '[]'::jsonb) from public.billing_payment_methods m where m.active),
    -- Historique commercial : réservé à la personne qui gère l'abonnement.
    'orders', case when v_manage then (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'number', b.number, 'plan_name', b.plan_name, 'plan_code', b.plan_code,
                  'period', b.period, 'currency', b.currency, 'list_price', b.list_price::text, 'discount', b.discount::text, 'amount_due', b.amount_due::text,
                  'promo_code', b.promo_code, 'kind', b.kind, 'status', b.status, 'period_start', b.period_start, 'period_end', b.period_end, 'created_at', b.created_at)
                  order by b.created_at desc), '[]'::jsonb) from public.billing_subscriptions b where b.company_id = p_company) else '[]'::jsonb end,
    'payments', case when v_manage then (select coalesce(jsonb_agg(jsonb_build_object('id', y.id, 'number', y.number, 'subscription_id', y.subscription_id,
                  'amount', y.amount::text, 'currency', y.currency, 'method', y.method, 'reference', y.reference, 'paid_on', y.paid_on, 'status', y.status,
                  'reject_reason', y.reject_reason, 'refund_reason', y.refund_reason, 'created_at', y.created_at)
                  order by y.created_at desc), '[]'::jsonb) from public.billing_payments y where y.company_id = p_company) else '[]'::jsonb end,
    'invoices', case when v_manage then (select coalesce(jsonb_agg(to_jsonb(i) || jsonb_build_object('list_price', i.list_price::text, 'discount', i.discount::text,
                  'amount', i.amount::text) order by i.issued_at desc), '[]'::jsonb) from public.billing_invoices i where i.company_id = p_company) else '[]'::jsonb end);
end;
$$;

create or replace function app.plan_price(p_plan text, p_period text, p_currency public.currency_code)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare
  v numeric;
begin
  select x.amount into v from public.plan_prices x join public.plans p on p.code = x.plan_code
  where x.plan_code = p_plan and x.period = p_period and x.currency = p_currency and x.active and p.active and p.is_public;
  if v is null then raise exception 'Cette formule n''est pas proposée pour cette durée et cette devise.' using errcode = '22023'; end if;
  return v;
end;
$$;

create or replace function public.billing_promo_preview(p_company uuid, p_plan text, p_period text, p_currency public.currency_code, p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_price numeric;
  d record;
begin
  perform app.billing_assert_manage(p_company);
  v_price := app.plan_price(p_plan, p_period, p_currency);
  select * into d from app.promo_discount(p_company, p_code, p_plan, p_period, p_currency, v_price, false);
  return jsonb_build_object('list_price', v_price::text, 'discount', d.discount::text, 'amount_due', (v_price - d.discount)::text);
end;
$$;

create or replace function public.billing_subscribe(p_company uuid, p_plan text, p_period text, p_currency public.currency_code,
                                                    p_promo text default null, p_auto_renew boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.plans;
  c public.company_subscriptions;
  u jsonb;
  v_price numeric;
  v_promo uuid;
  v_discount numeric := 0;
  v_id uuid := gen_random_uuid();
  v_type text;
begin
  perform app.billing_assert_manage(p_company);
  select * into c from public.company_subscriptions where company_id = p_company for update;
  if c.status = 'suspended' then
    raise exception 'Abonnement suspendu par KING TECH SOLUTIONS : contactez le support avant de souscrire.' using errcode = 'P0001';
  end if;
  v_price := app.plan_price(p_plan, p_period, p_currency);
  select * into p from public.plans where code = p_plan;
  select case type when 'individuel' then 'individual' else 'company' end into v_type from public.companies where id = p_company;
  if p.audience <> 'all' and p.audience <> v_type then raise exception 'Cette formule n''est pas destinée à votre type de compte.' using errcode = '22023'; end if;
  -- Une formule plus petite doit pouvoir contenir l'activité actuelle.
  u := app.plan_usage(p_company);
  if (u ->> 'users')::int > p.max_users or (u ->> 'depots')::int > p.max_depots or (u ->> 'zones')::int > p.max_zones then
    raise exception 'La formule % est trop petite : vous avez % utilisateurs, % dépôts et % zones actifs. Désactivez-en ou choisissez une formule supérieure.',
      p.name, u ->> 'users', u ->> 'depots', u ->> 'zones' using errcode = 'P0001';
  end if;
  if p_auto_renew and not exists (select 1 from public.billing_payment_methods where kind = 'provider' and active) then
    raise exception 'Le renouvellement automatique n''est pas disponible : aucun prestataire de paiement n''est configuré.' using errcode = '22023';
  end if;
  if exists (select 1 from public.billing_payments y join public.billing_subscriptions b on b.id = y.subscription_id
             where b.company_id = p_company and b.status = 'pending_payment' and y.status = 'pending') then
    raise exception 'Un paiement est déjà en cours de vérification. Attendez sa confirmation.' using errcode = 'P0001';
  end if;
  update public.billing_subscriptions set status = 'cancelled', cancelled_at = now(), cancel_reason = 'Remplacée par une nouvelle demande'
  where company_id = p_company and status = 'pending_payment';
  if nullif(btrim(p_promo), '') is not null then
    select d.promotion_id, d.discount into v_promo, v_discount from app.promo_discount(p_company, p_promo, p_plan, p_period, p_currency, v_price, true) d;
  end if;
  insert into public.billing_subscriptions (id, number, company_id, plan_code, plan_name, period, currency, list_price, discount, amount_due, promotion_id,
    promo_code, conditions, kind, status, auto_renew, created_by)
  values (v_id, app.billing_number('ABO'), p_company, p.code, p.name, p_period, p_currency, v_price, v_discount, v_price - v_discount, v_promo,
    case when v_promo is not null then upper(btrim(p_promo)) end,
    jsonb_build_object('features', p.features, 'excluded_features', p.excluded_features, 'max_users', p.max_users, 'max_depots', p.max_depots,
      'max_zones', p.max_zones, 'max_purchases_month', p.max_purchases_month, 'conditions', p.conditions),
    case when c.subscription_id is null then 'new' when c.plan_code = p.code then 'renewal' else 'change' end, 'pending_payment', p_auto_renew, auth.uid());
  -- Réduction de 100 % : rien à payer, activation immédiate (facture à zéro).
  if v_price - v_discount = 0 then perform app.billing_activate(v_id, null); end if;
  return (select jsonb_build_object('id', id, 'number', number, 'amount_due', amount_due::text, 'currency', currency, 'status', status)
          from public.billing_subscriptions where id = v_id);
end;
$$;

create or replace function public.billing_cancel_order(p_company uuid, p_order uuid)
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform app.billing_assert_manage(p_company);
  perform 1 from public.billing_subscriptions where id = p_order and company_id = p_company and status = 'pending_payment' for update;
  if not found then raise exception 'Aucune demande en attente à annuler.' using errcode = 'P0002'; end if;
  if exists (select 1 from public.billing_payments where subscription_id = p_order and status = 'pending') then
    raise exception 'Un paiement est en cours de vérification pour cette demande.' using errcode = 'P0001';
  end if;
  update public.billing_subscriptions set status = 'cancelled', cancelled_at = now(), cancel_reason = 'Annulée par le client' where id = p_order;
  return 'Demande annulée.';
end;
$$;

-- Le client DÉCLARE un paiement : il reste « en attente » jusqu'à vérification par KING TECH SOLUTIONS.
create or replace function public.billing_declare_payment(p_company uuid, p_order uuid, p_method text, p_reference text, p_paid_on date,
                                                          p_proof_path text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  o public.billing_subscriptions;
  m public.billing_payment_methods;
  v_ref text := nullif(btrim(p_reference), '');
  v_id uuid;
begin
  perform app.billing_assert_manage(p_company);
  select * into o from public.billing_subscriptions where id = p_order and company_id = p_company for update;
  if o.id is null or o.status <> 'pending_payment' then raise exception 'Cette demande n''attend plus de paiement.' using errcode = 'P0001'; end if;
  select * into m from public.billing_payment_methods where code = p_method and active;
  if m.code is null then raise exception 'Moyen de paiement indisponible.' using errcode = '22023'; end if;
  if m.kind = 'provider' then raise exception 'Ce moyen de paiement est confirmé par le prestataire, pas déclaré à la main.' using errcode = '22023'; end if;
  if m.needs_reference and v_ref is null then raise exception 'La référence de la transaction est obligatoire.' using errcode = '22023'; end if;
  if coalesce(p_paid_on, current_date) > current_date + 1 then raise exception 'La date du paiement est dans le futur.' using errcode = '22023'; end if;
  if p_proof_path is not null and p_proof_path not like p_company::text || '/%' then raise exception 'Preuve de paiement invalide.' using errcode = '22023'; end if;
  insert into public.billing_payments (number, company_id, subscription_id, amount, currency, method, reference, paid_on, proof_path, payer_note, declared_by)
  values (app.billing_number('PAY'), p_company, o.id, o.amount_due, o.currency, m.code, v_ref, coalesce(p_paid_on, current_date), p_proof_path,
          nullif(btrim(p_note), ''), auth.uid())
  returning id into v_id;
  return (select jsonb_build_object('id', id, 'number', number, 'status', status) from public.billing_payments where id = v_id);
exception when unique_violation then
  raise exception 'Ce paiement a déjà été déclaré (même demande ou même référence).' using errcode = '23505';
end;
$$;

create or replace function public.billing_set_auto_renew(p_company uuid, p_on boolean)
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform app.billing_assert_manage(p_company);
  if p_on and not exists (select 1 from public.billing_payment_methods where kind = 'provider' and active) then
    raise exception 'Le renouvellement automatique n''est pas disponible : aucun prestataire de paiement n''est configuré.' using errcode = '22023';
  end if;
  update public.company_subscriptions set auto_renew = p_on, updated_by = auth.uid() where company_id = p_company;
  return case when p_on then 'Renouvellement automatique accepté.' else 'Renouvellement automatique désactivé.' end;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Prestataires de paiement : point d'entrée serveur (service_role uniquement).
-- AUCUN prestataire n'est branché. Une future fonction serveur vérifiera la signature du prestataire,
-- puis appellera cette fonction : montant et devise sont recontrôlés, un même événement n'agit qu'une fois.
-- ---------------------------------------------------------------------
create or replace function public.billing_provider_event(p_provider text, p_provider_ref text, p_order uuid, p_method text,
                                                         p_amount numeric, p_currency public.currency_code, p_success boolean, p_error text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  o public.billing_subscriptions;
  v_id uuid;
begin
  if coalesce(btrim(p_provider_ref), '') = '' then raise exception 'Référence du prestataire obligatoire.' using errcode = '22023'; end if;
  select * into o from public.billing_subscriptions where id = p_order for update;
  if o.id is null then raise exception 'Commande introuvable.' using errcode = 'P0002'; end if;
  if exists (select 1 from public.billing_payments where provider = p_provider and provider_ref = p_provider_ref) then return 'duplicate'; end if;
  if not exists (select 1 from public.billing_payment_methods where code = p_method and kind = 'provider' and provider = p_provider and active) then
    raise exception 'Prestataire non configuré.' using errcode = '22023';
  end if;
  insert into public.billing_payments (number, company_id, subscription_id, amount, currency, method, source, provider, provider_ref, status, reject_reason)
  values (app.billing_number('PAY'), o.company_id, o.id, p_amount, p_currency, p_method, 'provider', p_provider, p_provider_ref,
          case when p_success then 'pending' else 'failed' end, case when p_success then null else left(p_error, 300) end)
  returning id into v_id;
  if not p_success then return 'failed'; end if;
  return app.billing_confirm(v_id);
end;
$$;

-- ---------------------------------------------------------------------
-- 10. Échéances : essai / actif → tolérance → consultation seule (aucune donnée supprimée)
-- ---------------------------------------------------------------------
create or replace function app.billing_scan()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.billing_settings;
  r record;
  v_grace int := 0;
  v_expired int := 0;
begin
  select * into s from public.billing_settings;
  for r in select * from public.company_subscriptions where status in ('trial', 'active') and current_period_end <= now() for update skip locked loop
    update public.company_subscriptions set status = 'past_due' where company_id = r.company_id;
    v_grace := v_grace + 1;
    perform app.notify(r.company_id, 'subscription.expired', 'admin', 'important',
      case when r.status = 'trial' then 'Votre période d’essai est terminée' else 'Votre abonnement est arrivé à échéance' end,
      'Vous pouvez encore travailler normalement jusqu’au ' || to_char(r.current_period_end + make_interval(days => s.grace_days), 'DD/MM/YYYY')
      || '. Choisissez une formule dans « Abonnement ». Vos données sont conservées.',
      'subscription', null, app.billing_owners(r.company_id), 'subscription.expired:grace:' || to_char(r.current_period_end, 'YYYYMMDD'));
  end loop;
  for r in select * from public.company_subscriptions where status = 'past_due'
             and current_period_end + make_interval(days => s.grace_days) <= now() for update skip locked loop
    update public.company_subscriptions set status = 'expired' where company_id = r.company_id;
    v_expired := v_expired + 1;
    perform app.notify(r.company_id, 'subscription.expired', 'admin', 'critical', 'Abonnement expiré : consultation seulement',
      'Vous pouvez toujours consulter et exporter vos données, mais plus enregistrer d’opérations. Renouvelez dans « Abonnement » pour reprendre. Rien n’est supprimé.',
      'subscription', null, app.billing_owners(r.company_id), 'subscription.expired:end:' || to_char(r.current_period_end, 'YYYYMMDD'));
  end loop;
  return jsonb_build_object('grace', v_grace, 'expired', v_expired);
end;
$$;

-- ---------------------------------------------------------------------
-- 11. Administration KING TECH SOLUTIONS
-- Données commerciales uniquement : aucune fonction ne donne accès aux achats, stocks, ventes… des clients.
-- ---------------------------------------------------------------------
create or replace function public.platform_me()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('permissions', coalesce((select to_jsonb(permissions) from public.platform_admins where user_id = auth.uid()), '[]'::jsonb));
$$;

create or replace function public.admin_billing_config()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.platform_assert('billing.read');
  return jsonb_build_object(
    'settings', (select to_jsonb(s) - 'id' - 'updated_by' from public.billing_settings s),
    'plans', (select jsonb_agg(app.plan_json(p, true) order by p.sort) from public.plans p),
    'methods', (select coalesce(jsonb_agg(to_jsonb(m) order by m.sort), '[]'::jsonb) from public.billing_payment_methods m),
    'features', (select jsonb_agg(jsonb_build_object('code', code, 'module', module, 'label', description) order by module, sort) from public.permissions),
    'promotions', (select coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object('value', p.value::text, 'uses',
        (select count(*) from public.billing_subscriptions b where b.promotion_id = p.id and b.status in ('pending_payment', 'paid'))) order by p.created_at desc), '[]'::jsonb)
      from public.billing_promotions p),
    'price_history', (select coalesce(jsonb_agg(to_jsonb(h) || jsonb_build_object('changed_by_name', app.notif_member_name(h.changed_by)) order by h.id desc), '[]'::jsonb)
      from (select * from public.plan_price_history order by id desc limit 100) h));
end;
$$;

create or replace function public.admin_plan_save(p_code text, p_data jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_code text := lower(btrim(p_code));
  v_bad text;
begin
  perform app.platform_assert('billing.plans');
  if char_length(btrim(coalesce(p_data ->> 'name', ''))) < 2 then raise exception 'Le nom de la formule est obligatoire.' using errcode = '22023'; end if;
  select string_agg(x, ', ') into v_bad from (
    select jsonb_array_elements_text(case jsonb_typeof(p_data -> 'features') when 'array' then p_data -> 'features' else '[]'::jsonb end) x
    union select jsonb_array_elements_text(coalesce(p_data -> 'excluded_features', '[]'::jsonb))) f
  where not exists (select 1 from public.permissions where code = f.x);
  if v_bad is not null then raise exception 'Fonctionnalité inconnue : %', v_bad using errcode = '22023'; end if;
  insert into public.plans as t (code, name, description, sort, active, is_public, audience, max_users, max_depots, max_zones, max_purchases_month,
    features, excluded_features, conditions, support_level, updated_at, updated_by)
  values (v_code, btrim(p_data ->> 'name'), nullif(btrim(p_data ->> 'description'), ''), coalesce((p_data ->> 'sort')::int, 10),
    coalesce((p_data ->> 'active')::boolean, true), coalesce((p_data ->> 'is_public')::boolean, true), coalesce(p_data ->> 'audience', 'all'),
    (p_data ->> 'max_users')::int, (p_data ->> 'max_depots')::int, (p_data ->> 'max_zones')::int, (p_data ->> 'max_purchases_month')::int,
    case when jsonb_typeof(p_data -> 'features') = 'array' then array(select jsonb_array_elements_text(p_data -> 'features')) end,
    array(select jsonb_array_elements_text(coalesce(p_data -> 'excluded_features', '[]'::jsonb))),
    nullif(btrim(p_data ->> 'conditions'), ''), coalesce(p_data ->> 'support_level', 'standard'), now(), auth.uid())
  on conflict (code) do update set name = excluded.name, description = excluded.description, sort = excluded.sort, active = excluded.active,
    is_public = excluded.is_public, audience = excluded.audience, max_users = excluded.max_users, max_depots = excluded.max_depots,
    max_zones = excluded.max_zones, max_purchases_month = excluded.max_purchases_month, features = excluded.features,
    excluded_features = excluded.excluded_features, conditions = excluded.conditions, support_level = excluded.support_level,
    updated_at = now(), updated_by = auth.uid();
  perform app.billing_log('plan.save', 'plan', v_code, null, p_data);
  return 'Formule enregistrée.';
end;
$$;

create or replace function public.admin_price_save(p_plan text, p_period text, p_currency public.currency_code, p_amount numeric, p_active boolean default true)
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform app.platform_assert('billing.plans');
  insert into public.plan_prices as t (plan_code, period, currency, amount, active, updated_by)
  values (p_plan, p_period, p_currency, p_amount, p_active, auth.uid())
  on conflict (plan_code, period, currency) do update set amount = excluded.amount, active = excluded.active, updated_at = now(), updated_by = auth.uid()
    where t.amount <> excluded.amount or t.active <> excluded.active;
  perform app.billing_log('price.save', 'plan', p_plan, null, jsonb_build_object('period', p_period, 'currency', p_currency, 'amount', p_amount, 'active', p_active));
  return 'Prix enregistré. Les abonnements déjà souscrits gardent leur prix.';
end;
$$;

create or replace function public.admin_method_save(p_code text, p_data jsonb)
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform app.platform_assert('billing.settings');
  insert into public.billing_payment_methods as t (code, label, kind, instructions, provider, needs_reference, active, sort, updated_at)
  values (lower(btrim(p_code)), btrim(p_data ->> 'label'), coalesce(p_data ->> 'kind', 'manual'), nullif(btrim(p_data ->> 'instructions'), ''),
    nullif(btrim(p_data ->> 'provider'), ''), coalesce((p_data ->> 'needs_reference')::boolean, true), coalesce((p_data ->> 'active')::boolean, true),
    coalesce((p_data ->> 'sort')::int, 10), now())
  on conflict (code) do update set label = excluded.label, kind = excluded.kind, instructions = excluded.instructions, provider = excluded.provider,
    needs_reference = excluded.needs_reference, active = excluded.active, sort = excluded.sort, updated_at = now();
  perform app.billing_log('method.save', 'payment_method', p_code, null, p_data);
  return 'Moyen de paiement enregistré.';
end;
$$;

create or replace function public.admin_settings_save(p_data jsonb)
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform app.platform_assert('billing.settings');
  update public.billing_settings set
    trial_days = coalesce((p_data ->> 'trial_days')::int, trial_days), trial_plan = coalesce(p_data ->> 'trial_plan', trial_plan),
    grace_days = coalesce((p_data ->> 'grace_days')::int, grace_days), notice_days = coalesce((p_data ->> 'notice_days')::int, notice_days),
    seller_name = coalesce(nullif(btrim(p_data ->> 'seller_name'), ''), seller_name), seller_address = nullif(btrim(p_data ->> 'seller_address'), ''),
    seller_phone = nullif(btrim(p_data ->> 'seller_phone'), ''), seller_email = nullif(btrim(p_data ->> 'seller_email'), ''),
    seller_tax_id = nullif(btrim(p_data ->> 'seller_tax_id'), ''), invoice_footer = nullif(btrim(p_data ->> 'invoice_footer'), ''),
    updated_at = now(), updated_by = auth.uid()
  where id;
  perform app.billing_log('settings.save', 'settings', null, null, p_data);
  return 'Réglages enregistrés.';
end;
$$;

create or replace function public.admin_promotion_save(p_id uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := coalesce(p_id, gen_random_uuid());
begin
  perform app.platform_assert('billing.promotions');
  insert into public.billing_promotions as t (id, code, description, kind, value, currency, starts_at, ends_at, max_uses, per_company_uses, plans, periods,
    companies, first_subscription_only, status, created_by)
  values (v_id, upper(btrim(p_data ->> 'code')), btrim(p_data ->> 'description'), p_data ->> 'kind', (p_data ->> 'value')::numeric,
    case when p_data ->> 'kind' = 'fixed' then (p_data ->> 'currency')::public.currency_code end,
    coalesce(nullif(p_data ->> 'starts_at', '')::timestamptz, now()), nullif(p_data ->> 'ends_at', '')::timestamptz,
    nullif(p_data ->> 'max_uses', '')::int, coalesce(nullif(p_data ->> 'per_company_uses', '')::int, 1),
    nullif(array(select jsonb_array_elements_text(coalesce(p_data -> 'plans', '[]'::jsonb))), '{}'),
    nullif(array(select jsonb_array_elements_text(coalesce(p_data -> 'periods', '[]'::jsonb))), '{}'),
    nullif(array(select jsonb_array_elements_text(coalesce(p_data -> 'companies', '[]'::jsonb))::uuid), '{}'),
    coalesce((p_data ->> 'first_subscription_only')::boolean, false), coalesce(p_data ->> 'status', 'active'), auth.uid())
  on conflict (id) do update set description = excluded.description, kind = excluded.kind, value = excluded.value, currency = excluded.currency,
    starts_at = excluded.starts_at, ends_at = excluded.ends_at, max_uses = excluded.max_uses, per_company_uses = excluded.per_company_uses,
    plans = excluded.plans, periods = excluded.periods, companies = excluded.companies, first_subscription_only = excluded.first_subscription_only, status = excluded.status;
  perform app.billing_log('promotion.save', 'promotion', v_id::text, null, p_data);
  return v_id;
exception when unique_violation then
  raise exception 'Ce code promotionnel existe déjà.' using errcode = '23505';
end;
$$;

-- Liste des clients : informations commerciales seulement.
create or replace function public.admin_customers(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.platform_assert('billing.read');
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb) from (
    select c.id, c.name, c.type, c.country, c.city, c.phone, c.email, c.manager_name, c.created_at, s.plan_code, p.name plan_name, s.status,
           s.current_period_end, s.billing_period, s.currency, s.price_amount::text price_amount, s.status_reason,
           (select count(*) from public.company_users u where u.company_id = c.id and u.status = 'active') users,
           exists (select 1 from public.billing_subscriptions b where b.company_id = c.id and b.status = 'pending_payment') has_pending_order
    from public.companies c join public.company_subscriptions s on s.company_id = c.id join public.plans p on p.code = s.plan_code
    where c.deleted_at is null
      and (coalesce(p_filters ->> 'plan', '') = '' or s.plan_code = p_filters ->> 'plan')
      and (coalesce(p_filters ->> 'status', '') = '' or s.status::text = p_filters ->> 'status')
      and (coalesce(p_filters ->> 'type', '') = '' or c.type::text = p_filters ->> 'type')
      and (coalesce(p_filters ->> 'search', '') = '' or c.name ilike '%' || (p_filters ->> 'search') || '%')
    order by c.created_at desc limit 500) x);
end;
$$;

create or replace function public.admin_customer_history(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.platform_assert('billing.read');
  return jsonb_build_object(
    'orders', (select coalesce(jsonb_agg(to_jsonb(b) || jsonb_build_object('amount_due', b.amount_due::text) order by b.created_at desc), '[]'::jsonb)
               from public.billing_subscriptions b where b.company_id = p_company),
    'payments', (select coalesce(jsonb_agg(to_jsonb(y) || jsonb_build_object('amount', y.amount::text) order by y.created_at desc), '[]'::jsonb)
                 from public.billing_payments y where y.company_id = p_company),
    'log', (select coalesce(jsonb_agg(jsonb_build_object('action', l.action, 'details', l.details, 'created_at', l.created_at,
              'actor', app.notif_member_name(l.actor_id)) order by l.id desc), '[]'::jsonb) from public.billing_admin_log l where l.company_id = p_company));
end;
$$;

create or replace function public.admin_payments(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.platform_assert('billing.read');
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb) from (
    select y.id, y.number, y.company_id, c.name company_name, b.number order_number, b.plan_name, b.period, y.amount::text amount, y.currency, m.label method,
           y.reference, y.paid_on, y.proof_path, y.payer_note, y.status, y.source, y.reject_reason, y.refund_reason, y.validated_at,
           app.notif_member_name(y.validated_by) validated_by_name, y.created_at
    from public.billing_payments y join public.companies c on c.id = y.company_id join public.billing_subscriptions b on b.id = y.subscription_id
    join public.billing_payment_methods m on m.code = y.method
    where (coalesce(p_filters ->> 'status', '') = '' or y.status = p_filters ->> 'status')
      and (coalesce(p_filters ->> 'currency', '') = '' or y.currency::text = p_filters ->> 'currency')
      and (coalesce(p_filters ->> 'plan', '') = '' or b.plan_code = p_filters ->> 'plan')
      and (coalesce(p_filters ->> 'company', '') = '' or y.company_id = (p_filters ->> 'company')::uuid)
      and (coalesce(p_filters ->> 'from', '') = '' or y.created_at >= (p_filters ->> 'from')::date)
      and (coalesce(p_filters ->> 'to', '') = '' or y.created_at < (p_filters ->> 'to')::date + 1)
    order by y.created_at desc limit 300) x);
end;
$$;

create or replace function public.admin_payment_confirm(p_payment uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  p public.billing_payments;
  v_invoice text;
begin
  perform app.platform_assert('billing.payments');
  select * into p from public.billing_payments where id = p_payment;
  -- Celui qui déclare un paiement ne peut pas le valider lui-même.
  if p.declared_by = auth.uid() then raise exception 'Vous ne pouvez pas confirmer un paiement que vous avez déclaré vous-même.' using errcode = '42501'; end if;
  v_invoice := app.billing_confirm(p_payment);
  perform app.billing_log('payment.confirm', 'payment', p.number, p.company_id, jsonb_build_object('amount', p.amount, 'currency', p.currency, 'invoice', v_invoice));
  return 'Paiement confirmé. Facture ' || v_invoice || ' émise.';
end;
$$;

create or replace function public.admin_payment_reject(p_payment uuid, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  p public.billing_payments;
begin
  perform app.platform_assert('billing.payments');
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Le motif du refus est obligatoire.' using errcode = '22023'; end if;
  select * into p from public.billing_payments where id = p_payment for update;
  if p.id is null then raise exception 'Paiement introuvable.' using errcode = 'P0002'; end if;
  if p.status <> 'pending' then raise exception 'Ce paiement a déjà été traité (statut : %).', p.status using errcode = 'P0001'; end if;
  update public.billing_payments set status = 'rejected', reject_reason = btrim(p_reason), validated_by = auth.uid(), validated_at = now() where id = p.id;
  perform app.billing_log('payment.reject', 'payment', p.number, p.company_id, jsonb_build_object('reason', btrim(p_reason)));
  perform app.notify(p.company_id, 'payment.rejected', 'admin', 'important', 'Paiement d''abonnement non validé : ' || p.number,
    'Motif : ' || btrim(p_reason) || '. Vous pouvez déclarer un nouveau paiement dans « Abonnement ».', 'subscription', null, app.billing_owners(p.company_id), 'payment.rejected:' || p.id);
  return 'Paiement refusé. Le client est prévenu.';
end;
$$;

-- Remboursement effectué hors de l'application puis enregistré ici ; p_stop met fin à l'abonnement payé.
create or replace function public.admin_payment_refund(p_payment uuid, p_reason text, p_stop boolean default true)
returns text language plpgsql security definer set search_path = '' as $$
declare
  p public.billing_payments;
begin
  perform app.platform_assert('billing.payments');
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Le motif du remboursement est obligatoire.' using errcode = '22023'; end if;
  select * into p from public.billing_payments where id = p_payment for update;
  if p.id is null or p.status <> 'confirmed' then raise exception 'Seul un paiement confirmé peut être remboursé.' using errcode = 'P0001'; end if;
  update public.billing_payments set status = 'refunded', refunded_by = auth.uid(), refunded_at = now(), refund_reason = btrim(p_reason) where id = p.id;
  update public.billing_invoices set payment_status = 'refunded' where payment_id = p.id;
  if p_stop then
    update public.company_subscriptions set status = 'cancelled', auto_renew = false, status_reason = 'Remboursement : ' || btrim(p_reason), updated_by = auth.uid()
    where company_id = p.company_id and subscription_id = p.subscription_id;
  end if;
  perform app.billing_log('payment.refund', 'payment', p.number, p.company_id, jsonb_build_object('reason', btrim(p_reason), 'stop', p_stop));
  return 'Remboursement enregistré.';
end;
$$;

-- Suspendre, réactiver, annuler, prolonger ou offrir un essai (toujours motivé et journalisé).
create or replace function public.admin_subscription_action(p_company uuid, p_action text, p_reason text, p_data jsonb default '{}'::jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  c public.company_subscriptions;
  v_days int := (p_data ->> 'days')::int;
  v_end timestamptz;
begin
  perform app.platform_assert('billing.subscriptions');
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Le motif est obligatoire.' using errcode = '22023'; end if;
  select * into c from public.company_subscriptions where company_id = p_company for update;
  if c.company_id is null then raise exception 'Client introuvable.' using errcode = 'P0002'; end if;
  if p_action in ('extend', 'trial') and (v_days is null or v_days not between 1 and 366) then
    raise exception 'Nombre de jours invalide (1 à 366).' using errcode = '22023';
  end if;
  case p_action
    when 'suspend' then
      update public.company_subscriptions set status = 'suspended', status_reason = btrim(p_reason), updated_by = auth.uid() where company_id = p_company;
    when 'cancel' then
      update public.company_subscriptions set status = 'cancelled', auto_renew = false, status_reason = btrim(p_reason), updated_by = auth.uid() where company_id = p_company;
    when 'reactivate' then
      if c.status not in ('suspended', 'cancelled') then raise exception 'Cet abonnement n''est pas suspendu.' using errcode = 'P0001'; end if;
      update public.company_subscriptions set status_reason = null, updated_by = auth.uid(),
        status = (case when c.current_period_end is null or c.current_period_end > now()
                       then case when c.subscription_id is null then 'trial' else 'active' end else 'past_due' end)::public.subscription_status
      where company_id = p_company;
    when 'extend' then
      if c.status in ('suspended', 'cancelled') then raise exception 'Réactivez d''abord cet abonnement.' using errcode = 'P0001'; end if;
      if c.current_period_end is null then raise exception 'Cet abonnement n''a pas d''échéance.' using errcode = 'P0001'; end if;
      update public.company_subscriptions set current_period_end = greatest(c.current_period_end, now()) + make_interval(days => v_days), updated_by = auth.uid(),
        status = (case when c.subscription_id is null then 'trial' else 'active' end)::public.subscription_status
      where company_id = p_company;
    when 'trial' then
      if c.status = 'active' and c.current_period_end > now() then raise exception 'Ce client a déjà un abonnement payé en cours.' using errcode = 'P0001'; end if;
      v_end := now() + make_interval(days => v_days);
      update public.company_subscriptions set plan_code = coalesce(p_data ->> 'plan', (select trial_plan from public.billing_settings)), status = 'trial',
        current_period_end = v_end, status_reason = null, subscription_id = null, price_amount = null, billing_period = null, auto_renew = false, updated_by = auth.uid()
      where company_id = p_company;
      perform app.billing_trial_history(p_company, coalesce(p_data ->> 'plan', (select trial_plan from public.billing_settings)), now(), v_end);
    else raise exception 'Action inconnue : %', p_action using errcode = '22023';
  end case;
  perform app.billing_log('subscription.' || p_action, 'subscription', p_company::text, p_company, p_data || jsonb_build_object('reason', btrim(p_reason)));
  perform app.notify(p_company, 'subscription.changed', 'admin', 'important', 'Votre abonnement a été modifié',
    case p_action when 'suspend' then 'Abonnement suspendu' when 'cancel' then 'Abonnement annulé' when 'reactivate' then 'Abonnement réactivé'
      when 'extend' then 'Abonnement prolongé de ' || v_days || ' jours' else 'Période d''essai de ' || v_days || ' jours offerte' end
    || ' par KING TECH SOLUTIONS. Motif : ' || btrim(p_reason) || '. Vos données sont conservées.',
    'subscription', null, app.billing_owners(p_company), 'subscription.changed:' || gen_random_uuid());
  return 'Abonnement mis à jour.';
end;
$$;

-- Tableau de bord commercial : montants encaissés = paiements CONFIRMÉS uniquement, jamais les montants facturés.
create or replace function public.admin_billing_dashboard(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from date := coalesce(nullif(p_filters ->> 'from', '')::date, date_trunc('month', now())::date);
  v_to date := coalesce(nullif(p_filters ->> 'to', '')::date, current_date);
  v_plan text := nullif(p_filters ->> 'plan', '');
  v_grace int := (select grace_days from public.billing_settings);
  v_due int; v_renewed int; v_lost int; v_trials int; v_converted int;
begin
  perform app.platform_assert('billing.read');
  -- Périodes payées arrivées à échéance dans l'intervalle ; renouvelées = une période payée suivante existe.
  select count(*), count(*) filter (where nxt), count(*) filter (where not nxt and b.period_end + make_interval(days => v_grace) < now())
  into v_due, v_renewed, v_lost
  from (select x.*, exists (select 1 from public.billing_subscriptions n where n.company_id = x.company_id and n.status = 'paid' and n.created_at > x.created_at) nxt
        from public.billing_subscriptions x) b
  where b.status = 'paid' and b.period_end >= v_from and b.period_end < least(v_to + 1, now()) and (v_plan is null or b.plan_code = v_plan);
  -- Essais terminés ou convertis, commencés dans l'intervalle.
  select count(*), count(*) filter (where conv) into v_trials, v_converted
  from (select t.*, exists (select 1 from public.billing_subscriptions n where n.company_id = t.company_id and n.status = 'paid' and n.created_at >= t.created_at) conv
        from public.billing_subscriptions t where t.kind = 'trial') q
  where (q.conv or q.period_end < now()) and q.period_start >= v_from and q.period_start < v_to + 1;

  return jsonb_build_object(
    'from', v_from, 'to', v_to,
    'customers', (select count(*) from public.companies where deleted_at is null),
    'by_status', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (
        select s.status, count(*) n from public.company_subscriptions s join public.companies c on c.id = s.company_id
        where c.deleted_at is null and (v_plan is null or s.plan_code = v_plan) group by s.status) z),
    'by_plan', (select coalesce(jsonb_agg(jsonb_build_object('plan', p.code, 'name', p.name,
        'subscribers', (select count(*) from public.company_subscriptions s where s.plan_code = p.code and s.status = 'active'),
        'trials', (select count(*) from public.company_subscriptions s where s.plan_code = p.code and s.status = 'trial'),
        'revenue', (select coalesce(jsonb_object_agg(currency, amount), '{}'::jsonb) from (
            select y.currency, sum(y.amount)::text amount from public.billing_payments y join public.billing_subscriptions b on b.id = y.subscription_id
            where b.plan_code = p.code and y.status = 'confirmed' and y.validated_at >= v_from and y.validated_at < v_to + 1 group by y.currency) r)) order by p.sort), '[]'::jsonb)
      from public.plans p where v_plan is null or p.code = v_plan),
    'money', (select coalesce(jsonb_object_agg(cur, jsonb_build_object(
        'collected', (select coalesce(sum(y.amount), 0)::text from public.billing_payments y join public.billing_subscriptions b on b.id = y.subscription_id
            where y.currency = cur and y.status = 'confirmed' and y.validated_at >= v_from and y.validated_at < v_to + 1 and (v_plan is null or b.plan_code = v_plan)),
        'pending', (select coalesce(sum(y.amount), 0)::text from public.billing_payments y join public.billing_subscriptions b on b.id = y.subscription_id
            where y.currency = cur and y.status = 'pending' and (v_plan is null or b.plan_code = v_plan)),
        'refunded', (select coalesce(sum(y.amount), 0)::text from public.billing_payments y join public.billing_subscriptions b on b.id = y.subscription_id
            where y.currency = cur and y.status = 'refunded' and y.refunded_at >= v_from and y.refunded_at < v_to + 1 and (v_plan is null or b.plan_code = v_plan)),
        'mrr', (select round(coalesce(sum(s.price_amount / app.period_months(s.billing_period)), 0), 2)::text from public.company_subscriptions s
            where s.currency = cur and s.status = 'active' and s.current_period_end > now() and (v_plan is null or s.plan_code = v_plan)),
        'arr', (select round(coalesce(sum(s.price_amount * 12 / app.period_months(s.billing_period)), 0), 2)::text from public.company_subscriptions s
            where s.currency = cur and s.status = 'active' and s.current_period_end > now() and (v_plan is null or s.plan_code = v_plan)))), '{}'::jsonb)
      from unnest(enum_range(null::public.currency_code)) cur),
    'pending_payments', (select count(*) from public.billing_payments where status = 'pending'),
    'new_subscribers', (select count(*) from public.billing_subscriptions b where b.status = 'paid' and b.kind = 'new' and b.paid_at >= v_from and b.paid_at < v_to + 1
        and (v_plan is null or b.plan_code = v_plan)),
    'renewals', (select count(*) from public.billing_subscriptions b where b.status = 'paid' and b.kind = 'renewal' and b.paid_at >= v_from and b.paid_at < v_to + 1
        and (v_plan is null or b.plan_code = v_plan)),
    'periods_due', v_due,
    'renewal_rate', case when v_due > 0 then round(v_renewed * 100.0 / v_due, 1) end,
    'churn_rate', case when v_due > 0 then round(v_lost * 100.0 / v_due, 1) end,
    'trials_ended', v_trials,
    'trial_conversion_rate', case when v_trials > 0 then round(v_converted * 100.0 / v_trials, 1) end);
end;
$$;

create or replace function public.admin_billing_log(p_limit int default 100)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.platform_assert('billing.read');
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc), '[]'::jsonb) from (
    select l.id, l.action, l.target_type, l.target_id, l.details, l.created_at, app.notif_member_name(l.actor_id) actor,
           (select name from public.companies where id = l.company_id) company
    from public.billing_admin_log l order by l.id desc limit least(greatest(p_limit, 1), 300)) x);
end;
$$;

-- Ancienne fonction (Prompt 3) : conservée, soumise à la permission dédiée et journalisée.
create or replace function public.admin_set_subscription(
  p_company uuid, p_plan text, p_status public.subscription_status, p_period_end timestamptz
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.platform_assert('billing.subscriptions');
  update public.company_subscriptions
     set plan_code = p_plan, status = p_status, current_period_end = p_period_end, updated_by = auth.uid()
   where company_id = p_company;
  perform app.billing_log('subscription.set', 'subscription', p_company::text, p_company,
    jsonb_build_object('plan', p_plan, 'status', p_status, 'period_end', p_period_end));
end;
$$;

-- ---------------------------------------------------------------------
-- 12. Preuves de paiement (stockage privé : le client et l'administration autorisée)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-proofs', 'payment-proofs', false, 3145728, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;
create policy payment_proofs_select on storage.objects for select to authenticated
  using (bucket_id = 'payment-proofs' and (app.billing_can_manage(app.try_uuid((storage.foldername(name))[1])) or app.platform_can('billing.payments')));
create policy payment_proofs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'payment-proofs' and app.billing_can_manage(app.try_uuid((storage.foldername(name))[1])));

-- ---------------------------------------------------------------------
-- 13. Sécurité : aucune lecture ni écriture directe des tables commerciales
-- ---------------------------------------------------------------------
do $sec$
declare
  t text;
  f record;
begin
  foreach t in array array['plan_prices', 'plan_price_history', 'billing_settings', 'billing_payment_methods', 'billing_admin_log', 'billing_promotions',
    'billing_subscriptions', 'billing_payments', 'billing_invoices', 'billing_counters'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  -- Fonctions publiques : utilisateurs connectés uniquement (chacune vérifie ses droits).
  for f in select p.oid::regprocedure sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and (p.proname like 'billing!_%' escape '!' or p.proname like 'admin!_%' escape '!' or p.proname = 'platform_me') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname = 'billing_provider_event' then
      execute format('grant execute on function %s to service_role', f.sig);
    else
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
  -- Fonctions internes : jamais appelables directement (sauf les deux contrôles utilisés par le stockage).
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'app' and p.proname in ('company_plan', 'plan_allows', 'plan_usage', 'plan_json', 'plan_price', 'promo_discount', 'billing_activate',
             'billing_confirm', 'billing_scan', 'billing_owners', 'billing_number', 'billing_log', 'billing_trial_history', 'billing_assert_manage', 'platform_assert') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
  grant execute on function app.billing_can_manage(uuid), app.platform_can(text) to authenticated;
end;
$sec$;

-- ---------------------------------------------------------------------
-- 14. Contrôle automatique des échéances, toutes les heures (pg_cron)
-- ---------------------------------------------------------------------
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'cacao-billing-scan';
    perform cron.schedule('cacao-billing-scan', '3 * * * *', 'select app.billing_scan()');
  end if;
end;
$cron$;
