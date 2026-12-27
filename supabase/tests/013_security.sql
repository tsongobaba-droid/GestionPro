-- =====================================================================
-- CACAO PROFIT — Tests du Prompt 14 : sécurité, confidentialité et protection des données.
-- Isolement entre entreprises sur TOUTES les tables, sessions révoquées, comptes désactivés,
-- double vérification, droits minimaux, journaux non modifiables, fichiers privés, export,
-- demandes, support autorisé, incidents. Tout est annulé à la fin (exception TESTS_OK).
-- Secrets et stockage du téléphone : packages/core/test/prompt14.test.ts ; restauration : scripts/restore-test.mjs.
-- =====================================================================
do $test$
declare
  k  uuid := 'ae000000-0000-4000-8000-000000000001'; -- administrateur KING TECH
  o  uuid := 'ae000000-0000-4000-8000-000000000002'; -- propriétaire A
  b  uuid := 'ae000000-0000-4000-8000-000000000003'; -- acheteur A
  a  uuid := 'ae000000-0000-4000-8000-000000000004'; -- administrateur A
  x  uuid := 'be000000-0000-4000-8000-000000000001'; -- propriétaire B
  so uuid := 'ae000000-0000-4000-9000-000000000002'; sb uuid := 'ae000000-0000-4000-9000-000000000003'; sb2 uuid := 'ae000000-0000-4000-9000-000000000013';
  db uuid := '01ae0000-0000-7000-8000-000000000001'; -- téléphone de l'acheteur
  s1 uuid := '01ae0000-0000-7000-8000-000000000011'; p1 uuid := '01ae0000-0000-7000-8000-000000000012'; opx uuid := '01ae0000-0000-7000-8000-000000000013';
  ca uuid; cb uuid; d1 uuid; za uuid; r_ach uuid; r_adm uuid; inc uuid; q uuid; sup uuid;
  r jsonb; t text; n bigint; total int := 0; cmd text;
  passed text[] := '{}';
