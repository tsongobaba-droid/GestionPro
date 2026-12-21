-- =====================================================================
-- CACAO PROFIT — Migration 14 (Prompt 6) : dépôts, stocks, transferts,
-- transport, inventaires, réservations, valorisation.
--
-- Principes :
--  * Le journal stock_movements est la SEULE source de vérité du stock :
--    les quantités affichées sont toujours la somme des mouvements validés.
--  * Chaque kilogramme est dans un seul emplacement (dépôt + état). Tout
--    changement d'état écrit deux mouvements de même quantité (−/+), d'où
--    l'impossibilité de compter deux fois une même quantité.
--  * Les achats, les lots de séchage et le poids final alimentent le journal
--    AUTOMATIQUEMENT (déclencheurs), par réconciliation : une correction ou une
--    annulation produit un mouvement de régularisation traçable, jamais une
--    modification silencieuse. Les mouvements sont immuables.
--  * Seul le poids réellement mesuré détermine le stock sec (jamais le
--    rendement théorique).
--  * Un coût de transport n'est affecté qu'une fois à une même opération et
--    jamais au-delà de son montant.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Permissions
-- ---------------------------------------------------------------------
insert into public.permissions (code, module, description, read_only, sort) values
  ('stock.validate',   'stocks', 'Valider les transferts, les inventaires et les ajustements de stock', false, 75),
  ('stock.value',      'stocks', 'Consulter la valeur financière du stock', true, 76),
  ('transport.manage', 'stocks', 'Gérer les transports et la répartition de leurs coûts', false, 77)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_code)
select r.id, x.code
from public.roles r
join (values
  ('administrateur', 'stock.validate'), ('administrateur', 'stock.value'), ('administrateur', 'transport.manage'),
  ('gestionnaire', 'stock.validate'), ('gestionnaire', 'stock.value'), ('gestionnaire', 'transport.manage'),
  ('magasinier', 'transport.manage'),
  ('responsable_financier', 'stock.value')
) as x(role_code, code) on x.role_code = r.code
where r.is_system
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 2. Dépôts : code, type, responsable
-- ---------------------------------------------------------------------
create type public.depot_type as enum ('magasin', 'entrepot', 'sechoir', 'collecte', 'port', 'autre');

alter table public.depots
  add column code          text check (code is null or code ~ '^[A-Z0-9-]{2,12}$'),
  add column depot_type    public.depot_type not null default 'magasin',
  add column manager_id    uuid,
  add column manager_phone text check (manager_phone is null or char_length(manager_phone) <= 30),
  add constraint depots_manager_fk foreign key (company_id, manager_id) references public.company_users (company_id, user_id);
create unique index depots_company_code_key on public.depots (company_id, code) where code is not null;

-- ---------------------------------------------------------------------
-- 3. Types
-- ---------------------------------------------------------------------
create type public.stock_state as enum ('wet', 'drying', 'dry', 'transit');
create type public.stock_movement_kind as enum (
  'purchase_in', 'to_drying', 'drying_return', 'drying_out', 'drying_loss', 'drying_in',
  'sale_out', 'transport_out', 'transfer_out', 'transfer_in', 'transfer_gap', 'transfer_return',
  'loss', 'adjustment', 'inventory_adjustment', 'return_in', 'correction');
create type public.transfer_status as enum
  ('draft', 'pending', 'validated', 'preparing', 'in_transit', 'partially_received', 'received', 'closed', 'cancelled');
create type public.gap_decision as enum ('loss', 'claim', 'return');
create type public.transport_kind as enum ('internal', 'external');
create type public.transport_status as enum ('planned', 'in_transit', 'arrived', 'cancelled');
create type public.cost_target as enum ('purchase', 'lot', 'transfer', 'customer');
create type public.inventory_status as enum ('submitted', 'validated', 'rejected');
create type public.reservation_status as enum ('active', 'released', 'consumed');

-- ---------------------------------------------------------------------
-- 4. Tables
-- ---------------------------------------------------------------------
create table public.stock_settings (
  company_id             uuid primary key references public.companies (id) on delete cascade,
  low_stock_kg           numeric(14,3) check (low_stock_kg is null or low_stock_kg >= 0),
  transfer_overdue_hours int not null default 48 check (transfer_overdue_hours between 1 and 2000),
  weight_gap_percent     numeric(5,2) not null default 2 check (weight_gap_percent > 0 and weight_gap_percent < 100),
  old_stock_days         int not null default 60 check (old_stock_days between 1 and 3650),
  updated_by             uuid references auth.users (id) on delete set null,
  updated_at             timestamptz not null default now()
);

create table public.stock_transfers (
  id               uuid primary key, -- généré par le téléphone
  company_id       uuid not null references public.companies (id) on delete cascade,
  number           text not null,
  from_depot_id    uuid not null,
  to_depot_id      uuid not null,
  state            public.stock_state not null check (state in ('wet', 'dry')),
  quantity_kg      numeric(14,3) not null check (quantity_kg > 0),
  shipped_kg       numeric(14,3) check (shipped_kg is null or shipped_kg > 0),
  received_kg      numeric(14,3) not null default 0 check (received_kg >= 0),
  status           public.transfer_status not null default 'draft',
  notes            text check (notes is null or char_length(notes) <= 1000),
  requested_by     uuid references auth.users (id) on delete set null,
  validated_by     uuid references auth.users (id) on delete set null,
  validated_at     timestamptz,
  departed_at      timestamptz,
  departed_by      uuid references auth.users (id) on delete set null,
  closed_at        timestamptz,
  closed_by        uuid references auth.users (id) on delete set null,
  gap_kg           numeric(14,3),
  gap_reason       text,
  gap_decision     public.gap_decision,
  status_reason    text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  client_created_at timestamptz,
  unique (company_id, id),
  unique (company_id, number),
  check (from_depot_id <> to_depot_id),
  check (received_kg <= coalesce(shipped_kg, 0)),
  foreign key (company_id, from_depot_id) references public.depots (company_id, id),
  foreign key (company_id, to_depot_id) references public.depots (company_id, id)
);
create index stock_transfers_company_idx on public.stock_transfers (company_id, status, created_at desc);

create table public.transfer_receipts (
  id          uuid primary key,
  company_id  uuid not null references public.companies (id) on delete cascade,
  transfer_id uuid not null,
  received_kg numeric(14,3) not null check (received_kg > 0),
  received_at timestamptz not null,
  received_by uuid references auth.users (id) on delete set null,
  notes       text check (notes is null or char_length(notes) <= 500),
  created_at  timestamptz not null default now(),
  foreign key (company_id, transfer_id) references public.stock_transfers (company_id, id)
);
create index transfer_receipts_transfer_idx on public.transfer_receipts (transfer_id);

create table public.transports (
  id                   uuid primary key,
  company_id           uuid not null references public.companies (id) on delete cascade,
  number               text not null,
  kind                 public.transport_kind not null default 'internal',
  status               public.transport_status not null default 'planned',
  from_depot_id        uuid,
  destination_depot_id uuid,
  destination          text check (destination is null or char_length(destination) <= 200),
  transfer_id          uuid unique,
  vehicle              text check (vehicle is null or char_length(vehicle) <= 80),
  carrier              text check (carrier is null or char_length(carrier) <= 120),
  driver               text check (driver is null or char_length(driver) <= 120),
  departure_at         timestamptz,
  expected_at          timestamptz,
  arrived_at           timestamptz,
  loaded_kg            numeric(14,3) check (loaded_kg is null or loaded_kg > 0),
  departure_kg         numeric(14,3) check (departure_kg is null or departure_kg > 0),
  arrival_kg           numeric(14,3) check (arrival_kg is null or arrival_kg >= 0),
  cost                 numeric(18,2) not null default 0 check (cost >= 0),
  extra_costs          numeric(18,2) not null default 0 check (extra_costs >= 0),
  currency             public.currency_code not null,
  responsible_id       uuid,
  notes                text check (notes is null or char_length(notes) <= 1000),
  attachments          text[] not null default '{}',
  status_reason        text,
  created_by           uuid references auth.users (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  client_created_at    timestamptz,
  unique (company_id, id),
  unique (company_id, number),
  foreign key (company_id, from_depot_id) references public.depots (company_id, id),
  foreign key (company_id, destination_depot_id) references public.depots (company_id, id),
  foreign key (company_id, transfer_id) references public.stock_transfers (company_id, id),
  foreign key (company_id, responsible_id) references public.company_users (company_id, user_id),
  check (from_depot_id is not null or destination_depot_id is not null or destination is not null)
);
create index transports_company_idx on public.transports (company_id, departure_at desc);

create table public.transport_cost_allocations (
  id            uuid primary key,
  company_id    uuid not null references public.companies (id) on delete cascade,
  transport_id  uuid not null,
  target_type   public.cost_target not null,
  target_id     uuid,
  target_label  text,
  amount        numeric(18,2) not null check (amount > 0),
  currency      public.currency_code not null,
  method        text not null default 'manuel' check (method in ('manuel', 'prorata_poids')),
  notes         text check (notes is null or char_length(notes) <= 500),
  lot_cost_id   uuid,
  status        public.entry_status not null default 'active',
  cancel_reason text,
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  foreign key (company_id, transport_id) references public.transports (company_id, id),
  check (target_type = 'customer' or target_id is not null)
);
-- Une même opération ne reçoit le coût d'un transport qu'une seule fois.
create unique index transport_cost_unique_target on public.transport_cost_allocations
  (transport_id, target_type, coalesce(target_id, '00000000-0000-0000-0000-000000000000'::uuid)) where status = 'active';

-- Les coûts de transport affectés à un lot apparaissent dans ses coûts (une seule fois).
alter table public.lot_costs add column transport_allocation_id uuid unique;

create table public.inventories (
  id              uuid primary key,
  company_id      uuid not null references public.companies (id) on delete cascade,
  number          text not null,
  depot_id        uuid not null,
  status          public.inventory_status not null default 'submitted',
  counted_at      timestamptz not null,
  counted_by      uuid references auth.users (id) on delete set null,
  notes           text check (notes is null or char_length(notes) <= 1000),
  decided_at      timestamptz,
  decided_by      uuid references auth.users (id) on delete set null,
  decision_reason text,
  created_at      timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, number),
  foreign key (company_id, depot_id) references public.depots (company_id, id)
);
create index inventories_company_idx on public.inventories (company_id, counted_at desc);

