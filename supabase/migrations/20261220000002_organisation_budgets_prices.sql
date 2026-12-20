-- =====================================================================
-- CACAO PROFIT — Migration 7 (Prompt 3) : zones, dépôts, affectations,
-- budgets des acheteurs, prix autorisés, approbations, invitations.
-- Clés étrangères composites (company_id, …) : une ligne ne peut jamais
-- référencer une zone, un dépôt ou un membre d'une autre entreprise.
-- Aucune suppression : les affectations terminées restent en historique.
-- =====================================================================

alter table public.roles add constraint roles_company_id_id_key unique (company_id, id);

-- ---------------------------------------------------------------------
-- Zones d'approvisionnement (détaillées au Prompt 4) et dépôts
-- ---------------------------------------------------------------------
create table public.zones (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 2 and 120),
  territory   text check (territory is null or char_length(territory) <= 120),
  description text check (description is null or char_length(description) <= 500),
  status      public.record_status not null default 'active',
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (company_id, id)
);
create unique index zones_company_name_key on public.zones (company_id, lower(name));

create table public.depots (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 2 and 120),
  zone_id     uuid,
  location    text check (location is null or char_length(location) <= 200),
  description text check (description is null or char_length(description) <= 500),
  status      public.record_status not null default 'active',
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (company_id, id),
  foreign key (company_id, zone_id) references public.zones (company_id, id)
);
create unique index depots_company_name_key on public.depots (company_id, lower(name));

-- ---------------------------------------------------------------------
-- Affectations (historisées : status 'ended' au lieu de supprimer)
-- ---------------------------------------------------------------------
create table public.user_zones (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies (id) on delete cascade,
  user_id       uuid not null,
  zone_id       uuid not null,
  is_primary    boolean not null default false,
  supervisor_id uuid references auth.users (id) on delete set null,
  status        text not null default 'active' check (status in ('active', 'ended')),
  assigned_at   timestamptz not null default now(),
  assigned_by   uuid references auth.users (id) on delete set null,
  ended_at      timestamptz,
  ended_by      uuid references auth.users (id) on delete set null,
  end_reason    text,
  foreign key (company_id, user_id) references public.company_users (company_id, user_id),
  foreign key (company_id, zone_id) references public.zones (company_id, id),
  check ((status = 'ended') = (ended_at is not null))
);
create unique index user_zones_active_key on public.user_zones (user_id, zone_id) where status = 'active';
create unique index user_zones_primary_key on public.user_zones (company_id, user_id) where status = 'active' and is_primary;
create index user_zones_supervisor_idx on public.user_zones (supervisor_id) where status = 'active';

create table public.user_depots (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  user_id     uuid not null,
  depot_id    uuid not null,
  is_primary  boolean not null default false,
  -- NULL : les permissions de stock du rôle s'appliquent ; sinon elles sont limitées à cette liste.
  permissions text[],
  status      text not null default 'active' check (status in ('active', 'ended')),
  assigned_at timestamptz not null default now(),
  assigned_by uuid references auth.users (id) on delete set null,
  ended_at    timestamptz,
  ended_by    uuid references auth.users (id) on delete set null,
  end_reason  text,
  foreign key (company_id, user_id) references public.company_users (company_id, user_id),
  foreign key (company_id, depot_id) references public.depots (company_id, id),
  check ((status = 'ended') = (ended_at is not null))
);
create unique index user_depots_active_key on public.user_depots (user_id, depot_id) where status = 'active';
create unique index user_depots_primary_key on public.user_depots (company_id, user_id) where status = 'active' and is_primary;

-- ---------------------------------------------------------------------
-- Budgets des acheteurs.
-- IMPORTANT : une somme confiée à un acheteur est une ALLOCATION DE FONDS,
-- pas une dépense de l'entreprise. used_amount sera mis à jour par le
-- module d'achats (Prompt 4), jamais par l'application directement.
-- ---------------------------------------------------------------------
create type public.budget_status as enum ('active', 'closed', 'cancelled');

