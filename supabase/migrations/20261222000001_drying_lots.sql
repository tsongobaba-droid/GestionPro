-- =====================================================================
-- CACAO PROFIT — Migration 12 (Prompt 5) : séchage, lots, humidité,
-- rendement théorique et réel, pertes, coût du kilogramme sec.
--
-- Principes :
--  * Écritures uniquement via des fonctions serveur (hors connexion : apply_op).
--  * Un lot regroupe des achats (lot_purchases) ; un achat peut être réparti sur
--    plusieurs lots, sans jamais dépasser son poids net (verrou sur l'achat).
--  * La perte réelle est connue au niveau du LOT : aucune perte individuelle par
--    fournisseur n'est inventée.
--  * Le prix d'achat entre dans le coût du lot via les affectations (au prorata
--    du poids) ; les autres coûts sont saisis au niveau du lot, jamais deux fois.
--  * Rien n'est supprimé : annulation avec motif, historique dans audit_logs.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Permissions et rôles de départ
-- ---------------------------------------------------------------------
insert into public.permissions (code, module, description, read_only, sort) values
  ('drying.read',   'sechage', 'Consulter les lots de séchage', true, 75),
  ('drying.manage', 'sechage', 'Gérer les lots, les mesures d''humidité, le journal et les pertes', false, 76),
  ('drying.close',  'sechage', 'Enregistrer le poids final et clôturer les lots', false, 77),
  ('drying.costs',  'sechage', 'Affecter les coûts aux lots et consulter le coût du kg sec', false, 78)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_code)
select r.id, x.code
from public.roles r
join (values
  ('administrateur', 'drying.read'), ('administrateur', 'drying.manage'), ('administrateur', 'drying.close'), ('administrateur', 'drying.costs'),
  ('gestionnaire', 'drying.read'), ('gestionnaire', 'drying.manage'), ('gestionnaire', 'drying.close'), ('gestionnaire', 'drying.costs'),
  ('magasinier', 'drying.read'), ('magasinier', 'drying.manage'),
  ('responsable_financier', 'drying.read'), ('responsable_financier', 'drying.costs'),
  ('observateur', 'drying.read')
) as x(role_code, code) on x.role_code = r.code
where r.is_system
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 2. Types
-- ---------------------------------------------------------------------
create type public.lot_status as enum ('preparation', 'waiting', 'drying', 'control', 'dried', 'available', 'closed', 'cancelled');
create type public.drying_method as enum ('soleil', 'claies', 'sechoir', 'mixte', 'autre');
create type public.moisture_kind as enum ('individual', 'collective');
create type public.moisture_stage as enum ('initial', 'intermediate', 'final');
create type public.moisture_source as enum ('collective', 'weighted', 'estimate');
create type public.drying_operation as enum
  ('mise_au_sechage', 'brassage', 'controle_humidite', 'pesee', 'transfert', 'fin_sechage', 'mise_en_stockage');
create type public.loss_kind as enum ('estimated', 'actual');
create type public.loss_cause as enum
  ('impuretes', 'feves_defectueuses', 'manipulation', 'transport', 'erreur_pesee', 'echantillonnage', 'anormale', 'autre');
create type public.lot_cost_category as enum
  ('transport', 'chargement', 'dechargement', 'sechage', 'main_oeuvre', 'stockage', 'autre');
create type public.entry_status as enum ('active', 'cancelled');

-- ---------------------------------------------------------------------
-- 3. Lots de séchage
-- ---------------------------------------------------------------------
create table public.drying_lots (
  id                      uuid primary key, -- généré par le téléphone
  company_id              uuid not null references public.companies (id) on delete cascade,
  number                  text not null,
  depot_id                uuid,
  zone_id                 uuid,
  responsible_id          uuid,
  status                  public.lot_status not null default 'preparation',
  method                  public.drying_method not null default 'soleil',
  quality                 public.cocoa_quality,
  target_moisture         numeric(5,2) not null default 8 check (target_moisture >= 0 and target_moisture < 100),
  -- Quantité initiale = somme des affectations actives (tenue à jour par app.refresh_lot).
  initial_kg              numeric(14,3) not null default 0 check (initial_kg >= 0),
  -- Figés à l'enregistrement du poids final (provenance de l'humidité indiquée).
  initial_moisture        numeric(5,2) check (initial_moisture is null or (initial_moisture >= 0 and initial_moisture < 100)),
  initial_moisture_source public.moisture_source,
  theoretical_final_kg    numeric(14,3),
  final_kg                numeric(14,3) check (final_kg is null or final_kg > 0),
  final_moisture          numeric(5,2) check (final_moisture is null or (final_moisture >= 0 and final_moisture < 100)),
  finished_at             timestamptz,
  finished_by             uuid references auth.users (id) on delete set null,
  destination_depot_id    uuid,
  notes                   text check (notes is null or char_length(notes) <= 1000),
  final_notes             text check (final_notes is null or char_length(final_notes) <= 1000),
  status_reason           text,
  created_by              uuid references auth.users (id) on delete set null,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  client_created_at       timestamptz,
  unique (company_id, id),
  unique (company_id, number),
  foreign key (company_id, depot_id) references public.depots (company_id, id),
  foreign key (company_id, destination_depot_id) references public.depots (company_id, id),
  foreign key (company_id, zone_id) references public.zones (company_id, id),
  foreign key (company_id, responsible_id) references public.company_users (company_id, user_id),
  check (final_kg is null or final_kg <= initial_kg),
  check ((final_kg is null) = (finished_at is null))
);
create index drying_lots_company_status_idx on public.drying_lots (company_id, status, created_at desc);

