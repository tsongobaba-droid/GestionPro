-- =====================================================================
-- CACAO PROFIT — Tests du Prompt 12 : notifications, alertes automatiques, rappels, commentaires.
-- Achat → notification (y compris hors ligne), cloisonnement entre acheteurs, alertes de dépôt,
-- budget, créance échue, anti-doublon / rappels, préférences, échecs d'envoi externes,
-- synchronisation hors ligne, commentaires et isolement des entreprises.
-- Les règles de décision (heures calmes, rappels espacés…) sont testées dans packages/core/test/prompt12.test.ts.
-- Tout est annulé à la fin (exception TESTS_OK).
-- =====================================================================
do $test$
declare
  o   uuid := 'ac000000-0000-4000-8000-000000000001'; -- propriétaire A
  f   uuid := 'ac000000-0000-4000-8000-000000000002'; -- responsable financier
  a1  uuid := 'ac000000-0000-4000-8000-000000000003'; -- acheteur 1
  a2  uuid := 'ac000000-0000-4000-8000-000000000004'; -- acheteur 2
  m   uuid := 'ac000000-0000-4000-8000-000000000005'; -- magasinier du dépôt 1
  m2  uuid := 'ac000000-0000-4000-8000-000000000006'; -- magasinier du dépôt 2
  x   uuid := 'bc000000-0000-4000-8000-000000000001'; -- propriétaire B
  ca uuid; cb uuid; r_fin uuid; r_ach uuid; r_mag uuid; r_gest uuid; d1 uuid; d2 uuid; za uuid; tr uuid;
  s1  uuid := '01ac0000-0000-7000-8000-000000000001';
  p1  uuid := '01ac0000-0000-7000-8000-000000000011';
  p2  uuid := '01ac0000-0000-7000-8000-000000000012';
  p3  uuid := '01ac0000-0000-7000-8000-000000000013';
  l1  uuid := '01ac0000-0000-7000-8000-000000000021';
  c1  uuid := '01ac0000-0000-7000-8000-000000000031';
  v1  uuid := '01ac0000-0000-7000-8000-000000000041';
  av1 uuid := '01ac0000-0000-7000-8000-000000000051';
  cm1 uuid := '01ac0000-0000-7000-8000-000000000061';
  op1 uuid := '01ac0000-0000-7000-8000-000000000071';
  nid uuid;
  t text;
  r jsonb;
  j jsonb;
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
  create function pg_temp.expect(p_got numeric, p_want numeric, p_what text) returns void language plpgsql as $f$
  begin
    if p_got is distinct from p_want then raise exception 'ÉCHEC: % : attendu %, obtenu %', p_what, p_want, p_got; end if;
  end $f$;
  create function pg_temp.expect_text(p_got text, p_want text, p_what text) returns void language plpgsql as $f$
  begin
    if p_got is distinct from p_want then raise exception 'ÉCHEC: % : attendu %, obtenu %', p_what, p_want, p_got; end if;
  end $f$;
  -- Nombre de notifications (toutes, vues par le système) d'un utilisateur pour un code donné.
  create function pg_temp.n(p_user uuid, p_code text, p_open boolean default false) returns int language sql as $f$
    select count(*)::int from public.notifications where user_id = p_user and code = p_code
      and (not p_open or status in ('unread', 'read', 'acknowledged'));
  $f$;

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data,
                          raw_user_meta_data, created_at, updated_at, last_sign_in_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, '', '{}',
         jsonb_build_object('full_name', u.name), now(), now(), now()
  from (values (o, 'p12-o@cacao-profit.test', 'Propriétaire A'), (f, 'p12-f@cacao-profit.test', 'Masika Finances'),
               (a1, 'p12-a1@cacao-profit.test', 'Kahindo Acheteur'), (a2, 'p12-a2@cacao-profit.test', 'Paluku Acheteur'),
               (m, 'p12-m@cacao-profit.test', 'Magasinier Beni'), (m2, 'p12-m2@cacao-profit.test', 'Magasinier Butembo'),
               (x, 'p12-x@cacao-profit.test', 'Propriétaire B')) u(id, email, name);

  perform pg_temp.as_user(o);
  ca := public.create_company('Cacao P12 A', 'entreprise', 'USD');
  perform pg_temp.as_user(x);
  cb := public.create_company('Cacao P12 B', 'professionnel', 'USD');
  perform pg_temp.as_system();
  select id into r_fin from public.roles where company_id = ca and code = 'responsable_financier';
  select id into r_ach from public.roles where company_id = ca and code = 'acheteur';
  select id into r_mag from public.roles where company_id = ca and code = 'magasinier';
  select id into r_gest from public.roles where company_id = ca and code = 'gestionnaire';
  perform public.svc_add_member(o, ca, f, r_fin, 'Finances', null, null);
  perform public.svc_add_member(o, ca, a1, r_ach, 'Acheteur', null, null);
  perform public.svc_add_member(o, ca, a2, r_ach, 'Acheteur', null, null);
  perform public.svc_add_member(o, ca, m, r_mag, 'Magasinier', null, null);
  perform public.svc_add_member(o, ca, m2, r_mag, 'Magasinier', null, null);

  perform pg_temp.as_user(o);
  insert into public.depots (company_id, name, created_by) values (ca, 'Dépôt Beni', o) returning id into d1;
  insert into public.depots (company_id, name, created_by) values (ca, 'Dépôt Butembo', o) returning id into d2;
  insert into public.zones (company_id, name, code, created_by) values (ca, 'Oïcha', 'OIC', o) returning id into za;
  perform public.assign_depot(ca, m, d1, true, null);
  perform public.assign_depot(ca, m2, d2, true, null);
  perform public.assign_zone(ca, a1, za, true, null);
  perform public.assign_zone(ca, a2, za, true, null);
  perform public.assign_depot(ca, a1, d1, true, null);
  perform pg_temp.ok(pg_temp.push1(ca, 'supplier.create', jsonb_build_object('id', s1, 'name', 'Kambale Producteur', 'zone_id', za)), 'fournisseur');

  -- ---------------------------------------------------------------
  -- 1. Un achat crée une notification pour les personnes autorisées (pas pour son auteur) ; achat hors ligne signalé
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p1, 'supplier_id', s1, 'zone_id', za, 'depot_id', d1,
    'gross_kg', '1000', 'unit_price', '1.30', 'currency', 'USD', 'humidity_pct', '12')), 'achat 1');
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p2, 'supplier_id', s1, 'zone_id', za, 'depot_id', d1,
    'gross_kg', '200', 'unit_price', '1.30', 'currency', 'USD', 'humidity_pct', '12', 'client_created_at', (now() - interval '3 hours')::text)), 'achat hors ligne');
  perform pg_temp.as_system();
  perform pg_temp.expect((select count(*) from public.notifications where user_id = o and code = 'purchase.created' and ref_id = p1), 1, 'propriétaire notifié');
  perform pg_temp.expect((select count(*) from public.notifications where user_id = f and code = 'purchase.created' and ref_id = p1), 1, 'finance notifiée');
  perform pg_temp.expect(pg_temp.n(a1, 'purchase.created'), 0, 'l''auteur n''est pas notifié de son propre achat');
  perform pg_temp.expect(pg_temp.n(m, 'purchase.created'), 0, 'magasinier sans droit sur les achats');
  if (select body from public.notifications where user_id = o and ref_id = p2) not like '%hors ligne%' then
    raise exception 'ÉCHEC: achat hors ligne non signalé';
  end if;
  perform pg_temp.as_user(o);
  r := public.notifications_list(ca);
  perform pg_temp.expect((r ->> 'unread')::numeric, (select count(*) from public.notifications where status = 'unread'), 'compteur de non lues du propriétaire');
  perform pg_temp.expect((select count(*) from public.notifications where code = 'purchase.created'), 2, 'deux achats notifiés au propriétaire');
  passed := passed || text 'Test 1 : achat → notification au propriétaire et à la finance, pas à l''auteur ; achat hors ligne signalé';

  -- ---------------------------------------------------------------
  -- 2. Un acheteur ne voit pas les notifications ni les opérations d'un autre acheteur
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a2);
  perform pg_temp.expect((select count(*) from public.notifications where user_id <> a2), 0, 'acheteur 2 ne voit que ses propres notifications');
  perform pg_temp.expect((select count(*) from public.notifications where ref_id in (p1, p2)), 0, 'aucune notification sur les achats de l''acheteur 1');
  perform pg_temp.expect((select count(*) from jsonb_array_elements(public.notifications_list(ca) -> 'items') e where e ->> 'category' <> 'security'), 0,
    'liste de l''acheteur 2 sans opération d''un autre');
  perform pg_temp.as_system();
  select id into nid from public.notifications where user_id = o and ref_id = p1;
  perform pg_temp.as_user(a2);
  perform public.notification_update(ca, jsonb_build_object('action', 'read', 'ids', jsonb_build_array(nid)));
  perform pg_temp.as_system();
  perform pg_temp.expect_text((select status from public.notifications where id = nid), 'unread', 'acheteur 2 ne peut pas modifier la notification d''un autre');
  perform pg_temp.as_user(a2);
  if not pg_temp.fails(format('select public.operation_comments_list(%L, %L, %L)', ca, 'purchase', p1), 'non autorisée') then
    raise exception 'ÉCHEC: commentaires de l''achat d''un autre acheteur visibles';
  end if;
  passed := passed || text 'Test 2 : un acheteur ne voit ni ne modifie les notifications ou commentaires liés à un autre acheteur';

  -- ---------------------------------------------------------------
  -- 3. Le responsable d'un dépôt reçoit les alertes de son dépôt, pas celles des autres
  -- ---------------------------------------------------------------
  perform pg_temp.as_system();
  insert into public.stock_transfers (id, company_id, number, from_depot_id, to_depot_id, state, quantity_kg, status, requested_by)
  values (gen_random_uuid(), ca, 'TR-TEST-1', d1, d2, 'dry', 100, 'validated', o) returning id into tr;
  update public.stock_transfers set status = 'in_transit', shipped_kg = 100, departed_at = now() - interval '3 days' where id = tr;
  perform pg_temp.expect(pg_temp.n(m2, 'transfer.pending'), 1, 'magasinier du dépôt de destination prévenu');
  perform pg_temp.expect(pg_temp.n(m, 'transfer.pending'), 0, 'magasinier du dépôt de départ : pas de réception à faire');
  perform app.notifications_scan_company(ca);
  perform pg_temp.expect(pg_temp.n(m2, 'transfer.late'), 1, 'retard signalé à la destination');
  perform pg_temp.expect(pg_temp.n(m, 'transfer.late'), 1, 'retard signalé au départ');
  perform pg_temp.expect(pg_temp.n(a1, 'transfer.late'), 0, 'acheteur non concerné');
  update public.stock_transfers set status = 'received', received_kg = 90 where id = tr;
  perform pg_temp.expect(pg_temp.n(m2, 'transfer.gap'), 1, 'écart de poids (10 %) à la destination');
  perform pg_temp.expect(pg_temp.n(m, 'transfer.gap'), 1, 'écart de poids au départ');
  perform pg_temp.expect(pg_temp.n(m2, 'transfer.late', true) + pg_temp.n(m2, 'transfer.pending', true), 0, 'retard et réception résolus à la réception');
  if (select body from public.notifications where user_id = m2 and code = 'transfer.gap') ilike '%fraude%' then
    raise exception 'ÉCHEC: une anomalie ne doit pas être présentée comme une fraude';
  end if;
  passed := passed || text 'Test 3 : transfert → destination prévenue, retard aux deux dépôts, écart de poids neutre, résolution automatique';

  -- ---------------------------------------------------------------
  -- 4. Budget presque épuisé puis dépassé
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  perform public.allocate_budget(ca, a1, 1000, 'USD', 'Campagne test');
  perform pg_temp.as_user(a1);
  perform pg_temp.ok(pg_temp.push1(ca, 'advance.create', jsonb_build_object('id', av1, 'supplier_id', s1, 'amount', '850', 'currency', 'USD',
    'method', 'especes', 'reason', 'Avance avant récolte')), 'avance 850');
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.n(a1, 'budget.warning'), 1, 'acheteur prévenu : budget presque épuisé');
  perform pg_temp.expect(pg_temp.n(f, 'budget.warning'), 1, 'gestion des budgets prévenue');
  perform pg_temp.expect(pg_temp.n(a2, 'budget.warning'), 0, 'autre acheteur non prévenu');
  update public.buyer_budgets set used_amount = 1100 where buyer_id = a1 and company_id = ca;
  perform pg_temp.expect(pg_temp.n(a1, 'budget.exceeded'), 1, 'dépassement signalé à l''acheteur');
  perform pg_temp.expect_text((select priority from public.notifications where user_id = o and code = 'budget.exceeded'), 'important', 'dépassement important');
  passed := passed || text 'Test 4 : budget à 85 % → alerte « presque épuisé », puis dépassement signalé à l''acheteur et aux gestionnaires';

  -- ---------------------------------------------------------------
  -- 5. Créance client échue, puis résolution automatique quand la situation disparaît
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.create', jsonb_build_object('id', l1, 'depot_id', d1, 'zone_id', za, 'method', 'claies',
    'allocations', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'quantity_kg', '1000', 'purchase_id', p1)))), 'lot');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.operation', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'kind', 'mise_au_sechage')), 'séchage');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.finish', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'final_kg', '950', 'final_moisture', '7.5')), 'fin du lot');
  perform pg_temp.ok(pg_temp.push1(ca, 'customer.create', jsonb_build_object('id', c1, 'name', 'Exportateur Kivu')), 'client');
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.create', jsonb_build_object('id', v1, 'customer_id', c1, 'depot_id', d1, 'state', 'dry',
    'quantity_kg', '900', 'unit_price', '5', 'currency', 'USD', 'lots', jsonb_build_array(jsonb_build_object('lot_id', l1, 'quantity_kg', '900')))), 'vente');
  perform pg_temp.as_system();
  if not exists (select 1 from public.customer_receivables where sale_id = v1 and balance > 0) then raise exception 'ÉCHEC: créance non créée'; end if;
  update public.customer_receivables set due_date = current_date - 3 where sale_id = v1;
  perform app.notifications_scan_company(ca);
  perform pg_temp.expect(pg_temp.n(o, 'receivable.due', true), 1, 'créance échue signalée au propriétaire');
  perform pg_temp.expect(pg_temp.n(a1, 'receivable.due'), 0, 'acheteur non informé des créances');
  perform pg_temp.expect(pg_temp.n(m, 'receivable.due'), 0, 'magasinier non informé des créances');
  passed := passed || text 'Test 5 : créance échue signalée à la finance autorisée uniquement (ni acheteur ni magasinier)';

  -- ---------------------------------------------------------------
  -- 6. Pas de doublon : regroupement, puis rappel espacé ; résolution automatique
  -- ---------------------------------------------------------------
  delete from public.notification_scan_runs where company_id = ca;
  perform app.notifications_scan_company(ca);
  perform pg_temp.expect(pg_temp.n(o, 'receivable.due'), 1, 'toujours une seule notification');
  perform pg_temp.expect((select group_count from public.notifications where user_id = o and code = 'receivable.due'), 2, 'situation regroupée');
  perform pg_temp.expect((select reminder_count from public.notifications where user_id = o and code = 'receivable.due'), 0, 'pas de rappel avant 24 h');
  update public.notifications set last_sent_at = now() - interval '25 hours', status = 'read', read_at = now() where user_id = o and code = 'receivable.due';
  perform app.notifications_scan_company(ca);
  perform pg_temp.expect(pg_temp.n(o, 'receivable.due'), 1, 'rappel sans nouvelle ligne');
  perform pg_temp.expect((select reminder_count from public.notifications where user_id = o and code = 'receivable.due'), 1, 'premier rappel');
  perform pg_temp.expect_text((select status from public.notifications where user_id = o and code = 'receivable.due'), 'unread', 'rappel de nouveau non lu');
  -- Le serveur garantit l'unicité d'une situation ouverte.
  if not pg_temp.fails(format($q$insert into public.notifications (company_id, user_id, code, category, priority, title, body, dedup_key)
       values (%L, %L, 'receivable.due', 'finance', 'important', 't', 'b', 'receivable.due:%s')$q$, ca, o, v1), 'notifications_open_dedup') then
    raise exception 'ÉCHEC: doublon accepté par la base';
  end if;
  update public.customer_receivables set due_date = current_date + 10 where sale_id = v1;
  perform app.notifications_scan_company(ca);
  perform pg_temp.expect(pg_temp.n(o, 'receivable.due', true), 0, 'créance plus échue → résolue');
  if not (select auto_resolved from public.notifications where user_id = o and code = 'receivable.due') then raise exception 'ÉCHEC: résolution automatique non marquée'; end if;
  passed := passed || text 'Test 6 : même situation regroupée (compteur), rappel après 24 h sans doublon, unicité garantie, résolution automatique';

  -- ---------------------------------------------------------------
  -- 7. Préférences respectées ; sécurité critique toujours conservée
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(f);
  perform public.notification_preferences_save(ca, jsonb_build_object('disabled_categories', jsonb_build_array('purchases', 'security'),
    'quiet_start', '21:00', 'quiet_end', '06:00'));
  perform pg_temp.as_user(a1);
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p3, 'supplier_id', s1, 'zone_id', za, 'depot_id', d1,
    'gross_kg', '300', 'unit_price', '1.30', 'currency', 'USD', 'humidity_pct', '12')), 'achat 3');
  perform pg_temp.as_system();
  perform pg_temp.expect((select count(*) from public.notifications where user_id = f and ref_id = p3), 0, 'catégorie « achats » désactivée respectée');
  perform pg_temp.expect((select count(*) from public.notifications where user_id = o and ref_id = p3), 1, 'le propriétaire reste notifié');
  update public.company_users set role_id = r_gest where company_id = ca and user_id = f;
  perform pg_temp.expect(pg_temp.n(f, 'security.member'), 1, 'changement de rôle signalé malgré la catégorie désactivée');
  perform pg_temp.expect_text((select priority from public.notifications where user_id = f and code = 'security.member'), 'critical', 'sécurité critique');
  perform pg_temp.expect(pg_temp.n(o, 'security.member'), 1, 'gestion des utilisateurs prévenue');
  perform pg_temp.as_user(f);
  r := public.notification_preferences_get(ca);
  perform pg_temp.expect_text(r ->> 'quiet_start', '21:00', 'heures calmes enregistrées');
  passed := passed || text 'Test 7 : catégorie désactivée respectée ; changement de rôle (sécurité critique) toujours notifié';

  -- ---------------------------------------------------------------
  -- 8. Envois : téléphone et canaux externes ; échecs enregistrés, jamais « confirmé » sans le prestataire
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  perform public.push_token_register(ca, 'ExponentPushToken[test-o-123]', 'android', 'tel-o');
  perform public.notification_settings_save(ca, jsonb_build_object('external_channels', jsonb_build_array('sms')));
  perform public.notification_preferences_save(ca, jsonb_build_object('channels', jsonb_build_object('push', true, 'sms', true),
    'external_consent', true, 'phone', '+243 990 000 001'));
  perform pg_temp.as_system();
  update public.customer_receivables set due_date = current_date - 1 where sale_id = v1;
  perform app.notifications_scan_company(ca);
  select id into nid from public.notifications where user_id = o and code = 'receivable.due' and status = 'unread';
  perform pg_temp.expect((select count(*) from public.notification_deliveries where notification_id = nid and channel = 'push' and status = 'pending'), 1, 'envoi téléphone en attente');
  perform pg_temp.expect((select count(*) from public.notification_deliveries where notification_id = nid and channel = 'sms'), 1, 'envoi SMS préparé');
  perform set_config('role', 'service_role', true);
  j := public.notification_dispatch_claim(50);
  perform set_config('role', 'none', true);
  perform pg_temp.expect_text((select status from public.notification_deliveries where notification_id = nid and channel = 'sms'), 'failed', 'SMS sans prestataire → échec');
  perform pg_temp.expect_text((select error from public.notification_deliveries where notification_id = nid and channel = 'sms'), 'Aucun prestataire configuré pour ce canal.', 'motif de l''échec');
  if not exists (select 1 from jsonb_array_elements(j) e where e ->> 'channel' = 'push' and e -> 'tokens' ? 'ExponentPushToken[test-o-123]') then
    raise exception 'ÉCHEC: envoi téléphone non remis au service : %', j;
  end if;
  select (e ->> 'id')::uuid into nid from jsonb_array_elements(j) e where e ->> 'channel' = 'push' limit 1;
  perform public.notification_dispatch_report(nid, 'failed', null, 'DeviceNotRegistered');
  perform pg_temp.expect_text((select status from public.notification_deliveries where id = nid), 'retry_scheduled', 'nouvelle tentative programmée');
  perform public.notification_dispatch_report(nid, 'sent', 'ticket-1');
  perform pg_temp.expect_text((select status from public.notification_deliveries where id = nid), 'sent', 'envoyé, pas encore confirmé');
  perform public.notification_dispatch_report(nid, 'confirmed', 'receipt-1');
  perform pg_temp.expect_text((select status from public.notification_deliveries where id = nid), 'confirmed', 'confirmé par le prestataire');
  perform pg_temp.as_user(o);
  if not pg_temp.fails('select public.notification_dispatch_claim(10)', 'permission') then raise exception 'ÉCHEC: file d''envoi accessible à un utilisateur'; end if;
  perform pg_temp.expect(jsonb_array_length(public.notification_deliveries_list(ca)), 2, 'historique des envois du propriétaire');
  passed := passed || text 'Test 8 : téléphone et SMS préparés ; SMS sans prestataire en échec motivé ; tentative, envoi puis confirmation distincts';

  -- ---------------------------------------------------------------
  -- 9. Actions hors ligne synchronisées sans doublon ; lire ≠ résoudre ; commentaires
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  select id into nid from public.notifications where user_id = o and ref_id = p3;
  perform pg_temp.ok(pg_temp.push1(ca, 'notification.update', jsonb_build_object('action', 'acknowledge', 'ids', jsonb_build_array(nid),
    'client_created_at', (now() - interval '1 hour')::text), op1), 'accusé hors ligne');
  t := pg_temp.push1(ca, 'notification.update', jsonb_build_object('action', 'acknowledge', 'ids', jsonb_build_array(nid)), op1);
  if t not like 'duplicate%' then raise exception 'ÉCHEC: double synchronisation → %', t; end if;
  perform pg_temp.expect_text((select status from public.notifications where id = nid), 'acknowledged', 'accusé de réception (pas résolu)');
  perform pg_temp.ok(pg_temp.push1(ca, 'notification.update', jsonb_build_object('action', 'resolve', 'ids', jsonb_build_array(nid))), 'résolution');
  perform pg_temp.expect_text((select status from public.notifications where id = nid), 'resolved', 'résolue');
  perform pg_temp.ok(pg_temp.push1(ca, 'notification.update', jsonb_build_object('action', 'read_all')), 'tout marquer lu');
  perform pg_temp.expect((public.notifications_list(ca) ->> 'unread')::numeric, 0, 'plus aucune non lue');
  -- Commentaire sur l'achat de l'acheteur 1 : l'acheteur 1 est prévenu, l'acheteur 2 (mentionné) ne l'est pas car il ne voit pas l'achat.
  perform pg_temp.ok(pg_temp.push1(ca, 'comment.create', jsonb_build_object('id', cm1, 'ref_type', 'purchase', 'ref_id', p1,
    'kind', 'justification_request', 'body', 'Merci de joindre le bon de pesée.', 'mentions', jsonb_build_array(a2))), 'commentaire');
  t := pg_temp.push1(ca, 'comment.create', jsonb_build_object('id', cm1, 'ref_type', 'purchase', 'ref_id', p1, 'body', 'Merci de joindre le bon de pesée.'));
  if t not like 'duplicate%' then raise exception 'ÉCHEC: commentaire en double → %', t; end if;
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.n(a1, 'comment.created'), 1, 'acheteur prévenu de la demande de justification');
  perform pg_temp.expect(pg_temp.n(a2, 'comment.created'), 0, 'personne mentionnée sans accès non prévenue');
  perform pg_temp.as_user(a1);
  perform pg_temp.expect(jsonb_array_length(public.operation_comments_list(ca, 'purchase', p1)), 1, 'l''acheteur lit le commentaire');
  passed := passed || text 'Test 9 : actions hors ligne appliquées une seule fois ; accusé ≠ résolu ; commentaire visible par les seules personnes autorisées';

  -- ---------------------------------------------------------------
  -- 10. Isolement strict des entreprises et fonctions internes protégées
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(x);
  perform pg_temp.expect((select count(*) from public.notifications), 0, 'propriétaire B : aucune notification de A');
  perform pg_temp.expect((select count(*) from public.operation_comments), 0, 'propriétaire B : aucun commentaire de A');
  perform pg_temp.expect((select count(*) from public.notification_deliveries), 0, 'propriétaire B : aucun envoi de A');
  if not pg_temp.fails(format('select public.notifications_list(%L)', ca), 'Accès refusé') then raise exception 'ÉCHEC: liste de A accessible'; end if;
  if not pg_temp.fails(format('select public.notification_update(%L, %L)', ca, '{"action":"read_all"}'), 'Accès refusé') then raise exception 'ÉCHEC: action sur A'; end if;
  if not pg_temp.fails(format('select public.notification_settings_save(%L, %L)', ca, '{}'), 'notifications.settings') then raise exception 'ÉCHEC: réglages de A'; end if;
  r := public.notifications_scan(cb);
  perform pg_temp.as_user(o);
  if not pg_temp.fails(format('select app.notify(%L, %L, %L, %L, %L, %L, null, null, array[%L]::uuid[], %L)', ca, 'x', 'admin', 'info', 't', 'b', a2, 'k'), 'permission') then
    raise exception 'ÉCHEC: fonction interne de création appelable';
  end if;
  if not pg_temp.fails(format('select app.notif_recipients(%L, array[%L])', ca, 'finance.read'), 'permission') then
    raise exception 'ÉCHEC: liste des destinataires appelable';
  end if;
  perform pg_temp.as_user(m);
  if not pg_temp.fails(format('select public.notification_settings_save(%L, %L)', ca, '{}'), 'notifications.settings') then raise exception 'ÉCHEC: réglages par un magasinier'; end if;
  perform pg_temp.as_system();
  perform pg_temp.expect((select count(*) from public.notifications where company_id = cb), 0, 'contrôle de B sans effet sur A ni données');
  passed := passed || text 'Test 10 : isolement strict entre entreprises, réglages réservés, fonctions internes non appelables';

  raise exception 'TESTS_OK (%) :: %', cardinality(passed), array_to_string(passed, ' | ');
end
$test$;
