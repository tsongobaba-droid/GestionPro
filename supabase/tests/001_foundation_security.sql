-- =====================================================================
-- CACAO PROFIT — Tests de sécurité des fondations (Prompt 2 §15)
-- Exécution : npm run test:db   (voir scripts/test-db.mjs)
--
-- Tout le test tourne dans UN bloc qui se termine par une exception :
-- PostgreSQL annule alors TOUTES les données créées. Le message final
-- « TESTS_OK » liste les vérifications réussies ; toute autre erreur = échec.
-- =====================================================================
do $test$
declare
  a  uuid := 'a0000000-0000-4000-8000-00000000000a';
  b  uuid := 'b0000000-0000-4000-8000-00000000000b';
  c  uuid := 'c0000000-0000-4000-8000-00000000000c';
  ca uuid; cb uuid;
  role_owner_b uuid; role_obs_a uuid;
  rate_a uuid := '0193d000-0000-7000-8000-000000000001';
  op1 uuid := '0193d000-0000-7000-8000-000000000101';
  op2 uuid := '0193d000-0000-7000-8000-000000000102';
  op3 uuid := '0193d000-0000-7000-8000-000000000103';
  op4 uuid := '0193d000-0000-7000-8000-000000000104';
  op5 uuid := '0193d000-0000-7000-8000-000000000105';
  n int;
  r jsonb;
  passed text[] := '{}';
  failed boolean;