-- Affectation d'une quantité d'un achat à un lot (regroupement et division).
create table public.lot_purchases (
  id            uuid primary key,
  company_id    uuid not null references public.companies (id) on delete cascade,
  lot_id        uuid not null,
  purchase_id   uuid not null,
  quantity_kg   numeric(14,3) not null check (quantity_kg > 0),
  status        public.entry_status not null default 'active',
  cancel_reason text,
  cancelled_at  timestamptz,
  cancelled_by  uuid references auth.users (id) on delete set null,
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  foreign key (company_id, lot_id) references public.drying_lots (company_id, id),
  foreign key (company_id, purchase_id) references public.purchases (company_id, id)
);
create index lot_purchases_lot_idx on public.lot_purchases (lot_id) where status = 'active';
create index lot_purchases_purchase_idx on public.lot_purchases (purchase_id) where status = 'active';
-- Un même achat n'apparaît qu'une fois (active) dans un même lot : on ajuste la quantité.
create unique index lot_purchases_unique_active on public.lot_purchases (lot_id, purchase_id) where status = 'active';

create table public.moisture_measures (
  id            uuid primary key,
  company_id    uuid not null references public.companies (id) on delete cascade,
  lot_id        uuid not null,
  kind          public.moisture_kind not null,
  stage         public.moisture_stage not null default 'initial',
  purchase_id   uuid,
  weight_kg     numeric(14,3) check (weight_kg is null or weight_kg > 0),
  moisture_pct  numeric(5,2) not null check (moisture_pct >= 0 and moisture_pct < 100),
  measured_at   timestamptz not null,
  measured_by   uuid references auth.users (id) on delete set null,
  notes         text check (notes is null or char_length(notes) <= 500),
  status        public.entry_status not null default 'active',
  cancel_reason text,
  created_at    timestamptz not null default now(),
  foreign key (company_id, lot_id) references public.drying_lots (company_id, id),
  foreign key (company_id, purchase_id) references public.purchases (company_id, id),
  check (kind = 'collective' or weight_kg is not null),
  check (kind = 'individual' or purchase_id is null)
);
create index moisture_measures_lot_idx on public.moisture_measures (lot_id, measured_at);

create table public.drying_operations (
  id            uuid primary key,
  company_id    uuid not null references public.companies (id) on delete cascade,
  lot_id        uuid not null,
  kind          public.drying_operation not null,
  occurred_at   timestamptz not null,
  responsible   uuid references auth.users (id) on delete set null,
  weight_kg     numeric(14,3) check (weight_kg is null or weight_kg > 0),
  moisture_pct  numeric(5,2) check (moisture_pct is null or (moisture_pct >= 0 and moisture_pct < 100)),
  loss_kg       numeric(14,3) check (loss_kg is null or loss_kg >= 0),
  notes         text check (notes is null or char_length(notes) <= 1000),
  status        public.entry_status not null default 'active',
  cancel_reason text,
  created_at    timestamptz not null default now(),
  foreign key (company_id, lot_id) references public.drying_lots (company_id, id)
);
create index drying_operations_lot_idx on public.drying_operations (lot_id, occurred_at);

create table public.lot_losses (
  id            uuid primary key,
  company_id    uuid not null references public.companies (id) on delete cascade,
  lot_id        uuid not null,
  kind          public.loss_kind not null,
  cause         public.loss_cause not null,
  quantity_kg   numeric(14,3) not null check (quantity_kg > 0),
  occurred_at   timestamptz not null,
  reason        text not null check (char_length(btrim(reason)) between 3 and 500),
  justification text check (justification is null or char_length(justification) <= 1000),
  created_by    uuid references auth.users (id) on delete set null,
  status        public.entry_status not null default 'active',
  cancel_reason text,
  created_at    timestamptz not null default now(),
  foreign key (company_id, lot_id) references public.drying_lots (company_id, id)
);
create index lot_losses_lot_idx on public.lot_losses (lot_id);

create table public.lot_costs (
  id            uuid primary key,
  company_id    uuid not null references public.companies (id) on delete cascade,
  lot_id        uuid not null,
  category      public.lot_cost_category not null,
  amount        numeric(18,2) not null check (amount > 0),
  currency      public.currency_code not null,
  incurred_at   date not null,
  description   text check (description is null or char_length(description) <= 500),
  created_by    uuid references auth.users (id) on delete set null,
  status        public.entry_status not null default 'active',
  cancel_reason text,
  created_at    timestamptz not null default now(),
  foreign key (company_id, lot_id) references public.drying_lots (company_id, id)
);
create index lot_costs_lot_idx on public.lot_costs (lot_id);

-- ---------------------------------------------------------------------
-- 4. Déclencheurs : dates, verrou d'entreprise, audit
-- ---------------------------------------------------------------------
create trigger drying_lots_updated_at before update on public.drying_lots for each row execute function app.set_updated_at();
create trigger drying_lots_company_lock before update on public.drying_lots for each row execute function app.prevent_company_change();
create trigger lot_purchases_company_lock before update on public.lot_purchases for each row execute function app.prevent_company_change();
create trigger moisture_measures_company_lock before update on public.moisture_measures for each row execute function app.prevent_company_change();
create trigger drying_operations_company_lock before update on public.drying_operations for each row execute function app.prevent_company_change();
create trigger lot_losses_company_lock before update on public.lot_losses for each row execute function app.prevent_company_change();
create trigger lot_costs_company_lock before update on public.lot_costs for each row execute function app.prevent_company_change();
create trigger audit_drying_lots after insert or update or delete on public.drying_lots for each row execute function app.audit_row();
create trigger audit_lot_purchases after insert or update or delete on public.lot_purchases for each row execute function app.audit_row();
create trigger audit_moisture_measures after insert or update or delete on public.moisture_measures for each row execute function app.audit_row();
create trigger audit_drying_operations after insert or update or delete on public.drying_operations for each row execute function app.audit_row();
create trigger audit_lot_losses after insert or update or delete on public.lot_losses for each row execute function app.audit_row();
create trigger audit_lot_costs after insert or update or delete on public.lot_costs for each row execute function app.audit_row();

