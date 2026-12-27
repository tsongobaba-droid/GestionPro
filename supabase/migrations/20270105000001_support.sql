-- =====================================================================
-- CACAO PROFIT — Prompt 17, partie 2 : centre d'assistance.
-- Une demande n'est visible que par son auteur et par le support de KING TECH SOLUTIONS (permission « support.manage »).
-- Le support ne voit aucune donnée de l'entreprise : seulement ce que la personne écrit et joint. L'accès de diagnostic
-- reste celui du Prompt 14 (accord du propriétaire, durée limitée, journal).
-- Tables fermées : tout passe par des fonctions.
-- =====================================================================
alter table public.platform_admins drop constraint platform_admins_permissions_check;
alter table public.platform_admins add constraint platform_admins_permissions_check
  check (permissions <@ array['billing.read', 'billing.plans', 'billing.payments', 'billing.promotions', 'billing.settings', 'billing.subscriptions',
                              'security.read', 'security.manage', 'support.manage']);
alter table public.platform_admins alter column permissions set default array['billing.read', 'billing.plans', 'billing.payments', 'billing.promotions',
  'billing.settings', 'billing.subscriptions', 'security.read', 'security.manage', 'support.manage'];
update public.platform_admins set permissions = permissions || array['support.manage']
where permissions @> array['billing.settings', 'security.read', 'security.manage'];

-- ---------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------
create table public.support_settings (
  singleton          boolean primary key default true check (singleton),
  -- Objectifs internes en heures ; vide = pas d'objectif. Jamais montrés au client sauf si show_targets est activé.
  first_reply_hours  jsonb not null default '{"low": null, "normal": null, "high": null, "urgent": null}'::jsonb,
  resolution_hours   jsonb not null default '{"low": null, "normal": null, "high": null, "urgent": null}'::jsonb,
  default_priority   jsonb not null default '{}'::jsonb,
  show_targets       boolean not null default false,
  auto_close_days    int check (auto_close_days between 1 and 365),
  updated_at         timestamptz not null default now(),
  updated_by         uuid
);
insert into public.support_settings default values;