create table public.buyer_budgets (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null references public.companies (id) on delete cascade,
  buyer_id            uuid not null,
  amount              numeric(18,2) not null check (amount > 0),
  currency            public.currency_code not null,
  used_amount         numeric(18,2) not null default 0 check (used_amount >= 0),
  remaining_amount    numeric(18,2) generated always as (amount - used_amount) stored,
  alert_threshold_pct numeric(5,2) not null default 20 check (alert_threshold_pct between 0 and 100),
  allocated_on        date not null default current_date,
  allocated_by        uuid not null references auth.users (id),
  reason              text not null check (char_length(btrim(reason)) between 3 and 300),
  status              public.budget_status not null default 'active',
  closed_at           timestamptz,
  closed_by           uuid references auth.users (id) on delete set null,
  close_reason        text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  foreign key (company_id, buyer_id) references public.company_users (company_id, user_id),
  check ((status = 'active') = (closed_at is null))
);
create index buyer_budgets_buyer_idx on public.buyer_budgets (company_id, buyer_id, status);

-- ---------------------------------------------------------------------
-- Prix indicatif / prix maximal autorisé (par kg).
-- Ciblage : toute l'entreprise, une zone, un utilisateur OU un rôle (groupe).
-- Jamais modifié : une correction = annulation + nouvelle règle.
-- ---------------------------------------------------------------------
create table public.price_rules (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies (id) on delete cascade,
  zone_id          uuid,
  user_id          uuid,
  role_id          uuid,
  currency         public.currency_code not null,
  indicative_price numeric(18,2) not null check (indicative_price > 0),
  max_price        numeric(18,2) not null,
  valid_from       date not null default current_date,
  valid_to         date,
  note             text check (note is null or char_length(note) <= 300),
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  cancelled_at     timestamptz,
  cancelled_by     uuid references auth.users (id) on delete set null,
  cancel_reason    text,
  foreign key (company_id, zone_id) references public.zones (company_id, id),
  foreign key (company_id, user_id) references public.company_users (company_id, user_id),
  foreign key (company_id, role_id) references public.roles (company_id, id),
  check (max_price >= indicative_price),
  check (valid_to is null or valid_to >= valid_from),
  check (user_id is null or role_id is null),
  check ((cancelled_at is null) = (cancel_reason is null))
);
create index price_rules_lookup_idx on public.price_rules (company_id, currency, valid_from desc)
  where cancelled_at is null;

create type public.approval_status as enum ('pending', 'approved', 'rejected', 'cancelled');

create table public.price_approvals (
  id                uuid primary key, -- généré par le téléphone (demande possible hors ligne)
  company_id        uuid not null references public.companies (id) on delete cascade,
  requested_by      uuid not null,
  zone_id           uuid,
  rule_id           uuid references public.price_rules (id),
  currency          public.currency_code not null,
  requested_price   numeric(18,2) not null check (requested_price > 0),
  max_price         numeric(18,2) not null,
  quantity_kg       numeric(14,3) check (quantity_kg is null or quantity_kg > 0),
  justification     text not null check (char_length(btrim(justification)) between 3 and 500),
  context           jsonb not null default '{}'::jsonb, -- référence de l'achat (Prompt 4)
  status            public.approval_status not null default 'pending',
  decided_by        uuid references auth.users (id) on delete set null,
  decided_at        timestamptz,
  decision_reason   text,
  client_created_at timestamptz,
  created_at        timestamptz not null default now(),
  foreign key (company_id, requested_by) references public.company_users (company_id, user_id),
  foreign key (company_id, zone_id) references public.zones (company_id, id),
  check ((status in ('approved', 'rejected')) = (decided_at is not null))
);
create index price_approvals_company_idx on public.price_approvals (company_id, status, created_at desc);

