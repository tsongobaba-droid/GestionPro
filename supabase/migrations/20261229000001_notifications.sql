-- =====================================================================
-- CACAO PROFIT — Migration 20 (Prompt 12) : notifications, alertes automatiques,
-- rappels et commentaires liés aux opérations.
--
-- Principes :
--  * une notification par destinataire, créée par le SERVEUR à partir des opérations réelles
--    (déclencheurs) ou d'un contrôle périodique (échéances, retards, soldes) ;
--  * destinataires calculés selon les permissions, les dépôts et les zones affectés : personne ne
--    reçoit une information que son rôle ne lui permet pas de voir ;
--  * aucun doublon : une même situation ouverte est regroupée (compteur), les rappels sont espacés
--    (24 h, 48 h, 96 h… plafonné à 7 jours), l'escalade vers la direction n'a lieu qu'une fois ;
--  * une notification critique de sécurité est toujours conservée, même si l'utilisateur a désactivé
--    la catégorie ;
--  * lire ≠ résoudre : les statuts sont distincts ; une situation qui disparaît est résolue automatiquement ;
--  * canaux externes (SMS, e-mail, WhatsApp) : architecture prête, AUCUN prestataire supposé ; un
--    envoi n'est « confirmé » que sur confirmation du prestataire ; les clés restent côté serveur.
-- Les seuils réutilisent les réglages existants (stocks, finance, personnel, analyses, budgets, caisses).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Permissions
-- ---------------------------------------------------------------------
insert into public.permissions (code, module, description, read_only, sort) values
  ('notifications.settings',   'securite', 'Régler les notifications de l’entreprise (seuils, canaux, prestataires)', false, 120),
  ('notifications.deliveries', 'securite', 'Consulter l’historique des envois de toute l’entreprise', true, 121)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_code)
select r.id, x.code
from public.roles r
join (values ('administrateur', 'notifications.settings'), ('administrateur', 'notifications.deliveries')) as x(role_code, code) on x.role_code = r.code
where r.is_system
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 2. Réglages de l'entreprise et préférences de chaque utilisateur
-- ---------------------------------------------------------------------
create table public.notification_settings (
  company_id          uuid primary key references public.companies (id) on delete cascade,
  drying_max_days     int not null default 21 check (drying_max_days between 1 and 365),
  missing_result_days int not null default 3 check (missing_result_days between 0 and 90),
  reminder_hours      int not null default 24 check (reminder_hours between 1 and 168),
  escalate_hours      int not null default 72 check (escalate_hours between 1 and 720),
  disabled_categories text[] not null default '{}',
  external_channels   text[] not null default '{}' check (external_channels <@ array['sms', 'email', 'whatsapp']),
  -- Nom du prestataire seulement : les clés d'API restent dans les secrets du serveur, jamais en base.
  sms_provider        text check (sms_provider is null or char_length(sms_provider) <= 60),
  email_provider      text check (email_provider is null or char_length(email_provider) <= 60),
  whatsapp_provider   text check (whatsapp_provider is null or char_length(whatsapp_provider) <= 60),
  updated_by          uuid references auth.users (id) on delete set null,
  updated_at          timestamptz not null default now(),
  check (disabled_categories <@ array['purchases', 'drying', 'stock', 'finance', 'buyers', 'admin', 'comments'])
);