create table public.support_tickets (
  id              uuid primary key,
  number          text not null unique,
  company_id      uuid not null references public.companies (id) on delete cascade,
  created_by      uuid not null references auth.users (id) on delete cascade,
  category        text not null check (category in ('login', 'purchase', 'stock', 'drying', 'finance', 'sync', 'subscription', 'training', 'suggestion', 'other')),
  subject         text not null check (char_length(btrim(subject)) between 3 and 120),
  priority        text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  status          text not null default 'new' check (status in ('new', 'in_progress', 'waiting', 'resolved', 'closed')),
  assigned_to     uuid references auth.users (id) on delete set null,
  tech            jsonb,
  first_reply_at  timestamptz,
  resolved_at     timestamptz,
  closed_at       timestamptz,
  reopened_count  int not null default 0,
  score           int check (score between 1 and 5),
  score_comment   text check (char_length(score_comment) <= 500),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index support_tickets_company_idx on public.support_tickets (company_id);
create index support_tickets_author_idx on public.support_tickets (created_by, created_at desc);
create index support_tickets_assigned_idx on public.support_tickets (assigned_to);
create index support_tickets_status_idx on public.support_tickets (status, created_at);

create table public.support_messages (
  id          uuid primary key,
  ticket_id   uuid not null references public.support_tickets (id) on delete cascade,
  author_id   uuid references auth.users (id) on delete set null,
  side        text not null check (side in ('user', 'support', 'internal')),
  body        text not null check (char_length(btrim(body)) between 1 and 4000),
  attachment  text check (char_length(attachment) <= 300),
  created_at  timestamptz not null default now()
);
create index support_messages_ticket_idx on public.support_messages (ticket_id, created_at);
create index support_messages_author_idx on public.support_messages (author_id);
create index support_messages_attachment_idx on public.support_messages (attachment) where attachment is not null;

create table public.support_events (
  id          bigint generated always as identity primary key,
  ticket_id   uuid not null references public.support_tickets (id) on delete cascade,
  actor_id    uuid references auth.users (id) on delete set null,
  kind        text not null check (kind in ('created', 'status', 'priority', 'assigned', 'reopened', 'scored')),
  old_value   text,
  new_value   text,
  created_at  timestamptz not null default now()
);
create index support_events_ticket_idx on public.support_events (ticket_id, created_at);
create index support_events_actor_idx on public.support_events (actor_id);

create sequence public.support_ticket_seq;

do $rls$
declare
  t text;
begin
  foreach t in array array['support_settings', 'support_tickets', 'support_messages', 'support_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end;
$rls$;
revoke all on sequence public.support_ticket_seq from public, anon, authenticated;

-- Les demandes appartiennent à leur auteur : elles ne figurent pas dans l'export de l'entreprise.
create or replace function app.export_tables()
returns text[] language sql stable security definer set search_path = '' as $$
  select array_agg(c.table_name::text order by c.table_name) from information_schema.columns c join information_schema.tables t
    on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
  where c.table_schema = 'public' and c.column_name = 'company_id'
    and c.table_name not in ('push_tokens', 'notifications', 'notification_deliveries', 'notification_scan_runs', 'notification_preferences', 'sync_operations',
      'security_events', 'billing_admin_log', 'company_counters', 'user_devices', 'support_access', 'intelligence_queries', 'support_tickets');
$$;

-- ---------------------------------------------------------------------
-- 2. Captures d'écran : dossier privé de la personne, lisible par le support seulement si jointe à une demande
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('support-files', 'support-files', false, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create or replace function app.support_file_attached(p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.platform_can('support.manage') and exists (select 1 from public.support_messages where attachment = p_path);
$$;
create policy support_files_read on storage.objects for select to authenticated
  using (bucket_id = 'support-files' and ((storage.foldername(name))[1] = (select auth.uid())::text or app.support_file_attached(name)));
create policy support_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'support-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------------
-- 3. Fonctions internes
-- ---------------------------------------------------------------------
create or replace function app.support_attachment(p_path text)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if nullif(btrim(p_path), '') is null then return null; end if;
  if split_part(p_path, '/', 1) <> auth.uid()::text or not exists (select 1 from storage.objects where bucket_id = 'support-files' and name = p_path) then
    raise exception 'Image introuvable : ajoutez-la de nouveau.' using errcode = '22023';
  end if;
  return p_path;
end;
$$;

-- Informations techniques : liste fermée, textes courts. Tout le reste est ignoré.
create or replace function app.support_tech(p_tech jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select nullif(coalesce(jsonb_object_agg(key, left(value, 200)), '{}'::jsonb), '{}'::jsonb)
  from jsonb_each_text(case when jsonb_typeof(p_tech) = 'object' then p_tech else '{}'::jsonb end)
  where key in ('app_version', 'platform', 'os_version', 'device', 'screen', 'unsent') and nullif(btrim(value), '') is not null;
$$;

create or replace function app.support_tell_user(t public.support_tickets, p_title text, p_body text, p_key text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.notify(t.company_id, 'support.reply', 'admin', 'attention', p_title, p_body, 'support', t.id, array[t.created_by], 'support:' || t.id || ':' || p_key);
end;
$$;

create or replace function app.support_set_status(p_ticket uuid, p_status text)
returns public.support_tickets language plpgsql security definer set search_path = '' as $$
declare
  t public.support_tickets;
begin
  select * into strict t from public.support_tickets where id = p_ticket for update;
  if t.status = p_status then return t; end if;
  insert into public.support_events (ticket_id, actor_id, kind, old_value, new_value)
  values (t.id, auth.uid(), case when t.status in ('resolved', 'closed') and p_status not in ('resolved', 'closed') then 'reopened' else 'status' end, t.status, p_status);
  update public.support_tickets set status = p_status, updated_at = now(),
    reopened_count = reopened_count + case when t.status in ('resolved', 'closed') and p_status not in ('resolved', 'closed') then 1 else 0 end,
    resolved_at = case when p_status = 'resolved' then now() when p_status = 'closed' then coalesce(resolved_at, now()) else null end,
    closed_at = case when p_status = 'closed' then now() end
  where id = t.id returning * into t;
  return t;
end;
$$;

-- Fermeture des demandes résolues sans réponse du client, si KING TECH l'a réglée.
create or replace function app.support_auto_close()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_days int := (select auto_close_days from public.support_settings);
begin
  if v_days is null then return; end if;
  with c as (update public.support_tickets set status = 'closed', closed_at = now(), updated_at = now()
             where status = 'resolved' and resolved_at < now() - make_interval(days => v_days) returning id)
  insert into public.support_events (ticket_id, kind, old_value, new_value) select id, 'status', 'resolved', 'closed' from c;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Côté utilisateur
-- ---------------------------------------------------------------------
create or replace function public.support_ticket_create(p_company uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (p_data ->> 'id')::uuid;
  t public.support_tickets;
  v_steps text := nullif(btrim(p_data ->> 'steps'), '');
begin
  -- Un membre peut demander de l'aide même si l'abonnement a expiré.
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  if v_id is null then raise exception 'Identifiant manquant.' using errcode = '22023'; end if;
  select * into t from public.support_tickets where id = v_id;
  if t.id is not null then
    if t.created_by <> auth.uid() then raise exception 'Identifiant déjà utilisé.' using errcode = '42501'; end if;
    return jsonb_build_object('id', t.id, 'number', t.number); -- renvoi après une coupure : pas de doublon
  end if;
  if (select count(*) from public.support_tickets where created_by = auth.uid() and created_at > now() - interval '1 day') >= 10 then
    raise exception 'Maximum 10 demandes par jour. Ajoutez un message à une demande existante.' using errcode = 'P0001';
  end if;
  if char_length(btrim(coalesce(p_data ->> 'description', ''))) < 10 then raise exception 'Décrivez le problème en quelques mots (10 caractères au moins).' using errcode = '22023'; end if;
  insert into public.support_tickets (id, number, company_id, created_by, category, subject, priority, tech)
  values (v_id, 'AS-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.support_ticket_seq')::text, 5, '0'), p_company, auth.uid(),
          p_data ->> 'category', btrim(p_data ->> 'subject'),
          coalesce((select default_priority ->> (p_data ->> 'category') from public.support_settings), 'normal'),
          case when (p_data ->> 'tech_consent')::boolean then app.support_tech(p_data -> 'tech') end)
  returning * into t;
  insert into public.support_messages (id, ticket_id, author_id, side, body, attachment)
  values (gen_random_uuid(), t.id, auth.uid(), 'user',
          left(btrim(p_data ->> 'description') || coalesce(chr(10) || chr(10) || 'Ce que je faisais : ' || v_steps, ''), 4000), app.support_attachment(p_data ->> 'attachment'));
  insert into public.support_events (ticket_id, actor_id, kind, new_value) values (t.id, auth.uid(), 'created', t.category);
  return jsonb_build_object('id', t.id, 'number', t.number);
end;
$$;

create or replace function public.support_my_tickets(p_company uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  perform app.support_auto_close();
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.updated_at desc), '[]'::jsonb) from (
    select t.id, t.number, t.category, t.subject, t.status, t.created_at, t.updated_at,
      (select m.side from public.support_messages m where m.ticket_id = t.id and m.side <> 'internal' order by m.created_at desc, m.id limit 1) as last_side
    from public.support_tickets t where t.company_id = p_company and t.created_by = auth.uid() order by t.updated_at desc limit 100) x);
end;
$$;

-- Même lecture pour les deux côtés ; notes internes, historique et informations techniques réservés au support.
create or replace function public.support_ticket_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.support_tickets;
  s public.support_settings;
  v_agent boolean := app.platform_can('support.manage');
begin
  select * into t from public.support_tickets where id = p_id;
  if t.id is null or not (v_agent or (t.created_by = auth.uid() and app.is_member(t.company_id))) then
    raise exception 'Demande introuvable.' using errcode = '42501';
  end if;
  select * into s from public.support_settings;
  return jsonb_build_object('id', t.id, 'number', t.number, 'category', t.category, 'subject', t.subject, 'status', t.status, 'created_at', t.created_at,
    'resolved_at', t.resolved_at, 'score', t.score, 'score_comment', t.score_comment, 'mine', t.created_by = auth.uid(),
    'target_hours', case when s.show_targets then s.first_reply_hours -> t.priority end,
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'side', m.side, 'body', m.body, 'attachment', m.attachment, 'created_at', m.created_at,
        'author', case when m.side = 'user' or v_agent then app.notif_member_name(m.author_id) else 'KING TECH SOLUTIONS' end) order by m.created_at, m.id), '[]'::jsonb)
      from public.support_messages m where m.ticket_id = t.id and (v_agent or m.side <> 'internal')))
    || case when v_agent then jsonb_build_object('priority', t.priority, 'assigned_to', t.assigned_to, 'assigned_name', app.notif_member_name(t.assigned_to),
      'company', (select name from public.companies where id = t.company_id), 'company_id', t.company_id, 'author', app.notif_member_name(t.created_by),
      'tech', t.tech, 'first_reply_at', t.first_reply_at, 'reopened_count', t.reopened_count,
      'events', (select coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'old', case when e.kind = 'assigned' then app.notif_member_name(app.try_uuid(e.old_value)) else e.old_value end,
          'new', case when e.kind = 'assigned' then app.notif_member_name(app.try_uuid(e.new_value)) else e.new_value end,
          'at', e.created_at, 'actor', app.notif_member_name(e.actor_id)) order by e.id), '[]'::jsonb) from public.support_events e where e.ticket_id = t.id)) else '{}'::jsonb end;