begin
  -- ---------------------------------------------------------------
  -- Préparation : trois utilisateurs (créés puis annulés à la fin)
  -- ---------------------------------------------------------------
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    (a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-a@cacao-profit.test', '',
     '{}', '{"full_name":"Acheteur A"}', now(), now()),
    (b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-b@cacao-profit.test', '',
     '{}', '{"full_name":"Acheteur B"}', now(), now()),
    (c, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-c@cacao-profit.test', '',
     '{}', '{"full_name":"Observateur C"}', now(), now());

  if (select count(*) from public.profiles where id in (a, b, c)) <> 3 then
    raise exception 'ÉCHEC: profils non créés automatiquement';
  end if;
  passed := passed || text 'Profil créé automatiquement à l''inscription';

  -- ---------------------------------------------------------------
  -- Création des entreprises par leurs propriétaires
  -- ---------------------------------------------------------------
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  ca := public.create_company('Cacao Test A', 'entreprise', 'USD');
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  cb := public.create_company('Cacao Test B', 'individuel', 'CDF');
  perform set_config('role', 'none', true);

  select count(*) into n from public.roles where company_id = ca;
  if n < 3 then raise exception 'ÉCHEC: rôles non copiés dans l''entreprise (%)', n; end if;
  if not exists (select 1 from public.company_users cu join public.roles ro on ro.id = cu.role_id
                 where cu.company_id = ca and cu.user_id = a and ro.code = 'proprietaire') then
    raise exception 'ÉCHEC: le créateur n''est pas propriétaire';
  end if;
  passed := passed || text 'Création d''entreprise : rôles copiés, créateur propriétaire';

  select id into role_owner_b from public.roles where company_id = cb and code = 'proprietaire';
  select id into role_obs_a from public.roles where company_id = ca and code = 'observateur';
  insert into public.company_users (company_id, user_id, role_id) values (ca, c, role_obs_a);

  -- ---------------------------------------------------------------
  -- Isolation : l'utilisateur A face à l'entreprise B
  -- ---------------------------------------------------------------
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);

  select count(*) into n from public.companies;
  if n <> 1 then raise exception 'ÉCHEC: A voit % entreprises au lieu de 1', n; end if;
  if exists (select 1 from public.companies where id = cb) then raise exception 'ÉCHEC: A voit B'; end if;
  passed := passed || text 'A ne voit que sa propre entreprise';

  update public.companies set name = 'Piratée' where id = cb;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'ÉCHEC: A a modifié l''entreprise B'; end if;
  passed := passed || text 'A ne peut pas modifier l''entreprise B';

  failed := false;
  begin
    insert into public.exchange_rates (company_id, from_currency, to_currency, rate, rate_date, created_by)
    values (cb, 'USD', 'CDF', 1, current_date, a);
    failed := true;
  exception when insufficient_privilege then null;
  end;
  if failed then raise exception 'ÉCHEC: A a écrit un taux dans l''entreprise B'; end if;
  passed := passed || text 'A ne peut pas écrire dans l''entreprise B (company_id falsifié)';

  failed := false;
  begin
    insert into public.company_users (company_id, user_id, role_id) values (cb, a, role_owner_b);
    failed := true;
  exception when insufficient_privilege then null;
  end;
  if failed then raise exception 'ÉCHEC: A s''est ajouté à l''entreprise B'; end if;
  passed := passed || text 'A ne peut pas s''ajouter lui-même à l''entreprise B';

  select count(*) into n from public.company_users where company_id = cb;
  if n <> 0 then raise exception 'ÉCHEC: A voit les membres de B'; end if;
  if exists (select 1 from public.profiles where id = b) then raise exception 'ÉCHEC: A voit le profil de B'; end if;
  if exists (select 1 from public.audit_logs where company_id = cb) then raise exception 'ÉCHEC: A voit l''audit de B'; end if;
  passed := passed || text 'A ne voit ni les membres, ni les profils, ni l''audit de B';

  -- ---------------------------------------------------------------
  -- Taux de change : précision, immuabilité, verrou d'entreprise, annulation
  -- ---------------------------------------------------------------
  insert into public.exchange_rates (id, company_id, from_currency, to_currency, rate, rate_date, created_by)
  values (rate_a, ca, 'USD', 'CDF', 2850.12345678, '2026-12-17', a);
  if (select rate::text from public.exchange_rates where id = rate_a) <> '2850.12345678' then
    raise exception 'ÉCHEC: précision du taux perdue';
  end if;
  passed := passed || text 'Taux stocké avec 8 décimales exactes (numeric, pas de flottant)';

  failed := false;
  begin
    update public.exchange_rates set company_id = cb where id = rate_a;
    failed := true;
  exception when insufficient_privilege then null;
  end;
  if failed then raise exception 'ÉCHEC: déplacement d''un taux vers B'; end if;
  failed := false;
  begin
    update public.exchange_rates set rate = 1 where id = rate_a;
    failed := true;
  exception when insufficient_privilege then null;
  end;
  if failed then raise exception 'ÉCHEC: taux modifié directement'; end if;
  passed := passed || text 'Un taux ne peut être ni modifié ni déplacé vers une autre entreprise';

  perform public.cancel_exchange_rate(rate_a, 'Erreur de saisie (test)');
  if not exists (select 1 from public.exchange_rates where id = rate_a and cancelled_at is not null) then
    raise exception 'ÉCHEC: annulation du taux';
  end if;
  if not exists (select 1 from public.audit_logs
                 where table_name = 'exchange_rates' and record_id = rate_a::text
                   and action = 'update' and reason = 'Erreur de saisie (test)'
                   and actor_id = a and old_data ->> 'cancelled_at' is null) then
    raise exception 'ÉCHEC: audit de l''annulation (avant/après, motif, auteur)';
  end if;
  passed := passed || text 'Annulation avec motif, tracée dans l''audit (valeur avant/après, auteur)';

  -- ---------------------------------------------------------------
  -- Verrou company_id sur les appartenances
  -- ---------------------------------------------------------------
  failed := false;
  begin
    update public.company_users set company_id = cb where company_id = ca and user_id = c;
    failed := true;
  exception when insufficient_privilege then null;
  end;
  if failed then raise exception 'ÉCHEC: membre déplacé vers une autre entreprise'; end if;
  passed := passed || text 'Le company_id d''un membre ne peut pas être changé';

  -- ---------------------------------------------------------------
  -- Synchronisation : appartenance, idempotence, dépendances
  -- ---------------------------------------------------------------
  r := public.sync_push(jsonb_build_array(jsonb_build_object(
         'id', op1, 'company_id', cb, 'type', 'exchange_rate.create', 'created_at', now(),
         'payload', jsonb_build_object('id', gen_random_uuid(), 'from_currency', 'USD', 'to_currency', 'CDF',
                                       'rate', '2900', 'rate_date', '2026-12-18'))), 'device-test');
  if r -> 0 ->> 'status' <> 'rejected' then raise exception 'ÉCHEC: synchro vers B acceptée : %', r; end if;
  passed := passed || text 'Synchro : opération vers une autre entreprise refusée';

  r := public.sync_push(jsonb_build_array(jsonb_build_object(
         'id', op2, 'company_id', ca, 'type', 'exchange_rate.create', 'created_at', now(),
         'payload', jsonb_build_object('id', op2, 'from_currency', 'USD', 'to_currency', 'CDF',
                                       'rate', '2900', 'rate_date', '2026-12-18'))), 'device-test');
  if r -> 0 ->> 'status' <> 'applied' then raise exception 'ÉCHEC: synchro valide non appliquée : %', r; end if;
  r := public.sync_push(jsonb_build_array(jsonb_build_object(
         'id', op2, 'company_id', ca, 'type', 'exchange_rate.create', 'created_at', now(),
         'payload', jsonb_build_object('id', op2, 'from_currency', 'USD', 'to_currency', 'CDF',
                                       'rate', '2900', 'rate_date', '2026-12-18'))), 'device-test');
  if r -> 0 ->> 'status' <> 'duplicate' then raise exception 'ÉCHEC: renvoi non détecté : %', r; end if;
  if (select count(*) from public.exchange_rates where id = op2) <> 1 then
    raise exception 'ÉCHEC: doublon créé';
  end if;
  passed := passed || text 'Synchro : une opération envoyée deux fois n''est enregistrée qu''une fois';

  r := public.sync_push(jsonb_build_array(jsonb_build_object(
         'id', op3, 'company_id', ca, 'type', 'exchange_rate.create', 'created_at', now(),
         'depends_on', jsonb_build_array(gen_random_uuid()),
         'payload', jsonb_build_object('id', op3, 'from_currency', 'USD', 'to_currency', 'CDF',
                                       'rate', '2910', 'rate_date', '2026-12-18'))), 'device-test');
  if r -> 0 ->> 'status' <> 'conflict' then raise exception 'ÉCHEC: dépendance manquante non détectée : %', r; end if;
  passed := passed || text 'Synchro : dépendance manquante → conflit (rien d''appliqué)';

  r := public.sync_push(jsonb_build_array(
         jsonb_build_object('id', op4, 'company_id', ca, 'type', 'type.inconnu', 'created_at', now()),
         jsonb_build_object('id', op5, 'company_id', ca, 'type', 'exchange_rate.create', 'created_at', now(),
                            'payload', jsonb_build_object('id', op5, 'from_currency', 'USD', 'to_currency', 'USD',
                                                          'rate', '1', 'rate_date', '2026-12-18'))), 'device-test');
  if r -> 0 ->> 'status' <> 'rejected' or r -> 1 ->> 'status' <> 'rejected' then
    raise exception 'ÉCHEC: opérations invalides acceptées : %', r;
  end if;
  passed := passed || text 'Synchro : type inconnu et données invalides rejetés (validation serveur)';

  -- B tente de réutiliser l'identifiant d'opération de A
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  r := public.sync_push(jsonb_build_array(jsonb_build_object(
         'id', op2, 'company_id', cb, 'type', 'exchange_rate.create', 'created_at', now())), null);
  if r -> 0 ->> 'status' <> 'rejected' then raise exception 'ÉCHEC: réutilisation d''identifiant : %', r; end if;
  passed := passed || text 'Synchro : un identifiant d''opération ne peut pas être réutilisé par un autre utilisateur';

  -- ---------------------------------------------------------------
  -- Permissions : l'observateur C ne peut que consulter
  -- ---------------------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  if not exists (select 1 from public.companies where id = ca) then raise exception 'ÉCHEC: C ne voit pas A'; end if;
  update public.companies set name = 'Modifiée par C' where id = ca;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'ÉCHEC: l''observateur a modifié l''entreprise'; end if;
  failed := false;
  begin
    insert into public.exchange_rates (company_id, from_currency, to_currency, rate, rate_date, created_by)
    values (ca, 'USD', 'CDF', 2800, current_date, c);
    failed := true;
  exception when insufficient_privilege then null;
  end;
  if failed then raise exception 'ÉCHEC: l''observateur a créé un taux'; end if;
  r := public.sync_push(jsonb_build_array(jsonb_build_object(
         'id', gen_random_uuid(), 'company_id', ca, 'type', 'exchange_rate.create', 'created_at', now(),
         'payload', jsonb_build_object('id', gen_random_uuid(), 'from_currency', 'USD', 'to_currency', 'CDF',
                                       'rate', '2800', 'rate_date', '2026-12-18'))), null);
  if r -> 0 ->> 'status' <> 'rejected' then raise exception 'ÉCHEC: observateur via synchro : %', r; end if;
  if exists (select 1 from public.audit_logs) then raise exception 'ÉCHEC: l''observateur lit l''audit'; end if;
  passed := passed || text 'Permissions : l''observateur consulte mais ne modifie rien (direct ou synchro)';

  -- ---------------------------------------------------------------
  -- Accès anonyme
  -- ---------------------------------------------------------------
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  failed := false;
  begin
    perform 1 from public.companies;
    failed := true;
  exception when insufficient_privilege then null;
  end;
  if failed then raise exception 'ÉCHEC: accès anonyme aux entreprises'; end if;
  failed := false;
  begin
    perform public.create_company('Anonyme', 'individuel', 'USD');
    failed := true;
  exception when insufficient_privilege then null;
  end;
  if failed then raise exception 'ÉCHEC: création d''entreprise sans compte'; end if;
  passed := passed || text 'Aucun accès anonyme aux données ni aux fonctions';

  perform set_config('role', 'none', true);

  -- Fin : exception volontaire → annulation de toutes les données de test.
  raise exception 'TESTS_OK (%) :: %', array_length(passed, 1), array_to_string(passed, ' | ');
end
$test$;