create table public.notification_preferences (
  company_id          uuid not null references public.companies (id) on delete cascade,
  user_id             uuid not null references auth.users (id) on delete cascade,
  disabled_categories text[] not null default '{}'
    check (disabled_categories <@ array['purchases', 'drying', 'stock', 'finance', 'buyers', 'security', 'admin', 'comments']),
  channels            jsonb not null default '{"in_app": true, "push": true, "sms": false, "email": false, "whatsapp": false}'::jsonb,
  quiet_start         time,
  quiet_end           time,
  push_min_priority   text not null default 'attention' check (push_min_priority in ('info', 'attention', 'important', 'critical')),
  language            text not null default 'fr' check (language in ('fr', 'en')),
  external_consent_at timestamptz,
  phone               text check (phone is null or phone ~ '^[+]?[0-9 ]{6,20}$'),
  email               text check (email is null or email ~* '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
  updated_at          timestamptz not null default now(),
  primary key (company_id, user_id),
  check ((quiet_start is null) = (quiet_end is null))
);

-- ---------------------------------------------------------------------
-- 3. Notifications, envois, jetons de téléphone, commentaires
-- ---------------------------------------------------------------------
create table public.notifications (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  code            text not null,
  category        text not null check (category in ('purchases', 'drying', 'stock', 'finance', 'buyers', 'security', 'admin', 'comments')),
  priority        text not null check (priority in ('info', 'attention', 'important', 'critical')),
  title           text not null check (char_length(title) between 1 and 160),
  body            text not null check (char_length(body) between 1 and 1000),
  ref_type        text,
  ref_id          uuid,
  dedup_key       text not null,
  data            jsonb not null default '{}'::jsonb,
  status          text not null default 'unread' check (status in ('unread', 'read', 'acknowledged', 'resolved', 'archived')),
  group_count     int not null default 1 check (group_count >= 1),
  reminder_count  int not null default 0 check (reminder_count >= 0),
  last_sent_at    timestamptz not null default now(),
  read_at         timestamptz,
  acknowledged_at timestamptz,
  resolved_at     timestamptz,
  resolved_by     uuid references auth.users (id) on delete set null,
  auto_resolved   boolean not null default false,
  archived_at     timestamptz,
  snoozed_until   timestamptz,
  escalated       boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
-- Une seule notification OUVERTE par situation et par destinataire (anti-doublon garanti par la base).
create unique index notifications_open_dedup on public.notifications (company_id, user_id, dedup_key)
  where status in ('unread', 'read', 'acknowledged');
create index notifications_user_idx on public.notifications (user_id, company_id, created_at desc);
create index notifications_open_idx on public.notifications (company_id, code) where status in ('unread', 'read', 'acknowledged');

create table public.notification_deliveries (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies (id) on delete cascade,
  notification_id uuid not null references public.notifications (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  channel         text not null check (channel in ('push', 'sms', 'email', 'whatsapp')),
  status          text not null default 'pending' check (status in ('pending', 'sent', 'confirmed', 'failed', 'retry_scheduled', 'skipped')),
  attempts        int not null default 0 check (attempts >= 0),
  provider        text,
  provider_ref    text,
  error           text,
  next_attempt_at timestamptz,
  sent_at         timestamptz,
  confirmed_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index notification_deliveries_queue on public.notification_deliveries (status, next_attempt_at) where status in ('pending', 'retry_scheduled');
create index notification_deliveries_company on public.notification_deliveries (company_id, created_at desc);

create table public.push_tokens (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  device_id    text,
  token        text not null check (char_length(token) between 10 and 400),
  platform     text check (platform in ('android', 'ios', 'web')),
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at   timestamptz,
  unique (company_id, user_id, token)
);

create table public.operation_comments (
  id                uuid primary key,
  company_id        uuid not null references public.companies (id) on delete cascade,
  ref_type          text not null check (ref_type in ('purchase', 'lot', 'transfer', 'expense', 'sale', 'advance', 'closing')),
  ref_id            uuid not null,
  author_id         uuid not null references auth.users (id),
  kind              text not null default 'comment' check (kind in ('comment', 'observation', 'justification_request', 'validation_request', 'weight_gap')),
  body              text not null check (char_length(btrim(body)) between 1 and 1000),
  mentions          uuid[] not null default '{}',
  client_created_at timestamptz,
  created_at        timestamptz not null default now()
);
create index operation_comments_ref on public.operation_comments (company_id, ref_type, ref_id, created_at);

create table public.notification_scan_runs (
  company_id  uuid primary key references public.companies (id) on delete cascade,
  last_run_at timestamptz not null default now(),
  created     int not null default 0,
  resolved    int not null default 0
);

alter table public.notification_settings enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_deliveries enable row level security;
alter table public.push_tokens enable row level security;
alter table public.operation_comments enable row level security;
alter table public.notification_scan_runs enable row level security;

create policy notification_settings_read on public.notification_settings for select to authenticated using (app.is_member(company_id));
create policy notification_preferences_read on public.notification_preferences for select to authenticated
  using (user_id = auth.uid() and app.is_member(company_id));
-- Chacun ne voit QUE ses propres notifications, dans une entreprise dont il est membre actif.
create policy notifications_read on public.notifications for select to authenticated using (user_id = auth.uid() and app.is_member(company_id));
create policy notification_deliveries_read on public.notification_deliveries for select to authenticated
  using (app.is_member(company_id) and (user_id = auth.uid() or app.has_permission(company_id, 'notifications.deliveries')));
create policy push_tokens_read on public.push_tokens for select to authenticated using (user_id = auth.uid() and app.is_member(company_id));
create policy notification_scan_runs_read on public.notification_scan_runs for select to authenticated using (app.is_member(company_id));
-- Commentaires : visibles par qui peut voir l'opération (fonction app.can_see_ref, plus bas).

grant select on public.notification_settings, public.notification_preferences, public.notifications, public.notification_deliveries,
  public.push_tokens, public.operation_comments, public.notification_scan_runs to authenticated;
grant all on public.notification_settings, public.notification_preferences, public.notifications, public.notification_deliveries,
  public.push_tokens, public.operation_comments, public.notification_scan_runs to service_role;

create trigger notification_settings_audit after insert or update on public.notification_settings for each row execute function app.audit_row();
create trigger operation_comments_audit after insert on public.operation_comments for each row execute function app.audit_row();
create trigger notifications_company_lock before update on public.notifications for each row execute function app.prevent_company_change();
create trigger notifications_updated_at before update on public.notifications for each row execute function app.set_updated_at();
create trigger notification_deliveries_updated_at before update on public.notification_deliveries for each row execute function app.set_updated_at();

-- ---------------------------------------------------------------------
-- 4. Aides : réglages, destinataires, heure locale
-- ---------------------------------------------------------------------
create or replace function app.notif_settings(p_company uuid)
returns public.notification_settings language plpgsql stable security definer set search_path = '' as $$
declare
  s public.notification_settings;
begin
  select * into s from public.notification_settings where company_id = p_company;
  if s.company_id is null then
    s.company_id := p_company; s.drying_max_days := 21; s.missing_result_days := 3; s.reminder_hours := 24; s.escalate_hours := 72;
    s.disabled_categories := '{}'; s.external_channels := '{}';
  end if;
  return s;
end;
$$;

-- Heure locale de l'Est de la RDC (Kivu, Ituri : UTC+2) pour les heures de tranquillité.
create or replace function app.notif_local_time(p_at timestamptz default now())
returns time language sql stable set search_path = '' as $$
  select (p_at at time zone 'Africa/Lubumbashi')::time;
$$;

create or replace function app.notif_priority_rank(p text)
returns int language sql immutable set search_path = '' as $$
  select case p when 'info' then 0 when 'attention' then 1 when 'important' then 2 when 'critical' then 3 else 0 end;
$$;

-- Membres actifs ayant au moins une des permissions, limités au dépôt / à la zone quand ils y sont affectés.
-- Dépôt : comme app.can_access_depot (gestion des dépôts, rapports opérationnels ou affectation au dépôt).
-- Zone : gestion des zones, rapports opérationnels, affectation à la zone ou supervision de la zone.
create or replace function app.notif_recipients(p_company uuid, p_perms text[], p_depot uuid default null, p_zone uuid default null)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct cu.user_id), '{}')
  from public.company_users cu
  cross join lateral (select app.member_permissions(cu.user_id, p_company) perms) mp
  where cu.company_id = p_company and cu.status = 'active'
    and mp.perms && p_perms
    and (p_depot is null or mp.perms && array['depots.manage', 'reports.operational']
         or exists (select 1 from public.user_depots d where d.company_id = p_company and d.user_id = cu.user_id and d.depot_id = p_depot and d.status = 'active'))
    and (p_zone is null or mp.perms && array['zones.manage', 'reports.operational', 'depots.manage']
         or exists (select 1 from public.user_zones z where z.company_id = p_company and z.zone_id = p_zone and z.status = 'active'
                      and (z.user_id = cu.user_id or z.supervisor_id = cu.user_id)));
$$;

create or replace function app.notif_member_name(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(btrim(full_name), ''), 'Utilisateur') from public.profiles where id = p_user;
$$;

-- ---------------------------------------------------------------------
-- 5. Envois (téléphone et canaux externes) selon les préférences
-- ---------------------------------------------------------------------
create or replace function app.notif_deliver(p_n public.notifications)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p public.notification_preferences;
  s public.notification_settings := app.notif_settings(p_n.company_id);
  v_mand boolean := p_n.category = 'security' and p_n.priority = 'critical';
  v_quiet boolean;
  v_next timestamptz;
  ch text;
begin
  select * into p from public.notification_preferences where company_id = p_n.company_id and user_id = p_n.user_id;
  if p.user_id is null then
    p.channels := '{"in_app": true, "push": true, "sms": false, "email": false, "whatsapp": false}'::jsonb; p.push_min_priority := 'attention';
  end if;
  v_quiet := p.quiet_start is not null and p_n.priority <> 'critical' and case
    when p.quiet_start < p.quiet_end then app.notif_local_time() >= p.quiet_start and app.notif_local_time() < p.quiet_end
    when p.quiet_start > p.quiet_end then app.notif_local_time() >= p.quiet_start or app.notif_local_time() < p.quiet_end
    else false end;
  if v_quiet then
    v_next := ((now() at time zone 'Africa/Lubumbashi')::date + p.quiet_end) at time zone 'Africa/Lubumbashi';
    if v_next <= now() then v_next := v_next + interval '1 day'; end if;
  end if;

  -- Téléphone : uniquement s'il existe un jeton actif (application installée, autorisation accordée).
  if exists (select 1 from public.push_tokens where company_id = p_n.company_id and user_id = p_n.user_id and revoked_at is null)
     and (v_mand or (coalesce((p.channels ->> 'push')::boolean, true) and app.notif_priority_rank(p_n.priority) >= app.notif_priority_rank(p.push_min_priority))) then
    insert into public.notification_deliveries (company_id, notification_id, user_id, channel, status, provider, next_attempt_at)
    values (p_n.company_id, p_n.id, p_n.user_id, 'push', case when v_quiet then 'retry_scheduled' else 'pending' end, 'expo',
            case when v_quiet then v_next else now() end);
  end if;

  -- Canaux externes : activés par l'entreprise ET par l'utilisateur, avec consentement, pour les alertes importantes.
  if p.external_consent_at is not null and app.notif_priority_rank(p_n.priority) >= 2 then
    foreach ch in array s.external_channels loop
      continue when not coalesce((p.channels ->> ch)::boolean, false);
      continue when (ch in ('sms', 'whatsapp') and p.phone is null) or (ch = 'email' and p.email is null);
      insert into public.notification_deliveries (company_id, notification_id, user_id, channel, status, provider, next_attempt_at)
      values (p_n.company_id, p_n.id, p_n.user_id, ch, case when v_quiet then 'retry_scheduled' else 'pending' end,
              case ch when 'sms' then s.sms_provider when 'email' then s.email_provider else s.whatsapp_provider end,
              case when v_quiet then v_next else now() end);
    end loop;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Création d'une notification : préférences, doublons, regroupement, rappels espacés
-- ---------------------------------------------------------------------
create or replace function app.notify(p_company uuid, p_code text, p_category text, p_priority text, p_title text, p_body text,
                                      p_ref_type text, p_ref_id uuid, p_users uuid[], p_dedup text, p_data jsonb default '{}'::jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare
  s public.notification_settings := app.notif_settings(p_company);
  v_mand boolean := p_category = 'security' and p_priority = 'critical';
  u uuid;
  pref text[];
  o public.notifications;
  n public.notifications;
  v_count int := 0;
begin
  if p_users is null then return 0; end if;
  foreach u in array (select coalesce(array_agg(distinct x), '{}') from unnest(p_users) x where x is not null) loop
    continue when not exists (select 1 from public.company_users where company_id = p_company and user_id = u and status = 'active');
    if not v_mand then
      continue when p_category = any (s.disabled_categories);
      select disabled_categories into pref from public.notification_preferences where company_id = p_company and user_id = u;
      continue when p_category = any (coalesce(pref, '{}'));
    end if;
    select * into o from public.notifications
    where company_id = p_company and user_id = u and dedup_key = p_dedup and status in ('unread', 'read', 'acknowledged') for update;
    if o.id is not null then
      if now() - o.last_sent_at >= make_interval(hours => least(s.reminder_hours * power(2, o.reminder_count)::int, 168)) then
        -- Rappel espacé : la situation persiste, on la signale de nouveau (une seule ligne, compteur de rappels).
        update public.notifications set reminder_count = reminder_count + 1, group_count = group_count + 1, last_sent_at = now(),
          status = 'unread', read_at = null, title = left(p_title, 160), body = left(p_body, 1000), data = p_data, snoozed_until = null
        where id = o.id returning * into n;
        perform app.notif_deliver(n);
        v_count := v_count + 1;
      else
        -- Même situation déjà signalée récemment : simple regroupement, pas de nouvelle alerte.
        update public.notifications set group_count = group_count + 1, body = left(p_body, 1000), data = p_data where id = o.id;
      end if;
    else
      -- Traitée à la main récemment : on attend le délai de rappel avant de la signaler de nouveau.
      continue when exists (select 1 from public.notifications where company_id = p_company and user_id = u and dedup_key = p_dedup
                              and status = 'resolved' and not auto_resolved and resolved_at > now() - make_interval(hours => s.reminder_hours));
      insert into public.notifications (company_id, user_id, code, category, priority, title, body, ref_type, ref_id, dedup_key, data)
      values (p_company, u, p_code, p_category, p_priority, left(p_title, 160), left(p_body, 1000), p_ref_type, p_ref_id, p_dedup, p_data)
      returning * into n;
      perform app.notif_deliver(n);
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

-- Résout les notifications ouvertes d'une situation qui a disparu (lecture ≠ résolution).
create or replace function app.notif_resolve(p_company uuid, p_dedup text)
returns int language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  update public.notifications set status = 'resolved', resolved_at = now(), auto_resolved = true
  where company_id = p_company and dedup_key = p_dedup and status in ('unread', 'read', 'acknowledged');
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Mise en forme des montants et poids dans les messages.
create or replace function app.notif_fmt(p_amount numeric, p_currency text default null)
returns text language sql immutable set search_path = '' as $$
  select replace(to_char(p_amount, 'FM999999999990D00'), '.', ',') || case when p_currency is null then '' when p_currency = 'CDF' then ' FC' else ' ' || p_currency end;
$$;
create or replace function app.notif_kg(p_kg numeric)
returns text language sql immutable set search_path = '' as $$
  select rtrim(rtrim(replace(to_char(p_kg, 'FM999999990D000'), '.', ','), '0'), ',') || ' kg';
$$;

-- ---------------------------------------------------------------------
-- 7. Déclencheurs sur les opérations réelles
-- Chaque déclencheur est protégé : une erreur de notification n'empêche JAMAIS l'opération.
-- ---------------------------------------------------------------------

-- A. Achats
create or replace function app.notif_purchases_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_sup text; v_actor uuid := coalesce(auth.uid(), new.created_by); v_offline text := ''; v_users uuid[];
begin
  begin
    select name into v_sup from public.suppliers where id = new.supplier_id;
    if tg_op = 'INSERT' then
      if new.client_created_at is not null and new.client_created_at < now() - interval '10 minutes' then
        v_offline := ' Enregistré hors ligne le ' || to_char(new.client_created_at at time zone 'Africa/Lubumbashi', 'DD/MM à HH24:MI') || ', puis synchronisé.';
      end if;
      v_users := array(select x from unnest(app.notif_recipients(new.company_id, array['purchases.read'], null, new.zone_id)) x where x <> v_actor);
      perform app.notify(new.company_id, 'purchase.created', 'purchases', 'info', 'Nouvel achat ' || new.number,
        app.notif_kg(new.net_kg) || ' chez ' || coalesce(v_sup, 'un fournisseur') || ' à ' || app.notif_fmt(new.unit_price, new.currency::text) || '/kg, par '
        || app.notif_member_name(new.buyer_id) || '.' || v_offline,
        'purchase', new.id, v_users, 'purchase.created:' || new.id, jsonb_build_object('offline', v_offline <> ''));
      if new.status = 'pending_approval' or new.price_level = 'above_max' then
        perform app.notify(new.company_id, 'purchase.approval', 'purchases', 'important',
          case when new.status = 'pending_approval' then 'Achat à valider : ' else 'Prix au-dessus du maximum : ' end || new.number,
          app.notif_fmt(new.unit_price, new.currency::text) || '/kg pour ' || app.notif_kg(new.net_kg) || ' (' || coalesce(v_sup, '') || '), acheteur '
          || app.notif_member_name(new.buyer_id) || '. Vérifiez le prix et la justification.',
          'purchase', new.id, app.notif_recipients(new.company_id, array['prices.approve']), 'purchase.approval:' || new.id);
      end if;
    else
      if old.status = 'pending_approval' and new.status <> 'pending_approval' then
        perform app.notif_resolve(new.company_id, 'purchase.approval:' || new.id);
      end if;
      if old.status = 'validated' and new.status = 'cancelled' then
        perform app.notify(new.company_id, 'purchase.cancelled', 'security', 'important', 'Achat annulé : ' || new.number,
          app.notif_kg(new.net_kg) || ' chez ' || coalesce(v_sup, '') || ' annulé par ' || app.notif_member_name(v_actor)
          || coalesce(' — motif : ' || new.cancel_reason, '') || '.',
          'purchase', new.id, app.notif_recipients(new.company_id, array['audit.read']) || new.buyer_id, 'purchase.cancelled:' || new.id);
      end if;
      if new.paid_amount > old.paid_amount and new.balance > 0 then
        perform app.notify(new.company_id, 'purchase.partial_payment', 'purchases', 'info', 'Paiement partiel : ' || new.number,
          coalesce(v_sup, 'Fournisseur') || ' : ' || app.notif_fmt(new.paid_amount, new.currency::text) || ' payés, reste ' || app.notif_fmt(new.balance, new.currency::text) || '.',
          'purchase', new.id, array(select x from unnest(app.notif_recipients(new.company_id, array['finance.payments', 'finance.debts']) || new.buyer_id) x where x <> v_actor),
          'purchase.partial_payment:' || new.id || ':' || new.paid_amount);
      end if;
    end if;
  exception when others then raise warning 'notification achat : %', sqlerrm;
  end;
  return null;
end;
$$;
create trigger purchases_notify after insert or update on public.purchases for each row execute function app.notif_purchases_trg();

-- Avances régularisées
create or replace function app.notif_advances_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    if old.remaining_amount > 0 and new.remaining_amount = 0 and new.status = 'active' then
      perform app.notify(new.company_id, 'advance.settled', 'purchases', 'info', 'Avance régularisée : ' || new.number,
        app.notif_fmt(new.amount, new.currency::text) || ' entièrement régularisés.', 'advance', new.id,
        app.notif_recipients(new.company_id, array['advances.manage']) || new.given_by, 'advance.settled:' || new.id);
      perform app.notif_resolve(new.company_id, 'advance.old:' || new.id);
    end if;
  exception when others then raise warning 'notification avance : %', sqlerrm;
  end;
  return null;
end;
$$;
create trigger supplier_advances_notify after update on public.supplier_advances for each row execute function app.notif_advances_trg();

-- B. Séchage
create or replace function app.notif_lots_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_gap numeric; v_users uuid[]; v_actor uuid := auth.uid();
begin
  begin
    v_users := app.notif_recipients(new.company_id, array['drying.read', 'drying.manage', 'drying.close'], new.depot_id);
    if tg_op = 'INSERT' then
      perform app.notify(new.company_id, 'lot.created', 'drying', 'info', 'Nouveau lot ' || new.number,
        'Lot créé avec ' || app.notif_kg(new.initial_kg) || ' (méthode : ' || new.method || ').', 'lot', new.id,
        array(select x from unnest(v_users) x where x <> coalesce(v_actor, '00000000-0000-0000-0000-000000000000'::uuid)), 'lot.created:' || new.id);
    elsif old.final_kg is null and new.final_kg is not null then
      perform app.notif_resolve(new.company_id, 'lot.too_long:' || new.id);
      perform app.notif_resolve(new.company_id, 'lot.no_result:' || new.id);
      perform app.notify(new.company_id, 'lot.finished', 'drying', 'info', 'Séchage terminé : ' || new.number,
        app.notif_kg(new.initial_kg) || ' → ' || app.notif_kg(new.final_kg)
        || case when new.final_moisture is null then '.'
                when new.final_moisture <= new.target_moisture then ', humidité cible atteinte (' || new.final_moisture || ' %).'
                else ', humidité ' || new.final_moisture || ' % au-dessus de la cible (' || new.target_moisture || ' %).' end,
        'lot', new.id, v_users, 'lot.finished:' || new.id);
      v_gap := coalesce((select yield_drop_points from public.analytics_settings where company_id = new.company_id), 5);
      if new.theoretical_final_kg > 0 and new.final_kg < new.theoretical_final_kg * (1 - v_gap / 100) then
        perform app.notify(new.company_id, 'lot.yield_low', 'drying', 'attention', 'Rendement plus bas que prévu : ' || new.number,
          'Poids final ' || app.notif_kg(new.final_kg) || ' pour ' || app.notif_kg(new.theoretical_final_kg) || ' attendus (écart '
          || round((new.theoretical_final_kg - new.final_kg) * 100 / new.theoretical_final_kg, 1) || ' %). Une vérification est conseillée (pesée, humidité, pertes).',
          'lot', new.id, app.notif_recipients(new.company_id, array['drying.manage', 'drying.close'], new.depot_id), 'lot.yield_low:' || new.id);
      end if;
    end if;
  exception when others then raise warning 'notification lot : %', sqlerrm;
  end;
  return null;
end;
$$;
create trigger drying_lots_notify after insert or update on public.drying_lots for each row execute function app.notif_lots_trg();

-- C. Transferts
create or replace function app.notif_transfers_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_pct numeric; v_users uuid[];
begin
  begin
    v_users := app.notif_recipients(new.company_id, array['stock.read', 'stock.entries', 'stock.transfers', 'stock.validate'], new.to_depot_id)
            || app.notif_recipients(new.company_id, array['stock.read', 'stock.transfers', 'stock.validate'], new.from_depot_id);
    if new.status = 'in_transit' and old.status is distinct from 'in_transit' then
      perform app.notify(new.company_id, 'transfer.pending', 'stock', 'info', 'Transfert à réceptionner : ' || new.number,
        app.notif_kg(coalesce(new.shipped_kg, new.quantity_kg)) || ' en route de ' || app.depot_label(new.from_depot_id) || ' vers ' || app.depot_label(new.to_depot_id) || '.',
        'transfer', new.id, app.notif_recipients(new.company_id, array['stock.read', 'stock.entries', 'stock.transfers', 'stock.validate'], new.to_depot_id),
        'transfer.pending:' || new.id);
    end if;
    if new.status in ('received', 'partially_received', 'closed', 'cancelled') and old.status not in ('received', 'partially_received', 'closed', 'cancelled') then
      perform app.notif_resolve(new.company_id, 'transfer.pending:' || new.id);
      perform app.notif_resolve(new.company_id, 'transfer.late:' || new.id);
    end if;
    if new.status in ('received', 'closed') and old.status not in ('received', 'closed', 'cancelled') and coalesce(new.shipped_kg, 0) > 0 then
      v_pct := coalesce((select weight_gap_percent from public.stock_settings where company_id = new.company_id), 2);
      if abs(new.shipped_kg - new.received_kg) > new.shipped_kg * v_pct / 100 then
        perform app.notify(new.company_id, 'transfer.gap', 'stock', 'attention', 'Écart de poids : ' || new.number,
          app.notif_kg(new.shipped_kg) || ' expédiés, ' || app.notif_kg(new.received_kg) || ' reçus (écart ' || app.notif_kg(new.shipped_kg - new.received_kg)
          || '). À vérifier : pesée, humidité ou perte en route.', 'transfer', new.id, v_users, 'transfer.gap:' || new.id);
      end if;
    end if;
  exception when others then raise warning 'notification transfert : %', sqlerrm;
  end;
  return null;
end;
$$;
create trigger stock_transfers_notify after update on public.stock_transfers for each row execute function app.notif_transfers_trg();

-- D. Finance : encaissements, dépenses importantes, écarts de clôture
create or replace function app.notif_sale_payments_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_sale public.sales;
begin
  begin
    select * into v_sale from public.sales where id = new.sale_id;
    perform app.notify(new.company_id, 'payment.received', 'finance', 'info', 'Encaissement reçu : ' || coalesce(v_sale.number, ''),
      app.notif_fmt(new.amount, new.currency::text) || ' reçus (reçu ' || new.receipt_number || ')'
      || case when v_sale.balance > 0 then ', reste ' || app.notif_fmt(v_sale.balance, v_sale.currency::text) || '.' else ', vente soldée.' end,
      'sale', new.sale_id, array(select x from unnest(app.notif_recipients(new.company_id, array['finance.receivables', 'sales.payments'])) x
                                 where x <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid)),
      'payment.received:' || new.id);
    if v_sale.balance = 0 then perform app.notif_resolve(new.company_id, 'receivable.due:' || new.sale_id); end if;
  exception when others then raise warning 'notification encaissement : %', sqlerrm;
  end;
  return null;
end;
$$;
create trigger sale_payments_notify after insert on public.sale_payments for each row execute function app.notif_sale_payments_trg();

create or replace function app.notif_finance_entries_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_lim numeric;
begin
  begin
    if new.kind = 'expense' and new.status in ('pending', 'validated') then
      select case new.currency when 'USD' then large_expense_usd else large_expense_cdf end into v_lim from public.finance_settings where company_id = new.company_id;
      if v_lim is not null and new.amount >= v_lim then
        perform app.notify(new.company_id, 'expense.large', 'finance', 'important', 'Dépense importante : ' || new.number,
          app.notif_fmt(new.amount, new.currency::text) || ' enregistrés par ' || app.notif_member_name(new.created_by)
          || coalesce(' (' || new.counterparty || ')', '') || '. Seuil : ' || app.notif_fmt(v_lim, new.currency::text) || '.',
          'expense', new.id, array(select x from unnest(app.notif_recipients(new.company_id, array['finance.read', 'finance.validate'])) x where x <> new.created_by),
          'expense.large:' || new.id);
      end if;
    end if;
  exception when others then raise warning 'notification dépense : %', sqlerrm;
  end;
  return null;
end;
$$;
create trigger finance_entries_notify after insert on public.finance_entries for each row execute function app.notif_finance_entries_trg();

create or replace function app.notif_closings_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_acc public.cash_accounts;
begin
  begin
    if new.gap <> 0 and (tg_op = 'INSERT' or old.gap is distinct from new.gap) then
      select * into v_acc from public.cash_accounts where id = new.account_id;
      perform app.notify(new.company_id, 'closing.gap', 'finance', 'important', 'Écart de clôture : ' || coalesce(v_acc.name, ''),
        'Solde théorique ' || app.notif_fmt(new.theoretical, v_acc.currency::text) || ', déclaré ' || app.notif_fmt(new.declared, v_acc.currency::text)
        || ' (écart ' || app.notif_fmt(new.gap, v_acc.currency::text) || ')' || coalesce(' — justification : ' || new.justification, '') || '.',
        'closing', new.id, app.notif_recipients(new.company_id, array['finance.validate', 'finance.close']), 'closing.gap:' || new.id);
    end if;
  exception when others then raise warning 'notification clôture : %', sqlerrm;
  end;
  return null;
end;
$$;
create trigger cash_closings_notify after insert or update on public.cash_closings for each row execute function app.notif_closings_trg();

-- E. Acheteurs : budget presque épuisé / dépassé, fonds reçus
create or replace function app.notif_budgets_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_users uuid[];
begin
  begin
    if new.status = 'active' and new.used_amount > old.used_amount then
      v_users := app.notif_recipients(new.company_id, array['budgets.manage', 'budgets.override']) || new.buyer_id;
      if new.used_amount > new.amount then
        perform app.notify(new.company_id, 'budget.exceeded', 'buyers', 'important', 'Budget dépassé : ' || app.notif_member_name(new.buyer_id),
          app.notif_fmt(new.used_amount, new.currency::text) || ' utilisés pour un budget de ' || app.notif_fmt(new.amount, new.currency::text)
          || ' (dépassement ' || app.notif_fmt(new.used_amount - new.amount, new.currency::text) || '). À vérifier avec le responsable.',
          'budget', new.id, v_users, 'budget.exceeded:' || new.id);
      elsif new.amount - new.used_amount <= new.amount * new.alert_threshold_pct / 100 then
        perform app.notify(new.company_id, 'budget.warning', 'buyers', 'attention', 'Budget presque épuisé : ' || app.notif_member_name(new.buyer_id),
          round(new.used_amount * 100 / new.amount) || ' % utilisés (reste ' || app.notif_fmt(new.amount - new.used_amount, new.currency::text) || ').',
          'budget', new.id, v_users, 'budget.warning:' || new.id);
      end if;
    end if;
  exception when others then raise warning 'notification budget : %', sqlerrm;
  end;
  return null;
end;
$$;
create trigger buyer_budgets_notify after update on public.buyer_budgets for each row execute function app.notif_budgets_trg();

create or replace function app.notif_funds_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    if new.direction = 'remit' and new.status = 'active' then
      perform app.notify(new.company_id, 'funds.received', 'buyers', 'info', 'Fonds reçus : ' || app.notif_fmt(new.amount, new.currency::text),
        'Remise ' || new.number || ' du ' || to_char(new.moved_at at time zone 'Africa/Lubumbashi', 'DD/MM/YYYY') || ' — ' || new.reason || '.',
        'funds', new.id, array[new.buyer_id], 'funds.received:' || new.id);
    end if;
  exception when others then raise warning 'notification fonds : %', sqlerrm;
  end;
  return null;
end;
$$;
create trigger buyer_funds_notify after insert on public.buyer_funds for each row execute function app.notif_funds_trg();

-- F. Sécurité : comptes, rôles et permissions ; connexion depuis un nouvel appareil
create or replace function app.notif_members_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_what text; v_actor uuid := auth.uid();
begin
  begin
    if tg_op = 'INSERT' then
      if v_actor is null or v_actor = new.user_id then return null; end if; -- création de l'entreprise par son propriétaire
      v_what := 'Compte ajouté à l’entreprise';
    elsif old.status is distinct from new.status then
      v_what := case when new.status = 'active' then 'Compte réactivé' else 'Compte désactivé ou suspendu' end;
    elsif old.role_id is distinct from new.role_id then
      v_what := 'Rôle modifié';
    elsif old.granted_permissions is distinct from new.granted_permissions or old.denied_permissions is distinct from new.denied_permissions then
      v_what := 'Permissions modifiées';
    else
      return null;
    end if;
    perform app.notify(new.company_id, 'security.member', 'security', 'critical', v_what || ' : ' || app.notif_member_name(new.user_id),
      v_what || ' par ' || coalesce(app.notif_member_name(v_actor), 'le système') || ' le ' || to_char(now() at time zone 'Africa/Lubumbashi', 'DD/MM/YYYY à HH24:MI')
      || '. Si ce changement n’est pas prévu, prévenez le propriétaire.',
      'member', null, array(select u from unnest(app.notif_recipients(new.company_id, array['users.update', 'users.deactivate', 'roles.manage', 'permissions.manage', 'audit.read'])) u
                            where u is distinct from v_actor) || new.user_id,
      'security.member:' || new.user_id || ':' || extract(epoch from now())::bigint);
  exception when others then raise warning 'notification sécurité : %', sqlerrm;
  end;
  return null;
end;
$$;
create trigger company_users_notify after insert or update on public.company_users for each row execute function app.notif_members_trg();

create or replace function app.notif_login_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    if new.action = 'login' and new.device_id is not null and new.company_id is not null and new.actor_id is not null
       and not exists (select 1 from public.audit_logs a where a.company_id = new.company_id and a.actor_id = new.actor_id and a.action = 'login'
                         and a.device_id = new.device_id and a.id <> new.id)
       and exists (select 1 from public.audit_logs a where a.company_id = new.company_id and a.actor_id = new.actor_id and a.action = 'login' and a.id <> new.id) then
      perform app.notify(new.company_id, 'security.login', 'security', 'important', 'Connexion depuis un nouvel appareil',
        'Votre compte s’est connecté depuis un appareil inconnu le ' || to_char(now() at time zone 'Africa/Lubumbashi', 'DD/MM/YYYY à HH24:MI')
        || '. Si ce n’est pas vous, changez votre mot de passe et prévenez l’administrateur.',
        'device', null, array[new.actor_id], 'security.login:' || new.actor_id || ':' || new.device_id);
    end if;
  exception when others then raise warning 'notification connexion : %', sqlerrm;
  end;
  return null;
end;
$$;
create trigger audit_logs_login_notify after insert on public.audit_logs for each row when (new.action = 'login') execute function app.notif_login_trg();

-- ---------------------------------------------------------------------
-- 8. Commentaires liés aux opérations
-- ---------------------------------------------------------------------
-- L'utilisateur peut-il voir cette opération ? (mêmes règles que les modules concernés)
create or replace function app.can_see_ref(p_company uuid, p_type text, p_id uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_depot uuid; v_buyer uuid;
begin
  if not app.is_member(p_company) then return false; end if;
  case p_type
    when 'purchase' then
      select buyer_id into v_buyer from public.purchases where id = p_id and company_id = p_company;
      return found and app.can_see_buyer_ops(p_company, v_buyer);
    when 'advance' then
      select given_by into v_buyer from public.supplier_advances where id = p_id and company_id = p_company;
      return found and (app.has_permission(p_company, 'advances.manage') or app.can_see_buyer_ops(p_company, v_buyer));
    when 'lot' then
      select depot_id into v_depot from public.drying_lots where id = p_id and company_id = p_company;
      return found and (app.has_permission(p_company, 'drying.read') or app.has_permission(p_company, 'drying.manage'))
        and (v_depot is null or app.can_access_depot(p_company, v_depot));
    when 'transfer' then
      return exists (select 1 from public.stock_transfers where id = p_id and company_id = p_company
                     and (app.can_see_stock(p_company, from_depot_id) or app.can_see_stock(p_company, to_depot_id)));
    when 'expense' then
      return exists (select 1 from public.finance_entries where id = p_id and company_id = p_company
                     and (app.has_finance_access(p_company) or created_by = auth.uid() or buyer_id = auth.uid()));
    when 'sale' then
      return exists (select 1 from public.sales where id = p_id and company_id = p_company) and app.has_permission(p_company, 'sales.read');
    when 'closing' then
      return exists (select 1 from public.cash_closings where id = p_id and company_id = p_company) and app.has_finance_access(p_company);
    else return false;
  end case;
end;
$$;

create policy operation_comments_read on public.operation_comments for select to authenticated
  using (app.can_see_ref(company_id, ref_type, ref_id));

-- Auteur ou responsable de l'opération (destinataire naturel d'un commentaire).
create or replace function app.ref_owner(p_company uuid, p_type text, p_id uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select case p_type
    when 'purchase' then (select array[buyer_id, created_by] from public.purchases where id = p_id and company_id = p_company)
    when 'advance'  then (select array[given_by] from public.supplier_advances where id = p_id and company_id = p_company)
    when 'lot'      then (select array[responsible_id, created_by] from public.drying_lots where id = p_id and company_id = p_company)
    when 'transfer' then (select array[requested_by, departed_by] from public.stock_transfers where id = p_id and company_id = p_company)
    when 'expense'  then (select array[created_by, buyer_id, responsible_id] from public.finance_entries where id = p_id and company_id = p_company)
    when 'sale'     then (select array[created_by] from public.sales where id = p_id and company_id = p_company)
    when 'closing'  then (select array[closed_by] from public.cash_closings where id = p_id and company_id = p_company)
  end;
$$;

create or replace function app.op_comment_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_type text := p_payload ->> 'ref_type';
  v_ref uuid := (p_payload ->> 'ref_id')::uuid;
  v_kind text := coalesce(nullif(p_payload ->> 'kind', ''), 'comment');
  v_mentions uuid[] := coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p_payload -> 'mentions', '[]'::jsonb)) x), '{}');
  v_users uuid[];
  u uuid;