-- ---------------------------------------------------------------------
-- Invitations (rejoindre une entreprise avec un compte existant ou futur)
-- login_email : adresse e-mail, ou identifiant technique dérivé du téléphone.
-- ---------------------------------------------------------------------
create table public.company_invitations (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  login_email  text not null check (login_email = lower(login_email) and login_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role_id      uuid not null,
  job_title    text check (job_title is null or char_length(job_title) <= 80),
  invited_by   uuid references auth.users (id) on delete set null,
  status       text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  expires_at   timestamptz not null default now() + interval '14 days',
  responded_at timestamptz,
  created_at   timestamptz not null default now(),
  foreign key (company_id, role_id) references public.roles (company_id, id)
);
create unique index company_invitations_pending_key on public.company_invitations (company_id, login_email)
  where status = 'pending';
create index company_invitations_email_idx on public.company_invitations (login_email) where status = 'pending';

-- ---------------------------------------------------------------------
-- Déclencheurs : dates, verrou d'entreprise, audit
-- ---------------------------------------------------------------------
create trigger zones_updated_at before update on public.zones for each row execute function app.set_updated_at();
create trigger depots_updated_at before update on public.depots for each row execute function app.set_updated_at();
create trigger buyer_budgets_updated_at before update on public.buyer_budgets for each row execute function app.set_updated_at();

create trigger zones_company_lock before update on public.zones for each row execute function app.prevent_company_change();
create trigger depots_company_lock before update on public.depots for each row execute function app.prevent_company_change();

create trigger audit_zones after insert or update or delete on public.zones for each row execute function app.audit_row();
create trigger audit_depots after insert or update or delete on public.depots for each row execute function app.audit_row();
create trigger audit_user_zones after insert or update or delete on public.user_zones for each row execute function app.audit_row();
create trigger audit_user_depots after insert or update or delete on public.user_depots for each row execute function app.audit_row();
create trigger audit_buyer_budgets after insert or update or delete on public.buyer_budgets for each row execute function app.audit_row();
create trigger audit_price_rules after insert or update or delete on public.price_rules for each row execute function app.audit_row();
create trigger audit_price_approvals after insert or update or delete on public.price_approvals for each row execute function app.audit_row();
create trigger audit_company_invitations after insert or update or delete on public.company_invitations for each row execute function app.audit_row();

-- ---------------------------------------------------------------------
-- Fonctions d'accès (portée des affectations)
-- ---------------------------------------------------------------------
-- L'utilisateur connecté supervise-t-il ce membre ? (via une affectation de zone active)
create or replace function app.supervises(p_company uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.is_member(p_company) and exists (
    select 1 from public.user_zones
    where company_id = p_company and user_id = p_user and supervisor_id = auth.uid() and status = 'active'
  );
$$;

create or replace function app.can_access_zone(p_company uuid, p_zone uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission(p_company, 'zones.manage')
      or app.has_permission(p_company, 'purchases.read')
      or (app.is_member(p_company) and exists (
            select 1 from public.user_zones
            where company_id = p_company and zone_id = p_zone and status = 'active'
              and (user_id = auth.uid() or supervisor_id = auth.uid())));
$$;

-- Un magasinier n'accède PAS automatiquement à tous les dépôts.
create or replace function app.can_access_depot(p_company uuid, p_depot uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission(p_company, 'depots.manage')
      or app.has_permission(p_company, 'reports.operational')
      or (app.is_member(p_company) and exists (
            select 1 from public.user_depots
            where company_id = p_company and depot_id = p_depot and user_id = auth.uid() and status = 'active'));
$$;

-- Permission de stock dans un dépôt précis (utilisée par le module stocks).
create or replace function app.has_depot_permission(p_depot uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.depots d
    where d.id = p_depot
      and app.has_permission(d.company_id, p_permission)
      and (app.has_permission(d.company_id, 'depots.manage')
           or exists (select 1 from public.user_depots ud
                      where ud.depot_id = d.id and ud.user_id = auth.uid() and ud.status = 'active'
                        and (ud.permissions is null or p_permission = any (ud.permissions))))
  );
$$;

create or replace function app.my_login_email()
returns text language sql stable security definer set search_path = '' as $$
  select lower(email) from auth.users where id = auth.uid();
$$;

revoke all on function app.supervises(uuid, uuid), app.can_access_zone(uuid, uuid), app.can_access_depot(uuid, uuid),
  app.has_depot_permission(uuid, text), app.my_login_email() from public;
grant execute on function app.supervises(uuid, uuid), app.can_access_zone(uuid, uuid), app.can_access_depot(uuid, uuid),
  app.has_depot_permission(uuid, text), app.my_login_email() to authenticated, service_role;

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.zones               enable row level security;
alter table public.depots              enable row level security;
alter table public.user_zones          enable row level security;
alter table public.user_depots         enable row level security;
alter table public.buyer_budgets       enable row level security;
alter table public.price_rules         enable row level security;
alter table public.price_approvals     enable row level security;
alter table public.company_invitations enable row level security;

create policy zones_select on public.zones for select to authenticated
  using (app.can_access_zone(company_id, id));
create policy zones_insert on public.zones for insert to authenticated
  with check (app.has_permission(company_id, 'zones.manage') and created_by = auth.uid());
create policy zones_update on public.zones for update to authenticated
  using (app.has_permission(company_id, 'zones.manage'))
  with check (app.has_permission(company_id, 'zones.manage'));

create policy depots_select on public.depots for select to authenticated
  using (app.can_access_depot(company_id, id));
create policy depots_insert on public.depots for insert to authenticated
  with check (app.has_permission(company_id, 'depots.manage') and created_by = auth.uid());
create policy depots_update on public.depots for update to authenticated
  using (app.has_permission(company_id, 'depots.manage'))
  with check (app.has_permission(company_id, 'depots.manage'));

-- Affectations : lecture seule depuis l'application (écriture par fonctions serveur).
create policy user_zones_select on public.user_zones for select to authenticated
  using (user_id = auth.uid() or supervisor_id = auth.uid()
         or app.has_permission(company_id, 'users.read') or app.has_permission(company_id, 'zones.manage'));
create policy user_depots_select on public.user_depots for select to authenticated
  using (user_id = auth.uid()
         or app.has_permission(company_id, 'users.read') or app.has_permission(company_id, 'depots.manage'));

-- Budgets : l'acheteur voit les siens, le superviseur ceux de ses acheteurs.
create policy buyer_budgets_select on public.buyer_budgets for select to authenticated
  using ((buyer_id = auth.uid() and app.is_member(company_id))
         or app.has_permission(company_id, 'budgets.read')
         or app.supervises(company_id, buyer_id));

-- Prix : les gestionnaires voient tout ; chaque membre voit les règles qui le concernent.
create policy price_rules_select on public.price_rules for select to authenticated
  using (app.has_permission(company_id, 'prices.manage')
         or app.has_permission(company_id, 'purchases.read')
         or (app.is_member(company_id)
             and (user_id is null or user_id = auth.uid())
             and (role_id is null or exists (select 1 from public.company_users cu
                                             where cu.company_id = price_rules.company_id
                                               and cu.user_id = auth.uid() and cu.role_id = price_rules.role_id))));

create policy price_approvals_select on public.price_approvals for select to authenticated
  using ((requested_by = auth.uid() and app.is_member(company_id))
         or app.has_permission(company_id, 'prices.approve')
         or app.has_permission(company_id, 'purchases.read')
         or app.supervises(company_id, requested_by));

create policy company_invitations_select on public.company_invitations for select to authenticated
  using (app.has_permission(company_id, 'users.read')
         or (status = 'pending' and login_email = app.my_login_email()));

-- ---------------------------------------------------------------------
-- Droits (aucun pour anon ; écritures sensibles uniquement par fonctions serveur)
-- ---------------------------------------------------------------------
grant select on public.zones, public.depots, public.user_zones, public.user_depots, public.buyer_budgets,
  public.price_rules, public.price_approvals, public.company_invitations to authenticated;
grant insert (id, company_id, name, territory, description, created_by) on public.zones to authenticated;
grant update (name, territory, description, status) on public.zones to authenticated;
grant insert (id, company_id, name, zone_id, location, description, created_by) on public.depots to authenticated;
grant update (name, zone_id, location, description, status) on public.depots to authenticated;
grant all on public.zones, public.depots, public.user_zones, public.user_depots, public.buyer_budgets,
  public.price_rules, public.price_approvals, public.company_invitations to service_role;
