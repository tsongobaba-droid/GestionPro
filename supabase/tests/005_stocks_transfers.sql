-- =====================================================================
-- CACAO PROFIT — Tests du Prompt 6 : dépôts, stocks, transferts, transport,
-- inventaires, réservations, coûts, isolation, synchronisation.
-- Exécution : npm run test:db. Tout est annulé à la fin (exception TESTS_OK).
-- =====================================================================
do $test$
declare
  o   uuid := 'a6000000-0000-4000-8000-000000000001'; -- propriétaire A
  g   uuid := 'a6000000-0000-4000-8000-000000000002'; -- gestionnaire (valide)
  m   uuid := 'a6000000-0000-4000-8000-000000000003'; -- magasinier (dépôt Oïcha uniquement)
  a1  uuid := 'a6000000-0000-4000-8000-000000000004'; -- acheteur
  m2  uuid := 'a6000000-0000-4000-8000-000000000005'; -- magasinier (dépôt Butembo)
  x   uuid := 'b6000000-0000-4000-8000-000000000001'; -- propriétaire B (autre entreprise)
  ca uuid; cb uuid; r_gest uuid; r_mag uuid; r_ach uuid; d1 uuid; d2 uuid;
  s1 uuid := '01960000-0000-7000-8000-000000000001';
  p1 uuid := '01960000-0000-7000-8000-000000000011';
  p2 uuid := '01960000-0000-7000-8000-000000000012';
  l1 uuid := '01960000-0000-7000-8000-000000000021';
  e1 uuid := '01960000-0000-7000-8000-000000000031';
  e2 uuid := '01960000-0000-7000-8000-000000000032';
  rs uuid := '01960000-0000-7000-8000-000000000033';
  tf uuid := '01960000-0000-7000-8000-000000000041';
  tp uuid := '01960000-0000-7000-8000-000000000042';
  rc1 uuid := '01960000-0000-7000-8000-000000000043';
  iv uuid := '01960000-0000-7000-8000-000000000051';
  t text;
  v numeric;
  n int;
  r jsonb;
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

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data,
                          raw_user_meta_data, created_at, updated_at, last_sign_in_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, '', '{}',
         jsonb_build_object('full_name', u.name), now(), now(), now()
  from (values (o, 'p6-o@cacao-profit.test', 'Propriétaire A'), (g, 'p6-g@cacao-profit.test', 'Gestionnaire A'),
               (m, 'p6-m@cacao-profit.test', 'Magasinier A'), (a1, 'p6-a1@cacao-profit.test', 'Acheteur A'), (m2, 'p6-m2@cacao-profit.test', 'Magasinier B'),
               (x, 'p6-x@cacao-profit.test', 'Propriétaire B')) u(id, email, name);

  perform pg_temp.as_user(o);
  ca := public.create_company('Cacao P6 A', 'entreprise', 'USD');
  perform pg_temp.as_user(x);
  cb := public.create_company('Cacao P6 B', 'professionnel', 'USD');
  perform pg_temp.as_system();
  select id into r_gest from public.roles where company_id = ca and code = 'gestionnaire';
  select id into r_mag from public.roles where company_id = ca and code = 'magasinier';
  select id into r_ach from public.roles where company_id = ca and code = 'acheteur';
  perform public.svc_add_member(o, ca, g, r_gest, 'Superviseur', null, null);
  perform public.svc_add_member(o, ca, m, r_mag, 'Magasinier', null, null);
  perform public.svc_add_member(o, ca, a1, r_ach, 'Acheteur', null, null);
  perform public.svc_add_member(o, ca, m2, r_mag, 'Magasinier', null, null);
  perform pg_temp.as_user(o);
  insert into public.depots (company_id, name, created_by) values (ca, 'Dépôt Oïcha', o) returning id into d1;
  insert into public.depots (company_id, name, created_by) values (ca, 'Dépôt Butembo', o) returning id into d2;
  perform public.assign_depot(ca, m, d1, true, null);
  perform public.assign_depot(ca, m2, d2, true, null);
  perform public.assign_depot(ca, g, d1, true, null);
  perform public.assign_depot(ca, g, d2, false, null);
  perform public.update_depot_details(d1, 'oic-01', 'magasin', m, '+243 990 000 000', 'Oïcha centre');
  if (select code from public.depots where id = d1) <> 'OIC-01' then raise exception 'ÉCHEC: code du dépôt'; end if;
  passed := passed || text 'Fiche dépôt : code unique, type, responsable';

  -- Achat de terrain de 1 000 kg (sans dépôt) par l'acheteur.
  perform pg_temp.as_user(a1);
  perform pg_temp.ok(pg_temp.push1(ca, 'supplier.create', jsonb_build_object('id', s1, 'name', 'Fournisseur Oïcha')), 'fournisseur');
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p1, 'supplier_id', s1, 'gross_kg', '1010',
    'tare_kg', '10', 'unit_price', '2', 'currency', 'USD', 'humidity_pct', '12')), 'achat 1 000 kg');

  -- ---------------------------------------------------------------
  -- 1. Entrée de 1 000 kg après achat (et achat avec dépôt : entrée automatique)
  -- ---------------------------------------------------------------
  perform pg_temp.as_system();
  perform pg_temp.expect((select count(*) from public.stock_movements where purchase_id = p1), 0, 'achat sans dépôt : pas encore en stock');
  perform pg_temp.as_user(m);
  if not exists (select 1 from public.purchases_awaiting_entry(ca) where purchase_id = p1) then
    raise exception 'ÉCHEC: achat en attente d''entrée non listé';
  end if;
  perform pg_temp.ok(pg_temp.push1(ca, 'stock.purchase_entry', jsonb_build_object('purchase_id', p1, 'depot_id', d1), e1), 'entrée en stock');
  t := pg_temp.push1(ca, 'stock.purchase_entry', jsonb_build_object('purchase_id', p1, 'depot_id', d1), e1);
  if t not like 'duplicate%' then raise exception 'ÉCHEC: double envoi de l''entrée → %', t; end if;
  perform pg_temp.ko(pg_temp.push1(ca, 'stock.purchase_entry', jsonb_build_object('purchase_id', p1, 'depot_id', d1)),
    'déjà entré', 'seconde entrée du même achat');
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d1, 'wet'), 1000, 'stock humide après achat');
  perform pg_temp.as_user(o);
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p2, 'supplier_id', s1, 'gross_kg', '600',
    'tare_kg', '0', 'unit_price', '2', 'currency', 'USD', 'depot_id', d1)), 'achat 600 kg au dépôt');
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d1, 'wet'), 1600, 'entrée automatique de l''achat avec dépôt');
  passed := passed || text 'Test : entrée de 1 000 kg après achat (sans double entrée)';

  -- ---------------------------------------------------------------
  -- 2. Séchage : 1 000 kg humides → 940 kg secs réels
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(g);
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.create', jsonb_build_object('id', l1, 'depot_id', d1, 'allocations', jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid(), 'purchase_id', p1, 'quantity_kg', '1000')))), 'lot de 1 000 kg');
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d1, 'wet'), 600, 'sortie du stock humide vers le séchage');
  perform pg_temp.expect(pg_temp.lvl(d1, 'drying'), 1000, 'stock en cours de séchage');
  perform pg_temp.as_user(g);
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.operation', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1,
    'kind', 'mise_au_sechage')), 'mise au séchage');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.finish', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1,
    'final_kg', '940', 'final_moisture', '7.5')), 'poids final 940 kg');
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d1, 'drying'), 0, 'stock en séchage consommé');
  perform pg_temp.expect(pg_temp.lvl(d1, 'dry'), 940, 'entrée réelle de 940 kg de cacao sec');
  perform pg_temp.expect((select -sum(quantity_kg) from public.stock_movements where lot_id = l1 and kind = 'drying_loss'), 60, 'perte constatée 60 kg');
  perform pg_temp.expect((select -sum(quantity_kg) from public.stock_movements where lot_id = l1 and kind = 'to_drying' and state = 'wet'), 1000, 'sortie humide 1 000 kg');
  passed := passed || text 'Test : 1 000 kg humides au séchage, entrée réelle de 940 kg secs, perte 60 kg';

  -- ---------------------------------------------------------------
  -- 3. Sortie de 200 kg après vente, blocage au-delà du disponible, réservation
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(m);
  perform pg_temp.ok(pg_temp.push1(ca, 'stock.exit', jsonb_build_object('id', e2, 'depot_id', d1, 'state', 'dry', 'kind', 'sale_out',
    'quantity_kg', '200', 'reference', 'Vente client X', 'moved_at', '2026-12-20T08:00:00Z')), 'sortie vente 200 kg');
  t := pg_temp.push1(ca, 'stock.exit', jsonb_build_object('id', e2, 'depot_id', d1, 'state', 'dry', 'kind', 'sale_out', 'quantity_kg', '200'));
  if t not like 'duplicate%' then raise exception 'ÉCHEC: double sortie → %', t; end if;
  perform pg_temp.ko(pg_temp.push1(ca, 'stock.exit', jsonb_build_object('id', gen_random_uuid(), 'depot_id', d1, 'state', 'dry',
    'kind', 'sale_out', 'quantity_kg', '800')), 'Stock insuffisant', 'sortie supérieure au stock');
  perform pg_temp.ko(pg_temp.push1(ca, 'stock.exit', jsonb_build_object('id', gen_random_uuid(), 'depot_id', d1, 'state', 'dry',
    'kind', 'loss', 'quantity_kg', '5')), 'Motif', 'perte sans motif');
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d1, 'dry'), 740, 'stock sec après vente');
  perform pg_temp.expect((select count(*) from public.stock_movements where op_id = e2), 1, 'aucun double mouvement');
  if (select moved_at from public.stock_movements where op_id = e2) <> '2026-12-20T08:00:00Z'::timestamptz then
    raise exception 'ÉCHEC: la date réelle de l''opération hors connexion n''est pas conservée';
  end if;
  perform pg_temp.as_user(m);
  perform pg_temp.ok(pg_temp.push1(ca, 'reservation.create', jsonb_build_object('id', rs, 'depot_id', d1, 'state', 'dry',
    'quantity_kg', '300', 'customer', 'Exportateur Kivu')), 'réservation 300 kg');
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d1, 'dry'), 740, 'une réservation n''est pas une sortie physique');
  perform pg_temp.as_user(m);
  perform pg_temp.ko(pg_temp.push1(ca, 'stock.exit', jsonb_build_object('id', gen_random_uuid(), 'depot_id', d1, 'state', 'dry',
    'kind', 'sale_out', 'quantity_kg', '500')), '440', 'sortie qui empiète sur la réservation');
  perform pg_temp.ko(pg_temp.push1(ca, 'reservation.create', jsonb_build_object('id', gen_random_uuid(), 'depot_id', d1,
    'quantity_kg', '500', 'customer', 'Autre client')), 'Stock insuffisant', 'réservation au-delà du disponible');
  perform pg_temp.ok(pg_temp.push1(ca, 'stock.exit', jsonb_build_object('id', gen_random_uuid(), 'depot_id', d1, 'state', 'dry',
    'kind', 'sale_out', 'quantity_kg', '300', 'reservation_id', rs)), 'sortie de la réservation');
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d1, 'dry'), 440, 'stock sec après livraison réservée');
  if (select status from public.stock_reservations where id = rs) <> 'consumed' then raise exception 'ÉCHEC: réservation non consommée'; end if;
  passed := passed || text 'Test : sortie de 200 kg après vente, blocage au-delà du disponible, réservations';

  -- ---------------------------------------------------------------
  -- 4. Transfert de 100 kg de A vers B, réception partielle de 95 kg
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(m);
  perform pg_temp.ok(pg_temp.push1(ca, 'transfer.create', jsonb_build_object('id', tf, 'from_depot_id', d1, 'to_depot_id', d2,
    'state', 'dry', 'quantity_kg', '100')), 'demande de transfert');
  perform pg_temp.ko(pg_temp.push1(ca, 'transfer.status', jsonb_build_object('transfer_id', tf, 'status', 'validated')),
    'stock.validate', 'validation par le magasinier');
  perform pg_temp.ko(pg_temp.push1(ca, 'transfer.depart', jsonb_build_object('transfer_id', tf)), 'validé', 'départ avant validation');
  perform pg_temp.as_user(g);
  perform pg_temp.ok(pg_temp.push1(ca, 'transfer.status', jsonb_build_object('transfer_id', tf, 'status', 'validated')), 'validation');
  perform pg_temp.as_user(m);
  perform pg_temp.ok(pg_temp.push1(ca, 'transfer.status', jsonb_build_object('transfer_id', tf, 'status', 'preparing')), 'préparation');
  perform pg_temp.ok(pg_temp.push1(ca, 'transfer.depart', jsonb_build_object('transfer_id', tf, 'shipped_kg', '100',
    'transport', jsonb_build_object('id', tp, 'kind', 'external', 'carrier', 'Transports Kivu', 'driver', 'Jean',
      'vehicle', 'Camion KV-12', 'cost', '50', 'currency', 'USD', 'expected_at', now() + interval '1 day'))), 'départ du transfert');
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d1, 'dry'), 340, 'stock expéditeur non disponible après départ');
  perform pg_temp.expect(pg_temp.lvl(d1, 'transit'), 100, 'quantité en transit visible séparément');
  perform pg_temp.expect(pg_temp.lvl(d2, 'dry'), 0, 'destinataire inchangé avant réception');
  if not exists (select 1 from public.transports where id = tp and transfer_id = tf and status = 'in_transit') then
    raise exception 'ÉCHEC: transport du transfert non enregistré';
  end if;
  perform pg_temp.as_user(m);
  perform pg_temp.ko(pg_temp.push1(ca, 'transfer.receive', jsonb_build_object('id', gen_random_uuid(), 'transfer_id', tf,
    'received_kg', '95')), 'Dépôt non autorisé', 'réception par un magasinier d''un autre dépôt');
  perform pg_temp.as_user(m2);
  perform pg_temp.ok(pg_temp.push1(ca, 'transfer.receive', jsonb_build_object('id', rc1, 'transfer_id', tf, 'received_kg', '95')), 'réception de 95 kg');
  t := pg_temp.push1(ca, 'transfer.receive', jsonb_build_object('id', rc1, 'transfer_id', tf, 'received_kg', '95'));
  if t not like 'duplicate%' then raise exception 'ÉCHEC: double réception → %', t; end if;
  perform pg_temp.ko(pg_temp.push1(ca, 'transfer.receive', jsonb_build_object('id', gen_random_uuid(), 'transfer_id', tf,
    'received_kg', '10')), 'encore en transit', 'réception supérieure à l''expédié');
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d2, 'dry'), 95, 'stock destinataire après réception');
  perform pg_temp.expect(pg_temp.lvl(d1, 'transit'), 5, 'reste en transit');
  if (select status from public.stock_transfers where id = tf) <> 'partially_received' then raise exception 'ÉCHEC: statut partiellement reçu'; end if;
  perform pg_temp.as_user(m2);
  perform pg_temp.ko(pg_temp.push1(ca, 'transfer.close', jsonb_build_object('transfer_id', tf)), 'motif', 'clôture sans motif d''écart');
  perform pg_temp.ok(pg_temp.push1(ca, 'transfer.close', jsonb_build_object('transfer_id', tf, 'gap_reason', 'Sacs abîmés en route',
    'gap_decision', 'claim')), 'clôture avec écart');
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d1, 'transit'), 0, 'transit soldé');
  perform pg_temp.expect((select gap_kg from public.stock_transfers where id = tf), 5, 'écart de 5 kg enregistré');
  if (select closed_by from public.stock_transfers where id = tf) <> m2 then raise exception 'ÉCHEC: responsable du constat'; end if;
  passed := passed || text 'Test : transfert de 100 kg A → B, réception partielle de 95 kg, écart motivé de 5 kg';

  -- ---------------------------------------------------------------
  -- 5. Inventaire avec un écart de 15 kg (validation obligatoire)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(m);
  perform pg_temp.ko(pg_temp.push1(ca, 'inventory.create', jsonb_build_object('id', gen_random_uuid(), 'depot_id', d1,
    'lines', jsonb_build_array(jsonb_build_object('state', 'dry', 'counted_kg', '325')))), 'justification', 'écart non justifié');
  perform pg_temp.ok(pg_temp.push1(ca, 'inventory.create', jsonb_build_object('id', iv, 'depot_id', d1,
    'lines', jsonb_build_array(jsonb_build_object('state', 'dry', 'counted_kg', '325', 'justification', 'Sacs humides jetés'),
                               jsonb_build_object('state', 'wet', 'counted_kg', '600')))), 'inventaire soumis');
  perform pg_temp.as_system();
  perform pg_temp.expect((select gap_kg from public.inventory_lines where inventory_id = iv and state = 'dry'), -15, 'écart −15 kg');
  perform pg_temp.expect(pg_temp.lvl(d1, 'dry'), 340, 'stock inchangé avant validation');
  perform pg_temp.as_user(m);
  if not pg_temp.fails(format('select public.decide_inventory(%L, true)', iv), 'stock.validate') then
    raise exception 'ÉCHEC: le magasinier a validé son propre inventaire';
  end if;
  perform pg_temp.as_user(g);
  perform public.decide_inventory(iv, true, 'Constat vérifié');
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d1, 'dry'), 325, 'stock ajusté après validation');
  perform pg_temp.expect((select count(*) from public.stock_movements where inventory_id = iv), 1, 'un seul ajustement (écart non nul)');
  passed := passed || text 'Test : inventaire avec écart de 15 kg justifié puis validé';

  -- ---------------------------------------------------------------
  -- 6. Coûts de transport : jamais comptés deux fois
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(m);
  perform pg_temp.ok(pg_temp.push1(ca, 'transport.allocate', jsonb_build_object('id', gen_random_uuid(), 'transport_id', tp,
    'target_type', 'lot', 'target_id', l1, 'amount', '30')), 'coût affecté au lot');
  perform pg_temp.ko(pg_temp.push1(ca, 'transport.allocate', jsonb_build_object('id', gen_random_uuid(), 'transport_id', tp,
    'target_type', 'lot', 'target_id', l1, 'amount', '10')), 'deux fois', 'seconde affectation au même lot');
  perform pg_temp.ko(pg_temp.push1(ca, 'transport.allocate', jsonb_build_object('id', gen_random_uuid(), 'transport_id', tp,
    'target_type', 'transfer', 'target_id', tf, 'amount', '25')), 'reste 20', 'affectation au-delà du coût');
  perform pg_temp.ok(pg_temp.push1(ca, 'transport.allocate', jsonb_build_object('id', gen_random_uuid(), 'transport_id', tp,
    'target_type', 'transfer', 'target_id', tf, 'amount', '20')), 'solde affecté au transfert');
  perform pg_temp.as_system();
  perform pg_temp.expect((select count(*) from public.lot_costs where lot_id = l1 and category = 'transport' and status = 'active'), 1,
    'coût de transport présent une seule fois dans le lot');
  perform pg_temp.expect((select sum(amount) from public.transport_cost_allocations where transport_id = tp and status = 'active'), 50,
    'répartition égale au coût total');
  passed := passed || text 'Test : prévention du double comptage des coûts de transport';

  -- ---------------------------------------------------------------
  -- 7. Annulation d'achat : régularisation traçable ; journal immuable
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  perform public.cancel_purchase(p2, 'Achat saisi deux fois');
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d1, 'wet'), 0, 'stock humide régularisé après annulation');
  perform pg_temp.expect((select count(*) from public.stock_movements where purchase_id = p2 and kind = 'correction'), 1, 'régularisation tracée');
  if not pg_temp.fails('update public.stock_movements set quantity_kg = 1 where purchase_id = ''' || p2 || '''', 'ne se modifie pas') then
    raise exception 'ÉCHEC: mouvement modifiable';
  end if;
  if not pg_temp.fails('delete from public.stock_movements where purchase_id = ''' || p2 || '''', 'ne se modifie pas') then
    raise exception 'ÉCHEC: mouvement supprimable';
  end if;
  perform pg_temp.as_user(o);
  if not pg_temp.fails(format('insert into public.stock_movements (company_id, depot_id, state, kind, quantity_kg, source_key) values (%L, %L, ''dry'', ''adjustment'', 1000, ''x'')', ca, d1),
                       'permission denied') then
    raise exception 'ÉCHEC: écriture directe dans le journal';
  end if;
  perform pg_temp.as_user(m);
  perform pg_temp.ko(pg_temp.push1(ca, 'stock.adjust', jsonb_build_object('id', gen_random_uuid(), 'depot_id', d1, 'state', 'dry',
    'quantity_kg', '10', 'reason', 'Correction')), 'stock.validate', 'ajustement par un magasinier');
  passed := passed || text 'Test : annulation régularisée, journal immuable, ajustements réservés';

  -- ---------------------------------------------------------------
  -- 8. Séparation des données entre deux entreprises
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(x);
  perform pg_temp.expect((select count(*) from public.stock_movements where company_id = ca), 0, 'mouvements invisibles pour B');
  perform pg_temp.expect((select count(*) from public.stock_transfers where company_id = ca), 0, 'transferts invisibles pour B');
  perform pg_temp.ko(pg_temp.push1(ca, 'stock.exit', jsonb_build_object('id', gen_random_uuid(), 'depot_id', d1, 'state', 'dry',
    'kind', 'sale_out', 'quantity_kg', '1')), '', 'sortie dans l''entreprise A par B');
  perform pg_temp.ko(pg_temp.push1(cb, 'stock.exit', jsonb_build_object('id', gen_random_uuid(), 'depot_id', d1, 'state', 'dry',
    'kind', 'sale_out', 'quantity_kg', '1')), 'Dépôt introuvable', 'dépôt de A utilisé depuis B');
  if not pg_temp.fails(format('select public.stock_overview(%L)', ca), 'requise') then
    raise exception 'ÉCHEC: tableau de bord de A visible par B';
  end if;
  passed := passed || text 'Test : séparation des données entre deux entreprises';

  -- ---------------------------------------------------------------
  -- 9. Tableau de bord, valorisation, origine du stock
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(g);
  r := public.stock_overview(ca);
  if jsonb_array_length(r -> 'depots') <> 2 then raise exception 'ÉCHEC: dépôts du tableau de bord → %', r -> 'depots'; end if;
  if (select (e ->> 'dry')::numeric from jsonb_array_elements(r -> 'depots') e where (e ->> 'depot_id')::uuid = d1) <> 325 then
    raise exception 'ÉCHEC: stock sec Oïcha au tableau de bord';
  end if;
  if r -> 'value' -> 'per_kg' ->> 'dry:USD' is null then raise exception 'ÉCHEC: valorisation du cacao sec → %', r -> 'value'; end if;
  -- Coût du kg sec = (1 000 kg × 2 USD + 30 USD de transport) / 940 kg.
  if round((r -> 'value' -> 'per_kg' ->> 'dry:USD')::numeric, 2) <> round(2030 / 940.0, 2) then
    raise exception 'ÉCHEC: coût moyen du kg sec → %', r -> 'value';
  end if;
  if not exists (select 1 from jsonb_array_elements(r -> 'alerts') a where a ->> 'kind' = 'weight_gap') then
    raise exception 'ÉCHEC: alerte d''écart de poids (5 %%) absente → %', r -> 'alerts';
  end if;
  perform pg_temp.as_user(m);
  r := public.stock_overview(ca);
  if r -> 'value' <> 'null'::jsonb then raise exception 'ÉCHEC: valeur visible sans stock.value'; end if;
  if not exists (select 1 from public.depot_stock_origin(d1) where purchase_id = p1) then
    raise exception 'ÉCHEC: origine du stock du dépôt';
  end if;
  perform pg_temp.expect((select count(*) from public.stock_movements where depot_id = d2), 0, 'magasinier limité à ses dépôts');
  passed := passed || text 'Test : tableau de bord, alertes, valorisation et traçabilité par dépôt';

  perform pg_temp.as_system();
  raise exception 'TESTS_OK (%) :: %', array_length(passed, 1), array_to_string(passed, ' | ');
end;
$test$;