begin
  if not app.can_see_ref(p_company, v_type, v_ref) then raise exception 'Opération introuvable ou non autorisée.' using errcode = '42501'; end if;
  insert into public.operation_comments (id, company_id, ref_type, ref_id, author_id, kind, body, mentions, client_created_at)
  values ((p_payload ->> 'id')::uuid, p_company, v_type, v_ref, auth.uid(), v_kind, btrim(p_payload ->> 'body'), v_mentions,
          nullif(p_payload ->> 'client_created_at', '')::timestamptz);
  -- Destinataires : responsable de l'opération, personnes mentionnées et participants à la discussion,
  -- uniquement s'ils peuvent eux-mêmes voir l'opération.
  v_users := '{}';
  for u in select distinct x from unnest(coalesce(app.ref_owner(p_company, v_type, v_ref), '{}') || v_mentions
                                         || array(select author_id from public.operation_comments where company_id = p_company and ref_type = v_type and ref_id = v_ref)) x
           where x is not null and x <> auth.uid() loop
    if app.can_see_ref_for(u, p_company, v_type, v_ref) then v_users := v_users || u; end if;
  end loop;
  perform app.notify(p_company, 'comment.created', 'comments',
    case when v_kind in ('justification_request', 'validation_request', 'weight_gap') then 'attention' else 'info' end,
    case v_kind when 'justification_request' then 'Justification demandée' when 'validation_request' then 'Validation demandée'
                when 'weight_gap' then 'Observation sur une différence de poids' when 'observation' then 'Nouvelle observation' else 'Nouveau commentaire' end
    || ' par ' || app.notif_member_name(auth.uid()),
    left(btrim(p_payload ->> 'body'), 300), v_type, v_ref, v_users, 'comment:' || (p_payload ->> 'id'));
  return 'Commentaire enregistré.';