begin
  create function pg_temp.as_user(u uuid) returns void language plpgsql as $f$
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  end $f$;
  create function pg_temp.as_system() returns void language plpgsql as $f$
  begin
    perform set_config('role', 'none', true);
    perform set_config('request.jwt.claims', '', true);
  end $f$;
  create function pg_temp.fails(p_sql text, p_expected text) returns boolean language plpgsql as $f$
  begin
    execute p_sql;
    return false;
  exception when others then
    if sqlerrm ilike '%' || p_expected || '%' then return true; end if;
    raise exception 'ÉCHEC: erreur inattendue pour [%] : %', p_sql, sqlerrm;
  end $f$;
  create function pg_temp.expect(p_got numeric, p_want numeric, p_what text) returns void language plpgsql as $f$
  begin
    if p_got is distinct from p_want then raise exception 'ÉCHEC: % : attendu %, obtenu %', p_what, p_want, p_got; end if;
  end $f$;
  create function pg_temp.expect_text(p_got text, p_want text, p_what text) returns void language plpgsql as $f$
  begin
    if p_got is distinct from p_want then raise exception 'ÉCHEC: % : attendu %, obtenu %', p_what, p_want, p_got; end if;
  end $f$;

  -- Connexion avec une vraie session (identifiant et niveau de vérification dans le jeton).
  create function pg_temp.as_session(u uuid, s uuid, p_aal text default 'aal1') returns void language plpgsql as $f$
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated', 'session_id', s, 'aal', p_aal)::text, true);
  end $f$;
  create function pg_temp.push(p_company uuid, p_type text, p_payload jsonb, p_op uuid, p_device uuid) returns text language sql as $f$
    select (r ->> 'status') || ' : ' || coalesce(r ->> 'message', '') from (select (public.sync_push(jsonb_build_array(jsonb_build_object('id', p_op, 'company_id', p_company,
      'type', p_type, 'created_at', now(), 'payload', p_payload, 'depends_on', '[]'::jsonb)), p_device::text)) -> 0 as r) s;
  $f$;

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, last_sign_in_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, '', '{}', jsonb_build_object('full_name', u.name), now(), now(), now()
  from (values (k, 'p14-k@cacao-profit.test', 'Admin KTS'), (o, 'p14-o@cacao-profit.test', 'Propriétaire A'), (b, 'p14-b@cacao-profit.test', 'Kahindo Acheteur'),
               (a, 'p14-a@cacao-profit.test', 'Administrateur A'), (x, 'p14-x@cacao-profit.test', 'Propriétaire B')) u(id, email, name);
  insert into auth.sessions (id, user_id, created_at, updated_at, aal) values (so, o, now(), now(), 'aal1'), (sb, b, now(), now(), 'aal1'), (sb2, b, now(), now(), 'aal1');
  insert into public.platform_admins (user_id) values (k);

  perform pg_temp.as_user(o);
  ca := public.create_company('Cacao P14 A', 'entreprise', 'USD');
  perform pg_temp.as_user(x);
  cb := public.create_company('Cacao P14 B', 'entreprise', 'USD');
  perform pg_temp.as_system();
  select id into r_ach from public.roles where company_id = ca and code = 'acheteur';
  select id into r_adm from public.roles where company_id = ca and code = 'administrateur';
  perform public.svc_add_member(o, ca, b, r_ach, 'Acheteur', null, null);
  perform public.svc_add_member(o, ca, a, r_adm, 'Administrateur', null, null);
  perform pg_temp.as_user(o);
  insert into public.depots (company_id, name, created_by) values (ca, 'Dépôt A', o) returning id into d1;
  insert into public.zones (company_id, name, code, created_by) values (ca, 'Oïcha', 'OIC', o) returning id into za;
  perform public.assign_zone(ca, b, za, true, null);
  perform public.assign_depot(ca, b, d1, true, null);
  perform public.save_finance_account(ca, null, jsonb_build_object('name', 'Caisse secrète', 'kind', 'caisse', 'currency', 'USD', 'opening_balance', '9000', 'opening_date', current_date::text));

  -- 1. Isolement : B parcourt TOUTES les tables rattachées à une entreprise, sans voir ni toucher une ligne de A
  perform pg_temp.as_user(b);
  t := pg_temp.push(ca, 'supplier.create', jsonb_build_object('id', s1, 'name', 'Fournisseur A', 'zone_id', za), s1, db);
  if t not like 'applied%' then raise exception 'ÉCHEC: fournisseur %', t; end if;
  t := pg_temp.push(ca, 'purchase.create', jsonb_build_object('id', p1, 'supplier_id', s1, 'zone_id', za, 'depot_id', d1, 'gross_kg', '100', 'unit_price', '1.3', 'currency', 'USD', 'humidity_pct', '12'), p1, db);
  if t not like 'applied%' then raise exception 'ÉCHEC: achat %', t; end if;
  perform pg_temp.as_user(x);
  for t in select c.table_name from information_schema.columns c join information_schema.tables y on y.table_schema = c.table_schema and y.table_name = c.table_name
             and y.table_type = 'BASE TABLE' where c.table_schema = 'public' and c.column_name = 'company_id' order by 1 loop
    total := total + 1;
    begin
      execute format('select count(*) from public.%I where company_id = $1', t) into n using ca;
      if n > 0 then raise exception 'ÉCHEC: B voit % ligne(s) de A dans %', n, t; end if;
    exception when insufficient_privilege then null; -- lecture directe interdite : encore mieux
    end;
    foreach cmd in array array[format('delete from public.%I where company_id = %L', t, ca), format('update public.%I set company_id = company_id where company_id = %L', t, ca)] loop
      begin
        execute cmd;
        get diagnostics n = row_count;
        if n > 0 then raise exception 'ÉCHEC: B modifie % dans %', n, t; end if;
      exception when insufficient_privilege then null;
      end;
    end loop;
  end loop;
  if total < 60 then raise exception 'ÉCHEC: seulement % tables contrôlées', total; end if;
  if pg_temp.push(ca, 'supplier.create', jsonb_build_object('id', opx, 'name', 'Intrus'), opx, null) not like 'rejected%' then raise exception 'ÉCHEC: B écrit chez A par la synchronisation'; end if;
  perform pg_temp.expect((select count(*) from public.notifications where company_id = ca), 0, 'notifications de A invisibles pour B');
  passed := passed || format('Test 1 : isolement vérifié sur %s tables (lecture, modification, suppression), la synchronisation et les notifications', total);

  -- 2. Un acheteur ne voit pas les finances
  perform pg_temp.as_user(b);
  foreach t in array array['opening_balance', 'account_ref', 'bank_name', 'holder_name'] loop
    if not pg_temp.fails(format('select %I from public.cash_accounts', t), 'permission denied') then raise exception 'ÉCHEC: % des caisses visible par un acheteur', t; end if;
  end loop;
  perform pg_temp.expect((select count(*) from public.finance_settings) + (select count(*) from public.staff_settings) + (select count(*) from public.analytics_settings) + (select count(*) from public.finance_movements) + (select count(*) from public.loans)
    + (select count(*) from public.finance_obligations), 0, 'finances invisibles pour l''acheteur');
  if not pg_temp.fails(format('select public.save_finance_account(%L, null, %L)', ca, '{"name":"X","kind":"caisse","currency":"USD"}'), 'Permission') then raise exception 'ÉCHEC: compte créé par un acheteur'; end if;
  if not pg_temp.fails(format('select public.company_export_start(%L)', ca), 'propriétaire') then raise exception 'ÉCHEC: export par un acheteur'; end if;
  passed := passed || text 'Test 2 : un acheteur ne voit ni caisses, ni mouvements, ni dettes, et ne peut pas exporter les données';

  -- 3. Session révoquée : plus aucun accès, tout de suite, même avec un jeton encore valide
  perform pg_temp.as_session(b, sb);
  r := public.device_register(ca, db, 'android', '0.1.0', 'Téléphone de Kahindo');
  if (r ->> 'revoked')::boolean or not app.is_member(ca) then raise exception 'ÉCHEC: session normale refusée'; end if;
  perform pg_temp.as_user(a);
  if not pg_temp.fails(format('select public.sessions_close(%L, %L)', ca, o), 'propriétaire') then raise exception 'ÉCHEC: administrateur qui déconnecte le propriétaire'; end if;
  perform public.device_revoke(ca, db, 'Téléphone volé');
  perform pg_temp.as_session(b, sb);
  if app.is_member(ca) or exists (select 1 from public.my_companies()) or exists (select 1 from public.suppliers) then raise exception 'ÉCHEC: session révoquée encore utilisable'; end if;
  if not pg_temp.fails('select api_guard.check_request()', 'SESSION_REVOQUEE') then raise exception 'ÉCHEC: requête acceptée après révocation'; end if;
  if not pg_temp.fails(format('update public.user_devices set revoked_at = null where id = %L', db), 'permission denied') then raise exception 'ÉCHEC: révocation annulée par l''utilisateur'; end if;
  perform pg_temp.as_session(b, sb2);
  if not app.is_member(ca) then raise exception 'ÉCHEC: autre appareil coupé à tort'; end if;
  r := public.device_register(ca, db, 'android');
  if not (r ->> 'revoked')::boolean or app.is_member(ca) then raise exception 'ÉCHEC: appareil révoqué reconnecté'; end if;
  perform pg_temp.as_user(b);
  if not pg_temp.fails(format('select public.sync_push(%L, %L)', '[]', db), 'révoqué') then raise exception 'ÉCHEC: envoi depuis un appareil révoqué'; end if;
  passed := passed || text 'Test 3 : téléphone volé révoqué → session fermée aussitôt (lecture et envoi), reconnexion du même appareil refusée, autre appareil intact';

  -- 4. Compte désactivé : sessions fermées, nouvelle connexion refusée ; réactivation
  perform pg_temp.as_system();
  insert into auth.sessions (id, user_id, created_at, updated_at, aal) values (sb, b, now(), now(), 'aal1');
  update public.company_users set status = 'suspended' where company_id = ca and user_id = b;
  perform pg_temp.expect((select count(*) from auth.sessions where user_id = b), 0, 'sessions du compte désactivé');
  if (select banned_until from auth.users where id = b) is null then raise exception 'ÉCHEC: connexion encore possible'; end if;
  update public.company_users set status = 'active' where company_id = ca and user_id = b;
  if (select banned_until from auth.users where id = b) is not null then raise exception 'ÉCHEC: compte réactivé mais bloqué'; end if;
  passed := passed || text 'Test 4 : compte désactivé → sessions fermées et nouvelle connexion refusée ; réactivation immédiate';

  -- 5. Double vérification : exigée si activée, et exigible par l'entreprise pour certains rôles
  perform pg_temp.as_session(o, so);
  if not pg_temp.fails(format('select public.company_security_save(%L, %L)', ca, '{"mfa_roles":["proprietaire"]}'), 'votre propre double vérification') then raise exception 'ÉCHEC: exigence sans double vérification'; end if;
  perform pg_temp.as_system();
  insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret) values (gen_random_uuid(), o, 'test', 'totp', 'verified', now(), now(), 'x');
  perform pg_temp.as_session(o, so);
  if app.is_member(ca) or not pg_temp.fails('select api_guard.check_request()', 'MFA_REQUISE') then raise exception 'ÉCHEC: accès sans le code'; end if;
  perform pg_temp.as_session(o, so, 'aal2');
  perform api_guard.check_request();
  perform public.company_security_save(ca, '{"mfa_roles":["proprietaire","administrateur"],"offline_max_days":15}');
  perform pg_temp.as_user(a);
  if (select writable from public.my_companies() where company_id = ca) then raise exception 'ÉCHEC: rôle sensible sans double vérification'; end if;
  if not pg_temp.fails(format('select public.sessions_close(%L, %L)', ca, b), 'double vérification') then raise exception 'ÉCHEC: action sensible sans double vérification'; end if;
  perform pg_temp.as_user(b);
  if not (select writable from public.my_companies() where company_id = ca) then raise exception 'ÉCHEC: acheteur de terrain bloqué par la double vérification'; end if;
  passed := passed || text 'Test 5 : double vérification contrôlée par le serveur, exigible pour les rôles sensibles sans gêner les acheteurs de terrain';

  -- 6. Droits minimaux : contrôle permanent de toute la base
  perform pg_temp.as_system();
  select string_agg(distinct table_name || ':' || privilege_type, ', ') into t from information_schema.role_table_grants where table_schema = 'public'
    and (grantee = 'anon' or (grantee = 'authenticated' and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES', 'DELETE') and table_name not in ('zones', 'depots')));
  if t is not null then raise exception 'ÉCHEC: droits excessifs : %', t; end if;
  select string_agg(c.relname, ', ') into t from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  if t is not null then raise exception 'ÉCHEC: tables sans RLS : %', t; end if;
  select string_agg(p.oid::regprocedure::text, ', ') into t from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname in ('public', 'app', 'api_guard') and p.prosecdef
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%');
  if t is not null then raise exception 'ÉCHEC: fonctions sans search_path : %', t; end if;
  select string_agg(p.oid::regprocedure::text, ', ') into t from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.prokind = 'f'
    and has_function_privilege('anon', p.oid, 'execute') and p.proname <> 'login_failed';
  if t is not null then raise exception 'ÉCHEC: fonctions ouvertes aux visiteurs : %', t; end if;
  select string_agg(p.oid::regprocedure::text, ', ') into t from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'app' and p.prosecdef and p.prorettype <> 'trigger'::regtype
    and has_function_privilege('authenticated', p.oid, 'execute') and not exists (select 1 from pg_policies y where coalesce(y.qual, '') || coalesce(y.with_check, '') like '%app.' || p.proname || '(%');
  if t is not null then raise exception 'ÉCHEC: fonctions internes appelables : %', t; end if;
  -- Le contrôle rapide d'une permission donne exactement le même résultat que le calcul complet, y compris ajouts et retraits individuels.
  update public.company_users set granted_permissions = array['finance.read'], denied_permissions = array['purchases.create'] where company_id = ca and user_id = b;
  select count(*) into n from public.company_users cu cross join public.permissions p
  where app.member_has(cu.user_id, cu.company_id, p.code) is distinct from (p.code = any (app.member_permissions(cu.user_id, cu.company_id)));
  perform pg_temp.expect(n, 0, 'écarts entre les deux calculs de permission');
  update public.company_users set granted_permissions = '{}', denied_permissions = '{}' where company_id = ca and user_id = b;
  passed := passed || text 'Test 6 : aucune table sans RLS, aucun droit excessif, une seule fonction ouverte aux visiteurs, fonctions internes fermées';

  -- 7. Fichiers : dossiers privés non publics, formats et tailles limités, dossier d'une autre entreprise refusé
  select string_agg(id, ', ') into t from storage.buckets where (public and id <> 'company-logos') or file_size_limit is null or file_size_limit > 5242880 or allowed_mime_types is null;
  if t is not null then raise exception 'ÉCHEC: stockage mal protégé : %', t; end if;
  insert into storage.objects (bucket_id, name) values ('payment-proofs', ca || '/preuve.jpg'), ('purchase-documents', ca || '/' || p1 || '/bon.jpg');
  perform pg_temp.as_user(x);
  perform pg_temp.expect((select count(*) from storage.objects where bucket_id in ('payment-proofs', 'purchase-documents')), 0, 'fichiers privés de A invisibles pour B');
  if not pg_temp.fails(format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'payment-proofs', ca || '/faux.jpg'), 'row-level security') then raise exception 'ÉCHEC: dépôt de fichier chez A'; end if;
  perform pg_temp.as_user(o);
  perform pg_temp.expect((select count(*) from storage.objects where bucket_id = 'payment-proofs' and name like ca || '/%'), 1, 'le propriétaire voit son fichier');
  passed := passed || text 'Test 7 : fichiers privés invisibles et inaccessibles pour une autre entreprise ; formats et tailles limités';

  -- 8. Journaux : actions tracées, aucune modification ni suppression, même par le service
  perform pg_temp.as_user(o);
  perform public.record_logout(ca, null);
  perform pg_temp.as_system();
  if not exists (select 1 from public.audit_logs where company_id = ca and table_name = 'purchases' and action = 'insert' and actor_id = b and record_id = p1::text and new_data is not null)
     or not exists (select 1 from public.audit_logs where company_id = ca and action = 'logout' and actor_id = o)
     or not exists (select 1 from public.audit_logs where company_id = ca and table_name = 'company_users' and action = 'update' and old_data is not null)
     or not exists (select 1 from public.security_events where kind = 'device.revoked' and user_id = b and actor_id = a) then raise exception 'ÉCHEC: action importante non journalisée'; end if;
  perform set_config('role', 'service_role', true);
  if not pg_temp.fails('update public.audit_logs set reason = null', 'ni modifiés ni supprimés') or not pg_temp.fails('delete from public.audit_logs', 'ni modifiés') then raise exception 'ÉCHEC: journal modifiable'; end if;
  if not pg_temp.fails('delete from public.security_events', 'ni modifiés ni supprimés') then raise exception 'ÉCHEC: événements supprimables'; end if;
  perform set_config('role', 'none', true);
  passed := passed || text 'Test 8 : achats, comptes, déconnexions et révocations journalisés ; journaux non modifiables même par le service';

  -- 9. Opération hors connexion contrôlée par le serveur : permission, prix et doublon
  perform pg_temp.as_user(b);
  if pg_temp.push(ca, 'finance.entry.create', jsonb_build_object('id', opx, 'kind', 'income', 'amount', '1000', 'currency', 'USD'), opx, null) not like 'rejected%' then raise exception 'ÉCHEC: recette falsifiée acceptée'; end if;
  if pg_temp.push(ca, 'purchase.create', jsonb_build_object('id', p1), p1, null) not like 'duplicate%' then raise exception 'ÉCHEC: doublon accepté'; end if;
  opx := gen_random_uuid();
  if pg_temp.push(ca, 'purchase.create', jsonb_build_object('id', opx, 'supplier_id', s1, 'zone_id', za, 'depot_id', d1, 'gross_kg', '-50', 'unit_price', '1', 'currency', 'USD'), opx, null) not like 'rejected%' then raise exception 'ÉCHEC: poids négatif accepté'; end if;
  passed := passed || text 'Test 9 : opérations hors connexion falsifiées, sans permission ou en double refusées à la synchronisation';

  -- 10. Force brute et abus d'API
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  for n in 1..6 loop perform public.login_failed('p14-b@cacao-profit.test'); end loop;
  perform public.login_failed('inconnu@cacao-profit.test');
  perform pg_temp.as_system();
  perform pg_temp.expect((select count(*) from public.notifications where user_id = b and code = 'security.failed_logins'), 1, 'utilisateur prévenu une seule fois');
  if exists (select 1 from public.security_events where details::text like '%p14-b@%') then raise exception 'ÉCHEC: identifiant en clair dans les événements'; end if;
  perform pg_temp.as_user(b);
  for n in 1..300 loop perform api_guard.check_request(); end loop;
  if not pg_temp.fails('select api_guard.check_request()', 'TROP_DE_REQUETES') then raise exception 'ÉCHEC: requêtes illimitées'; end if;
  passed := passed || text 'Test 10 : essais de mot de passe répétés signalés à l''utilisateur ; plus de 300 écritures par minute refusées';

  -- 11. Mes données : export complet réservé au propriétaire, demandes confirmées, rien n'est supprimé
  perform pg_temp.as_session(o, so, 'aal2');
  r := public.company_export_start(ca);
  if not exists (select 1 from jsonb_array_elements(r -> 'tables') y where y ->> 'table' = 'purchases' and (y ->> 'rows')::int = 1) then raise exception 'ÉCHEC: export incomplet %', r; end if;
  perform pg_temp.expect(jsonb_array_length(public.company_export_table(ca, 'purchases')), 1, 'achats exportés');
  if not pg_temp.fails(format('select public.company_export_table(%L, %L)', ca, 'platform_admins'), 'non exportable') then raise exception 'ÉCHEC: table interne exportée'; end if;
  if not pg_temp.fails(format('select public.company_export_start(%L)', cb), 'propriétaire') then raise exception 'ÉCHEC: export d''une autre entreprise'; end if;
  if not pg_temp.fails(format('select public.data_request_create(%L, %L, %L, %L)', ca, 'closure', 'Je ferme', 'Mauvais nom'), 'nom de l''entreprise') then raise exception 'ÉCHEC: fermeture sans confirmation'; end if;
  perform public.data_request_create(ca, 'closure', 'Fin d''activité', 'Cacao P14 A');
  perform pg_temp.as_system();
  select id into q from public.data_requests where company_id = ca;
  perform pg_temp.as_user(k);
  perform public.admin_data_request_update(q, 'done', 'Compte fermé, données conservées.');
  perform pg_temp.as_system();
  perform pg_temp.expect_text((select status::text from public.companies where id = ca), 'closed', 'compte fermé');
  perform pg_temp.expect((select count(*) from public.purchases where company_id = ca), 1, 'données conservées après fermeture');
  update public.companies set status = 'active' where id = ca;
  passed := passed || text 'Test 11 : export complet réservé au propriétaire ; fermeture confirmée par le nom de l''entreprise, sans suppression de données';

  -- 12. KING TECH : incidents suivis, support seulement avec accord et pour une durée limitée
  perform pg_temp.as_user(o);
  if not pg_temp.fails('select public.admin_security_overview()', 'KING TECH') then raise exception 'ÉCHEC: espace sécurité ouvert à un client'; end if;
  perform pg_temp.as_user(k);
  inc := public.admin_incident_save(null, jsonb_build_object('title', 'Panne test', 'description', 'Essai', 'severity', 'critical'), 'Détecté par un test');
  if not pg_temp.fails(format('select public.admin_incident_save(%L, %L)', inc, '{"title":"Panne test","description":"Essai","severity":"critical","status":"closed","measures":"Redémarrage"}'), 'cause') then raise exception 'ÉCHEC: incident clos sans cause'; end if;
  if not pg_temp.fails(format('select public.admin_support_diagnostics(%L)', ca), 'accordé') then raise exception 'ÉCHEC: diagnostic sans accord'; end if;
  perform public.admin_support_request(ca, 'Erreurs de synchronisation');
  perform pg_temp.as_system();
  select id into sup from public.support_access where company_id = ca;
  perform pg_temp.as_session(o, so, 'aal2');
  perform public.support_access_decide(ca, sup, true, 2);
  perform pg_temp.as_user(k);
  r := public.admin_support_diagnostics(ca);
  if r::text ~ '9000|Caisse secrète|Fournisseur A' then raise exception 'ÉCHEC: contenu commercial dans le diagnostic'; end if;
  r := public.admin_security_overview();
  if r::text ~ 'Caisse secrète|Fournisseur A' then raise exception 'ÉCHEC: contenu commercial dans l''espace sécurité'; end if;
  perform pg_temp.expect((select count(*) from public.cash_accounts where company_id = ca), 0, 'finances toujours invisibles pour KING TECH');
  perform pg_temp.as_session(o, so, 'aal2');
  perform public.support_access_decide(ca, sup, false);
  perform pg_temp.as_user(k);
  if not pg_temp.fails(format('select public.admin_support_diagnostics(%L)', ca), 'accordé') then raise exception 'ÉCHEC: diagnostic après la fin de l''accès'; end if;
  passed := passed || text 'Test 12 : incidents suivis ; support seulement avec l''accord du propriétaire, limité dans le temps et sans contenu commercial';

  raise exception 'TESTS_OK (%) :: %', cardinality(passed), array_to_string(passed, ' | ');
end
$test$;