create table public.inventory_lines (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies (id) on delete cascade,
  inventory_id   uuid not null,
  state          public.stock_state not null check (state in ('wet', 'dry')),
  theoretical_kg numeric(14,3) not null,
  counted_kg     numeric(14,3) not null check (counted_kg >= 0),
  gap_kg         numeric(14,3) generated always as (counted_kg - theoretical_kg) stored,
  justification  text check (justification is null or char_length(justification) <= 500),
  unique (inventory_id, state),
  foreign key (company_id, inventory_id) references public.inventories (company_id, id),
  check (counted_kg = theoretical_kg or char_length(btrim(coalesce(justification, ''))) >= 3)
);

create table public.stock_reservations (
  id             uuid primary key,
  company_id     uuid not null references public.companies (id) on delete cascade,
  depot_id       uuid not null,
  state          public.stock_state not null default 'dry' check (state in ('wet', 'dry')),
  quantity_kg    numeric(14,3) not null check (quantity_kg > 0),
  customer       text not null check (char_length(btrim(customer)) between 2 and 120),
  reference      text check (reference is null or char_length(reference) <= 80),
  expires_on     date,
  status         public.reservation_status not null default 'active',
  notes          text check (notes is null or char_length(notes) <= 500),
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  closed_at      timestamptz,
  closed_by      uuid references auth.users (id) on delete set null,
  close_reason   text,
  unique (company_id, id),
  foreign key (company_id, depot_id) references public.depots (company_id, id)
);
create index stock_reservations_depot_idx on public.stock_reservations (depot_id, state) where status = 'active';

-- Journal des mouvements : source de vérité, immuable.
create table public.stock_movements (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies (id) on delete cascade,
  depot_id       uuid not null,
  state          public.stock_state not null,
  kind           public.stock_movement_kind not null,
  quantity_kg    numeric(14,3) not null check (quantity_kg <> 0),
  unit           text not null default 'kg' check (unit = 'kg'),
  moved_at       timestamptz not null default now(),
  -- Origine de la quantité : 'purchase:<id>', 'alloc:<id>', 'lot:<id>', 'transfer:<id>:…', 'op:<id>', 'inventory:<id>'.
  source_key     text not null,
  op_id          uuid,
  purchase_id    uuid,
  lot_id         uuid,
  allocation_id  uuid,
  transfer_id    uuid,
  inventory_id   uuid,
  reservation_id uuid,
  reference      text check (reference is null or char_length(reference) <= 120),
  notes          text check (notes is null or char_length(notes) <= 500),
  reason         text check (reason is null or char_length(reason) <= 500),
  attachment     text,
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  foreign key (company_id, depot_id) references public.depots (company_id, id),
  foreign key (company_id, purchase_id) references public.purchases (company_id, id),
  foreign key (company_id, lot_id) references public.drying_lots (company_id, id),
  foreign key (company_id, transfer_id) references public.stock_transfers (company_id, id),
  foreign key (company_id, inventory_id) references public.inventories (company_id, id)
);
create index stock_movements_level_idx on public.stock_movements (depot_id, state, moved_at);
create index stock_movements_company_idx on public.stock_movements (company_id, moved_at desc);
create index stock_movements_source_idx on public.stock_movements (source_key);
create index stock_movements_purchase_idx on public.stock_movements (purchase_id) where purchase_id is not null;
create index stock_movements_lot_idx on public.stock_movements (lot_id) where lot_id is not null;
-- Une opération saisie (hors connexion) ne produit jamais deux fois ses mouvements.
create unique index stock_movements_op_key on public.stock_movements (op_id, depot_id, state) where op_id is not null;

-- ---------------------------------------------------------------------
-- 5. Déclencheurs : immuabilité, dates, verrou d'entreprise, audit
-- ---------------------------------------------------------------------
create or replace function app.stock_movement_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Seule la suppression en cascade d'une entreprise (profondeur > 1) est permise.
  if pg_trigger_depth() > 1 and tg_op = 'DELETE' then
    return old;
  end if;
  raise exception 'Un mouvement de stock validé ne se modifie pas : enregistrez une régularisation.' using errcode = '42501';
end;
$$;
create trigger stock_movements_immutable before update or delete on public.stock_movements
  for each row execute function app.stock_movement_immutable();

create trigger stock_transfers_updated_at before update on public.stock_transfers for each row execute function app.set_updated_at();
create trigger transports_updated_at before update on public.transports for each row execute function app.set_updated_at();
create trigger stock_transfers_company_lock before update on public.stock_transfers for each row execute function app.prevent_company_change();
create trigger transports_company_lock before update on public.transports for each row execute function app.prevent_company_change();
create trigger transport_cost_allocations_company_lock before update on public.transport_cost_allocations for each row execute function app.prevent_company_change();
create trigger inventories_company_lock before update on public.inventories for each row execute function app.prevent_company_change();
create trigger stock_reservations_company_lock before update on public.stock_reservations for each row execute function app.prevent_company_change();
create trigger audit_stock_settings after insert or update or delete on public.stock_settings for each row execute function app.audit_row();
create trigger audit_stock_transfers after insert or update or delete on public.stock_transfers for each row execute function app.audit_row();
create trigger audit_transfer_receipts after insert or update or delete on public.transfer_receipts for each row execute function app.audit_row();
create trigger audit_transports after insert or update or delete on public.transports for each row execute function app.audit_row();
create trigger audit_transport_cost_allocations after insert or update or delete on public.transport_cost_allocations for each row execute function app.audit_row();
create trigger audit_inventories after insert or update or delete on public.inventories for each row execute function app.audit_row();
create trigger audit_inventory_lines after insert or update or delete on public.inventory_lines for each row execute function app.audit_row();
create trigger audit_stock_reservations after insert or update or delete on public.stock_reservations for each row execute function app.audit_row();

-- ---------------------------------------------------------------------
-- 6. Portée de lecture (RLS)
-- ---------------------------------------------------------------------
create or replace function app.has_stock_access(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission(p_company, 'stock.read') or app.has_permission(p_company, 'stock.entries')
      or app.has_permission(p_company, 'stock.exits') or app.has_permission(p_company, 'stock.transfers')
      or app.has_permission(p_company, 'stock.inventory') or app.has_permission(p_company, 'stock.validate');
$$;
create or replace function app.can_see_stock(p_company uuid, p_depot uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_stock_access(p_company) and (p_depot is null or app.can_access_depot(p_company, p_depot));
$$;

alter table public.stock_settings             enable row level security;
alter table public.stock_transfers            enable row level security;
alter table public.transfer_receipts          enable row level security;
alter table public.transports                 enable row level security;
alter table public.transport_cost_allocations enable row level security;
alter table public.inventories                enable row level security;
alter table public.inventory_lines            enable row level security;
alter table public.stock_reservations         enable row level security;
alter table public.stock_movements            enable row level security;

create policy stock_settings_select on public.stock_settings for select to authenticated using (app.is_member(company_id));
create policy stock_movements_select on public.stock_movements for select to authenticated
  using (app.can_see_stock(company_id, depot_id));
create policy stock_transfers_select on public.stock_transfers for select to authenticated
  using (app.can_see_stock(company_id, from_depot_id) or app.can_see_stock(company_id, to_depot_id));
create policy transfer_receipts_select on public.transfer_receipts for select to authenticated
  using (exists (select 1 from public.stock_transfers t where t.id = transfer_id
                 and (app.can_see_stock(t.company_id, t.from_depot_id) or app.can_see_stock(t.company_id, t.to_depot_id))));
create policy transports_select on public.transports for select to authenticated
  using (app.has_permission(company_id, 'transport.manage')
         or (app.has_stock_access(company_id)
             and (from_depot_id is null or app.can_access_depot(company_id, from_depot_id)
                  or (destination_depot_id is not null and app.can_access_depot(company_id, destination_depot_id)))));
create policy transport_cost_allocations_select on public.transport_cost_allocations for select to authenticated
  using (app.has_permission(company_id, 'transport.manage') or app.has_permission(company_id, 'stock.value'));
create policy inventories_select on public.inventories for select to authenticated using (app.can_see_stock(company_id, depot_id));
create policy inventory_lines_select on public.inventory_lines for select to authenticated
  using (exists (select 1 from public.inventories i where i.id = inventory_id and app.can_see_stock(i.company_id, i.depot_id)));
create policy stock_reservations_select on public.stock_reservations for select to authenticated
  using (app.can_see_stock(company_id, depot_id));

grant select on public.stock_settings, public.stock_transfers, public.transfer_receipts, public.transports,
  public.transport_cost_allocations, public.inventories, public.inventory_lines, public.stock_reservations,
  public.stock_movements to authenticated;
grant all on public.stock_settings, public.stock_transfers, public.transfer_receipts, public.transports,
  public.transport_cost_allocations, public.inventories, public.inventory_lines, public.stock_reservations,
  public.stock_movements to service_role;

-- ---------------------------------------------------------------------
-- 7. Noyau : niveaux, verrous, écriture et réconciliation des mouvements
-- ---------------------------------------------------------------------
create or replace function app.stock_level(p_depot uuid, p_state public.stock_state, p_at timestamptz default null)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(quantity_kg), 0) from public.stock_movements
  where depot_id = p_depot and state = p_state and (p_at is null or moved_at <= p_at);
$$;

create or replace function app.stock_reserved(p_depot uuid, p_state public.stock_state, p_except uuid default null)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(quantity_kg), 0) from public.stock_reservations
  where depot_id = p_depot and state = p_state and status = 'active' and (p_except is null or id <> p_except);
$$;

-- Sérialise les écritures d'un même dépôt (deux sorties simultanées ne peuvent pas dépasser le stock).
create or replace function app.lock_depot_stock(p_depot uuid)
returns void language sql security definer set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('stock:' || p_depot::text, 0));
$$;