end;
$$;

-- Même contrôle que app.can_see_ref, pour un autre utilisateur (destinataires des commentaires).
create or replace function app.can_see_ref_for(p_user uuid, p_company uuid, p_type text, p_id uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_claims text := current_setting('request.jwt.claims', true);
  v boolean;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  v := app.can_see_ref(p_company, p_type, p_id);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  return v;
exception when others then
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  return false;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Actions sur une notification (hors connexion possible) : lue, accusé, reporter, archiver, résoudre
-- ---------------------------------------------------------------------
create or replace function app.op_notification_update(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_action text := p_payload ->> 'action';
  v_ids uuid[];
  v_at timestamptz := coalesce(nullif(p_payload ->> 'client_created_at', '')::timestamptz, now());
  n int;
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  if v_action = 'read_all' then
    update public.notifications set status = 'read', read_at = v_at
    where company_id = p_company and user_id = auth.uid() and status = 'unread';
    get diagnostics n = row_count;
    return n || ' notification(s) marquée(s) comme lue(s).';
  end if;
  v_ids := coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p_payload -> 'ids', '[]'::jsonb)) x), '{}');
  if cardinality(v_ids) = 0 or cardinality(v_ids) > 500 then raise exception 'Liste de notifications invalide.' using errcode = '22023'; end if;
  case v_action
    when 'read' then
      update public.notifications set status = 'read', read_at = coalesce(read_at, v_at)
      where id = any (v_ids) and company_id = p_company and user_id = auth.uid() and status = 'unread';
    when 'acknowledge' then
      update public.notifications set status = 'acknowledged', acknowledged_at = v_at, read_at = coalesce(read_at, v_at)
      where id = any (v_ids) and company_id = p_company and user_id = auth.uid() and status in ('unread', 'read');
    when 'snooze' then
      update public.notifications set snoozed_until = greatest(now(), (p_payload ->> 'until')::timestamptz), status = 'read', read_at = coalesce(read_at, v_at)
      where id = any (v_ids) and company_id = p_company and user_id = auth.uid() and status in ('unread', 'read', 'acknowledged')
        and (p_payload ->> 'until')::timestamptz <= now() + interval '30 days';
    when 'archive' then
      update public.notifications set status = 'archived', archived_at = v_at, read_at = coalesce(read_at, v_at)
      where id = any (v_ids) and company_id = p_company and user_id = auth.uid() and status <> 'archived';
    when 'resolve' then
      -- Résoudre = la situation a été traitée (différent de « lue »). Chacun ne résout que sa propre copie ;
      -- si la situation persiste, le contrôle périodique la signalera de nouveau.
      update public.notifications set status = 'resolved', resolved_at = v_at, resolved_by = auth.uid(), read_at = coalesce(read_at, v_at)
      where id = any (v_ids) and company_id = p_company and user_id = auth.uid() and status in ('unread', 'read', 'acknowledged');
    else raise exception 'Action inconnue : %', v_action using errcode = '22023';
  end case;
  get diagnostics n = row_count;
  return n || ' notification(s) mise(s) à jour.';
