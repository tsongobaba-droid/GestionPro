-- =====================================================================
-- CACAO PROFIT — Centre d'assistance (Prompt 17, partie 2) : suivi, affectation, délais, confidentialité entre entreprises.
-- =====================================================================
do $test$
declare
  o uuid := 'c3000000-0000-4000-8000-000000000001'; b uuid := 'c3000000-0000-4000-8000-000000000002'; x uuid := 'c3000000-0000-4000-8000-000000000003';
  k uuid := 'c3000000-0000-4000-8000-000000000004'; kr uuid := 'c3000000-0000-4000-8000-000000000005';
  t1 uuid := gen_random_uuid(); t2 uuid := gen_random_uuid(); m1 uuid := gen_random_uuid(); ca uuid; cx uuid; r jsonb; f text; n0 int; passed text[] := '{}';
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
  create function pg_temp.push1(p_company uuid, p_type text, p_payload jsonb, p_op uuid default null) returns text language sql as $f$
    select (r ->> 'status') || ' : ' || coalesce(r ->> 'message', '')
    from (select (public.sync_push(jsonb_build_array(jsonb_build_object(
            'id', coalesce(p_op, (p_payload ->> 'id')::uuid, gen_random_uuid()), 'company_id', p_company, 'type', p_type,
            'created_at', now(), 'payload', p_payload, 'depends_on', '[]'::jsonb)), 'tel-test')) -> 0 as r) s;
  $f$;
  create function pg_temp.ok(p_res text, p_what text) returns void language plpgsql as $f$
  begin
    if p_res not like 'applied%' then raise exception 'ÉCHEC: % → %', p_what, p_res; end if;
  end $f$;
  create function pg_temp.ko(p_res text, p_expected text, p_what text) returns void language plpgsql as $f$
  begin
    if p_res not like 'rejected%' or p_res not ilike '%' || p_expected || '%' then
      raise exception 'ÉCHEC: % aurait dû être refusé (%) → %', p_what, p_expected, p_res;
    end if;
  end $f$;
  create function pg_temp.lvl(p_depot uuid, p_state text) returns numeric language sql as $f$
    select coalesce(sum(quantity_kg), 0) from public.stock_movements where depot_id = p_depot and state = p_state::public.stock_state;
  $f$;
  create function pg_temp.expect(p_got numeric, p_want numeric, p_what text) returns void language plpgsql as $f$
  begin
    if p_got is distinct from p_want then raise exception 'ÉCHEC: % : attendu %, obtenu %', p_what, p_want, p_got; end if;
  end $f$;
  create function pg_temp.expect_text(p_got text, p_want text, p_what text) returns void language plpgsql as $f$
  begin
    if p_got is distinct from p_want then raise exception 'ÉCHEC: % : attendu %, obtenu %', p_what, p_want, p_got; end if;
  end $f$;

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, last_sign_in_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, '', '{}', jsonb_build_object('full_name', u.name), now(), now(), now()
  from (values (o, 'p17b-o@cacao-profit.test', 'Propriétaire'), (b, 'p17b-b@cacao-profit.test', 'Acheteur'), (x, 'p17b-x@cacao-profit.test', 'Autre'),
               (k, 'p17b-k@cacao-profit.test', 'Agent Un'), (kr, 'p17b-kr@cacao-profit.test', 'Commercial')) u(id, email, name);
  insert into public.platform_admins (user_id) values (k);
  insert into public.platform_admins (user_id, permissions) values (kr, array['billing.read']);
  perform pg_temp.as_user(o); ca := public.create_company('Cacao Aide', 'entreprise', 'USD');
  perform pg_temp.as_user(x); cx := public.create_company('Autre Aide', 'individuel', 'CDF');
  perform pg_temp.as_system();
  perform public.svc_add_member(o, ca, b, (select id from public.roles where company_id = ca and code = 'acheteur'), 'A', null, null);
  update public.support_settings set first_reply_hours = '{"low": null, "normal": null, "high": null, "urgent": null}', resolution_hours = first_reply_hours, default_priority = '{}', auto_close_days = null, show_targets = false;

  -- 1. Création avec capture et informations techniques
  f := b || '/capture.jpg';
  perform pg_temp.as_user(b);
  insert into storage.objects (bucket_id, name) values ('support-files', f);
  if not pg_temp.fails(format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'support-files', o || '/faux.jpg'), 'row-level security') then raise exception 'ÉCHEC: dossier d''un autre'; end if;
  r := public.support_ticket_create(ca, jsonb_build_object('id', t1, 'category', 'sync', 'subject', 'Achat pas envoyé', 'description', 'Mon achat reste sur le téléphone.', 'steps', 'J''ai touché Envoyer',
    'attachment', f, 'tech_consent', true, 'tech', jsonb_build_object('app_version', '0.1.0', 'device', 'Tecno', 'password', 'secret', 'token', 'abc')));
  if r ->> 'number' not like 'AS-%' then raise exception 'ÉCHEC: numéro %', r; end if;
  if public.support_ticket_create(ca, jsonb_build_object('id', t1, 'category', 'sync', 'subject', 'Achat pas envoyé', 'description', 'Mon achat reste sur le téléphone.')) <> r then raise exception 'ÉCHEC: doublon'; end if;
  perform public.support_ticket_create(ca, jsonb_build_object('id', t2, 'category', 'training', 'subject', 'Formation', 'description', 'Je voudrais une formation.', 'tech_consent', false, 'tech', jsonb_build_object('device', 'Tecno')));
  if not pg_temp.fails(format('select public.support_ticket_create(%L, %L::jsonb)', ca, jsonb_build_object('id', gen_random_uuid(), 'category', 'piratage', 'subject', 'Test', 'description', 'Catégorie inconnue')), 'check constraint') then raise exception 'ÉCHEC: catégorie'; end if;
  if not pg_temp.fails(format('select public.support_ticket_create(%L, %L::jsonb)', ca, jsonb_build_object('id', gen_random_uuid(), 'category', 'other', 'subject', 'Image', 'description', 'Image d''un autre dossier', 'attachment', o || '/x.jpg')), 'introuvable') then raise exception 'ÉCHEC: image d''un autre'; end if;
  if not pg_temp.fails('select * from public.support_tickets', 'permission denied') then raise exception 'ÉCHEC: table lisible'; end if;
  perform pg_temp.as_system();
  perform pg_temp.expect_text((select tech::text from public.support_tickets where id = t1), '{"device": "Tecno", "app_version": "0.1.0"}', 'informations techniques limitées');
  if (select tech from public.support_tickets where id = t2) is not null then raise exception 'ÉCHEC: collecte sans accord'; end if;
  passed := passed || text 'Test 1 : demande numérotée, renvoi sans doublon, capture privée, informations techniques seulement avec accord et jamais de mot de passe';

  -- 2. Confidentialité : ni une autre entreprise, ni le propriétaire, ni un administrateur sans la permission
  perform pg_temp.as_user(x);
  if not pg_temp.fails(format('select public.support_ticket_get(%L)', t1), 'introuvable') then raise exception 'ÉCHEC: visible par une autre entreprise'; end if;
  if not pg_temp.fails(format('select public.support_my_tickets(%L)', ca), 'refusé') then raise exception 'ÉCHEC: liste d''une autre entreprise'; end if;
  if not pg_temp.fails(format('select public.support_ticket_reply(%L, %L, %L)', t1, gen_random_uuid(), 'Bonjour'), 'introuvable') then raise exception 'ÉCHEC: réponse étrangère'; end if;
  if not pg_temp.fails(format('select public.support_ticket_confirm(%L, true)', t1), 'introuvable') then raise exception 'ÉCHEC: clôture étrangère'; end if;
  perform pg_temp.expect(jsonb_array_length(public.support_my_tickets(cx)), 0, 'liste vide');
  perform pg_temp.expect((select count(*) from storage.objects where bucket_id = 'support-files'), 0, 'captures invisibles');
  perform pg_temp.as_user(o);
  if not pg_temp.fails(format('select public.support_ticket_get(%L)', t1), 'introuvable') then raise exception 'ÉCHEC: visible par le propriétaire'; end if;
  perform pg_temp.expect(jsonb_array_length(public.support_my_tickets(ca)), 0, 'le propriétaire ne voit pas la demande de l''acheteur');
  foreach f in array array['admin_support_list()', 'admin_support_config()', 'admin_support_dashboard(current_date, current_date)', 'admin_support_settings_save(''{}'')'] loop
    perform pg_temp.as_user(o); if not pg_temp.fails('select public.' || f, 'KING TECH') then raise exception 'ÉCHEC: % ouvert à un client', f; end if;
    perform pg_temp.as_user(kr); if not pg_temp.fails('select public.' || f, 'KING TECH') then raise exception 'ÉCHEC: % ouvert au commercial', f; end if;
  end loop;
  if not pg_temp.fails(format('select public.support_ticket_get(%L)', t1), 'introuvable') then raise exception 'ÉCHEC: visible par le commercial'; end if;
  passed := passed || text 'Test 2 : demande et capture invisibles pour une autre entreprise, pour le propriétaire et pour un administrateur sans la permission support';

  -- 3. Traitement : affectation, note interne, réponse, statuts, notification
  perform pg_temp.as_user(k);
  perform pg_temp.expect((select count(*) from jsonb_array_elements(public.admin_support_list()) e where e ->> 'id' in (t1::text, t2::text)), 2, 'file du support');
  perform pg_temp.expect((select count(*) from storage.objects where bucket_id = 'support-files'), 1, 'capture jointe lisible par le support');
  if not pg_temp.fails(format('select public.admin_support_update(%L, %L::jsonb)', t1, jsonb_build_object('assigned_to', o)), 'support') then raise exception 'ÉCHEC: affectée à un client'; end if;
  perform public.admin_support_update(t1, jsonb_build_object('assigned_to', k, 'priority', 'high'));
  perform public.admin_support_reply(t1, gen_random_uuid(), 'Note interne : vérifier la zone.', true);
  perform pg_temp.expect_text(public.support_ticket_get(t1) ->> 'status', 'new', 'une note interne ne change rien');
  perform public.admin_support_reply(t1, m1, 'Quelle est votre zone ?', false, 'waiting');
  perform public.admin_support_reply(t1, m1, 'Quelle est votre zone ?', false, 'waiting');
  r := public.support_ticket_get(t1);
  perform pg_temp.expect_text((r ->> 'status') || '/' || (r ->> 'priority') || '/' || (r ->> 'assigned_name') || '/' || jsonb_array_length(r -> 'messages'), 'waiting/high/Agent Un/3', 'suivi côté support');
  perform pg_temp.as_user(b);
  r := public.support_ticket_get(t1);
  perform pg_temp.expect(jsonb_array_length(r -> 'messages'), 2, 'note interne cachée');
  if r ? 'tech' or r ? 'events' or r ? 'priority' or r -> 'target_hours' <> 'null'::jsonb then raise exception 'ÉCHEC: détails internes visibles : %', r; end if;
  if r::text like '%Agent Un%' then raise exception 'ÉCHEC: nom de l''agent visible'; end if;
  perform public.support_ticket_reply(t1, gen_random_uuid(), 'Zone Oïcha');
  perform pg_temp.expect_text(public.support_ticket_get(t1) ->> 'status', 'in_progress', 'la réponse relance la demande');
  perform pg_temp.as_system();
  perform pg_temp.expect((select count(*) from public.notifications where user_id = b and code = 'support.reply' and ref_id = t1), 1, 'personne prévenue une fois');
  passed := passed || text 'Test 3 : affectation à un agent seulement, note interne cachée, réponse envoyée une seule fois, statut et notification';

  -- 4. Résolution, réouverture, note
  perform pg_temp.as_user(k); perform public.admin_support_reply(t1, gen_random_uuid(), 'Corrigé.', false, 'resolved');
  perform pg_temp.as_user(b); perform public.support_ticket_confirm(t1, false);
  perform pg_temp.expect_text(public.support_ticket_get(t1) ->> 'status', 'in_progress', 'rouverte');
  perform pg_temp.as_user(k); perform public.admin_support_update(t1, '{"status": "resolved"}');
  perform pg_temp.as_user(b);
  if not pg_temp.fails(format('select public.support_ticket_confirm(%L, true, 9)', t1), 'check constraint') then raise exception 'ÉCHEC: note de 9'; end if;
  perform public.support_ticket_confirm(t1, true, 4, 'Merci');
  perform pg_temp.expect_text(public.support_ticket_get(t1) ->> 'status', 'closed', 'fermée après confirmation');
  if not pg_temp.fails(format('select public.support_ticket_reply(%L, %L, %L)', t1, gen_random_uuid(), 'Encore'), 'fermée') then raise exception 'ÉCHEC: réponse après fermeture'; end if;
  passed := passed || text 'Test 4 : résolution confirmée par la personne, réouverture comptée, note de 1 à 5, demande fermée protégée';

  -- 5. Indicateurs exacts et délais réglables
  perform pg_temp.as_system();
  delete from public.support_tickets where id not in (t1, t2);
  update public.support_tickets set created_at = now() - interval '10 hours', first_reply_at = now() - interval '8 hours', resolved_at = now() - interval '4 hours' where id = t1;
  update public.support_tickets set created_at = now() - interval '10 hours' where id = t2;
  perform pg_temp.as_user(k);
  r := public.admin_support_dashboard(current_date - 2, current_date + 1);
  perform pg_temp.expect_text(concat_ws('/', r ->> 'received', r ->> 'waiting', r ->> 'resolved', r ->> 'first_reply_hours', r ->> 'resolution_hours', r ->> 'reopen_pct', r ->> 'score'), '2/1/1/2.0/6.0/100.0/4.0', 'indicateurs');
  r := public.admin_support_dashboard(current_date - 900, current_date - 800);
  if r ->> 'first_reply_hours' is not null or r ->> 'score' is not null then raise exception 'ÉCHEC: moyenne inventée : %', r; end if;
  select count(*) into n0 from jsonb_array_elements(public.admin_support_list()) e where (e ->> 'late')::boolean;
  perform pg_temp.expect(n0, 0, 'aucun retard sans objectif');
  perform public.admin_support_settings_save('{"first_reply_hours": {"normal": 5}, "default_priority": {"sync": "high"}, "auto_close_days": 7}');
  perform pg_temp.expect((select count(*) from jsonb_array_elements(public.admin_support_list()) e where (e ->> 'late')::boolean), 1, 'retard selon l''objectif réglé');
  if not pg_temp.fails('select public.admin_support_settings_save(''{"first_reply_hours": {"normal": -3}}'')', 'non valable') then raise exception 'ÉCHEC: délai négatif'; end if;
  perform public.admin_support_update(t2, '{"status": "resolved"}');
  perform pg_temp.as_system(); update public.support_tickets set resolved_at = now() - interval '8 days' where id = t2;
  perform pg_temp.as_user(b); perform public.support_my_tickets(ca);
  perform pg_temp.expect_text(public.support_ticket_get(t2) ->> 'status', 'closed', 'fermeture automatique réglée');
  passed := passed || text 'Test 5 : délais et indicateurs exacts, vides sans donnée ; objectifs, priorités et fermeture automatique réglables';

  -- 6. L'export de l'entreprise ne contient pas les demandes privées
  perform pg_temp.as_user(o);
  perform public.company_export_start(ca);
  if not pg_temp.fails(format('select public.company_export_table(%L, %L)', ca, 'support_tickets'), 'non exportable') then raise exception 'ÉCHEC: demandes exportées'; end if;
  passed := passed || text 'Test 6 : demandes privées absentes de l''export de l''entreprise';

  raise exception 'TESTS_OK (%) :: %', cardinality(passed), array_to_string(passed, ' | ');
end;
$test$;
