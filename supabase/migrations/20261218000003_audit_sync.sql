-- =====================================================================
-- CACAO PROFIT — Migration 3 : journal d'audit automatique et
-- réception idempotente des opérations synchronisées hors connexion.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Audit : qui, quand, quoi, valeurs avant / après, appareil.
-- ---------------------------------------------------------------------
create or replace function app.audit_row()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_company uuid;
  v_record text;
  v_changed text[];
  v_device text;
begin
  v_company := case
    when tg_table_name = 'companies' then (v_row ->> 'id')::uuid
    else nullif(v_row ->> 'company_id', '')::uuid
  end;
  v_record := coalesce(v_row ->> 'id', v_row ->> 'company_id', v_row ->> 'role_id');

  if tg_op = 'UPDATE' then
    select array_agg(key order by key) into v_changed
    from jsonb_each(v_new) n
    where n.value is distinct from v_old -> n.key and n.key <> 'updated_at';
    if v_changed is null then
      return new; -- aucune modification réelle
    end if;
  end if;

  v_device := coalesce(
    nullif(current_setting('app.device_id', true), ''),
    nullif((nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-device-id'), '')
  );

  insert into public.audit_logs (company_id, table_name, record_id, action, old_data, new_data,
                                 changed_fields, actor_id, device_id, reason)
  values (v_company, tg_table_name, coalesce(v_record, '?'), lower(tg_op), v_old, v_new,
          v_changed, auth.uid(), v_device, nullif(current_setting('app.audit_reason', true), ''));

  return coalesce(new, old);
end;
$$;

create trigger audit_companies after insert or update or delete on public.companies
  for each row execute function app.audit_row();
create trigger audit_company_settings after insert or update or delete on public.company_settings
  for each row execute function app.audit_row();
create trigger audit_company_users after insert or update or delete on public.company_users
  for each row execute function app.audit_row();
create trigger audit_roles after insert or update or delete on public.roles
  for each row execute function app.audit_row();
create trigger audit_user_devices after update on public.user_devices
  for each row execute function app.audit_row();
create trigger audit_exchange_rates after insert or update or delete on public.exchange_rates
  for each row execute function app.audit_row();

-- role_permissions n'a pas d'id : on journalise au niveau du rôle.
create or replace function app.audit_role_permission()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_role uuid := coalesce(new.role_id, old.role_id);
  v_company uuid;
begin
  select company_id into v_company from public.roles where id = v_role;
  if v_company is null then
    return coalesce(new, old); -- modèles système : pas d'entreprise concernée
  end if;
  insert into public.audit_logs (company_id, table_name, record_id, action, old_data, new_data, actor_id)
  values (v_company, 'role_permissions', v_role::text, lower(tg_op),
          case when tg_op = 'DELETE' then to_jsonb(old) end,
          case when tg_op = 'INSERT' then to_jsonb(new) end,
          auth.uid());
  return coalesce(new, old);
end;
$$;

create trigger audit_role_permissions after insert or delete on public.role_permissions
  for each row execute function app.audit_role_permission();

-- ---------------------------------------------------------------------
-- Annulation d'un taux de change (jamais de suppression ni de modification)
-- ---------------------------------------------------------------------
create or replace function public.cancel_exchange_rate(p_rate uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.exchange_rates where id = p_rate and cancelled_at is null;
  if v_company is null or not app.has_permission(v_company, 'exchange_rates.manage') then
    raise exception 'Taux introuvable ou action non autorisée.' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Le motif d''annulation est obligatoire.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', btrim(p_reason), true);
  update public.exchange_rates
     set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = btrim(p_reason)
   where id = p_rate;
end;
$$;

revoke all on function public.cancel_exchange_rate(uuid, text) from public, anon;
grant execute on function public.cancel_exchange_rate(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Gestionnaires d'opérations synchronisées
-- Chaque type d'opération a sa fonction ; elle revalide tout côté serveur.
-- Lever SQLSTATE 'CP409' signale un CONFLIT (à arbitrer), toute autre erreur un REJET.
-- ---------------------------------------------------------------------
create or replace function app.op_exchange_rate_create(p_company uuid, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if not app.has_permission(p_company, 'exchange_rates.manage') then
    raise exception 'Permission « exchange_rates.manage » requise.' using errcode = '42501';
  end if;
  insert into public.exchange_rates (id, company_id, from_currency, to_currency, rate, rate_date, source, created_by)
  values (
    (p_payload ->> 'id')::uuid,
    p_company,
    (p_payload ->> 'from_currency')::public.currency_code,
    (p_payload ->> 'to_currency')::public.currency_code,
    (p_payload ->> 'rate')::numeric,
    (p_payload ->> 'rate_date')::date,
    coalesce(p_payload ->> 'source', 'manuel'),
    auth.uid()
  );
  return 'Taux enregistré.';
end;
$$;

-- ---------------------------------------------------------------------
-- Point d'entrée unique de la synchronisation : sync_push(lot d'opérations)
-- Garanties : idempotence par id, traitement dans l'ordre, chaque opération
-- isolée (une erreur n'annule pas les autres), dépendances vérifiées,
-- appartenance vérifiée à partir de auth.uid().
-- ---------------------------------------------------------------------
create or replace function public.sync_push(p_ops jsonb, p_device_id text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_op jsonb;
  v_id uuid;
  v_company uuid;
  v_type text;
  v_deps uuid[];
  v_existing public.sync_operations;
  v_status public.sync_status;
  v_message text;
  v_results jsonb := '[]'::jsonb;
  v_missing int;
begin
  if v_user is null then
    raise exception 'Authentification requise.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_ops) <> 'array' then
    raise exception 'Format invalide : tableau d''opérations attendu.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_ops) > 200 then
    raise exception 'Lot trop volumineux (200 opérations maximum).' using errcode = '22023';
  end if;
  -- Appareil révoqué (téléphone perdu) : plus aucune synchronisation.
  if p_device_id is not null and exists (
    select 1 from public.user_devices where id::text = p_device_id and revoked_at is not null
  ) then
    raise exception 'Cet appareil a été révoqué.' using errcode = '42501';
  end if;
  perform set_config('app.device_id', coalesce(p_device_id, ''), true);

  for v_op in select * from jsonb_array_elements(p_ops) loop
    v_status := null;
    v_message := null;
    begin
      v_id := (v_op ->> 'id')::uuid;
      v_company := (v_op ->> 'company_id')::uuid;
      v_type := v_op ->> 'type';
      v_deps := coalesce(
        (select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(v_op -> 'depends_on', '[]'))),
        '{}');
    exception when others then
      v_results := v_results || jsonb_build_object('id', v_op ->> 'id', 'status', 'rejected',
                                                   'message', 'Opération mal formée.');
      continue;
    end;

    -- 1. Déjà reçue ? → réponse identique, aucun nouvel enregistrement.
    select * into v_existing from public.sync_operations where id = v_id;
    if found then
      if v_existing.user_id <> v_user then
        v_results := v_results || jsonb_build_object('id', v_id, 'status', 'rejected',
                                                     'message', 'Identifiant d''opération déjà utilisé.');
      elsif v_existing.status = 'applied' then
        v_results := v_results || jsonb_build_object('id', v_id, 'status', 'duplicate', 'message', v_existing.message);
      else
        v_results := v_results || jsonb_build_object('id', v_id, 'status', v_existing.status, 'message', v_existing.message);
      end if;
      continue;
    end if;

    -- 2. Appartenance vérifiée côté serveur.
    if not app.is_member(v_company) then
      -- Pas d'enregistrement : on ne crée aucune trace dans une entreprise étrangère.
      v_results := v_results || jsonb_build_object('id', v_id, 'status', 'rejected',
                                                   'message', 'Accès refusé à cette entreprise.');
      continue;
    end if;

    -- 3. Dépendances : toutes doivent avoir été appliquées.
    select count(*) into v_missing
    from unnest(v_deps) d
    where not exists (select 1 from public.sync_operations s where s.id = d and s.status = 'applied');
    if v_missing > 0 then
      v_status := 'conflict';
      v_message := 'Dépendance non synchronisée.';
    else
      -- 4. Application dans un sous-bloc : une erreur n'annule que cette opération.
      begin
        case v_type
          when 'exchange_rate.create' then
            v_message := app.op_exchange_rate_create(v_company, coalesce(v_op -> 'payload', '{}'));
          else
            raise exception 'Type d''opération inconnu : %', v_type using errcode = '22023';
        end case;
        v_status := 'applied';
      exception
        when sqlstate 'CP409' then
          v_status := 'conflict';
          v_message := sqlerrm;
        when others then
          v_status := 'rejected';
          v_message := sqlerrm;
      end;
    end if;

    insert into public.sync_operations (id, company_id, user_id, device_id, op_type, payload,
                                        depends_on, client_created_at, status, message)
    values (v_id, v_company, v_user, p_device_id, coalesce(v_type, '?'), coalesce(v_op -> 'payload', '{}'),
            v_deps, coalesce((v_op ->> 'created_at')::timestamptz, now()), v_status, v_message);

    v_results := v_results || jsonb_build_object('id', v_id, 'status', v_status, 'message', v_message);
  end loop;

  return v_results;
end;
$$;

revoke all on function public.sync_push(jsonb, text) from public, anon;
grant execute on function public.sync_push(jsonb, text) to authenticated;
revoke all on function app.op_exchange_rate_create(uuid, jsonb) from public;