end;
$$;

-- ---------------------------------------------------------------------
-- 10. Contrôle périodique (échéances, retards, soldes, stocks) : crée, rappelle, résout, escalade
-- Lancé à chaque synchronisation (au plus toutes les 15 minutes par entreprise) et par pg_cron s'il est disponible.
-- ---------------------------------------------------------------------
create or replace function app.notif_scan_situations(p_company uuid)
returns table (dedup text, code text, category text, priority text, title text, body text, ref_type text, ref_id uuid, users uuid[])
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.notification_settings := app.notif_settings(p_company);
  st public.stock_settings;
  fs public.finance_settings;
  ss public.staff_settings;
begin
  select * into st from public.stock_settings where company_id = p_company;
  select * into fs from public.finance_settings where company_id = p_company;
  select * into ss from public.staff_settings where company_id = p_company;

  -- Créances clients échues
  return query
  select 'receivable.due:' || r.sale_id, 'receivable.due', 'finance', 'important',
         'Créance échue : ' || c.name, 'Vente ' || sa.number || ' : reste ' || app.notif_fmt(r.balance, r.currency::text) || ' à encaisser, échéance '
         || to_char(r.due_date, 'DD/MM/YYYY') || case when r.disputed then ' (contestée).' else '.' end,
         'sale', r.sale_id, app.notif_recipients(p_company, array['finance.receivables', 'sales.payments'])
  from public.customer_receivables r join public.sales sa on sa.id = r.sale_id join public.customers c on c.id = r.customer_id
  where r.company_id = p_company and r.balance > 0 and r.due_date is not null and r.due_date <= current_date;

  -- Dettes échues ou proches de l'échéance
  return query
  select 'payable.due:' || o.id, 'payable.due', 'finance', 'important',
         case when o.due_date < current_date then 'Dette en retard : ' else 'Dette bientôt due : ' end || o.counterparty,
         o.number || ' : ' || app.notif_fmt(o.balance, o.currency::text) || ' à payer avant le ' || to_char(o.due_date, 'DD/MM/YYYY') || '.',
         'obligation', o.id, app.notif_recipients(p_company, array['finance.debts'])
  from public.finance_obligations o
  where o.company_id = p_company and o.direction = 'payable' and o.status = 'active' and o.balance > 0
    and o.due_date is not null and o.due_date <= current_date + coalesce(fs.due_soon_days, 7);

  -- Échéances de prêts
  return query
  select 'loan.due:' || i.id, 'loan.due', 'finance', 'important', 'Échéance de prêt : ' || l.lender,
         l.number || ' : ' || app.notif_fmt(i.principal + i.interest, l.currency::text) || ' à rembourser le ' || to_char(i.due_date, 'DD/MM/YYYY') || '.',
         'loan', l.id, app.notif_recipients(p_company, array['finance.debts'])
  from public.finance_installments i join public.loans l on l.id = i.loan_id
  where i.company_id = p_company and l.status = 'active' and l.balance > 0
    and i.due_date between current_date - 30 and current_date + coalesce(fs.due_soon_days, 7)
    and (select coalesce(sum(x.principal), 0) from public.finance_installments x where x.loan_id = l.id and x.due_date <= i.due_date) > l.principal_repaid;

  -- Avances fournisseurs anciennes non régularisées
  return query
  select 'advance.old:' || a.id, 'advance.old', 'finance', 'attention', 'Avance non régularisée : ' || a.number,
         app.notif_fmt(a.remaining_amount, a.currency::text) || ' restent à régulariser chez ' || sp.name || ' (avance du ' || to_char(a.advance_date, 'DD/MM/YYYY') || ').',
         'advance', a.id, app.notif_recipients(p_company, array['advances.manage']) || a.given_by
  from public.supplier_advances a join public.suppliers sp on sp.id = a.supplier_id
  where a.company_id = p_company and a.status = 'active' and a.remaining_amount > 0 and a.advance_date < current_date - coalesce(fs.advance_age_days, 30);

  -- Caisses sous le solde minimum
  return query
  select 'cash.low:' || ca.id, 'cash.low', 'finance', 'important', 'Solde faible : ' || ca.name,
         'Solde actuel ' || app.notif_fmt(app.account_balance(ca.id), ca.currency::text) || ' (minimum ' || app.notif_fmt(ca.low_balance, ca.currency::text) || ').',
         'account', ca.id, app.notif_recipients(p_company, array['finance.cash', 'finance.balances'])
  from public.cash_accounts ca
  where ca.company_id = p_company and ca.status = 'active' and ca.low_balance is not null and app.account_balance(ca.id) < ca.low_balance;

  -- Stocks faibles ou négatifs (stock sec et humide, par dépôt)
  return query
  select 'stock.' || case when k.kg < 0 then 'negative' else 'low' end || ':' || d.id || ':' || k.state,
         case when k.kg < 0 then 'stock.negative' else 'stock.low' end, 'stock', case when k.kg < 0 then 'important' else 'attention' end,
         case when k.kg < 0 then 'Stock incohérent : ' else 'Stock faible : ' end || d.name,
         'Stock ' || case k.state when 'dry' then 'sec' else 'humide' end || ' : ' || app.notif_kg(k.kg)
         || case when k.kg < 0 then '. Vérifiez les mouvements (entrée oubliée ou erreur de saisie).' else ' (seuil ' || app.notif_kg(st.low_stock_kg) || ').' end,
         'depot', d.id, app.notif_recipients(p_company, array['stock.read', 'stock.entries', 'stock.validate'], d.id)
  from public.depots d cross join lateral (
    select m.state::text state, sum(m.quantity_kg) kg from public.stock_movements m where m.depot_id = d.id and m.state in ('dry', 'wet') group by m.state) k
  where d.company_id = p_company and d.status = 'active'
    and (k.kg < 0 or (st.low_stock_kg is not null and k.state = 'dry' and k.kg < st.low_stock_kg));

  -- Transferts en retard de réception
  return query
  select 'transfer.late:' || t.id, 'transfer.late', 'stock', 'attention', 'Transfert en retard : ' || t.number,
         app.notif_kg(coalesce(t.shipped_kg, t.quantity_kg)) || ' partis de ' || app.depot_label(t.from_depot_id) || ' le '
         || to_char(t.departed_at at time zone 'Africa/Lubumbashi', 'DD/MM à HH24:MI') || ', pas encore réceptionnés à ' || app.depot_label(t.to_depot_id) || '.',
         'transfer', t.id, app.notif_recipients(p_company, array['stock.read', 'stock.transfers', 'stock.validate'], t.to_depot_id)
                         || app.notif_recipients(p_company, array['stock.transfers', 'stock.validate'], t.from_depot_id)
  from public.stock_transfers t
  where t.company_id = p_company and t.status = 'in_transit' and t.departed_at < now() - make_interval(hours => coalesce(st.transfer_overdue_hours, 48));

  -- Lots en séchage trop longtemps ; résultat réel non enregistré
  return query
  select 'lot.too_long:' || l.id, 'lot.too_long', 'drying', 'attention', 'Séchage trop long : ' || l.number,
         'Lot en cours depuis le ' || to_char(l.created_at at time zone 'Africa/Lubumbashi', 'DD/MM/YYYY') || ' (plus de ' || s.drying_max_days || ' jours).',
         'lot', l.id, app.notif_recipients(p_company, array['drying.manage', 'drying.close'], l.depot_id)
  from public.drying_lots l
  where l.company_id = p_company and l.status in ('preparation', 'waiting', 'drying', 'control') and l.created_at < now() - make_interval(days => s.drying_max_days);
  return query
  select 'lot.no_result:' || l.id, 'lot.no_result', 'drying', 'attention', 'Résultat à enregistrer : ' || l.number,
         'Le lot est marqué séché mais le poids final réel n’est pas encore saisi.',
         'lot', l.id, app.notif_recipients(p_company, array['drying.manage', 'drying.close'], l.depot_id)
  from public.drying_lots l
  where l.company_id = p_company and l.status in ('dried', 'available') and l.final_kg is null and l.updated_at < now() - make_interval(days => s.missing_result_days);

  -- Justifications de dépenses en attente (acheteurs)
  return query
  select 'expense.unjustified:' || e.id, 'expense.unjustified', 'buyers', 'attention', 'Justification en attente : ' || e.number,
         app.notif_fmt(e.amount, e.currency::text) || ' du ' || to_char(e.entry_date, 'DD/MM/YYYY') || ' attendent une validation ou un justificatif.',
         'expense', e.id, app.notif_recipients(p_company, array['staff.expenses', 'finance.validate']) || e.buyer_id
  from public.finance_entries e
  where e.company_id = p_company and e.kind = 'expense' and e.status = 'pending' and e.buyer_id is not null
    and e.entry_date < current_date - coalesce(ss.unjustified_days, 14);

  -- Abonnement bientôt expiré
  return query
  select 'subscription.expiring:' || to_char(cs.current_period_end, 'YYYYMMDD'), 'subscription.expiring', 'admin', 'important',
         'Abonnement bientôt expiré', 'Votre abonnement ' || cs.plan_code || ' se termine le ' || to_char(cs.current_period_end, 'DD/MM/YYYY') || '.',
         'subscription', null::uuid, app.notif_recipients(p_company, array['subscription.manage'])
  from public.company_subscriptions cs
  where cs.company_id = p_company and cs.status in ('trial', 'active', 'past_due') and cs.current_period_end is not null
    and cs.current_period_end <= now() + interval '7 days';