-- Un achat réparti dans des lots ne peut plus être annulé ni réduit sous la quantité répartie.
create or replace function app.guard_allocated_purchase()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_allocated numeric;
begin
  select coalesce(sum(quantity_kg), 0) into v_allocated from public.lot_purchases where purchase_id = new.id and status = 'active';
  if v_allocated = 0 then
    return new;
  end if;
  if new.status <> 'validated' then
    raise exception 'Cet achat est réparti dans des lots de séchage (% kg) : retirez-le d''abord des lots.', v_allocated
      using errcode = '22023';
  end if;
  if new.gross_kg - new.tare_kg < v_allocated then
    raise exception 'Le poids net ne peut pas être inférieur à la quantité déjà répartie dans les lots (% kg).', v_allocated
      using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger purchases_guard_allocated after update of status, gross_kg, tare_kg on public.purchases
  for each row execute function app.guard_allocated_purchase();

-- ---------------------------------------------------------------------
-- 5. Portée de lecture
-- ---------------------------------------------------------------------
create or replace function app.can_see_lot(p_company uuid, p_depot uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (app.has_permission(p_company, 'drying.read') or app.has_permission(p_company, 'drying.manage')
          or app.has_permission(p_company, 'drying.close') or app.has_permission(p_company, 'drying.costs'))
     and (p_depot is null or app.can_access_depot(p_company, p_depot));
$$;

alter table public.drying_lots       enable row level security;
alter table public.lot_purchases     enable row level security;
alter table public.moisture_measures enable row level security;
alter table public.drying_operations enable row level security;
alter table public.lot_losses        enable row level security;
alter table public.lot_costs         enable row level security;

create policy drying_lots_select on public.drying_lots for select to authenticated
  using (app.can_see_lot(company_id, depot_id));
create policy lot_purchases_select on public.lot_purchases for select to authenticated
  using (exists (select 1 from public.drying_lots l where l.id = lot_id and app.can_see_lot(l.company_id, l.depot_id)));
create policy moisture_measures_select on public.moisture_measures for select to authenticated
  using (exists (select 1 from public.drying_lots l where l.id = lot_id and app.can_see_lot(l.company_id, l.depot_id)));
create policy drying_operations_select on public.drying_operations for select to authenticated
  using (exists (select 1 from public.drying_lots l where l.id = lot_id and app.can_see_lot(l.company_id, l.depot_id)));
create policy lot_losses_select on public.lot_losses for select to authenticated
  using (exists (select 1 from public.drying_lots l where l.id = lot_id and app.can_see_lot(l.company_id, l.depot_id)));
create policy lot_costs_select on public.lot_costs for select to authenticated
  using (app.has_permission(company_id, 'drying.costs')
         and exists (select 1 from public.drying_lots l where l.id = lot_id and app.can_see_lot(l.company_id, l.depot_id)));

grant select on public.drying_lots, public.lot_purchases, public.moisture_measures, public.drying_operations,
  public.lot_losses, public.lot_costs to authenticated;
grant all on public.drying_lots, public.lot_purchases, public.moisture_measures, public.drying_operations,
  public.lot_losses, public.lot_costs to service_role;

-- ---------------------------------------------------------------------
-- 6. Contrôles et calculs communs
-- ---------------------------------------------------------------------
-- Verrouille le lot et vérifie l'accès en écriture (permission + dépôt).
create or replace function app.lock_lot(p_company uuid, p_lot uuid, p_permission text)
returns public.drying_lots language plpgsql security definer set search_path = '' as $$
declare
  v_l public.drying_lots;
begin
  perform app.assert_permission(auth.uid(), p_company, p_permission);
  select * into v_l from public.drying_lots where id = p_lot and company_id = p_company for update;
  if v_l.id is null then
    raise exception 'Lot introuvable.' using errcode = 'P0002';
  end if;
  if v_l.depot_id is not null and not app.can_access_depot(p_company, v_l.depot_id) then
    raise exception 'Dépôt non autorisé.' using errcode = '42501';
  end if;
  return v_l;
end;
$$;

create or replace function app.assert_lot_open(p_l public.drying_lots)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_l.status in ('closed', 'cancelled') then
    raise exception 'Lot % clôturé ou annulé : modification impossible.', p_l.number using errcode = '22023';
  end if;
end;
$$;

create or replace function app.assert_weight(p_value numeric, p_label text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_value is null or p_value <= 0 or p_value <> round(p_value, 3) then
    raise exception '% invalide (nombre positif, 3 décimales au plus).', p_label using errcode = '22023';
  end if;
end;
$$;

create or replace function app.assert_moisture(p_value numeric, p_label text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_value is null or p_value < 0 or p_value >= 100 or p_value <> round(p_value, 2) then
    raise exception '% invalide (entre 0 et moins de 100 %%, 2 décimales au plus).', p_label using errcode = '22023';
  end if;
end;
$$;

create or replace function app.refresh_lot(p_lot uuid)
returns void language sql security definer set search_path = '' as $$
  update public.drying_lots l
  set initial_kg = coalesce((select sum(quantity_kg) from public.lot_purchases where lot_id = l.id and status = 'active'), 0)
  where l.id = p_lot;
$$;

-- Affecte une quantité d'un achat VALIDÉ à un lot : jamais plus que la quantité disponible.
create or replace function app.allocate_purchase(p_company uuid, p_id uuid, p_lot uuid, p_purchase uuid, p_qty numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_l public.drying_lots;
  v_p public.purchases;
  v_allocated numeric;
begin
  perform app.assert_weight(p_qty, 'Quantité affectée');
  select * into v_l from public.drying_lots where id = p_lot and company_id = p_company;
  if v_l.status not in ('preparation', 'waiting') then
    raise exception 'Le lot % est déjà au séchage : on ne peut plus y ajouter d''achats.', v_l.number using errcode = '22023';
  end if;
  select * into v_p from public.purchases where id = p_purchase and company_id = p_company for update;
  if v_p.id is null then
    raise exception 'Achat introuvable.' using errcode = 'P0002';
  end if;
  if v_p.status <> 'validated' then
    raise exception 'Seul un achat validé peut être mis en lot (achat %).', coalesce(v_p.number, '?') using errcode = '22023';
  end if;
  if exists (select 1 from public.lot_purchases where lot_id = p_lot and purchase_id = p_purchase and status = 'active') then
    raise exception 'Cet achat est déjà dans ce lot : retirez la ligne puis réaffectez la quantité voulue.' using errcode = '22023';
  end if;
  select coalesce(sum(quantity_kg), 0) into v_allocated from public.lot_purchases where purchase_id = p_purchase and status = 'active';
  if v_allocated + p_qty > v_p.net_kg then
    raise exception 'Quantité supérieure au disponible de l''achat % (% kg restants).', v_p.number, v_p.net_kg - v_allocated
      using errcode = '22023';
  end if;
  insert into public.lot_purchases (id, company_id, lot_id, purchase_id, quantity_kg, created_by)
  values (coalesce(p_id, gen_random_uuid()), p_company, p_lot, p_purchase, p_qty, auth.uid());
  perform app.refresh_lot(p_lot);
end;
$$;

/*
 * Humidité initiale du lot et sa provenance (même règle que @cacao/core lotInitialMoisture) :
 *  1. mesure collective initiale la plus récente ;
 *  2. sinon moyenne pondérée des mesures individuelles initiales du jour le plus récent ;
 *  3. sinon estimation pondérée à partir de l'humidité notée aux achats.
 */
create or replace function app.lot_initial_moisture(p_lot uuid, out value numeric, out source public.moisture_source)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_day date;
begin
  select m.moisture_pct into value from public.moisture_measures m
  where m.lot_id = p_lot and m.kind = 'collective' and m.stage = 'initial' and m.status = 'active'
  order by m.measured_at desc limit 1;
  if value is not null then
    source := 'collective';
    return;
  end if;
  select max((m.measured_at at time zone 'UTC')::date) into v_day from public.moisture_measures m
  where m.lot_id = p_lot and m.kind = 'individual' and m.stage = 'initial' and m.status = 'active';
  if v_day is not null then
    select round(sum(m.weight_kg * m.moisture_pct) / sum(m.weight_kg), 2) into value from public.moisture_measures m
    where m.lot_id = p_lot and m.kind = 'individual' and m.stage = 'initial' and m.status = 'active'
      and (m.measured_at at time zone 'UTC')::date = v_day;
    source := 'weighted';
    return;
  end if;
  select round(sum(lp.quantity_kg * p.humidity_pct) / nullif(sum(lp.quantity_kg), 0), 2) into value
  from public.lot_purchases lp join public.purchases p on p.id = lp.purchase_id
  where lp.lot_id = p_lot and lp.status = 'active' and p.humidity_pct is not null;
  if value is not null then
    source := 'estimate';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Opérations synchronisées (hors connexion)
-- ---------------------------------------------------------------------
create or replace function app.op_lot_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_depot uuid := nullif(p_payload ->> 'depot_id', '')::uuid;
  v_zone uuid := nullif(p_payload ->> 'zone_id', '')::uuid;
  v_resp uuid := coalesce(nullif(p_payload ->> 'responsible_id', '')::uuid, auth.uid());
  v_target numeric := coalesce(nullif(p_payload ->> 'target_moisture', '')::numeric, 8);
  v_number text;
  v_item jsonb;
begin
  perform app.assert_permission(auth.uid(), p_company, 'drying.manage');
  if v_depot is not null and not app.can_access_depot(p_company, v_depot) then
    raise exception 'Dépôt non autorisé.' using errcode = '42501';
  end if;
  if v_zone is not null and not exists (select 1 from public.zones where id = v_zone and company_id = p_company) then
    raise exception 'Zone introuvable.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.company_users where company_id = p_company and user_id = v_resp and status = 'active') then
    raise exception 'Responsable inactif ou introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_moisture(v_target, 'Humidité cible');
  v_number := app.next_number(p_company, 'lot', 'LOT-');
  insert into public.drying_lots (id, company_id, number, depot_id, zone_id, responsible_id, method, quality, target_moisture,
                                  notes, created_by, client_created_at)
  values (v_id, p_company, v_number, v_depot, v_zone, v_resp,
          coalesce(nullif(p_payload ->> 'method', '')::public.drying_method, 'soleil'),
          nullif(p_payload ->> 'quality', '')::public.cocoa_quality, v_target,
          nullif(btrim(p_payload ->> 'notes'), ''), auth.uid(), nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'allocations', '[]'::jsonb)) loop
    perform app.allocate_purchase(p_company, nullif(v_item ->> 'id', '')::uuid, v_id, (v_item ->> 'purchase_id')::uuid,
                                  (v_item ->> 'quantity_kg')::numeric);
  end loop;
  return 'Lot ' || v_number || ' créé.';
end;
$$;

create or replace function app.op_lot_allocate(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_l public.drying_lots := app.lock_lot(p_company, (p_payload ->> 'lot_id')::uuid, 'drying.manage');
begin
  perform app.allocate_purchase(p_company, nullif(p_payload ->> 'id', '')::uuid, v_l.id, (p_payload ->> 'purchase_id')::uuid,
                                (p_payload ->> 'quantity_kg')::numeric);
  return 'Achat ajouté au lot ' || v_l.number || '.';
end;
$$;

create or replace function app.op_lot_measure(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_l public.drying_lots := app.lock_lot(p_company, (p_payload ->> 'lot_id')::uuid, 'drying.manage');
  v_kind public.moisture_kind := (p_payload ->> 'kind')::public.moisture_kind;
  v_purchase uuid := nullif(p_payload ->> 'purchase_id', '')::uuid;
  v_weight numeric := nullif(p_payload ->> 'weight_kg', '')::numeric;
  v_pct numeric := (p_payload ->> 'moisture_pct')::numeric;
begin
  perform app.assert_lot_open(v_l);
  perform app.assert_moisture(v_pct, 'Humidité mesurée');
  if v_kind = 'individual' then
    perform app.assert_weight(v_weight, 'Poids mesuré');
    if v_purchase is not null and not exists (select 1 from public.lot_purchases
        where lot_id = v_l.id and purchase_id = v_purchase and status = 'active') then
      raise exception 'Cet achat ne fait pas partie du lot.' using errcode = '22023';
    end if;
  elsif v_weight is not null then
    perform app.assert_weight(v_weight, 'Poids du lot');
  end if;
  insert into public.moisture_measures (id, company_id, lot_id, kind, stage, purchase_id, weight_kg, moisture_pct, measured_at,
                                        measured_by, notes)
  values ((p_payload ->> 'id')::uuid, p_company, v_l.id, v_kind,
          coalesce(nullif(p_payload ->> 'stage', '')::public.moisture_stage, 'initial'),
          case when v_kind = 'individual' then v_purchase end, v_weight, v_pct,
          coalesce(nullif(p_payload ->> 'measured_at', '')::timestamptz, now()), auth.uid(), nullif(btrim(p_payload ->> 'notes'), ''));
  return 'Mesure d''humidité enregistrée (' || v_l.number || ').';
end;
$$;

create or replace function app.op_lot_operation(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_l public.drying_lots := app.lock_lot(p_company, (p_payload ->> 'lot_id')::uuid, 'drying.manage');
  v_kind public.drying_operation := (p_payload ->> 'kind')::public.drying_operation;
  v_weight numeric := nullif(p_payload ->> 'weight_kg', '')::numeric;
  v_pct numeric := nullif(p_payload ->> 'moisture_pct', '')::numeric;
  v_loss numeric := nullif(p_payload ->> 'loss_kg', '')::numeric;
begin
  perform app.assert_lot_open(v_l);
  if v_weight is not null then perform app.assert_weight(v_weight, 'Poids mesuré'); end if;
  if v_pct is not null then perform app.assert_moisture(v_pct, 'Humidité mesurée'); end if;
  if v_loss is not null and (v_loss < 0 or v_loss <> round(v_loss, 3)) then
    raise exception 'Perte invalide.' using errcode = '22023';
  end if;
  if v_kind = 'mise_au_sechage' and v_l.initial_kg = 0 then
    raise exception 'Ajoutez au moins un achat avant la mise au séchage.' using errcode = '22023';
  end if;
  insert into public.drying_operations (id, company_id, lot_id, kind, occurred_at, responsible, weight_kg, moisture_pct, loss_kg, notes)
  values ((p_payload ->> 'id')::uuid, p_company, v_l.id, v_kind,
          coalesce(nullif(p_payload ->> 'occurred_at', '')::timestamptz, now()), auth.uid(), v_weight, v_pct, v_loss,
          nullif(btrim(p_payload ->> 'notes'), ''));
  -- La mise au séchage fait passer le lot « en cours de séchage ».
  if v_kind = 'mise_au_sechage' and v_l.status in ('preparation', 'waiting') then
    update public.drying_lots set status = 'drying' where id = v_l.id;
  end if;
  return 'Opération enregistrée (' || v_l.number || ').';
end;
$$;

create or replace function app.op_lot_loss(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_l public.drying_lots := app.lock_lot(p_company, (p_payload ->> 'lot_id')::uuid, 'drying.manage');
  v_qty numeric := (p_payload ->> 'quantity_kg')::numeric;
begin
  perform app.assert_lot_open(v_l);
  perform app.assert_weight(v_qty, 'Quantité perdue');
  if v_l.initial_kg > 0 and v_qty > v_l.initial_kg then
    raise exception 'La perte dépasse la quantité du lot.' using errcode = '22023';
  end if;
  insert into public.lot_losses (id, company_id, lot_id, kind, cause, quantity_kg, occurred_at, reason, justification, created_by)
  values ((p_payload ->> 'id')::uuid, p_company, v_l.id, (p_payload ->> 'kind')::public.loss_kind,
          (p_payload ->> 'cause')::public.loss_cause, v_qty,
          coalesce(nullif(p_payload ->> 'occurred_at', '')::timestamptz, now()), btrim(p_payload ->> 'reason'),
          nullif(btrim(p_payload ->> 'justification'), ''), auth.uid());
  return 'Perte enregistrée (' || v_l.number || ').';
end;
$$;

create or replace function app.op_lot_cost(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_l public.drying_lots := app.lock_lot(p_company, (p_payload ->> 'lot_id')::uuid, 'drying.costs');
  v_amount numeric := (p_payload ->> 'amount')::numeric;
begin
  perform app.assert_lot_open(v_l);
  perform app.assert_money(v_amount, 'Montant du coût');
  insert into public.lot_costs (id, company_id, lot_id, category, amount, currency, incurred_at, description, created_by)
  values ((p_payload ->> 'id')::uuid, p_company, v_l.id, (p_payload ->> 'category')::public.lot_cost_category, v_amount,
          (p_payload ->> 'currency')::public.currency_code,
          coalesce(nullif(p_payload ->> 'incurred_at', '')::date, current_date), nullif(btrim(p_payload ->> 'description'), ''),
          auth.uid());
  return 'Coût affecté au lot ' || v_l.number || '.';
end;
$$;

-- Poids final réel : fige l'humidité initiale (et sa provenance) et le poids théorique.
create or replace function app.op_lot_finish(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_l public.drying_lots := app.lock_lot(p_company, (p_payload ->> 'lot_id')::uuid, 'drying.close');
  v_final numeric := (p_payload ->> 'final_kg')::numeric;
  v_final_pct numeric := nullif(p_payload ->> 'final_moisture', '')::numeric;
  v_dest uuid := nullif(p_payload ->> 'destination_depot_id', '')::uuid;
  v_m record;
  v_theoretical numeric;
begin
  if v_l.status not in ('drying', 'control') then
    raise exception 'Le poids final s''enregistre pour un lot en séchage ou en contrôle (lot %).', v_l.number using errcode = '22023';
  end if;
  perform app.assert_weight(v_final, 'Poids final réel');
  if v_final > v_l.initial_kg then
    raise exception 'Le poids final réel (% kg) dépasse le poids initial (% kg) : vérifiez les pesées.', v_final, v_l.initial_kg
      using errcode = '22023';
  end if;
  if v_final_pct is not null then perform app.assert_moisture(v_final_pct, 'Humidité finale'); end if;
  if v_dest is not null and not app.can_access_depot(p_company, v_dest) then
    raise exception 'Dépôt de destination non autorisé.' using errcode = '42501';
  end if;
  select * into v_m from app.lot_initial_moisture(v_l.id);
  if v_m.value is not null and v_m.value >= v_l.target_moisture then
    v_theoretical := round(v_l.initial_kg * (100 - v_m.value) / (100 - v_l.target_moisture), 3);
  end if;
  update public.drying_lots
  set status = 'dried', final_kg = v_final, final_moisture = v_final_pct,
      finished_at = coalesce(nullif(p_payload ->> 'finished_at', '')::timestamptz, now()), finished_by = auth.uid(),
      destination_depot_id = v_dest, final_notes = nullif(btrim(p_payload ->> 'notes'), ''),
      initial_moisture = v_m.value, initial_moisture_source = v_m.source, theoretical_final_kg = v_theoretical
  where id = v_l.id;
  return 'Poids final enregistré : lot ' || v_l.number || ' séché.';
end;
$$;

-- Changement de statut contrôlé (même règle que @cacao/core LOT_TRANSITIONS).
create or replace function app.set_lot_status(p_company uuid, p_lot uuid, p_status public.lot_status, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_l public.drying_lots;
  v_ok boolean;
begin
  v_l := app.lock_lot(p_company, p_lot, case when p_status in ('available', 'closed') then 'drying.close' else 'drying.manage' end);
  -- Rouvrir un lot séché efface son poids final : réservé à qui peut l'enregistrer.
  if v_l.status = 'dried' and p_status = 'control' then
    perform app.assert_permission(auth.uid(), p_company, 'drying.close');
  end if;
  v_ok := case v_l.status
    when 'preparation' then p_status in ('waiting', 'drying', 'cancelled')
    when 'waiting'     then p_status in ('preparation', 'drying', 'cancelled')
    when 'drying'      then p_status in ('control')
    when 'control'     then p_status in ('drying')
    when 'dried'       then p_status in ('available', 'control')
    when 'available'   then p_status in ('closed')
    else false end;
  if not v_ok then
    raise exception 'Passage de « % » à « % » impossible pour le lot %.', v_l.status, p_status, v_l.number using errcode = '22023';
  end if;
  if p_status = 'cancelled' and char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Motif d''annulation obligatoire.' using errcode = '22023';
  end if;
  if p_status = 'drying' and v_l.initial_kg = 0 then
    raise exception 'Ajoutez au moins un achat avant la mise au séchage.' using errcode = '22023';
  end if;
  if p_status = 'control' and v_l.status = 'dried' then
    -- Réouverture : le poids final sera ressaisi (l'ancien reste dans l'historique d'audit).
    perform set_config('app.audit_reason', coalesce(nullif(btrim(p_reason), ''), 'Réouverture du contrôle'), true);
    update public.drying_lots set status = 'control', final_kg = null, final_moisture = null, finished_at = null, finished_by = null,
      theoretical_final_kg = null, status_reason = p_reason where id = v_l.id;
  else
    if nullif(btrim(p_reason), '') is not null then
      perform set_config('app.audit_reason', btrim(p_reason), true);
    end if;
    update public.drying_lots set status = p_status, status_reason = nullif(btrim(p_reason), '') where id = v_l.id;
  end if;
  if p_status = 'cancelled' then
    -- Les achats redeviennent disponibles.
    update public.lot_purchases set status = 'cancelled', cancel_reason = 'Lot annulé : ' || btrim(p_reason),
      cancelled_at = now(), cancelled_by = auth.uid()
    where lot_id = v_l.id and status = 'active';
    perform app.refresh_lot(v_l.id);
  end if;
  return 'Lot ' || v_l.number || ' : statut mis à jour.';
end;
$$;

create or replace function app.op_lot_status(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
begin
  return app.set_lot_status(p_company, (p_payload ->> 'lot_id')::uuid, (p_payload ->> 'status')::public.lot_status,
                            p_payload ->> 'reason');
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
    else raise exception 'Type d''opération inconnu : %', p_type using errcode = '22023';
  end case;
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Fonctions en ligne : annulations, achats disponibles, fiche, historique
-- ---------------------------------------------------------------------
create or replace function public.cancel_lot_allocation(p_allocation uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_a public.lot_purchases;
  v_l public.drying_lots;
begin
  select * into v_a from public.lot_purchases where id = p_allocation;
  if v_a.id is null or v_a.status <> 'active' then
    raise exception 'Affectation introuvable ou déjà retirée.' using errcode = 'P0002';
  end if;
  v_l := app.lock_lot(v_a.company_id, v_a.lot_id, 'drying.manage');
  if v_l.status not in ('preparation', 'waiting') then
    raise exception 'Le lot % est déjà au séchage : le cacao est mélangé, la ligne ne peut plus être retirée.', v_l.number
      using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Motif obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.lot_purchases set status = 'cancelled', cancel_reason = btrim(p_reason), cancelled_at = now(), cancelled_by = auth.uid()
  where id = p_allocation;
  perform app.refresh_lot(v_l.id);
end;
$$;

-- Annule une mesure, une opération, une perte ou un coût (erreur de saisie), avec motif.
create or replace function public.cancel_drying_entry(p_kind text, p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_table text := case p_kind when 'measure' then 'moisture_measures' when 'operation' then 'drying_operations'
                              when 'loss' then 'lot_losses' when 'cost' then 'lot_costs' end;
  v_company uuid;
  v_lot uuid;
  v_status public.entry_status;
  v_l public.drying_lots;
begin
  if v_table is null then
    raise exception 'Type inconnu.' using errcode = '22023';
  end if;
  execute format('select company_id, lot_id, status from public.%I where id = $1', v_table) into v_company, v_lot, v_status using p_id;
  if v_company is null or v_status <> 'active' then
    raise exception 'Enregistrement introuvable ou déjà annulé.' using errcode = 'P0002';
  end if;
  v_l := app.lock_lot(v_company, v_lot, case when p_kind = 'cost' then 'drying.costs' else 'drying.manage' end);
  perform app.assert_lot_open(v_l);
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Motif obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  execute format('update public.%I set status = ''cancelled'', cancel_reason = $2 where id = $1', v_table) using p_id, btrim(p_reason);
end;
$$;

create or replace function public.update_lot(
  p_lot uuid, p_depot uuid, p_zone uuid, p_responsible uuid, p_method public.drying_method, p_quality public.cocoa_quality,
  p_target numeric, p_notes text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
  v_l public.drying_lots;
begin
  select company_id into v_company from public.drying_lots where id = p_lot;
  v_l := app.lock_lot(v_company, p_lot, 'drying.manage');
  perform app.assert_lot_open(v_l);
  perform app.assert_moisture(p_target, 'Humidité cible');
  if p_depot is not null and not app.can_access_depot(v_company, p_depot) then
    raise exception 'Dépôt non autorisé.' using errcode = '42501';
  end if;
  if nullif(btrim(p_reason), '') is not null then
    perform set_config('app.audit_reason', btrim(p_reason), true);
  end if;
  update public.drying_lots set depot_id = p_depot, zone_id = p_zone, responsible_id = coalesce(p_responsible, responsible_id),
    method = p_method, quality = p_quality, target_moisture = p_target, notes = nullif(btrim(p_notes), '')
  where id = p_lot;
end;
$$;

/*
 * Achats validés encore disponibles pour la mise en lot (poids net − déjà réparti).
 * Accessible avec drying.manage même sans voir tous les achats (prix masqué sans drying.costs).
 */
create or replace function public.allocatable_purchases(p_company uuid, p_zone uuid default null, p_depot uuid default null)
returns table (id uuid, number text, purchased_at timestamptz, supplier_id uuid, supplier_name text, supplier_code text,
               zone_id uuid, depot_id uuid, net_kg text, allocated_kg text, available_kg text, humidity_pct text,
               quality public.cocoa_quality, unit_price text, currency public.currency_code)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_costs boolean := app.has_permission(p_company, 'drying.costs') or app.has_permission(p_company, 'purchases.read');
begin
  perform app.assert_permission(auth.uid(), p_company, 'drying.manage');
  return query
  select p.id, p.number, p.purchased_at, p.supplier_id, s.name, s.code, p.zone_id, p.depot_id, p.net_kg::text,
         coalesce(a.qty, 0)::text, (p.net_kg - coalesce(a.qty, 0))::text, p.humidity_pct::text, p.quality,
         case when v_costs then p.unit_price::text end, p.currency
  from public.purchases p
  join public.suppliers s on s.id = p.supplier_id
  left join (select purchase_id, sum(quantity_kg) qty from public.lot_purchases where status = 'active' group by purchase_id) a
    on a.purchase_id = p.id
  where p.company_id = p_company and p.status = 'validated' and p.net_kg > coalesce(a.qty, 0)
    and (p_zone is null or p.zone_id = p_zone) and (p_depot is null or p.depot_id = p_depot)
    and (p.depot_id is null or app.can_access_depot(p_company, p.depot_id))
  order by p.purchased_at desc
  limit 300;
end;
$$;

/*
 * Traçabilité d'un lot : achats d'origine, fournisseurs, quantités apportées, dates,
 * humidité notée à l'achat, prix (si autorisé). Lecture seule.
 */
create or replace function public.lot_traceability(p_lot uuid)
returns table (allocation_id uuid, purchase_id uuid, purchase_number text, purchased_at timestamptz, supplier_id uuid,
               supplier_name text, supplier_code text, quantity_kg text, purchase_net_kg text, humidity_pct text,
               unit_price text, currency public.currency_code, status public.entry_status, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_l public.drying_lots;
  v_costs boolean;
begin
  select * into v_l from public.drying_lots where id = p_lot;
  if v_l.id is null or not app.can_see_lot(v_l.company_id, v_l.depot_id) then
    raise exception 'Lot introuvable.' using errcode = 'P0002';
  end if;
  v_costs := app.has_permission(v_l.company_id, 'drying.costs') or app.has_permission(v_l.company_id, 'purchases.read');
  return query
  select lp.id, p.id, p.number, p.purchased_at, s.id, s.name, s.code, lp.quantity_kg::text, p.net_kg::text,
         p.humidity_pct::text, case when v_costs then p.unit_price::text end, p.currency, lp.status, lp.created_at
  from public.lot_purchases lp
  join public.purchases p on p.id = lp.purchase_id
  join public.suppliers s on s.id = p.supplier_id
  where lp.lot_id = p_lot
  order by lp.created_at;
end;
$$;

/*
 * Coût du lot par devise : part des achats (quantité affectée × prix unitaire, arrondie
 * au centime par ligne) + autres coûts du lot. Coût du kg sec = total / poids final réel.
 */
create or replace function public.lot_cost_summary(p_lot uuid)
returns table (currency public.currency_code, purchase_cost text, other_costs text, total text, per_dry_kg text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_l public.drying_lots;
begin
  select * into v_l from public.drying_lots where id = p_lot;
  if v_l.id is null or not app.can_see_lot(v_l.company_id, v_l.depot_id) then
    raise exception 'Lot introuvable.' using errcode = 'P0002';
  end if;
  perform app.assert_permission(auth.uid(), v_l.company_id, 'drying.costs');
  return query
  with pc as (
    select p.currency cur, sum(round(lp.quantity_kg * p.unit_price, 2)) amt
    from public.lot_purchases lp join public.purchases p on p.id = lp.purchase_id
    where lp.lot_id = p_lot and lp.status = 'active' group by p.currency
  ), oc as (
    select c.currency cur, sum(c.amount) amt from public.lot_costs c where c.lot_id = p_lot and c.status = 'active' group by c.currency
  )
  select coalesce(pc.cur, oc.cur), coalesce(pc.amt, 0)::numeric(18,2)::text, coalesce(oc.amt, 0)::numeric(18,2)::text,
         (coalesce(pc.amt, 0) + coalesce(oc.amt, 0))::numeric(18,2)::text,
         case when v_l.final_kg is not null then round((coalesce(pc.amt, 0) + coalesce(oc.amt, 0)) / v_l.final_kg, 4)::text end
  from pc full join oc on oc.cur = pc.cur
  order by 1;
end;
$$;

/*
 * Historique et apprentissage (Prompt 5 §14) : lots séchés de l'entreprise uniquement,
 * rendements réels et théoriques, regroupés par zone, méthode, mois, qualité et tranche d'humidité.
 */
create or replace function public.drying_history(p_company uuid, p_from date default null, p_to date default null,
                                                 p_zone uuid default null, p_method public.drying_method default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  if not (app.has_permission(p_company, 'drying.read') or app.has_permission(p_company, 'drying.manage')
          or app.has_permission(p_company, 'drying.close')) then
    raise exception 'Permission « drying.read » requise.' using errcode = '42501';
  end if;
  with l as (
    select d.*, z.name zone_name,
           round((d.initial_kg - d.final_kg) / d.initial_kg * 100, 2) loss_pct,
           case when d.theoretical_final_kg is not null
                then round((d.initial_kg - d.theoretical_final_kg) / d.initial_kg * 100, 2) end theo_loss_pct,
           case when d.initial_moisture is null then 'inconnue'
                when d.initial_moisture < 10 then 'moins de 10 %'
                when d.initial_moisture < 15 then '10 à 15 %'
                when d.initial_moisture < 25 then '15 à 25 %'
                else '25 % et plus' end moisture_band
    from public.drying_lots d left join public.zones z on z.id = d.zone_id
    where d.company_id = p_company and d.final_kg is not null and d.status in ('dried', 'available', 'closed')
      and app.can_see_lot(d.company_id, d.depot_id)
      and (p_from is null or d.finished_at::date >= p_from) and (p_to is null or d.finished_at::date <= p_to)
      and (p_zone is null or d.zone_id = p_zone) and (p_method is null or d.method = p_method)
  ), agg as (
    select g.dim, g.key, count(*) n, sum(l.initial_kg) initial_kg, sum(l.final_kg) final_kg,
           round(sum(l.initial_kg - l.final_kg) / sum(l.initial_kg) * 100, 2) loss_pct,
           round(avg(l.theo_loss_pct), 2) theo_loss_pct
    from l
    cross join lateral (values
      ('zone', coalesce(l.zone_name, 'Sans zone')), ('method', l.method::text), ('month', to_char(l.finished_at, 'YYYY-MM')),
      ('quality', coalesce(l.quality::text, 'non précisée')), ('moisture', l.moisture_band),
      ('final_moisture', case when l.final_moisture is null then 'inconnue' when l.final_moisture <= 8 then '8 % ou moins'
                              else 'plus de 8 %' end)
    ) as g(dim, key)
    group by g.dim, g.key
  )
  select jsonb_build_object(
    'lots', (select count(*) from l),
    'initial_kg', (select coalesce(sum(initial_kg), 0)::text from l),
    'final_kg', (select coalesce(sum(final_kg), 0)::text from l),
    'loss_pct', (select case when sum(initial_kg) > 0 then round(sum(initial_kg - final_kg) / sum(initial_kg) * 100, 2)::text end from l),
    'theoretical_loss_pct', (select round(avg(theo_loss_pct), 2)::text from l),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('dim', dim, 'key', key, 'lots', n, 'initial_kg', initial_kg::text,
        'final_kg', final_kg::text, 'loss_pct', loss_pct::text, 'theoretical_loss_pct', theo_loss_pct::text) order by dim, key) from agg),
      '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'number', number, 'finished_at', finished_at,
        'zone', zone_name, 'method', method, 'initial_kg', initial_kg::text, 'final_kg', final_kg::text, 'loss_pct', loss_pct::text,
        'theoretical_loss_pct', theo_loss_pct::text, 'initial_moisture', initial_moisture::text,
        'initial_moisture_source', initial_moisture_source) order by finished_at desc)
      from (select * from l order by finished_at desc limit 50) r), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Droits d'exécution
-- ---------------------------------------------------------------------
revoke all on function app.guard_allocated_purchase(), app.lock_lot(uuid, uuid, text), app.assert_lot_open(public.drying_lots),
  app.assert_weight(numeric, text), app.assert_moisture(numeric, text), app.refresh_lot(uuid),
  app.allocate_purchase(uuid, uuid, uuid, uuid, numeric), app.lot_initial_moisture(uuid),
  app.op_lot_create(uuid, jsonb), app.op_lot_allocate(uuid, jsonb), app.op_lot_measure(uuid, jsonb),
  app.op_lot_operation(uuid, jsonb), app.op_lot_loss(uuid, jsonb), app.op_lot_cost(uuid, jsonb), app.op_lot_finish(uuid, jsonb),
  app.set_lot_status(uuid, uuid, public.lot_status, text), app.op_lot_status(uuid, jsonb), app.apply_op(text, uuid, jsonb) from public;
revoke all on function app.can_see_lot(uuid, uuid) from public;
grant execute on function app.can_see_lot(uuid, uuid) to authenticated, service_role;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.cancel_lot_allocation(uuid, text)',
    'public.cancel_drying_entry(text, uuid, text)',
    'public.update_lot(uuid, uuid, uuid, uuid, public.drying_method, public.cocoa_quality, numeric, text, text)',
    'public.allocatable_purchases(uuid, uuid, uuid)',
    'public.lot_traceability(uuid)',
    'public.lot_cost_summary(uuid)',
    'public.drying_history(uuid, date, date, uuid, public.drying_method)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

-- Statut du lot modifiable en ligne (même règle que l'opération hors connexion).
create or replace function public.change_lot_status(p_lot uuid, p_status public.lot_status, p_reason text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.drying_lots where id = p_lot;
  if v_company is null then
    raise exception 'Lot introuvable.' using errcode = 'P0002';
  end if;
  return app.set_lot_status(v_company, p_lot, p_status, p_reason);
end;
$$;
revoke all on function public.change_lot_status(uuid, public.lot_status, text) from public, anon;
grant execute on function public.change_lot_status(uuid, public.lot_status, text) to authenticated;