end;
$$;

create or replace function public.support_ticket_reply(p_ticket uuid, p_id uuid, p_body text, p_attachment text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  t public.support_tickets;
begin
  select * into t from public.support_tickets where id = p_ticket and created_by = auth.uid() for update;
  if t.id is null or not app.is_member(t.company_id) then raise exception 'Demande introuvable.' using errcode = '42501'; end if;
  if exists (select 1 from public.support_messages where id = p_id and ticket_id = t.id) then return; end if;
  if t.status = 'closed' then raise exception 'Cette demande est fermée. Créez-en une nouvelle.' using errcode = 'P0001'; end if;
  if (select count(*) from public.support_messages where ticket_id = t.id and side = 'user' and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Trop de messages en une heure. Réessayez plus tard.' using errcode = 'P0001';
  end if;
  insert into public.support_messages (id, ticket_id, author_id, side, body, attachment) values (p_id, t.id, auth.uid(), 'user', btrim(p_body), app.support_attachment(p_attachment));
  update public.support_tickets set updated_at = now() where id = t.id;
  if t.status = 'waiting' then perform app.support_set_status(t.id, 'in_progress'); end if;
end;
$$;

-- La personne confirme que le problème est réglé (et peut noter), ou rouvre la demande.
create or replace function public.support_ticket_confirm(p_ticket uuid, p_solved boolean, p_score int default null, p_comment text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  t public.support_tickets;
begin
  select * into t from public.support_tickets where id = p_ticket and created_by = auth.uid() for update;
  if t.id is null or not app.is_member(t.company_id) then raise exception 'Demande introuvable.' using errcode = '42501'; end if;
  if not p_solved then
    if t.status <> 'resolved' then raise exception 'Seule une demande marquée « Résolu » peut être rouverte.' using errcode = 'P0001'; end if;
    perform app.support_set_status(t.id, 'in_progress');
    return;
  end if;
  perform app.support_set_status(t.id, 'closed');
  if p_score is not null then
    update public.support_tickets set score = p_score, score_comment = nullif(btrim(p_comment), '') where id = t.id;
    insert into public.support_events (ticket_id, actor_id, kind, new_value) values (t.id, auth.uid(), 'scored', p_score::text);
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Côté KING TECH SOLUTIONS
-- ---------------------------------------------------------------------
create or replace function public.admin_support_list(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_status text := nullif(p_filters ->> 'status', '');
  v_mine boolean := coalesce((p_filters ->> 'mine')::boolean, false);
  s public.support_settings;
begin
  perform app.platform_assert('support.manage');
  perform app.support_auto_close();
  select * into s from public.support_settings;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.rank, x.created_at), '[]'::jsonb) from (
    select t.id, t.number, t.category, t.subject, t.status, t.priority, t.created_at, t.updated_at, c.name as company, app.notif_member_name(t.created_by) as author,
      t.assigned_to, app.notif_member_name(t.assigned_to) as assigned_name,
      (t.first_reply_at is null and t.status in ('new', 'in_progress') and t.created_at + make_interval(hours => (s.first_reply_hours ->> t.priority)::int) < now())
        or (t.status not in ('resolved', 'closed') and t.created_at + make_interval(hours => (s.resolution_hours ->> t.priority)::int) < now()) as late,
      case t.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end as rank
    from public.support_tickets t join public.companies c on c.id = t.company_id
    where (case when v_status is null or v_status = 'open' then t.status not in ('resolved', 'closed') when v_status = 'all' then true else t.status = v_status end)
      and (not v_mine or t.assigned_to = auth.uid())
      and (nullif(p_filters ->> 'category', '') is null or t.category = p_filters ->> 'category')
    order by rank, t.created_at limit 200) x);
end;
$$;

create or replace function public.admin_support_reply(p_ticket uuid, p_id uuid, p_body text, p_internal boolean default false, p_status text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  t public.support_tickets;
begin
  perform app.platform_assert('support.manage');
  select * into t from public.support_tickets where id = p_ticket for update;
  if t.id is null then raise exception 'Demande introuvable.' using errcode = 'P0002'; end if;
  if exists (select 1 from public.support_messages where id = p_id and ticket_id = t.id) then return; end if;
  if t.status = 'closed' and not p_internal then raise exception 'Demande fermée : rouvrez-la avant de répondre.' using errcode = 'P0001'; end if;
  if p_status is not null and (p_internal or p_status not in ('in_progress', 'waiting', 'resolved')) then raise exception 'Statut non valable pour une réponse.' using errcode = '22023'; end if;
  insert into public.support_messages (id, ticket_id, author_id, side, body) values (p_id, t.id, auth.uid(), case when p_internal then 'internal' else 'support' end, btrim(p_body));
  if p_internal then return; end if;
  update public.support_tickets set first_reply_at = coalesce(first_reply_at, now()), updated_at = now() where id = t.id;
  if t.assigned_to is null then perform public.admin_support_update(t.id, jsonb_build_object('assigned_to', auth.uid())); end if;
  t := app.support_set_status(t.id, coalesce(p_status, case when t.status = 'new' then 'in_progress' else t.status end));
  perform app.support_tell_user(t, 'Réponse à votre demande ' || t.number, case t.status when 'resolved' then 'Le support pense avoir réglé le problème. Ouvrez la demande pour confirmer.'
    when 'waiting' then 'Le support a besoin d''une précision. Ouvrez la demande pour répondre.' else 'Ouvrez la demande pour lire la réponse.' end, p_id::text);
end;
$$;

create or replace function public.admin_support_update(p_ticket uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  t public.support_tickets;
  v_agent uuid;
begin
  perform app.platform_assert('support.manage');
  select * into t from public.support_tickets where id = p_ticket for update;
  if t.id is null then raise exception 'Demande introuvable.' using errcode = 'P0002'; end if;
  if p_data ? 'assigned_to' then
    v_agent := nullif(p_data ->> 'assigned_to', '')::uuid;
    if v_agent is not null and not exists (select 1 from public.platform_admins where user_id = v_agent and 'support.manage' = any (permissions)) then
      raise exception 'Cette personne ne fait pas partie du support.' using errcode = '22023';
    end if;
    if v_agent is distinct from t.assigned_to then
      update public.support_tickets set assigned_to = v_agent, updated_at = now() where id = t.id;
      insert into public.support_events (ticket_id, actor_id, kind, old_value, new_value) values (t.id, auth.uid(), 'assigned', t.assigned_to::text, v_agent::text);
    end if;
  end if;
  if p_data ? 'priority' and p_data ->> 'priority' is distinct from t.priority then
    update public.support_tickets set priority = p_data ->> 'priority', updated_at = now() where id = t.id;
    insert into public.support_events (ticket_id, actor_id, kind, old_value, new_value) values (t.id, auth.uid(), 'priority', t.priority, p_data ->> 'priority');
  end if;
  if p_data ? 'status' and p_data ->> 'status' <> t.status then
    if p_data ->> 'status' = 'new' then raise exception 'Une demande traitée ne redevient pas nouvelle.' using errcode = '22023'; end if;
    t := app.support_set_status(t.id, p_data ->> 'status');
    perform app.support_tell_user(t, 'Votre demande ' || t.number || ' a changé d''état', 'Ouvrez la demande pour voir où elle en est.', t.status || ':' || t.reopened_count);
  end if;
  perform app.billing_log('support.update', 'support_ticket', t.number, t.company_id, p_data);
end;
$$;

create or replace function public.admin_support_config()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.platform_assert('support.manage');
  return jsonb_build_object('settings', (select to_jsonb(s) - 'singleton' from public.support_settings s),
    'agents', (select coalesce(jsonb_agg(jsonb_build_object('id', user_id, 'name', coalesce(nullif(btrim(full_name), ''), app.notif_member_name(user_id), 'Administrateur')) order by user_id), '[]'::jsonb)
               from public.platform_admins where 'support.manage' = any (permissions)));
end;
$$;

create or replace function public.admin_support_settings_save(p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  k text;
  f text;
  v jsonb;
begin
  perform app.platform_assert('support.manage');
  foreach f in array array['first_reply_hours', 'resolution_hours'] loop
    for k, v in select * from jsonb_each(coalesce(p_data -> f, '{}'::jsonb)) loop
      if k not in ('low', 'normal', 'high', 'urgent') or not (jsonb_typeof(v) = 'null' or (jsonb_typeof(v) = 'number' and v::text ~ '^[0-9]{1,4}$' and v::text::int between 1 and 8760)) then
        raise exception 'Délai non valable : un nombre d''heures entre 1 et 8760, ou vide.' using errcode = '22023';
      end if;
    end loop;
  end loop;
  for k, v in select * from jsonb_each(coalesce(p_data -> 'default_priority', '{}'::jsonb)) loop
    if v #>> '{}' not in ('low', 'normal', 'high', 'urgent') then raise exception 'Priorité inconnue.' using errcode = '22023'; end if;
  end loop;
  update public.support_settings set first_reply_hours = first_reply_hours || coalesce(p_data -> 'first_reply_hours', '{}'::jsonb),
    resolution_hours = resolution_hours || coalesce(p_data -> 'resolution_hours', '{}'::jsonb),
    default_priority = default_priority || coalesce(p_data -> 'default_priority', '{}'::jsonb),
    show_targets = coalesce((p_data ->> 'show_targets')::boolean, show_targets),
    auto_close_days = case when p_data ? 'auto_close_days' then (p_data ->> 'auto_close_days')::int else auto_close_days end, updated_at = now(), updated_by = auth.uid();
  perform app.billing_log('support.settings', 'support_settings', '1', null, p_data);
end;
$$;

-- Indicateurs calculés sur les demandes créées pendant la période. Sans donnée, la valeur est vide : jamais zéro par défaut.
create or replace function public.admin_support_dashboard(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.platform_assert('support.manage');
  if p_from > p_to then raise exception 'Période invalide.' using errcode = '22023'; end if;
  return (with t as (select * from public.support_tickets where (created_at at time zone 'Africa/Lubumbashi')::date between p_from and p_to)
    select jsonb_build_object('received', count(*),
      'waiting', count(*) filter (where status in ('new', 'in_progress', 'waiting')), 'new', count(*) filter (where status = 'new'),
      'resolved', count(*) filter (where status in ('resolved', 'closed')),
      'first_reply_hours', round((avg(extract(epoch from first_reply_at - created_at)) / 3600)::numeric, 1), 'replied', count(first_reply_at),
      'resolution_hours', round((avg(extract(epoch from resolved_at - created_at)) / 3600)::numeric, 1),
      'reopen_pct', round(count(*) filter (where reopened_count > 0) * 100.0 / nullif(count(*) filter (where reopened_count > 0 or status in ('resolved', 'closed')), 0), 1),
      'score', round(avg(score), 1), 'scores', count(score),
      'categories', (select coalesce(jsonb_agg(jsonb_build_object('category', category, 'n', n) order by n desc, category), '[]'::jsonb) from (select category, count(*) n from t group by 1) c),
      'weeks', (select coalesce(jsonb_agg(jsonb_build_object('week', w, 'n', n) order by w), '[]'::jsonb)
                from (select date_trunc('week', created_at at time zone 'Africa/Lubumbashi')::date w, count(*) n from t group by 1) w)) from t);
end;
$$;

-- Compteur des nouvelles demandes sur l'accueil de KING TECH SOLUTIONS.
do $me$
declare
  src text := pg_get_functiondef('public.platform_me()'::regprocedure);
  n int := length(src);
begin
  src := replace(src, '''mfa'', app.has_mfa(auth.uid()),', '''mfa'', app.has_mfa(auth.uid()), ''tickets'', case when ''support.manage'' = any (v) then (select count(*) from public.support_tickets where status = ''new'') else 0 end,');
  if length(src) = n then raise exception 'Fonction inattendue'; end if;
  execute src;
end;
$me$;

do $grants$
declare
  r record;
begin
  for r in select p.oid::regprocedure::text as name, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where (n.nspname = 'public' and (p.proname ~ '^support_ticket_' or p.proname = 'support_my_tickets' or p.proname ~ '^admin_support_'))
              or (n.nspname = 'app' and p.proname ~ '^support_') loop
    execute format('revoke all on function %s from public, anon, authenticated', r.name);
    if r.nspname = 'public' or r.proname = 'support_file_attached' then execute format('grant execute on function %s to authenticated', r.name); end if;
  end loop;
end;
$grants$;