end;
$$;

create or replace function app.notifications_scan_company(p_company uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.notification_settings := app.notif_settings(p_company);
  r record;
  v_created int := 0;
  v_resolved int := 0;
  v_escalated int := 0;
  v_keys text[] := '{}';
  n int;
begin
  for r in select * from app.notif_scan_situations(p_company) loop
    v_keys := v_keys || r.dedup;
    v_created := v_created + app.notify(p_company, r.code, r.category, r.priority, r.title, r.body, r.ref_type, r.ref_id, r.users, r.dedup);
  end loop;

  -- Situations disparues → résolues automatiquement (règles du contrôle périodique uniquement).
  update public.notifications set status = 'resolved', resolved_at = now(), auto_resolved = true
  where company_id = p_company and status in ('unread', 'read', 'acknowledged')
    and code in ('receivable.due', 'payable.due', 'loan.due', 'advance.old', 'cash.low', 'stock.low', 'stock.negative', 'transfer.late',
                 'lot.too_long', 'lot.no_result', 'expense.unjustified', 'subscription.expiring')
    and not (dedup_key = any (v_keys));
  get diagnostics v_resolved = row_count;

  -- Escalade : situation importante non résolue après le délai → propriétaire / administrateurs, une seule fois.
  for r in
    select distinct on (x.dedup_key) x.* from public.notifications x
    where x.company_id = p_company and x.status in ('unread', 'read', 'acknowledged') and not x.escalated and x.code <> 'escalation'
      and x.priority in ('important', 'critical') and x.created_at < now() - make_interval(hours => s.escalate_hours)
    order by x.dedup_key, x.created_at
  loop
    update public.notifications set escalated = true where company_id = p_company and dedup_key = r.dedup_key and status in ('unread', 'read', 'acknowledged');
    n := app.notify(p_company, 'escalation', 'admin', 'important', 'Toujours non résolu : ' || r.title,
      r.body || ' Signalé depuis le ' || to_char(r.created_at at time zone 'Africa/Lubumbashi', 'DD/MM/YYYY') || '.',
      r.ref_type, r.ref_id,
      -- Seuls les dirigeants qui ont aussi le droit de voir la catégorie concernée reçoivent l'escalade.
      array(select u from unnest(app.notif_recipients(p_company, array['company.settings'])) u
            where r.category not in ('finance') or app.has_permission_for(u, p_company, 'finance.read')),
      'escalation:' || r.dedup_key);
    v_escalated := v_escalated + 1;
  end loop;
  -- Les escalades se résolvent avec la situation d'origine.
  update public.notifications e set status = 'resolved', resolved_at = now(), auto_resolved = true
  where e.company_id = p_company and e.code = 'escalation' and e.status in ('unread', 'read', 'acknowledged')
    and not exists (select 1 from public.notifications o where o.company_id = p_company and 'escalation:' || o.dedup_key = e.dedup_key
                      and o.status in ('unread', 'read', 'acknowledged'));

  insert into public.notification_scan_runs (company_id, last_run_at, created, resolved) values (p_company, now(), v_created, v_resolved)
  on conflict (company_id) do update set last_run_at = now(), created = excluded.created, resolved = excluded.resolved;
  return jsonb_build_object('created', v_created, 'resolved', v_resolved, 'escalated', v_escalated);
end;
$$;

-- Appelé par l'application à chaque synchronisation : limité à une fois toutes les 15 minutes par entreprise.
create or replace function public.notifications_scan(p_company uuid, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_last timestamptz;
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  select last_run_at into v_last from public.notification_scan_runs where company_id = p_company for update;
  if v_last is not null and v_last > now() - interval '15 minutes'
     and not (p_force and app.has_permission(p_company, 'notifications.settings') and v_last < now() - interval '1 minute') then
    return jsonb_build_object('skipped', true, 'last_run_at', v_last);
  end if;
  return app.notifications_scan_company(p_company);
end;
$$;

-- Toutes les entreprises actives (pg_cron, service).
create or replace function app.notifications_scan_all()
returns int language plpgsql security definer set search_path = '' as $$
declare
  c uuid; n int := 0;
begin
  for c in select id from public.companies loop
    begin
      perform app.notifications_scan_company(c);
      n := n + 1;
    exception when others then raise warning 'contrôle des notifications % : %', c, sqlerrm;
    end;
  end loop;
  return n;
end;
$$;

-- ---------------------------------------------------------------------
-- 11. Dispatcher hors ligne : ajout de 'notification.update' et 'comment.create' (53 cas)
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
    when 'buyer.funds.create'     then return app.op_buyer_funds_create(p_company, p_payload);
    when 'buyer.expense.create'   then return app.op_buyer_expense_create(p_company, p_payload);
    when 'buyer.report.create'    then return app.op_buyer_report_create(p_company, p_payload);
    when 'simulation.save'        then return app.op_simulation_save(p_company, p_payload);
    when 'simulation.decision'    then return app.op_simulation_decision(p_company, p_payload);
    when 'notification.update'    then return app.op_notification_update(p_company, p_payload);
    when 'comment.create'         then return app.op_comment_create(p_company, p_payload);
    else raise exception 'Type d''opération inconnu : %', p_type using errcode = '22023';
  end case;
end;
$$;

-- ---------------------------------------------------------------------
-- 12. Fonctions publiques
-- ---------------------------------------------------------------------
create or replace function public.notification_update(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
begin
  return app.op_notification_update(p_company, p_payload);
end;
$$;

create or replace function public.comment_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
begin
  return app.op_comment_create(p_company, p_payload);
end;
$$;

create or replace function public.operation_comments_list(p_company uuid, p_ref_type text, p_ref_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.can_see_ref(p_company, p_ref_type, p_ref_id) then raise exception 'Opération introuvable ou non autorisée.' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'body', c.body, 'author_id', c.author_id,
            'author', app.notif_member_name(c.author_id), 'created_at', c.created_at) order by c.created_at), '[]'::jsonb)
          from public.operation_comments c where c.company_id = p_company and c.ref_type = p_ref_type and c.ref_id = p_ref_id);