create or replace function app.assert_depot_permission(p_company uuid, p_depot uuid, p_permission text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.assert_permission(auth.uid(), p_company, p_permission);
  if p_depot is null or not exists (select 1 from public.depots where id = p_depot and company_id = p_company) then
    raise exception 'Dépôt introuvable.' using errcode = 'P0002';
  end if;
  if not app.has_depot_permission(p_depot, p_permission) then
    raise exception 'Dépôt non autorisé pour cette action.' using errcode = '42501';
  end if;
end;
$$;

create or replace function app.depot_label(p_depot uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(name, '?') from public.depots where id = p_depot;
$$;

-- Écrit un mouvement (quantité signée). p_refs : purchase_id, lot_id, allocation_id, transfer_id,
-- inventory_id, reservation_id, reference, notes, reason, attachment.
create or replace function app.insert_movement(
  p_company uuid, p_depot uuid, p_state public.stock_state, p_kind public.stock_movement_kind, p_qty numeric,
  p_source text, p_moved_at timestamptz, p_refs jsonb default '{}'::jsonb, p_op uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_qty is null or p_qty = 0 then
    return;
  end if;
  insert into public.stock_movements (company_id, depot_id, state, kind, quantity_kg, moved_at, source_key, op_id,
    purchase_id, lot_id, allocation_id, transfer_id, inventory_id, reservation_id, reference, notes, reason, attachment, created_by)
  values (p_company, p_depot, p_state, p_kind, round(p_qty, 3), coalesce(p_moved_at, now()), p_source, p_op,
    nullif(p_refs ->> 'purchase_id', '')::uuid, nullif(p_refs ->> 'lot_id', '')::uuid, nullif(p_refs ->> 'allocation_id', '')::uuid,
    nullif(p_refs ->> 'transfer_id', '')::uuid, nullif(p_refs ->> 'inventory_id', '')::uuid, nullif(p_refs ->> 'reservation_id', '')::uuid,
    left(nullif(btrim(p_refs ->> 'reference'), ''), 120), left(nullif(btrim(p_refs ->> 'notes'), ''), 500),
    left(nullif(btrim(p_refs ->> 'reason'), ''), 500), nullif(p_refs ->> 'attachment', ''), auth.uid());
end;
$$;

/*
 * Réconciliation : amène les mouvements d'une origine (achat, affectation, lot) à l'état voulu.
 * Première écriture : les mouvements « naturels » (entrée après achat, sortie vers le séchage…).
 * Ensuite : uniquement des écarts, écrits comme régularisations traçables (p_correction_kind).
 * p_desired : [{depot, state, kind, qty}] (quantités signées).
 */
create or replace function app.reconcile_stock(
  p_company uuid, p_source text, p_desired jsonb, p_correction_kind public.stock_movement_kind,
  p_moved_at timestamptz, p_refs jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_item jsonb;
  v_r record;
begin
  if not exists (select 1 from public.stock_movements where source_key = p_source) then
    for v_item in select * from jsonb_array_elements(coalesce(p_desired, '[]'::jsonb)) loop
      perform app.lock_depot_stock((v_item ->> 'depot')::uuid);
      perform app.insert_movement(p_company, (v_item ->> 'depot')::uuid, (v_item ->> 'state')::public.stock_state,
        (v_item ->> 'kind')::public.stock_movement_kind, (v_item ->> 'qty')::numeric, p_source, p_moved_at, p_refs);
    end loop;
    return;
  end if;
  for v_r in
    select coalesce(d.depot, e.depot) as depot, coalesce(d.state, e.state) as state, coalesce(d.q, 0) - coalesce(e.q, 0) as delta
    from (select (x ->> 'depot')::uuid as depot, (x ->> 'state')::public.stock_state as state, sum((x ->> 'qty')::numeric) as q
          from jsonb_array_elements(coalesce(p_desired, '[]'::jsonb)) x group by 1, 2) d
    full join (select depot_id as depot, state, sum(quantity_kg) as q from public.stock_movements
               where source_key = p_source group by 1, 2) e
      on d.depot = e.depot and d.state = e.state
  loop
    if v_r.delta <> 0 then
      perform app.lock_depot_stock(v_r.depot);
      perform app.insert_movement(p_company, v_r.depot, v_r.state, p_correction_kind, v_r.delta, p_source, now(),
                                  p_refs || jsonb_build_object('reason', 'Régularisation automatique'));
    end if;
  end loop;
end;
$$;

-- Dépôt où un achat est entré en stock (premier mouvement), ou null.
create or replace function app.purchase_entry_depot(p_purchase uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select depot_id from public.stock_movements where source_key = 'purchase:' || p_purchase::text
  order by created_at, id limit 1;
$$;

-- ---------------------------------------------------------------------
-- 8. Intégration automatique : achats, lots de séchage, poids final
-- ---------------------------------------------------------------------
-- Achat validé ⇒ entrée en stock humide au dépôt choisi (poids net validé).
-- Annulation ou correction ⇒ régularisation contrôlée.
create or replace function app.sync_purchase_stock(p_purchase uuid, p_depot uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_p public.purchases;
  v_depot uuid;
begin
  select * into v_p from public.purchases where id = p_purchase;
  if v_p.id is null then return; end if;
  v_depot := coalesce(app.purchase_entry_depot(v_p.id), p_depot, v_p.depot_id);
  if v_depot is null then
    return; -- pas encore entré dans un dépôt (achat de terrain) : visible comme « en attente d'entrée »
  end if;
  perform app.reconcile_stock(v_p.company_id, 'purchase:' || v_p.id::text,
    case when v_p.status = 'validated'
         then jsonb_build_array(jsonb_build_object('depot', v_depot, 'state', 'wet', 'kind', 'purchase_in', 'qty', v_p.net_kg))
         else '[]'::jsonb end,
    'correction', v_p.purchased_at,
    jsonb_build_object('purchase_id', v_p.id, 'reference', 'Achat ' || v_p.number));
end;
$$;

create or replace function app.purchases_stock_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.sync_purchase_stock(new.id);
  return null;
end;
$$;
create trigger purchases_stock after insert or update of status, gross_kg, tare_kg, depot_id on public.purchases
  for each row execute function app.purchases_stock_trigger();

-- Affectation à un lot ⇒ le cacao quitte le stock humide et passe « en cours de séchage ».
create or replace function app.sync_allocation_stock(p_allocation uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_a public.lot_purchases;
  v_l public.drying_lots;
  v_p public.purchases;
  v_src text := 'alloc:' || p_allocation::text;
  v_from uuid;
  v_to uuid;
  v_avail numeric;
begin
  select * into v_a from public.lot_purchases where id = p_allocation;
  select * into v_l from public.drying_lots where id = v_a.lot_id;
  select * into v_p from public.purchases where id = v_a.purchase_id;
  if exists (select 1 from public.stock_movements where source_key = v_src) then
    select depot_id into v_from from public.stock_movements where source_key = v_src and state = 'wet' order by created_at limit 1;
    select depot_id into v_to from public.stock_movements where source_key = v_src and state = 'drying' order by created_at limit 1;
  else
    if v_a.status <> 'active' then return; end if;
    -- Un achat pas encore entré en stock entre au dépôt du lot (il y est physiquement).
    if v_l.depot_id is not null and app.purchase_entry_depot(v_p.id) is null then
      perform app.sync_purchase_stock(v_p.id, v_l.depot_id);
    end if;
    -- Le cacao part du dépôt où l'achat est entré ; s'il a depuis été transféré au dépôt du lot,
    -- on le prend au dépôt du lot. Il rejoint toujours le dépôt du lot (lieu du séchage).
    v_from := coalesce(app.purchase_entry_depot(v_p.id), v_l.depot_id);
    v_to := coalesce(v_l.depot_id, v_from);
    if v_from is null then
      return; -- lot et achat hors dépôt : stock non suivi (signalé sur la fiche du lot)
    end if;
    perform app.lock_depot_stock(v_from);
    v_avail := app.stock_level(v_from, 'wet') - app.stock_reserved(v_from, 'wet');
    if v_avail < v_a.quantity_kg and v_l.depot_id is not null and v_l.depot_id <> v_from then
      perform app.lock_depot_stock(v_l.depot_id);
      if app.stock_level(v_l.depot_id, 'wet') - app.stock_reserved(v_l.depot_id, 'wet') >= v_a.quantity_kg then
        v_from := v_l.depot_id;
        v_avail := app.stock_level(v_from, 'wet') - app.stock_reserved(v_from, 'wet');
      end if;
    end if;
    if v_avail < v_a.quantity_kg then
      raise exception 'Stock humide insuffisant au dépôt % : % kg disponibles, % kg demandés. Enregistrez l''entrée ou transférez d''abord le cacao.',
        app.depot_label(v_from), greatest(v_avail, 0), v_a.quantity_kg using errcode = '22023';
    end if;
  end if;
  if v_from is null then return; end if;
  perform app.reconcile_stock(v_a.company_id, v_src,
    case when v_a.status = 'active' then jsonb_build_array(
      jsonb_build_object('depot', v_from, 'state', 'wet', 'kind', 'to_drying', 'qty', -v_a.quantity_kg),
      jsonb_build_object('depot', v_to, 'state', 'drying', 'kind', 'to_drying', 'qty', v_a.quantity_kg))
    else '[]'::jsonb end,
    'drying_return', v_a.created_at,
    jsonb_build_object('purchase_id', v_p.id, 'lot_id', v_l.id, 'allocation_id', v_a.id,
                       'reference', 'Lot ' || v_l.number || ' · achat ' || v_p.number));
end;
$$;

create or replace function app.lot_purchases_stock_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.sync_allocation_stock(new.id);
  return null;
end;
$$;
create trigger lot_purchases_stock after insert or update of status on public.lot_purchases
  for each row execute function app.lot_purchases_stock_trigger();

-- Poids final réel ⇒ consommation du stock en séchage, perte constatée, entrée en stock sec.
create or replace function app.sync_lot_stock(p_lot uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_l public.drying_lots;
  v_tracked numeric;
  v_dry_total numeric;
  v_given numeric := 0;
  v_dest uuid;
  v_desired jsonb := '[]'::jsonb;
  v_r record;
  v_n int;
  v_i int := 0;
  v_share numeric;
begin
  select * into v_l from public.drying_lots where id = p_lot;
  select coalesce(sum(quantity_kg), 0) into v_tracked from public.stock_movements
   where lot_id = v_l.id and state = 'drying' and source_key like 'alloc:%';
  if v_l.final_kg is not null and v_tracked > 0 and v_l.initial_kg > 0 then
    v_dry_total := round(v_l.final_kg * v_tracked / v_l.initial_kg, 3);
    select count(*) into v_n from (select depot_id from public.stock_movements
      where lot_id = v_l.id and state = 'drying' and source_key like 'alloc:%' group by depot_id having sum(quantity_kg) > 0) x;
    for v_r in select depot_id, sum(quantity_kg) as q from public.stock_movements
               where lot_id = v_l.id and state = 'drying' and source_key like 'alloc:%'
               group by depot_id having sum(quantity_kg) > 0 order by sum(quantity_kg) desc, depot_id loop
      v_i := v_i + 1;
      v_share := case when v_i = v_n then v_dry_total - v_given else round(v_dry_total * v_r.q / v_tracked, 3) end;
      v_given := v_given + v_share;
      v_dest := coalesce(v_dest, v_r.depot_id); -- dépôt le plus chargé par défaut
      v_desired := v_desired
        || jsonb_build_object('depot', v_r.depot_id, 'state', 'drying', 'kind', 'drying_out', 'qty', -v_share)
        || jsonb_build_object('depot', v_r.depot_id, 'state', 'drying', 'kind', 'drying_loss', 'qty', -(v_r.q - v_share));
    end loop;
    v_dest := coalesce(v_l.destination_depot_id, v_l.depot_id, v_dest);
    v_desired := v_desired || jsonb_build_object('depot', v_dest, 'state', 'dry', 'kind', 'drying_in', 'qty', v_dry_total);
  end if;
  if v_desired = '[]'::jsonb and not exists (select 1 from public.stock_movements where source_key = 'lot:' || v_l.id::text) then
    return;
  end if;
  perform app.reconcile_stock(v_l.company_id, 'lot:' || v_l.id::text, v_desired, 'correction', coalesce(v_l.finished_at, now()),
    jsonb_build_object('lot_id', v_l.id, 'reference', 'Lot ' || v_l.number || ' : poids final réel'));
end;
$$;

create or replace function app.drying_lots_stock_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.final_kg is distinct from old.final_kg or new.destination_depot_id is distinct from old.destination_depot_id then
    perform app.sync_lot_stock(new.id);
  end if;
  return null;
end;
$$;
create trigger drying_lots_stock after update of final_kg, destination_depot_id on public.drying_lots
  for each row execute function app.drying_lots_stock_trigger();

-- ---------------------------------------------------------------------
-- 9. Opérations saisies (hors connexion : apply_op ; identifiant = id du téléphone)
-- ---------------------------------------------------------------------
create or replace function app.assert_stock_weight(p_value numeric, p_label text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_value is null or p_value <= 0 or p_value <> round(p_value, 3) then
    raise exception '% invalide (nombre positif, 3 décimales au plus).', p_label using errcode = '22023';
  end if;
end;
$$;

create or replace function app.assert_available(p_depot uuid, p_state public.stock_state, p_qty numeric, p_except_reservation uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_avail numeric;
begin
  perform app.lock_depot_stock(p_depot);
  v_avail := app.stock_level(p_depot, p_state) - app.stock_reserved(p_depot, p_state, p_except_reservation);
  if p_qty > v_avail then
    raise exception 'Stock insuffisant au dépôt % : % kg disponibles, % kg demandés.',
      app.depot_label(p_depot), greatest(v_avail, 0), p_qty using errcode = '22023';
  end if;
end;
$$;

-- Entrée en stock d'un achat validé pas encore entré dans un dépôt (achat de terrain).
create or replace function app.op_stock_purchase_entry(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_depot uuid := (p_payload ->> 'depot_id')::uuid;
  v_p public.purchases;
  v_existing uuid;
begin
  perform app.assert_depot_permission(p_company, v_depot, 'stock.entries');
  select * into v_p from public.purchases where id = (p_payload ->> 'purchase_id')::uuid and company_id = p_company for update;
  if v_p.id is null then
    raise exception 'Achat introuvable.' using errcode = 'P0002';
  end if;
  if v_p.status <> 'validated' then
    raise exception 'Seul un achat validé entre en stock (achat %).', v_p.number using errcode = '22023';
  end if;
  v_existing := app.purchase_entry_depot(v_p.id);
  if v_existing is not null then
    raise exception 'L''achat % est déjà entré en stock au dépôt % : pas de double entrée.', v_p.number, app.depot_label(v_existing)
      using errcode = '22023';
  end if;
  perform app.sync_purchase_stock(v_p.id, v_depot);
  return 'Achat ' || v_p.number || ' entré en stock : ' || v_p.net_kg || ' kg.';
end;
$$;

-- Sortie manuelle : vente, transport, perte ou détérioration. Jamais au-delà du disponible.
create or replace function app.op_stock_exit(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_depot uuid := (p_payload ->> 'depot_id')::uuid;
  v_state public.stock_state := coalesce(nullif(p_payload ->> 'state', ''), 'dry')::public.stock_state;
  v_kind public.stock_movement_kind := (p_payload ->> 'kind')::public.stock_movement_kind;
  v_qty numeric := (p_payload ->> 'quantity_kg')::numeric;
  v_res public.stock_reservations;
begin
  perform app.assert_depot_permission(p_company, v_depot, 'stock.exits');
  if v_kind not in ('sale_out', 'transport_out', 'loss') then
    raise exception 'Type de sortie invalide.' using errcode = '22023';
  end if;
  if v_state not in ('wet', 'dry') then
    raise exception 'Seuls le cacao humide et le cacao sec se sortent manuellement.' using errcode = '22023';
  end if;
  perform app.assert_stock_weight(v_qty, 'Quantité');
  if v_kind = 'loss' and char_length(btrim(coalesce(p_payload ->> 'reason', ''))) < 3 then
    raise exception 'Motif de la perte obligatoire.' using errcode = '22023';
  end if;
  if nullif(p_payload ->> 'reservation_id', '') is not null then
    select * into v_res from public.stock_reservations where id = (p_payload ->> 'reservation_id')::uuid and company_id = p_company for update;
    if v_res.id is null or v_res.status <> 'active' or v_res.depot_id <> v_depot or v_res.state <> v_state then
      raise exception 'Réservation introuvable, déjà utilisée ou d''un autre dépôt.' using errcode = '22023';
    end if;
  end if;
  perform app.assert_available(v_depot, v_state, v_qty, v_res.id);
  perform app.insert_movement(p_company, v_depot, v_state, v_kind, -v_qty, 'op:' || v_id::text,
    nullif(p_payload ->> 'moved_at', '')::timestamptz, p_payload || jsonb_build_object('reservation_id', v_res.id), v_id);
  if v_res.id is not null then
    update public.stock_reservations set status = 'consumed', closed_at = now(), closed_by = auth.uid(),
      close_reason = 'Sortie ' || v_qty || ' kg' where id = v_res.id;
  end if;
  return 'Sortie de ' || v_qty || ' kg enregistrée.';
end;
$$;

-- Retour de cacao (entrée manuelle motivée).
create or replace function app.op_stock_return(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_depot uuid := (p_payload ->> 'depot_id')::uuid;
  v_state public.stock_state := coalesce(nullif(p_payload ->> 'state', ''), 'dry')::public.stock_state;
  v_qty numeric := (p_payload ->> 'quantity_kg')::numeric;
begin
  perform app.assert_depot_permission(p_company, v_depot, 'stock.entries');
  if v_state not in ('wet', 'dry') then
    raise exception 'État invalide pour un retour.' using errcode = '22023';
  end if;
  perform app.assert_stock_weight(v_qty, 'Quantité');
  if char_length(btrim(coalesce(p_payload ->> 'reason', ''))) < 3 then
    raise exception 'Indiquez l''origine du retour.' using errcode = '22023';
  end if;
  perform app.lock_depot_stock(v_depot);
  perform app.insert_movement(p_company, v_depot, v_state, 'return_in', v_qty, 'op:' || v_id::text,
    nullif(p_payload ->> 'moved_at', '')::timestamptz, p_payload, v_id);
  return 'Retour de ' || v_qty || ' kg enregistré.';
end;
$$;

-- Correction autorisée (signée, motivée, réservée à stock.validate) ; jamais sous zéro.
create or replace function app.op_stock_adjust(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_depot uuid := (p_payload ->> 'depot_id')::uuid;
  v_state public.stock_state := (p_payload ->> 'state')::public.stock_state;
  v_qty numeric := (p_payload ->> 'quantity_kg')::numeric;
begin
  perform app.assert_depot_permission(p_company, v_depot, 'stock.validate');
  if v_state not in ('wet', 'dry') then
    raise exception 'État invalide pour un ajustement.' using errcode = '22023';
  end if;
  if v_qty is null or v_qty = 0 or v_qty <> round(v_qty, 3) then
    raise exception 'Quantité d''ajustement invalide (non nulle, 3 décimales au plus).' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_payload ->> 'reason', ''))) < 3 then
    raise exception 'Motif de l''ajustement obligatoire.' using errcode = '22023';
  end if;
  perform app.lock_depot_stock(v_depot);
  if app.stock_level(v_depot, v_state) + v_qty < 0 then
    raise exception 'Ajustement impossible : le stock deviendrait négatif.' using errcode = '22023';
  end if;
  perform app.insert_movement(p_company, v_depot, v_state, 'adjustment', v_qty, 'op:' || v_id::text,
    nullif(p_payload ->> 'moved_at', '')::timestamptz, p_payload, v_id);
  return 'Ajustement de ' || v_qty || ' kg enregistré.';
end;
$$;

-- Réservation pour un client : ce n'est pas une sortie physique.
create or replace function app.op_reservation_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_depot uuid := (p_payload ->> 'depot_id')::uuid;
  v_state public.stock_state := coalesce(nullif(p_payload ->> 'state', ''), 'dry')::public.stock_state;
  v_qty numeric := (p_payload ->> 'quantity_kg')::numeric;
begin
  perform app.assert_depot_permission(p_company, v_depot, 'stock.exits');
  if v_state not in ('wet', 'dry') then
    raise exception 'État invalide pour une réservation.' using errcode = '22023';
  end if;
  perform app.assert_stock_weight(v_qty, 'Quantité réservée');
  perform app.assert_available(v_depot, v_state, v_qty);
  insert into public.stock_reservations (id, company_id, depot_id, state, quantity_kg, customer, reference, expires_on, notes, created_by)
  values ((p_payload ->> 'id')::uuid, p_company, v_depot, v_state, v_qty, btrim(p_payload ->> 'customer'),
          nullif(btrim(p_payload ->> 'reference'), ''), nullif(p_payload ->> 'expires_on', '')::date,
          nullif(btrim(p_payload ->> 'notes'), ''), auth.uid());
  return 'Réservation de ' || v_qty || ' kg enregistrée.';
end;
$$;

-- Transferts ----------------------------------------------------------
create or replace function app.lock_transfer(p_company uuid, p_transfer uuid)
returns public.stock_transfers language plpgsql security definer set search_path = '' as $$
declare
  v_t public.stock_transfers;
begin
  select * into v_t from public.stock_transfers where id = p_transfer and company_id = p_company for update;
  if v_t.id is null then
    raise exception 'Transfert introuvable.' using errcode = 'P0002';
  end if;
  return v_t;
end;
$$;

create or replace function app.op_transfer_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_from uuid := (p_payload ->> 'from_depot_id')::uuid;
  v_to uuid := (p_payload ->> 'to_depot_id')::uuid;
  v_qty numeric := (p_payload ->> 'quantity_kg')::numeric;
  v_number text;
begin
  perform app.assert_depot_permission(p_company, v_from, 'stock.transfers');
  if v_to is null or not exists (select 1 from public.depots where id = v_to and company_id = p_company and status = 'active') then
    raise exception 'Dépôt destinataire introuvable ou inactif.' using errcode = 'P0002';
  end if;
  if v_from = v_to then
    raise exception 'Les dépôts de départ et d''arrivée doivent être différents.' using errcode = '22023';
  end if;
  perform app.assert_stock_weight(v_qty, 'Quantité à transférer');
  v_number := app.next_number(p_company, 'transfer', 'TRF-');
  insert into public.stock_transfers (id, company_id, number, from_depot_id, to_depot_id, state, quantity_kg, status, notes,
                                      requested_by, client_created_at)
  values ((p_payload ->> 'id')::uuid, p_company, v_number, v_from, v_to,
          coalesce(nullif(p_payload ->> 'state', ''), 'dry')::public.stock_state, v_qty,
          case when coalesce((p_payload ->> 'submit')::boolean, true) then 'pending' else 'draft' end::public.transfer_status,
          nullif(btrim(p_payload ->> 'notes'), ''), auth.uid(), nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  return 'Transfert ' || v_number || ' créé.';
end;
$$;

create or replace function app.set_transfer_status(p_company uuid, p_transfer uuid, p_status public.transfer_status, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_t public.stock_transfers := app.lock_transfer(p_company, p_transfer);
  v_ok boolean;
begin
  perform app.assert_depot_permission(p_company, v_t.from_depot_id,
    case when p_status = 'validated' and v_t.status = 'pending' then 'stock.validate' else 'stock.transfers' end);
  v_ok := case v_t.status
    when 'draft'     then p_status in ('pending', 'cancelled')
    when 'pending'   then p_status in ('validated', 'draft', 'cancelled')
    when 'validated' then p_status in ('preparing', 'cancelled')
    when 'preparing' then p_status in ('validated', 'cancelled')
    else false end;
  if not v_ok then
    raise exception 'Passage de « % » à « % » impossible pour le transfert %.', v_t.status, p_status, v_t.number using errcode = '22023';
  end if;
  if p_status = 'cancelled' and char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Motif d''annulation obligatoire.' using errcode = '22023';
  end if;
  if nullif(btrim(p_reason), '') is not null then
    perform set_config('app.audit_reason', btrim(p_reason), true);
  end if;
  update public.stock_transfers set status = p_status, status_reason = nullif(btrim(p_reason), ''),
    validated_by = case when p_status = 'validated' and v_t.status = 'pending' then auth.uid() else validated_by end,
    validated_at = case when p_status = 'validated' and v_t.status = 'pending' then now() else validated_at end
  where id = v_t.id;
  return 'Transfert ' || v_t.number || ' : statut mis à jour.';
end;
$$;

create or replace function app.op_transfer_status(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
begin
  return app.set_transfer_status(p_company, (p_payload ->> 'transfer_id')::uuid, (p_payload ->> 'status')::public.transfer_status,
                                 p_payload ->> 'reason');
end;
$$;

-- Montant de coût : zéro permis (transport interne), jamais négatif, 2 décimales au plus.
create or replace function app.assert_cost(p_value numeric, p_label text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_value is null or p_value < 0 or p_value <> round(p_value, 2) then
    raise exception '% invalide (zéro ou positif, 2 décimales au plus).', p_label using errcode = '22023';
  end if;
end;
$$;

-- Transports (défini avant le départ de transfert, qui peut en créer un).
create or replace function app.op_transport_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_from uuid := nullif(p_payload ->> 'from_depot_id', '')::uuid;
  v_to uuid := nullif(p_payload ->> 'destination_depot_id', '')::uuid;
  v_number text;
begin
  perform app.assert_permission(auth.uid(), p_company, 'transport.manage');
  if v_from is not null and not app.can_access_depot(p_company, v_from) then
    raise exception 'Dépôt de départ non autorisé.' using errcode = '42501';
  end if;
  if v_to is not null and not exists (select 1 from public.depots where id = v_to and company_id = p_company) then
    raise exception 'Dépôt de destination introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_cost(coalesce(nullif(p_payload ->> 'cost', '')::numeric, 0), 'Coût du transport');
  perform app.assert_cost(coalesce(nullif(p_payload ->> 'extra_costs', '')::numeric, 0), 'Frais supplémentaires');
  v_number := app.next_number(p_company, 'transport', 'TRP-');
  insert into public.transports (id, company_id, number, kind, status, from_depot_id, destination_depot_id, destination, transfer_id,
    vehicle, carrier, driver, departure_at, expected_at, loaded_kg, departure_kg, cost, extra_costs, currency, responsible_id, notes,
    created_by, client_created_at)
  values ((p_payload ->> 'id')::uuid, p_company, v_number,
    coalesce(nullif(p_payload ->> 'kind', ''), 'internal')::public.transport_kind,
    coalesce(nullif(p_payload ->> 'status', ''), 'planned')::public.transport_status,
    v_from, v_to, nullif(btrim(p_payload ->> 'destination'), ''), nullif(p_payload ->> 'transfer_id', '')::uuid,
    nullif(btrim(p_payload ->> 'vehicle'), ''), nullif(btrim(p_payload ->> 'carrier'), ''), nullif(btrim(p_payload ->> 'driver'), ''),
    nullif(p_payload ->> 'departure_at', '')::timestamptz, nullif(p_payload ->> 'expected_at', '')::timestamptz,
    nullif(p_payload ->> 'loaded_kg', '')::numeric, nullif(p_payload ->> 'departure_kg', '')::numeric,
    coalesce(nullif(p_payload ->> 'cost', '')::numeric, 0), coalesce(nullif(p_payload ->> 'extra_costs', '')::numeric, 0),
    coalesce(nullif(p_payload ->> 'currency', ''), (select default_currency::text from public.companies where id = p_company))::public.currency_code,
    coalesce(nullif(p_payload ->> 'responsible_id', '')::uuid, auth.uid()), nullif(btrim(p_payload ->> 'notes'), ''),
    auth.uid(), nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  return 'Transport ' || v_number || ' enregistré.';
end;
$$;

-- Départ : le stock expéditeur n'est plus disponible ; la quantité passe en transit.
create or replace function app.op_transfer_depart(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_t public.stock_transfers := app.lock_transfer(p_company, (p_payload ->> 'transfer_id')::uuid);
  v_qty numeric := coalesce(nullif(p_payload ->> 'shipped_kg', '')::numeric, v_t.quantity_kg);
  v_at timestamptz := coalesce(nullif(p_payload ->> 'departed_at', '')::timestamptz, now());
  v_tr jsonb := p_payload -> 'transport';
  v_refs jsonb;
begin
  perform app.assert_depot_permission(p_company, v_t.from_depot_id, 'stock.transfers');
  if v_t.status not in ('validated', 'preparing') then
    raise exception 'Le transfert % doit être validé avant le départ (statut : %).', v_t.number, v_t.status using errcode = '22023';
  end if;
  perform app.assert_stock_weight(v_qty, 'Poids expédié');
  perform app.assert_available(v_t.from_depot_id, v_t.state, v_qty);
  v_refs := jsonb_build_object('transfer_id', v_t.id, 'reference', 'Transfert ' || v_t.number);
  perform app.insert_movement(p_company, v_t.from_depot_id, v_t.state, 'transfer_out', -v_qty, 'transfer:' || v_t.id::text || ':depart', v_at, v_refs);
  perform app.insert_movement(p_company, v_t.from_depot_id, 'transit', 'transfer_out', v_qty, 'transfer:' || v_t.id::text || ':depart', v_at, v_refs);
  update public.stock_transfers set status = 'in_transit', shipped_kg = v_qty, departed_at = v_at, departed_by = auth.uid()
  where id = v_t.id;
  if v_tr is not null and jsonb_typeof(v_tr) = 'object' then
    perform app.op_transport_create(p_company, v_tr || jsonb_build_object(
      'transfer_id', v_t.id, 'from_depot_id', v_t.from_depot_id, 'destination_depot_id', v_t.to_depot_id,
      'departure_at', v_at, 'departure_kg', v_qty, 'loaded_kg', v_qty, 'status', 'in_transit'));
  end if;
  return 'Transfert ' || v_t.number || ' parti : ' || v_qty || ' kg en transit.';
end;
$$;

-- Réception (éventuellement partielle) : le dépôt destinataire n'augmente qu'ici.
create or replace function app.op_transfer_receive(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_t public.stock_transfers := app.lock_transfer(p_company, (p_payload ->> 'transfer_id')::uuid);
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_qty numeric := (p_payload ->> 'received_kg')::numeric;
  v_at timestamptz := coalesce(nullif(p_payload ->> 'received_at', '')::timestamptz, now());
  v_refs jsonb;
  v_total numeric;
begin
  if not (app.has_depot_permission(v_t.to_depot_id, 'stock.transfers') or app.has_depot_permission(v_t.to_depot_id, 'stock.entries')) then
    perform app.assert_depot_permission(p_company, v_t.to_depot_id, 'stock.entries');
  end if;
  if v_t.status not in ('in_transit', 'partially_received') then
    raise exception 'Le transfert % n''est pas en transit (statut : %).', v_t.number, v_t.status using errcode = '22023';
  end if;
  perform app.assert_stock_weight(v_qty, 'Poids reçu');
  if v_t.received_kg + v_qty > v_t.shipped_kg then
    raise exception 'Réception impossible : % kg encore en transit, % kg déclarés reçus.', v_t.shipped_kg - v_t.received_kg, v_qty
      using errcode = '22023';
  end if;
  insert into public.transfer_receipts (id, company_id, transfer_id, received_kg, received_at, received_by, notes)
  values (v_id, p_company, v_t.id, v_qty, v_at, auth.uid(), nullif(btrim(p_payload ->> 'notes'), ''));
  v_refs := jsonb_build_object('transfer_id', v_t.id, 'reference', 'Transfert ' || v_t.number);
  perform app.lock_depot_stock(v_t.from_depot_id);
  perform app.lock_depot_stock(v_t.to_depot_id);
  perform app.insert_movement(p_company, v_t.from_depot_id, 'transit', 'transfer_in', -v_qty, 'receipt:' || v_id::text, v_at, v_refs);
  perform app.insert_movement(p_company, v_t.to_depot_id, v_t.state, 'transfer_in', v_qty, 'receipt:' || v_id::text, v_at, v_refs);
  v_total := v_t.received_kg + v_qty;
  update public.stock_transfers set received_kg = v_total,
    status = case when v_total = v_t.shipped_kg then 'received' else 'partially_received' end::public.transfer_status
  where id = v_t.id;
  update public.transports set arrival_kg = coalesce(arrival_kg, 0) + v_qty, arrived_at = v_at,
    status = case when v_total = v_t.shipped_kg then 'arrived'::public.transport_status else status end
  where transfer_id = v_t.id and status <> 'cancelled';
  return 'Réception de ' || v_qty || ' kg enregistrée (transfert ' || v_t.number || ').';
end;
$$;

-- Clôture : écart expédié / reçu, motif, responsable du constat, décision de régularisation.
create or replace function app.op_transfer_close(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_t public.stock_transfers := app.lock_transfer(p_company, (p_payload ->> 'transfer_id')::uuid);
  v_gap numeric;
  v_decision public.gap_decision := nullif(p_payload ->> 'gap_decision', '')::public.gap_decision;
  v_reason text := nullif(btrim(p_payload ->> 'gap_reason'), '');
  v_refs jsonb;
  v_src text := 'transfer:' || v_t.id::text || ':close';
begin
  if not (app.has_depot_permission(v_t.to_depot_id, 'stock.transfers') or app.has_depot_permission(v_t.from_depot_id, 'stock.transfers')) then
    perform app.assert_depot_permission(p_company, v_t.to_depot_id, 'stock.transfers');
  end if;
  if v_t.status not in ('in_transit', 'partially_received', 'received') then
    raise exception 'Seul un transfert parti peut être clôturé (statut : %).', v_t.status using errcode = '22023';
  end if;
  v_gap := v_t.shipped_kg - v_t.received_kg;
  if v_gap > 0 then
    if v_reason is null or char_length(v_reason) < 3 or v_decision is null then
      raise exception 'Écart de % kg : motif et décision de régularisation obligatoires.', v_gap using errcode = '22023';
    end if;
    v_refs := jsonb_build_object('transfer_id', v_t.id, 'reference', 'Transfert ' || v_t.number, 'reason', v_reason);
    perform app.lock_depot_stock(v_t.from_depot_id);
    if v_decision = 'return' then
      perform app.insert_movement(p_company, v_t.from_depot_id, 'transit', 'transfer_return', -v_gap, v_src, now(), v_refs);
      perform app.insert_movement(p_company, v_t.from_depot_id, v_t.state, 'transfer_return', v_gap, v_src, now(), v_refs);
    else
      perform app.insert_movement(p_company, v_t.from_depot_id, 'transit', 'transfer_gap', -v_gap, v_src, now(), v_refs);
    end if;
  end if;
  update public.stock_transfers set status = 'closed', closed_at = now(), closed_by = auth.uid(),
    gap_kg = v_gap, gap_reason = case when v_gap > 0 then v_reason end, gap_decision = case when v_gap > 0 then v_decision end
  where id = v_t.id;
  return 'Transfert ' || v_t.number || ' clôturé' || case when v_gap > 0 then ' (écart ' || v_gap || ' kg)' else '' end || '.';
end;
$$;

create or replace function app.op_transport_update(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_t public.transports;
  v_status public.transport_status := nullif(p_payload ->> 'status', '')::public.transport_status;
begin
  perform app.assert_permission(auth.uid(), p_company, 'transport.manage');
  select * into v_t from public.transports where id = (p_payload ->> 'transport_id')::uuid and company_id = p_company for update;
  if v_t.id is null then
    raise exception 'Transport introuvable.' using errcode = 'P0002';
  end if;
  if v_t.status in ('arrived', 'cancelled') and v_status is distinct from v_t.status and v_status is not null then
    raise exception 'Transport % terminé ou annulé.', v_t.number using errcode = '22023';
  end if;
  if v_status = 'cancelled' and v_t.transfer_id is not null then
    raise exception 'Ce transport suit un transfert : annulez ou clôturez le transfert.' using errcode = '22023';
  end if;
  if v_status = 'cancelled' and char_length(btrim(coalesce(p_payload ->> 'reason', ''))) < 3 then
    raise exception 'Motif d''annulation obligatoire.' using errcode = '22023';
  end if;
  if p_payload ? 'cost' then perform app.assert_cost(coalesce(nullif(p_payload ->> 'cost', '')::numeric, 0), 'Coût du transport'); end if;
  if p_payload ? 'extra_costs' then perform app.assert_cost(coalesce(nullif(p_payload ->> 'extra_costs', '')::numeric, 0), 'Frais supplémentaires'); end if;
  update public.transports set
    status = coalesce(v_status, status),
    departure_at = coalesce(nullif(p_payload ->> 'departure_at', '')::timestamptz, departure_at),
    arrived_at = case when v_status = 'arrived' then coalesce(nullif(p_payload ->> 'arrived_at', '')::timestamptz, now()) else arrived_at end,
    arrival_kg = coalesce(nullif(p_payload ->> 'arrival_kg', '')::numeric, arrival_kg),
    cost = case when p_payload ? 'cost' then coalesce(nullif(p_payload ->> 'cost', '')::numeric, 0) else cost end,
    extra_costs = case when p_payload ? 'extra_costs' then coalesce(nullif(p_payload ->> 'extra_costs', '')::numeric, 0) else extra_costs end,
    notes = coalesce(nullif(btrim(p_payload ->> 'notes'), ''), notes),
    status_reason = coalesce(nullif(btrim(p_payload ->> 'reason'), ''), status_reason)
  where id = v_t.id;
  if (select cost + extra_costs from public.transports where id = v_t.id)
     < (select coalesce(sum(amount), 0) from public.transport_cost_allocations where transport_id = v_t.id and status = 'active') then
    raise exception 'Le coût ne peut pas être inférieur au montant déjà réparti.' using errcode = '22023';
  end if;
  return 'Transport ' || v_t.number || ' mis à jour.';
end;
$$;

-- Affectation du coût d'un transport à un achat, un lot, un transfert ou un client.
create or replace function app.op_transport_allocate(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_t public.transports;
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_type public.cost_target := (p_payload ->> 'target_type')::public.cost_target;
  v_target uuid := nullif(p_payload ->> 'target_id', '')::uuid;
  v_amount numeric := (p_payload ->> 'amount')::numeric;
  v_used numeric;
  v_label text;
  v_lot_cost uuid;
begin
  perform app.assert_permission(auth.uid(), p_company, 'transport.manage');
  select * into v_t from public.transports where id = (p_payload ->> 'transport_id')::uuid and company_id = p_company for update;
  if v_t.id is null or v_t.status = 'cancelled' then
    raise exception 'Transport introuvable ou annulé.' using errcode = 'P0002';
  end if;
  perform app.assert_money(v_amount, 'Montant');
  if v_amount is null or v_amount <= 0 then
    raise exception 'Montant positif requis.' using errcode = '22023';
  end if;
  v_label := case v_type
    when 'purchase' then (select 'Achat ' || number from public.purchases where id = v_target and company_id = p_company)
    when 'lot' then (select 'Lot ' || number from public.drying_lots where id = v_target and company_id = p_company)
    when 'transfer' then (select 'Transfert ' || number from public.stock_transfers where id = v_target and company_id = p_company)
    else coalesce(nullif(btrim(p_payload ->> 'target_label'), ''), 'Client') end;
  if v_label is null then
    raise exception 'Opération à laquelle affecter le coût introuvable.' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.transport_cost_allocations where transport_id = v_t.id and target_type = v_type
             and coalesce(target_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(v_target, '00000000-0000-0000-0000-000000000000'::uuid)
             and status = 'active') then
    raise exception 'Le coût du transport % est déjà affecté à « % » : il ne peut pas être compté deux fois.', v_t.number, v_label
      using errcode = '22023';
  end if;
  select coalesce(sum(amount), 0) into v_used from public.transport_cost_allocations where transport_id = v_t.id and status = 'active';
  if v_used + v_amount > v_t.cost + v_t.extra_costs then
    raise exception 'Répartition impossible : il reste % % à répartir sur le transport %.', v_t.cost + v_t.extra_costs - v_used, v_t.currency, v_t.number
      using errcode = '22023';
  end if;
  if v_type = 'lot' then
    -- Le coût entre dans le coût du kg sec du lot, une seule fois (lien unique).
    v_lot_cost := gen_random_uuid();
    insert into public.lot_costs (id, company_id, lot_id, category, amount, currency, incurred_at, description, created_by, transport_allocation_id)
    values (v_lot_cost, p_company, v_target, 'transport', v_amount, v_t.currency, coalesce(v_t.departure_at, now())::date,
            'Transport ' || v_t.number, auth.uid(), v_id);
  end if;
  insert into public.transport_cost_allocations (id, company_id, transport_id, target_type, target_id, target_label, amount, currency,
                                                 method, notes, lot_cost_id, created_by)
  values (v_id, p_company, v_t.id, v_type, v_target, v_label, v_amount, v_t.currency,
          coalesce(nullif(p_payload ->> 'method', ''), 'manuel'), nullif(btrim(p_payload ->> 'notes'), ''), v_lot_cost, auth.uid());
  return 'Coût de ' || v_amount || ' ' || v_t.currency || ' affecté à ' || v_label || '.';
end;
$$;

-- Inventaires -----------------------------------------------------------
-- Le stock théorique est celui du journal à l'heure du comptage (même saisi hors connexion).
create or replace function app.op_inventory_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_depot uuid := (p_payload ->> 'depot_id')::uuid;
  v_at timestamptz := coalesce(nullif(p_payload ->> 'counted_at', '')::timestamptz, now());
  v_number text;
  v_line jsonb;
  v_state public.stock_state;
  v_counted numeric;
  v_theory numeric;
begin
  perform app.assert_depot_permission(p_company, v_depot, 'stock.inventory');
  if jsonb_array_length(coalesce(p_payload -> 'lines', '[]'::jsonb)) = 0 then
    raise exception 'Comptez au moins un état (humide ou sec).' using errcode = '22023';
  end if;
  v_number := app.next_number(p_company, 'inventory', 'INV-');
  insert into public.inventories (id, company_id, number, depot_id, counted_at, counted_by, notes)
  values (v_id, p_company, v_number, v_depot, v_at, auth.uid(), nullif(btrim(p_payload ->> 'notes'), ''));
  for v_line in select * from jsonb_array_elements(p_payload -> 'lines') loop
    v_state := (v_line ->> 'state')::public.stock_state;
    v_counted := (v_line ->> 'counted_kg')::numeric;
    if v_counted is null or v_counted < 0 or v_counted <> round(v_counted, 3) then
      raise exception 'Quantité comptée invalide.' using errcode = '22023';
    end if;
    v_theory := app.stock_level(v_depot, v_state, v_at);
    if v_counted <> v_theory and char_length(btrim(coalesce(v_line ->> 'justification', ''))) < 3 then
      raise exception 'Écart de % kg sur le stock % : justification obligatoire.', v_counted - v_theory,
        case v_state when 'wet' then 'humide' else 'sec' end using errcode = '22023';
    end if;
    insert into public.inventory_lines (company_id, inventory_id, state, theoretical_kg, counted_kg, justification)
    values (p_company, v_id, v_state, v_theory, v_counted, nullif(btrim(v_line ->> 'justification'), ''));
  end loop;
  return 'Inventaire ' || v_number || ' soumis à validation.';
end;
$$;

-- ---------------------------------------------------------------------
-- 10. Distribution des opérations hors connexion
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
    else raise exception 'Type d''opération inconnu : %', p_type using errcode = '22023';
  end case;
end;
$$;

-- ---------------------------------------------------------------------
-- 11. Fonctions en ligne : validations, annulations, réglages, dépôts
-- ---------------------------------------------------------------------
create or replace function public.decide_inventory(p_inventory uuid, p_approve boolean, p_reason text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_i public.inventories;
  v_line public.inventory_lines;
begin
  select * into v_i from public.inventories where id = p_inventory for update;
  if v_i.id is null then
    raise exception 'Inventaire introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_depot_permission(v_i.company_id, v_i.depot_id, 'stock.validate');
  if v_i.status <> 'submitted' then
    raise exception 'Inventaire % déjà traité.', v_i.number using errcode = '22023';
  end if;
  if not p_approve and char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Motif du refus obligatoire.' using errcode = '22023';
  end if;
  if p_approve then
    perform app.lock_depot_stock(v_i.depot_id);
    for v_line in select * from public.inventory_lines where inventory_id = v_i.id and gap_kg <> 0 loop
      perform app.insert_movement(v_i.company_id, v_i.depot_id, v_line.state, 'inventory_adjustment', v_line.gap_kg,
        'inventory:' || v_i.id::text || ':' || v_line.state::text, now(),
        jsonb_build_object('inventory_id', v_i.id, 'reference', 'Inventaire ' || v_i.number, 'reason', v_line.justification));
    end loop;
  end if;
  update public.inventories set status = case when p_approve then 'validated' else 'rejected' end::public.inventory_status,
    decided_at = now(), decided_by = auth.uid(), decision_reason = nullif(btrim(p_reason), '')
  where id = v_i.id;
  return 'Inventaire ' || v_i.number || case when p_approve then ' validé : stock ajusté.' else ' refusé.' end;
end;
$$;

create or replace function public.release_reservation(p_reservation uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_r public.stock_reservations;
begin
  select * into v_r from public.stock_reservations where id = p_reservation for update;
  if v_r.id is null or v_r.status <> 'active' then
    raise exception 'Réservation introuvable ou déjà close.' using errcode = 'P0002';
  end if;
  perform app.assert_depot_permission(v_r.company_id, v_r.depot_id, 'stock.exits');
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Motif obligatoire.' using errcode = '22023';
  end if;
  update public.stock_reservations set status = 'released', closed_at = now(), closed_by = auth.uid(), close_reason = btrim(p_reason)
  where id = v_r.id;
end;
$$;

create or replace function public.cancel_transport_allocation(p_allocation uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_a public.transport_cost_allocations;
begin
  select * into v_a from public.transport_cost_allocations where id = p_allocation for update;
  if v_a.id is null or v_a.status <> 'active' then
    raise exception 'Affectation introuvable ou déjà annulée.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_a.company_id, 'transport.manage');
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Motif obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.transport_cost_allocations set status = 'cancelled', cancel_reason = btrim(p_reason) where id = v_a.id;
  if v_a.lot_cost_id is not null then
    update public.lot_costs set status = 'cancelled', cancel_reason = 'Affectation de transport annulée : ' || btrim(p_reason)
    where id = v_a.lot_cost_id;
  end if;
end;
$$;

create or replace function public.change_transfer_status(p_transfer uuid, p_status public.transfer_status, p_reason text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.stock_transfers where id = p_transfer;
  if v_company is null then
    raise exception 'Transfert introuvable.' using errcode = 'P0002';
  end if;
  return app.set_transfer_status(v_company, p_transfer, p_status, p_reason);
end;
$$;

create or replace function public.save_stock_settings(
  p_company uuid, p_low_stock_kg numeric, p_transfer_overdue_hours int, p_weight_gap_percent numeric, p_old_stock_days int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (app.has_permission(p_company, 'stock.validate') or app.has_permission(p_company, 'depots.manage')) then
    perform app.assert_permission(auth.uid(), p_company, 'stock.validate');
  end if;
  insert into public.stock_settings (company_id, low_stock_kg, transfer_overdue_hours, weight_gap_percent, old_stock_days, updated_by, updated_at)
  values (p_company, p_low_stock_kg, p_transfer_overdue_hours, p_weight_gap_percent, p_old_stock_days, auth.uid(), now())
  on conflict (company_id) do update set low_stock_kg = excluded.low_stock_kg, transfer_overdue_hours = excluded.transfer_overdue_hours,
    weight_gap_percent = excluded.weight_gap_percent, old_stock_days = excluded.old_stock_days,
    updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end;
$$;

create or replace function public.update_depot_details(
  p_depot uuid, p_code text, p_type public.depot_type, p_manager uuid, p_manager_phone text, p_location text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
  v_code text := nullif(upper(btrim(coalesce(p_code, ''))), '');
begin
  select company_id into v_company from public.depots where id = p_depot;
  if v_company is null then
    raise exception 'Dépôt introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_company, 'depots.manage');
  if p_manager is not null and not exists (select 1 from public.company_users where company_id = v_company and user_id = p_manager and status = 'active') then
    raise exception 'Responsable inactif ou introuvable.' using errcode = 'P0002';
  end if;
  if v_code is not null and exists (select 1 from public.depots where company_id = v_company and code = v_code and id <> p_depot) then
    raise exception 'Ce code de dépôt est déjà utilisé.' using errcode = '23505';
  end if;
  update public.depots set code = v_code, depot_type = coalesce(p_type, depot_type), manager_id = p_manager,
    manager_phone = nullif(btrim(p_manager_phone), ''), location = nullif(btrim(p_location), '')
  where id = p_depot;
end;
$$;

-- ---------------------------------------------------------------------
-- 12. Lectures : état des stocks, alertes, valorisation, origine du stock
-- ---------------------------------------------------------------------
-- Couches de coût, PAR DEVISE D'ORIGINE (aucune conversion) :
--  * 'wet' : achats entrés en stock (poids entré × prix d'achat) — vaut pour l'humide et le séchage ;
--  * 'dry' : lots séchés entrés en stock sec (part des achats + coûts du lot, au prorata du poids sec suivi).
-- Les couches restent consultables (achats et lots d'origine) : la traçabilité est conservée.
create or replace function app.stock_cost_layers(p_company uuid)
returns table (stage text, origin_id uuid, quantity_kg numeric, currency public.currency_code, cost numeric)
language sql stable security definer set search_path = '' as $$
  with wet as (
    select p.id, sum(m.quantity_kg) as kg, p.unit_price, p.currency
    from public.stock_movements m join public.purchases p on p.id = m.purchase_id
    where m.company_id = p_company and m.source_key = 'purchase:' || p.id::text and p.status = 'validated'
    group by p.id, p.unit_price, p.currency having sum(m.quantity_kg) > 0
  ), dry_lots as (
    select l.id, l.final_kg, sum(m.quantity_kg) as kg
    from public.stock_movements m join public.drying_lots l on l.id = m.lot_id
    where m.company_id = p_company and m.source_key = 'lot:' || l.id::text and m.state = 'dry' and l.final_kg is not null
    group by l.id, l.final_kg having sum(m.quantity_kg) > 0
  ), lot_cost as (
    select a.lot_id, p.currency, sum(round(a.quantity_kg * p.unit_price, 2)) as cost
    from public.lot_purchases a join public.purchases p on p.id = a.purchase_id
    where a.status = 'active' and a.lot_id in (select id from dry_lots) group by 1, 2
    union all
    select c.lot_id, c.currency, sum(c.amount) from public.lot_costs c
    where c.status = 'active' and c.lot_id in (select id from dry_lots) group by 1, 2
  )
  select 'wet', id, kg, currency, round(kg * unit_price, 2) from wet
  union all
  select 'dry', d.id, d.kg, c.currency, round(sum(c.cost) * d.kg / d.final_kg, 2)
  from dry_lots d join lot_cost c on c.lot_id = d.id group by d.id, d.kg, d.final_kg, c.currency;
$$;

create or replace function public.stock_overview(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_low numeric;
  v_overdue int := 48;
  v_gap_pct numeric := 2;
  v_old int := 60;
  v_depots jsonb;
  v_alerts jsonb := '[]'::jsonb;
  v_flow jsonb;
  v_value jsonb := null;
  v_now timestamptz := now();
begin
  if not app.has_stock_access(p_company) then
    raise exception 'Permission « stock.read » requise.' using errcode = '42501';
  end if;
  select low_stock_kg, transfer_overdue_hours, weight_gap_percent, old_stock_days
    into v_low, v_overdue, v_gap_pct, v_old from public.stock_settings where company_id = p_company;
  v_overdue := coalesce(v_overdue, 48);
  v_gap_pct := coalesce(v_gap_pct, 2);
  v_old := coalesce(v_old, 60);

  with d as (
    select d.id, d.name, d.code, d.depot_type, d.status, d.location, d.manager_id, d.manager_phone
    from public.depots d where d.company_id = p_company and app.can_access_depot(p_company, d.id)
  ), lv as (
    select depot_id, state, sum(quantity_kg) as q from public.stock_movements where company_id = p_company group by 1, 2
  ), rs as (
    select depot_id, state, sum(quantity_kg) as q from public.stock_reservations
    where company_id = p_company and status = 'active' group by 1, 2
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'depot_id', d.id, 'name', d.name, 'code', d.code, 'type', d.depot_type, 'status', d.status, 'location', d.location,
    'manager_id', d.manager_id, 'manager_phone', d.manager_phone,
    'wet', coalesce((select q from lv where lv.depot_id = d.id and lv.state = 'wet'), 0)::text,
    'drying', coalesce((select q from lv where lv.depot_id = d.id and lv.state = 'drying'), 0)::text,
    'dry', coalesce((select q from lv where lv.depot_id = d.id and lv.state = 'dry'), 0)::text,
    'transit', coalesce((select q from lv where lv.depot_id = d.id and lv.state = 'transit'), 0)::text,
    'reserved_wet', coalesce((select q from rs where rs.depot_id = d.id and rs.state = 'wet'), 0)::text,
    'reserved_dry', coalesce((select q from rs where rs.depot_id = d.id and rs.state = 'dry'), 0)::text
  ) order by d.name), '[]'::jsonb) into v_depots from d;

  -- Alertes (seuils configurables par entreprise).
  v_alerts := v_alerts || coalesce((select jsonb_agg(jsonb_build_object('kind', 'negative', 'depot_id', depot_id,
      'text', 'Stock négatif ou incohérent : ' || app.depot_label(depot_id) || ' (' || state || ' : ' || q || ' kg)'))
    from (select depot_id, state, sum(quantity_kg) as q from public.stock_movements where company_id = p_company
          group by 1, 2 having sum(quantity_kg) < 0) x where app.can_access_depot(p_company, depot_id)), '[]'::jsonb);
  if v_low is not null then
    v_alerts := v_alerts || coalesce((select jsonb_agg(jsonb_build_object('kind', 'low', 'depot_id', x->>'depot_id',
        'text', 'Stock faible : ' || (x->>'name') || ' (' || ((x->>'wet')::numeric + (x->>'dry')::numeric) || ' kg)'))
      from jsonb_array_elements(v_depots) x where x->>'status' = 'active'
        and (x->>'wet')::numeric + (x->>'dry')::numeric < v_low), '[]'::jsonb);
  end if;
  v_alerts := v_alerts || coalesce((select jsonb_agg(jsonb_build_object('kind', 'transfer_overdue', 'transfer_id', id,
      'text', 'Transfert ' || number || ' non réceptionné depuis ' || floor(extract(epoch from v_now - departed_at) / 3600) || ' h'))
    from public.stock_transfers where company_id = p_company and status in ('in_transit', 'partially_received')
      and departed_at < v_now - make_interval(hours => v_overdue)
      and (app.can_access_depot(p_company, from_depot_id) or app.can_access_depot(p_company, to_depot_id))), '[]'::jsonb);
  v_alerts := v_alerts || coalesce((select jsonb_agg(jsonb_build_object('kind', 'transport_late', 'transport_id', id,
      'text', 'Transport ' || number || ' en retard (arrivée prévue le ' || to_char(expected_at, 'DD/MM HH24:MI') || ')'))
    from public.transports where company_id = p_company and status = 'in_transit' and expected_at < v_now), '[]'::jsonb);
  v_alerts := v_alerts || coalesce((select jsonb_agg(jsonb_build_object('kind', 'weight_gap', 'transfer_id', id,
      'text', 'Écart de poids important : transfert ' || number || ' (' || gap_kg || ' kg sur ' || shipped_kg || ' kg)'))
    from public.stock_transfers where company_id = p_company and status = 'closed' and closed_at > v_now - interval '30 days'
      and shipped_kg > 0 and gap_kg * 100 / shipped_kg > v_gap_pct), '[]'::jsonb);
  v_alerts := v_alerts || coalesce((select jsonb_agg(jsonb_build_object('kind', 'inventory_gap', 'inventory_id', i.id,
      'text', 'Inventaire ' || i.number || ' avec écarts, à valider'))
    from public.inventories i where i.company_id = p_company and i.status = 'submitted' and app.can_access_depot(p_company, i.depot_id)
      and exists (select 1 from public.inventory_lines l where l.inventory_id = i.id and l.gap_kg <> 0)), '[]'::jsonb);
  v_alerts := v_alerts || coalesce((select jsonb_agg(jsonb_build_object('kind', 'old_stock', 'depot_id', depot_id,
      'text', 'Cacao stocké depuis plus de ' || v_old || ' jours : ' || app.depot_label(depot_id) || ' (' || n || ' achat(s))'))
    from (select m.depot_id, count(distinct p.id) as n
          from public.stock_movements m join public.purchases p on p.id = m.purchase_id
          where m.company_id = p_company and m.kind = 'purchase_in' and m.moved_at < v_now - make_interval(days => v_old)
            and p.net_kg > coalesce((select sum(quantity_kg) from public.lot_purchases a where a.purchase_id = p.id and a.status = 'active'), 0)
          group by m.depot_id) x
    where app.can_access_depot(p_company, depot_id) and app.stock_level(depot_id, 'wet') > 0), '[]'::jsonb);

  select jsonb_build_object(
    'entries_30d', coalesce(sum(quantity_kg) filter (where kind in ('purchase_in', 'return_in')), 0)::text,
    'dry_in_30d', coalesce(sum(quantity_kg) filter (where kind = 'drying_in'), 0)::text,
    'exits_30d', coalesce(-sum(quantity_kg) filter (where kind in ('sale_out', 'transport_out')), 0)::text,
    'losses_30d', coalesce(-sum(quantity_kg) filter (where kind in ('loss', 'drying_loss', 'transfer_gap')), 0)::text)
  into v_flow from public.stock_movements
  where company_id = p_company and moved_at > v_now - interval '30 days' and app.can_access_depot(p_company, depot_id);
  v_flow := v_flow || jsonb_build_object(
    'transfers_open', (select count(*) from public.stock_transfers where company_id = p_company
                       and status not in ('closed', 'cancelled')),
    'awaiting_entry', (select count(*) from public.purchases p where p.company_id = p_company and p.status = 'validated'
                       and app.purchase_entry_depot(p.id) is null
                       and not exists (select 1 from public.lot_purchases a where a.purchase_id = p.id and a.status = 'active')));

  if app.has_permission(p_company, 'stock.value') then
    with l as (select * from app.stock_cost_layers(p_company)),
    kg as (select stage, sum(quantity_kg) as kg from (select distinct stage, origin_id, quantity_kg from l) z group by stage),
    per as (select l.stage, l.currency, sum(l.cost) / nullif((select kg.kg from kg where kg.stage = l.stage), 0) as per_kg
            from l group by l.stage, l.currency)
    select jsonb_build_object(
      'method', 'Coût moyen pondéré par devise d''origine : achats entrés en stock pour le cacao humide et en séchage, lots séchés pour le cacao sec. Aucune conversion de devise.',
      'per_kg', coalesce((select jsonb_object_agg(stage || ':' || currency, round(per_kg, 4)::text) from per), '{}'::jsonb),
      'purchases', (select count(distinct origin_id) from l where stage = 'wet'),
      'lots', (select count(distinct origin_id) from l where stage = 'dry'))
    into v_value;
  end if;

  return jsonb_build_object('depots', v_depots, 'alerts', v_alerts, 'flow', v_flow, 'value', v_value,
    'settings', jsonb_build_object('low_stock_kg', v_low::text, 'transfer_overdue_hours', v_overdue,
                                   'weight_gap_percent', v_gap_pct::text, 'old_stock_days', v_old));
end;
$$;

-- Achats ayant constitué le stock d'un dépôt (traçabilité vers fournisseur, zone, acheteur, lots).
create or replace function public.depot_stock_origin(p_depot uuid)
returns table (purchase_id uuid, number text, purchased_at timestamptz, supplier_name text, supplier_code text, zone_name text,
               buyer_name text, entered_kg text, in_lots_kg text, lots text, quality public.cocoa_quality)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.depots where id = p_depot;
  if v_company is null or not app.can_see_stock(v_company, p_depot) then
    raise exception 'Dépôt non autorisé.' using errcode = '42501';
  end if;
  return query
  select p.id, p.number, p.purchased_at, s.name, s.code, z.name, pr.full_name, sum(m.quantity_kg)::text,
    coalesce((select sum(a.quantity_kg) from public.lot_purchases a where a.purchase_id = p.id and a.status = 'active'), 0)::text,
    (select string_agg(distinct l.number, ', ') from public.lot_purchases a join public.drying_lots l on l.id = a.lot_id
      where a.purchase_id = p.id and a.status = 'active'),
    p.quality
  from public.stock_movements m
  join public.purchases p on p.id = m.purchase_id
  join public.suppliers s on s.id = p.supplier_id
  left join public.zones z on z.id = p.zone_id
  left join public.profiles pr on pr.id = p.buyer_id
  where m.depot_id = p_depot and m.source_key = 'purchase:' || p.id::text
  group by p.id, p.number, p.purchased_at, s.name, s.code, z.name, pr.full_name, p.quality
  having sum(m.quantity_kg) > 0
  order by p.purchased_at desc
  limit 300;
end;
$$;

-- Achats validés pas encore entrés dans un dépôt (achats de terrain).
create or replace function public.purchases_awaiting_entry(p_company uuid)
returns table (purchase_id uuid, number text, purchased_at timestamptz, supplier_name text, net_kg text, zone_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.has_stock_access(p_company) then
    raise exception 'Permission « stock.entries » requise.' using errcode = '42501';
  end if;
  return query
  select p.id, p.number, p.purchased_at, s.name, p.net_kg::text, p.zone_id
  from public.purchases p join public.suppliers s on s.id = p.supplier_id
  where p.company_id = p_company and p.status = 'validated' and app.purchase_entry_depot(p.id) is null
    and not exists (select 1 from public.lot_purchases a where a.purchase_id = p.id and a.status = 'active')
  order by p.purchased_at desc limit 200;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.decide_inventory(uuid, boolean, text)',
    'public.release_reservation(uuid, text)',
    'public.cancel_transport_allocation(uuid, text)',
    'public.change_transfer_status(uuid, public.transfer_status, text)',
    'public.save_stock_settings(uuid, numeric, int, numeric, int)',
    'public.update_depot_details(uuid, text, public.depot_type, uuid, text, text)',
    'public.stock_overview(uuid)',
    'public.depot_stock_origin(uuid)',
    'public.purchases_awaiting_entry(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- 13. Reprise de l'existant : achats validés déjà rattachés à un dépôt,
--     affectations actives et poids finaux déjà enregistrés.
-- ---------------------------------------------------------------------
do $$
declare
  v_id uuid;
begin
  for v_id in select id from public.purchases where status = 'validated' and depot_id is not null order by purchased_at loop
    perform app.sync_purchase_stock(v_id);
  end loop;
  for v_id in select id from public.lot_purchases where status = 'active' order by created_at loop
    begin
      perform app.sync_allocation_stock(v_id);
    exception when others then
      raise notice 'Affectation % non reprise en stock : %', v_id, sqlerrm;
    end;
  end loop;
  for v_id in select id from public.drying_lots where final_kg is not null loop
    perform app.sync_lot_stock(v_id);
  end loop;
end;
$$;