end;
$$;

-- Mes notifications (limitées à 300) et le compteur de non lues.
create or replace function public.notifications_list(p_company uuid, p_limit int default 200)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'unread', (select count(*) from public.notifications where company_id = p_company and user_id = auth.uid() and status = 'unread'
                 and (snoozed_until is null or snoozed_until <= now())),
    'items', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb) from (
      select id, code, category, priority, title, body, ref_type, ref_id, status, group_count, reminder_count, last_sent_at, read_at,
             acknowledged_at, resolved_at, auto_resolved, snoozed_until, escalated, created_at
      from public.notifications where company_id = p_company and user_id = auth.uid()
        and (status <> 'archived' or archived_at > now() - interval '30 days')
      order by created_at desc limit least(greatest(coalesce(p_limit, 200), 1), 300)) x));
end;
$$;

create or replace function public.notification_preferences_get(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  p public.notification_preferences;
  s public.notification_settings := app.notif_settings(p_company);
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  select * into p from public.notification_preferences where company_id = p_company and user_id = auth.uid();
  return jsonb_build_object(
    'disabled_categories', coalesce(to_jsonb(p.disabled_categories), '[]'::jsonb),
    'channels', coalesce(p.channels, '{"in_app": true, "push": true, "sms": false, "email": false, "whatsapp": false}'::jsonb),
    'quiet_start', to_char(p.quiet_start, 'HH24:MI'), 'quiet_end', to_char(p.quiet_end, 'HH24:MI'),
    'push_min_priority', coalesce(p.push_min_priority, 'attention'), 'language', coalesce(p.language, 'fr'),
    'external_consent', p.external_consent_at is not null, 'phone', p.phone, 'email', p.email,
    'company_external_channels', to_jsonb(s.external_channels), 'company_disabled_categories', to_jsonb(s.disabled_categories),
    'push_registered', exists (select 1 from public.push_tokens t where t.company_id = p_company and t.user_id = auth.uid() and t.revoked_at is null));
end;
$$;

create or replace function public.notification_preferences_save(p_company uuid, p_data jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_consent boolean := coalesce((p_data ->> 'external_consent')::boolean, false);
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  insert into public.notification_preferences as np (company_id, user_id, disabled_categories, channels, quiet_start, quiet_end, push_min_priority,
    language, external_consent_at, phone, email, updated_at)
  values (p_company, auth.uid(),
    coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(p_data -> 'disabled_categories', '[]'::jsonb)) x), '{}'),
    jsonb_build_object('in_app', true,
      'push', coalesce((p_data #>> '{channels,push}')::boolean, true),
      'sms', coalesce((p_data #>> '{channels,sms}')::boolean, false),
      'email', coalesce((p_data #>> '{channels,email}')::boolean, false),
      'whatsapp', coalesce((p_data #>> '{channels,whatsapp}')::boolean, false)),
    nullif(p_data ->> 'quiet_start', '')::time, nullif(p_data ->> 'quiet_end', '')::time,
    coalesce(nullif(p_data ->> 'push_min_priority', ''), 'attention'), coalesce(nullif(p_data ->> 'language', ''), 'fr'),
    case when v_consent then now() end, nullif(btrim(p_data ->> 'phone'), ''), nullif(btrim(p_data ->> 'email'), ''), now())
  on conflict (company_id, user_id) do update set
    disabled_categories = excluded.disabled_categories, channels = excluded.channels, quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end,
    push_min_priority = excluded.push_min_priority, language = excluded.language,
    external_consent_at = case when v_consent then coalesce(np.external_consent_at, now()) end,
    phone = excluded.phone, email = excluded.email, updated_at = now();
  return 'Préférences enregistrées.';
end;
$$;

create or replace function public.notification_settings_get(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.notification_settings := app.notif_settings(p_company);
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  return to_jsonb(s) - 'updated_by' || jsonb_build_object('can_edit', app.has_permission(p_company, 'notifications.settings'),
    'rules_note', 'Les autres seuils (stock faible, retard de transfert, écart de poids, dépense importante, échéances, budget, solde minimum) se règlent dans les modules concernés.');
end;
$$;

create or replace function public.notification_settings_save(p_company uuid, p_data jsonb)
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform app.assert_permission(auth.uid(), p_company, 'notifications.settings');
  insert into public.notification_settings as ns (company_id, drying_max_days, missing_result_days, reminder_hours, escalate_hours, disabled_categories,
    external_channels, sms_provider, email_provider, whatsapp_provider, updated_by, updated_at)
  values (p_company, coalesce((p_data ->> 'drying_max_days')::int, 21), coalesce((p_data ->> 'missing_result_days')::int, 3),
    coalesce((p_data ->> 'reminder_hours')::int, 24), coalesce((p_data ->> 'escalate_hours')::int, 72),
    coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(p_data -> 'disabled_categories', '[]'::jsonb)) x), '{}'),
    coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(p_data -> 'external_channels', '[]'::jsonb)) x), '{}'),
    nullif(btrim(p_data ->> 'sms_provider'), ''), nullif(btrim(p_data ->> 'email_provider'), ''), nullif(btrim(p_data ->> 'whatsapp_provider'), ''),
    auth.uid(), now())
  on conflict (company_id) do update set drying_max_days = excluded.drying_max_days, missing_result_days = excluded.missing_result_days,
    reminder_hours = excluded.reminder_hours, escalate_hours = excluded.escalate_hours, disabled_categories = excluded.disabled_categories,
    external_channels = excluded.external_channels, sms_provider = excluded.sms_provider, email_provider = excluded.email_provider,
    whatsapp_provider = excluded.whatsapp_provider, updated_by = auth.uid(), updated_at = now();
  return 'Réglages des notifications enregistrés.';
end;
$$;

-- Historique des envois : les miens, ou toute l'entreprise avec la permission dédiée.
create or replace function public.notification_deliveries_list(p_company uuid, p_all boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_all boolean := p_all and app.has_permission(p_company, 'notifications.deliveries');
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb) from (
    select d.id, d.channel, d.status, d.attempts, d.provider, d.error, d.next_attempt_at, d.sent_at, d.confirmed_at, d.created_at,
           n.title, n.priority, app.notif_member_name(d.user_id) recipient
    from public.notification_deliveries d join public.notifications n on n.id = d.notification_id
    where d.company_id = p_company and (v_all or d.user_id = auth.uid())
    order by d.created_at desc limit 300) x);
end;
$$;

create or replace function public.push_token_register(p_company uuid, p_token text, p_platform text, p_device text default null)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  insert into public.push_tokens (company_id, user_id, device_id, token, platform)
  values (p_company, auth.uid(), p_device, p_token, p_platform)
  on conflict (company_id, user_id, token) do update set last_seen_at = now(), revoked_at = null, device_id = excluded.device_id;
  -- Un même téléphone ne reçoit les alertes que d'un seul compte à la fois.
  update public.push_tokens set revoked_at = now() where token = p_token and user_id <> auth.uid() and revoked_at is null;
  return 'Notifications du téléphone activées.';
end;
$$;

create or replace function public.push_token_revoke(p_company uuid, p_token text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  update public.push_tokens set revoked_at = now() where company_id = p_company and user_id = auth.uid() and token = p_token;
  return 'Notifications du téléphone désactivées.';
end;
$$;

-- ---------------------------------------------------------------------
-- 13. File d'envoi (service serveur uniquement : Edge Function « notify-dispatch »)
-- ---------------------------------------------------------------------
-- Prend un lot d'envois à faire. Un canal externe sans prestataire configuré échoue proprement.
create or replace function public.notification_dispatch_claim(p_limit int default 50)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  update public.notification_deliveries set status = 'failed', error = 'Aucun prestataire configuré pour ce canal.', updated_at = now()
  where status in ('pending', 'retry_scheduled') and channel <> 'push' and provider is null;
  with picked as (
    select d.id from public.notification_deliveries d
    where d.status in ('pending', 'retry_scheduled') and coalesce(d.next_attempt_at, now()) <= now()
    order by d.created_at limit least(greatest(coalesce(p_limit, 50), 1), 200) for update skip locked),
  upd as (
    update public.notification_deliveries d set attempts = d.attempts + 1, status = 'pending', next_attempt_at = now() + interval '10 minutes'
    from picked where d.id = picked.id
    returning d.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'channel', d.channel, 'provider', d.provider, 'title', n.title, 'body', n.body,
      'priority', n.priority, 'notification_id', n.id, 'ref_type', n.ref_type, 'ref_id', n.ref_id,
      'tokens', case when d.channel = 'push' then (select coalesce(jsonb_agg(t.token), '[]'::jsonb) from public.push_tokens t
                  where t.company_id = d.company_id and t.user_id = d.user_id and t.revoked_at is null) end,
      'phone', case when d.channel in ('sms', 'whatsapp') then (select p.phone from public.notification_preferences p where p.company_id = d.company_id and p.user_id = d.user_id) end,
      'email', case when d.channel = 'email' then (select p.email from public.notification_preferences p where p.company_id = d.company_id and p.user_id = d.user_id) end)), '[]'::jsonb)
  into v
  from upd d join public.notifications n on n.id = d.notification_id;
  return v;
end;
$$;

-- Résultat rapporté par le service. « confirmed » uniquement sur confirmation du prestataire.
-- Échec → nouvelle tentative espacée (5, 20, 80 min…) jusqu'à 5 essais, puis échec définitif.
create or replace function public.notification_dispatch_report(p_id uuid, p_status text, p_provider_ref text default null, p_error text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  d public.notification_deliveries;
begin
  if p_status not in ('sent', 'confirmed', 'failed') then raise exception 'Statut d''envoi invalide.' using errcode = '22023'; end if;
  select * into d from public.notification_deliveries where id = p_id for update;
  if d.id is null then raise exception 'Envoi introuvable.' using errcode = 'P0002'; end if;
  if p_status = 'failed' then
    update public.notification_deliveries set error = left(p_error, 500),
      status = case when attempts >= 5 then 'failed' else 'retry_scheduled' end,
      next_attempt_at = case when attempts >= 5 then null else now() + make_interval(mins => (5 * power(4, attempts - 1))::int) end
    where id = p_id;
  else
    update public.notification_deliveries set status = p_status, provider_ref = coalesce(p_provider_ref, provider_ref), error = null, next_attempt_at = null,
      sent_at = coalesce(sent_at, now()), confirmed_at = case when p_status = 'confirmed' then now() end
    where id = p_id;
  end if;
  return 'ok';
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
    'public.notification_update(uuid, jsonb)', 'public.comment_create(uuid, jsonb)', 'public.operation_comments_list(uuid, text, uuid)',
    'public.notifications_list(uuid, int)', 'public.notifications_scan(uuid, boolean)', 'public.notification_preferences_get(uuid)',
    'public.notification_preferences_save(uuid, jsonb)', 'public.notification_settings_get(uuid)', 'public.notification_settings_save(uuid, jsonb)',
    'public.notification_deliveries_list(uuid, boolean)', 'public.push_token_register(uuid, text, text, text)', 'public.push_token_revoke(uuid, text)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array['public.notification_dispatch_claim(int)', 'public.notification_dispatch_report(uuid, text, text, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  -- Fonctions internes qui prennent une entreprise ou un utilisateur en paramètre : jamais appelables directement.
  foreach f in array array[
    'app.notif_settings(uuid)', 'app.notif_recipients(uuid, text[], uuid, uuid)', 'app.notif_member_name(uuid)', 'app.notif_deliver(public.notifications)',
    'app.notify(uuid, text, text, text, text, text, text, uuid, uuid[], text, jsonb)', 'app.notif_resolve(uuid, text)', 'app.ref_owner(uuid, text, uuid)',
    'app.can_see_ref_for(uuid, uuid, text, uuid)', 'app.notif_scan_situations(uuid)', 'app.notifications_scan_company(uuid)', 'app.notifications_scan_all()',
    'app.op_comment_create(uuid, jsonb)', 'app.op_notification_update(uuid, jsonb)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end;
$grants$;

-- ---------------------------------------------------------------------
-- 15. Contrôle automatique toutes les heures (pg_cron), si l'extension est disponible.
-- ---------------------------------------------------------------------
do $cron$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      create extension if not exists pg_cron;
      perform cron.unschedule(jobid) from cron.job where jobname = 'cacao-notifications-scan';
      perform cron.schedule('cacao-notifications-scan', '7 * * * *', 'select app.notifications_scan_all()');
    exception when others then raise notice 'pg_cron non activé : %', sqlerrm;
    end;
  end if;
end;
$cron$;
