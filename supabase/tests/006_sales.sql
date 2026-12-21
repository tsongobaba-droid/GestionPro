-- =====================================================================
-- CACAO PROFIT — Tests du Prompt 7 : clients, commandes, ventes, stock,
-- paiements, créances, livraisons, retours, marge, isolation, synchronisation.
-- Exécution : npm run test:db. Tout est annulé à la fin (exception TESTS_OK).
-- =====================================================================
do $test$
declare
  o   uuid := 'a7000000-0000-4000-8000-000000000001'; -- propriétaire A
  v   uuid := 'a7000000-0000-4000-8000-000000000002'; -- gestionnaire (vend, sans validation ni encaissement)
  f   uuid := 'a7000000-0000-4000-8000-000000000003'; -- responsable financier (encaisse)
  m   uuid := 'a7000000-0000-4000-8000-000000000004'; -- magasinier (livraisons, sans marges)
  x   uuid := 'b7000000-0000-4000-8000-000000000001'; -- propriétaire B (autre entreprise)
  ca uuid; cb uuid; r_gest uuid; r_fin uuid; r_mag uuid; d1 uuid; acc uuid;
  s1 uuid := '01970000-0000-7000-8000-000000000001';
  p1 uuid := '01970000-0000-7000-8000-000000000011';
  l1 uuid := '01970000-0000-7000-8000-000000000021';
  c1 uuid := '01970000-0000-7000-8000-000000000031';
  c2 uuid := '01970000-0000-7000-8000-000000000032';
  c3 uuid := '01970000-0000-7000-8000-000000000033';
  o1 uuid := '01970000-0000-7000-8000-000000000041';
  sb uuid := '01970000-0000-7000-8000-000000000051'; -- vente bloquée (stock)
  v1 uuid := '01970000-0000-7000-8000-000000000052'; -- vente de 1 000 kg
  v2 uuid := '01970000-0000-7000-8000-000000000053'; -- vente payée comptant
  v3 uuid := '01970000-0000-7000-8000-000000000054'; -- vente bloquée (crédit)
  v4 uuid := '01970000-0000-7000-8000-000000000055'; -- vente bloquée (prix)
  pay1 uuid := '01970000-0000-7000-8000-000000000061';
  pay2 uuid := '01970000-0000-7000-8000-000000000062';
  dl1 uuid := '01970000-0000-7000-8000-000000000071';
  dl2 uuid := '01970000-0000-7000-8000-000000000072';
  rt1 uuid := '01970000-0000-7000-8000-000000000081';
  rt2 uuid := '01970000-0000-7000-8000-000000000082';
  t text;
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
  create function pg_temp.expect_text(p_got text, p_want text, p_what text) returns void language plpgsql as $f$
  begin
    if p_got is distinct from p_want then raise exception 'ÉCHEC: % : attendu %, obtenu %', p_what, p_want, p_got; end if;
  end $f$;

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data,
                          raw_user_meta_data, created_at, updated_at, last_sign_in_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, '', '{}',
         jsonb_build_object('full_name', u.name), now(), now(), now()
  from (values (o, 'p7-o@cacao-profit.test', 'Propriétaire A'), (v, 'p7-v@cacao-profit.test', 'Vendeur A'),
               (f, 'p7-f@cacao-profit.test', 'Financier A'), (m, 'p7-m@cacao-profit.test', 'Magasinier A'),
               (x, 'p7-x@cacao-profit.test', 'Propriétaire B')) u(id, email, name);

  perform pg_temp.as_user(o);
  ca := public.create_company('Cacao P7 A', 'entreprise', 'USD');
  perform pg_temp.as_user(x);
  cb := public.create_company('Cacao P7 B', 'professionnel', 'USD');
  perform pg_temp.as_system();
  select id into r_gest from public.roles where company_id = ca and code = 'gestionnaire';
  select id into r_fin from public.roles where company_id = ca and code = 'responsable_financier';
  select id into r_mag from public.roles where company_id = ca and code = 'magasinier';
  perform public.svc_add_member(o, ca, v, r_gest, 'Commercial', null, null);
  perform public.svc_add_member(o, ca, f, r_fin, 'Financier', null, null);
  perform public.svc_add_member(o, ca, m, r_mag, 'Magasinier', null, null);
  perform pg_temp.as_user(o);
  insert into public.depots (company_id, name, created_by) values (ca, 'Dépôt Beni', o) returning id into d1;
  perform public.assign_depot(ca, v, d1, true, null);
  perform public.assign_depot(ca, m, d1, true, null);
  acc := public.save_cash_account(ca, null, 'Caisse USD', 'caisse', 'USD');

  -- Stock de départ : achat 1 200 kg à 2 USD au dépôt, lot séché → 1 100 kg secs, frais du lot 80 USD.
  perform pg_temp.ok(pg_temp.push1(ca, 'supplier.create', jsonb_build_object('id', s1, 'name', 'Fournisseur Beni')), 'fournisseur');
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p1, 'supplier_id', s1, 'gross_kg', '1200',
    'tare_kg', '0', 'unit_price', '2', 'currency', 'USD', 'depot_id', d1)), 'achat 1 200 kg');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.create', jsonb_build_object('id', l1, 'depot_id', d1, 'allocations', jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid(), 'purchase_id', p1, 'quantity_kg', '1200')))), 'lot');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.operation', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1,
    'kind', 'mise_au_sechage')), 'mise au séchage');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.finish', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1,
    'final_kg', '1100', 'final_moisture', '7.5')), 'poids final 1 100 kg');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.cost', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'category', 'transport',
    'amount', '50', 'currency', 'USD')), 'transport du lot');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.cost', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'category', 'sechage',
    'amount', '30', 'currency', 'USD')), 'séchage du lot');
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d1, 'dry'), 1100, 'stock sec de départ');

  -- ---------------------------------------------------------------
  -- 1. Création d'un client
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(v);
  perform pg_temp.ok(pg_temp.push1(ca, 'customer.create', jsonb_build_object('id', c1, 'name', 'Exportateur Kivu', 'kind', 'exportateur',
    'phone', '+243 970 000 001', 'city', 'Butembo', 'country', 'RDC', 'currency', 'USD', 'payment_days', '30')), 'client 1');
  perform pg_temp.ok(pg_temp.push1(ca, 'customer.create', jsonb_build_object('id', c2, 'name', 'Commerçant Beni')), 'client 2');
  perform pg_temp.ok(pg_temp.push1(ca, 'customer.create', jsonb_build_object('id', c3, 'name', 'Client limité', 'credit_limit', '100')), 'client 3');
  if (select code from public.customers where id = c1) is null then raise exception 'ÉCHEC: code client'; end if;
  t := pg_temp.push1(ca, 'customer.create', jsonb_build_object('id', c1, 'name', 'Exportateur Kivu'));
  if t not like 'duplicate%' then raise exception 'ÉCHEC: client renvoyé deux fois → %', t; end if;
  passed := passed || text 'Test 1 : création d''un client (code automatique, renvoi sans doublon)';

  -- Prix de référence : habituel 5,10 ; négocié 5,00 pour le client 1.
  perform pg_temp.as_user(o);
  perform public.save_sale_price(ca, jsonb_build_object('kind', 'usual', 'price', '5.10', 'currency', 'USD', 'state', 'dry'));
  perform public.save_sale_price(ca, jsonb_build_object('kind', 'negotiated', 'price', '5.00', 'currency', 'USD', 'customer_id', c1));

  -- ---------------------------------------------------------------
  -- 2. Création d'une commande (distincte d'une vente) et réservation
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(v);
  perform pg_temp.ok(pg_temp.push1(ca, 'order.create', jsonb_build_object('id', o1, 'customer_id', c1, 'depot_id', d1, 'state', 'dry',
    'quantity_kg', '1000', 'negotiated_price', '5', 'currency', 'USD', 'expected_delivery', '2027-01-15')), 'commande');
  perform pg_temp.as_user(o);
  perform pg_temp.ok(pg_temp.push1(ca, 'order.status', jsonb_build_object('order_id', o1, 'status', 'confirmed', 'reserve', true)), 'confirmation');
  perform pg_temp.as_system();
  perform pg_temp.expect((select count(*) from public.sales), 0, 'une commande n''est pas une vente');
  perform pg_temp.expect(pg_temp.lvl(d1, 'dry'), 1100, 'une réservation ne sort pas le cacao du stock');
  perform pg_temp.expect((select r.quantity_kg from public.stock_reservations r join public.sales_orders so on so.reservation_id = r.id
    where so.id = o1 and r.status = 'active'), 1000, 'commande confirmée : 1 000 kg réservés');
  passed := passed || text 'Test 2 : commande confirmée et stock réservé, sans vente ni sortie';

  -- ---------------------------------------------------------------
  -- 13. Blocage d'une vente dépassant le stock disponible (jamais validée en silence)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(v);
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.create', jsonb_build_object('id', sb, 'customer_id', c2, 'depot_id', d1, 'state', 'dry',
    'quantity_kg', '200', 'unit_price', '5.20', 'currency', 'USD', 'validate', true)), 'vente 200 kg (100 kg disponibles)');
  perform pg_temp.as_system();
  perform pg_temp.expect_text((select status::text from public.sales where id = sb), 'draft', 'vente au-delà du disponible restée en brouillon');
  if (select blocked_reason from public.sales where id = sb) not ilike '%Stock insuffisant%' then raise exception 'ÉCHEC: motif du blocage'; end if;
  perform pg_temp.expect((select count(*) from public.stock_movements where sale_id = sb), 0, 'aucune sortie pour la vente bloquée');
  perform pg_temp.as_user(v);
  perform pg_temp.ko(pg_temp.push1(ca, 'sale.validate', jsonb_build_object('sale_id', sb)), 'Stock insuffisant', 'validation forcée');
  passed := passed || text 'Test 13 : vente au-delà du stock disponible bloquée (brouillon + motif), réservations respectées';

  -- ---------------------------------------------------------------
  -- 3–4. Vente de 1 000 kg (commande + lot) et diminution du stock
  -- ---------------------------------------------------------------
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.create', jsonb_build_object('id', v1, 'customer_id', c1, 'depot_id', d1, 'order_id', o1,
    'state', 'dry', 'quality', 'bonne', 'quantity_kg', '1000', 'unit_price', '5', 'currency', 'USD',
    'lots', jsonb_build_array(jsonb_build_object('lot_id', l1, 'quantity_kg', '1000')))), 'vente 1 000 kg');
  perform pg_temp.as_system();
  perform pg_temp.expect_text((select status::text from public.sales where id = v1), 'validated', 'vente validée');
  perform pg_temp.expect((select net_amount from public.sales where id = v1), 5000, 'montant 1 000 × 5');
  perform pg_temp.expect(pg_temp.lvl(d1, 'dry'), 100, 'stock sec diminué de 1 000 kg');
  perform pg_temp.expect((select -quantity_kg from public.stock_movements where sale_id = v1 and kind = 'sale_out'), 1000, 'mouvement sale_out');
  perform pg_temp.expect((select count(*) from public.stock_reservations r join public.sales_orders so on so.reservation_id = r.id
    where so.id = o1 and r.status = 'consumed'), 1, 'réservation de la commande consommée');
  perform pg_temp.expect_text((select reference_kind::text from public.sales where id = v1), 'negotiated', 'prix négocié appliqué et figé');
  passed := passed || text 'Tests 3–4 : vente de 1 000 kg validée, stock diminué de 1 000 kg, réservation consommée';

  -- 15. Synchronisation hors connexion : la même vente renvoyée ne sort pas deux fois du stock.
  perform pg_temp.as_user(v);
  t := pg_temp.push1(ca, 'sale.create', jsonb_build_object('id', v1, 'customer_id', c1, 'depot_id', d1, 'quantity_kg', '1000',
    'unit_price', '5', 'currency', 'USD'));
  if t not like 'duplicate%' then raise exception 'ÉCHEC: vente renvoyée → %', t; end if;
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d1, 'dry'), 100, 'stock inchangé après renvoi');
  passed := passed || text 'Test 15 : synchronisation hors connexion — renvoi de la vente sans doublon ni double sortie';

  -- Vente payée comptant (paiement intégral remis à la vente) ; prix sous la référence ; limite de crédit.
  perform pg_temp.as_user(v);
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.create', jsonb_build_object('id', v2, 'customer_id', c2, 'depot_id', d1, 'state', 'dry',
    'quantity_kg', '50', 'unit_price', '5.20', 'currency', 'USD',
    'payment', jsonb_build_object('id', gen_random_uuid(), 'amount', '260', 'currency', 'USD', 'method', 'especes', 'account_id', acc))),
    'vente 50 kg payée comptant');
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.create', jsonb_build_object('id', v3, 'customer_id', c3, 'depot_id', d1, 'state', 'dry',
    'quantity_kg', '30', 'unit_price', '5.20', 'currency', 'USD')), 'vente à crédit au-delà de la limite');
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.create', jsonb_build_object('id', v4, 'customer_id', c2, 'depot_id', d1, 'state', 'dry',
    'quantity_kg', '10', 'unit_price', '4.50', 'currency', 'USD')), 'vente sous le prix de référence');
  perform pg_temp.as_system();
  perform pg_temp.expect_text((select payment_status from public.sales where id = v2), 'paid', 'vente payée intégralement');
  perform pg_temp.expect((select count(*) from public.customer_receivables where sale_id = v2), 0, 'pas de créance si tout est payé');
  if (select blocked_reason from public.sales where id = v3) not ilike '%Limite de crédit%' then raise exception 'ÉCHEC: limite de crédit'; end if;
  if (select blocked_reason from public.sales where id = v4) not ilike '%prix de référence%' then raise exception 'ÉCHEC: prix sous la référence'; end if;
  perform pg_temp.as_user(o);
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.validate', jsonb_build_object('sale_id', v4)), 'validation du prix par un responsable');
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d1, 'dry'), 40, 'stock après les ventes de 50 et 10 kg');
  passed := passed || text 'Test 5 : paiement intégral d''une vente (aucune créance) ; prix sous la référence et crédit dépassé soumis à validation';

  -- ---------------------------------------------------------------
  -- 6–8. Paiement partiel, créance automatique, règlement en plusieurs versements
  -- ---------------------------------------------------------------
  perform pg_temp.as_system();
  perform pg_temp.expect((select balance from public.customer_receivables where sale_id = v1), 5000, 'créance créée automatiquement');
  perform pg_temp.as_user(v);
  perform pg_temp.ko(pg_temp.push1(ca, 'sale.payment', jsonb_build_object('id', gen_random_uuid(), 'sale_id', v1, 'amount', '100')),
    'sales.payments', 'encaissement sans permission');
  perform pg_temp.as_user(f);
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.payment', jsonb_build_object('id', pay1, 'sale_id', v1, 'amount', '2000', 'currency', 'USD',
    'method', 'banque', 'account_id', acc)), 'premier versement 2 000');
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.payment', jsonb_build_object('id', pay2, 'sale_id', v1, 'amount', '1500', 'currency', 'USD',
    'method', 'mobile_money')), 'deuxième versement 1 500');
  t := pg_temp.push1(ca, 'sale.payment', jsonb_build_object('id', pay2, 'sale_id', v1, 'amount', '1500'));
  if t not like 'duplicate%' then raise exception 'ÉCHEC: paiement renvoyé → %', t; end if;
  perform pg_temp.ko(pg_temp.push1(ca, 'sale.payment', jsonb_build_object('id', gen_random_uuid(), 'sale_id', v1, 'amount', '1600')),
    'dépasse le solde', 'trop-perçu');
  perform pg_temp.as_system();
  perform pg_temp.expect((select paid_amount from public.sales where id = v1), 3500, 'total payé 3 500');
  perform pg_temp.expect((select balance from public.sales where id = v1), 1500, 'solde 1 500');
  perform pg_temp.expect_text((select payment_status from public.sales where id = v1), 'partial', 'partiellement payée');
  perform pg_temp.expect((select balance from public.customer_receivables where sale_id = v1), 1500, 'créance à jour');
  perform pg_temp.expect((select count(*) from public.sale_payments where sale_id = v1 and status = 'active'), 2, 'deux reçus distincts');
  passed := passed || text 'Tests 6–8 : paiement partiel, créance automatique, versements 2 000 + 1 500 → solde 1 500, sans double encaissement';

  -- ---------------------------------------------------------------
  -- 9. Livraison partielle (le solde reste à livrer)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(m);
  perform pg_temp.ok(pg_temp.push1(ca, 'delivery.create', jsonb_build_object('id', dl1, 'sale_id', v1, 'shipped_kg', '600', 'status', 'shipped',
    'vehicle', 'CGO-123', 'driver', 'Jean')), 'livraison 600 kg');
  perform pg_temp.ok(pg_temp.push1(ca, 'delivery.update', jsonb_build_object('delivery_id', dl1, 'received_kg', '600',
    'receiver_name', 'Magasin Kivu')), 'réception 600 kg');
  perform pg_temp.ok(pg_temp.push1(ca, 'delivery.create', jsonb_build_object('id', dl2, 'sale_id', v1, 'shipped_kg', '400', 'status', 'shipped')), 'livraison 400 kg');
  perform pg_temp.ko(pg_temp.push1(ca, 'delivery.update', jsonb_build_object('delivery_id', dl2, 'received_kg', '350', 'outcome', 'remainder_later')),
    'motif', 'écart sans motif');
  perform pg_temp.ok(pg_temp.push1(ca, 'delivery.update', jsonb_build_object('delivery_id', dl2, 'received_kg', '350', 'outcome', 'remainder_later',
    'gap_reason', '50 kg livrés au prochain voyage')), 'réception partielle 350 kg');
  perform pg_temp.ko(pg_temp.push1(ca, 'delivery.create', jsonb_build_object('id', gen_random_uuid(), 'sale_id', v1, 'shipped_kg', '60')),
    'reste à livrer', 'expédition au-delà du reste');
  perform pg_temp.as_system();
  perform pg_temp.expect_text((select status::text from public.deliveries where id = dl2), 'partially_delivered', 'livraison partielle');
  perform pg_temp.expect_text((select status::text from public.sales_orders where id = o1), 'partially_delivered', 'commande partiellement livrée');
  perform pg_temp.expect(pg_temp.lvl(d1, 'dry'), 40, 'une livraison ne sort pas une seconde fois le cacao');
  passed := passed || text 'Test 9 : livraison partielle (600 + 350 reçus, 50 kg restent à livrer), commande partiellement livrée';

  -- ---------------------------------------------------------------
  -- 10. Retour de cacao : contrôle avant réintégration ; avoir commercial
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(m);
  perform pg_temp.ok(pg_temp.push1(ca, 'return.create', jsonb_build_object('id', rt1, 'sale_id', v1, 'quantity_kg', '100', 'reason', 'humidity',
    'condition', 'Humidité 9 %')), 'retour 100 kg');
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d1, 'dry'), 40, 'retour non remis en stock avant contrôle');
  perform pg_temp.as_user(m);
  if not pg_temp.fails(format('select public.decide_return(%L, %L)', rt1, 'reintegrate'), 'sales.validate') then
    raise exception 'ÉCHEC: décision de retour sans permission';
  end if;
  perform pg_temp.as_user(o);
  perform public.decide_return(rt1, 'reintegrate', 'Re-séché et accepté');
  perform pg_temp.as_user(m);
  perform pg_temp.ok(pg_temp.push1(ca, 'return.create', jsonb_build_object('id', rt2, 'sale_id', v1, 'quantity_kg', '20', 'reason', 'quality')), 'retour 20 kg');
  perform pg_temp.as_user(o);
  perform public.decide_return(rt2, 'credit_note', 'Avoir accordé', 100);
  perform pg_temp.as_system();
  perform pg_temp.expect(pg_temp.lvl(d1, 'dry'), 140, 'réintégration de 100 kg après contrôle');
  perform pg_temp.expect((select balance from public.sales where id = v1), 1400, 'avoir de 100 déduit du solde');
  if (select credit_number from public.sale_returns where id = rt2) not like 'AVO-%' then raise exception 'ÉCHEC: numéro d''avoir'; end if;
  passed := passed || text 'Test 10 : retour contrôlé avant réintégration (100 kg), avoir commercial de 100';

  -- ---------------------------------------------------------------
  -- 11–12. Marge et absence de double comptabilisation des coûts
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.status', jsonb_build_object('lot_id', l1, 'status', 'available')), 'lot disponible');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.status', jsonb_build_object('lot_id', l1, 'status', 'closed')), 'lot clôturé');
  r := public.sale_margin(v1);
  -- Coût du kg = (1 200 × 2 + 50 + 30) / 1 100 = 2,2545 ; le transport du lot (50) n'est compté qu'une fois.
  perform pg_temp.expect_text(r -> 'cost' ->> 'cost_per_kg', '2.2545', 'coût de revient du kg vendu');
  perform pg_temp.expect((r ->> 'revenue')::numeric, 4900, 'CA net = 5 000 − avoir 100');
  perform pg_temp.expect((r ->> 'cocoa_cost')::numeric, 2029.05, 'coût de 900 kg (100 kg réintégrés)');
  perform pg_temp.expect((r ->> 'direct_costs')::numeric, 0, 'aucun coût rajouté en double');
  perform pg_temp.expect((r ->> 'margin')::numeric, 2870.95, 'marge = 4 900 − 2 029,05');
  perform pg_temp.expect_text(r ->> 'kind', 'estimated', 'marge estimée tant que 50 kg restent à livrer');
  if (r ->> 'margin')::numeric >= 5000 then raise exception 'ÉCHEC: le montant de la vente pris pour un bénéfice'; end if;
  perform pg_temp.as_user(m);
  if not pg_temp.fails(format('select public.sale_margin(%L)', v1), 'sales.margins') then
    raise exception 'ÉCHEC: marge visible sans permission';
  end if;
  passed := passed || text 'Tests 11–12 : marge 2 870,95 (CA net − coût de revient), coûts du lot comptés une seule fois';

  -- ---------------------------------------------------------------
  -- 14. Séparation des données entre entreprises
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(x);
  perform pg_temp.expect((select count(*) from public.sales), 0, 'B ne voit pas les ventes de A');
  perform pg_temp.expect((select count(*) from public.customers), 0, 'B ne voit pas les clients de A');
  perform pg_temp.expect((select count(*) from public.sale_payments), 0, 'B ne voit pas les paiements de A');
  perform pg_temp.ko(pg_temp.push1(cb, 'sale.create', jsonb_build_object('id', gen_random_uuid(), 'customer_id', c1, 'depot_id', d1,
    'quantity_kg', '1', 'unit_price', '5')), 'introuvable', 'vente de B avec le client de A');
  perform pg_temp.ko(pg_temp.push1(ca, 'sale.payment', jsonb_build_object('id', gen_random_uuid(), 'sale_id', v1, 'amount', '1')),
    'Accès refusé', 'paiement de B dans l''entreprise A');
  if not pg_temp.fails(format('select public.sale_margin(%L)', v1), 'introuvable') then raise exception 'ÉCHEC: marge de A lue par B'; end if;
  passed := passed || text 'Test 14 : séparation des données entre entreprises (lecture et écriture)';

  -- Annulation traçable, tableau de bord, rapports.
  perform pg_temp.as_user(o);
  if not pg_temp.fails(format('select public.cancel_sale(%L, %L)', v1, 'Erreur'), 'paiements') then
    raise exception 'ÉCHEC: annulation d''une vente payée';
  end if;
  perform public.cancel_sale(sb, 'Client a renoncé');
  r := public.sales_dashboard(ca, null, null, '{}'::jsonb);
  perform pg_temp.expect(((r -> 'by_currency' -> 0) ->> 'sales_count')::numeric, 3, 'ventes validées au tableau de bord');
  perform pg_temp.expect(((r -> 'by_currency' -> 0) ->> 'collected')::numeric, 3760, 'encaissé = 3 500 + 260 (pas le crédit)');
  perform pg_temp.expect(((r -> 'by_currency' -> 0) ->> 'receivables')::numeric, 1445, 'créances = 1 400 + 45');
  r := public.sales_report(ca, null, null, 'month', '{}'::jsonb);
  if jsonb_array_length(r -> 'debtors') < 1 or jsonb_array_length(r -> 'top_customers') < 1 then raise exception 'ÉCHEC: rapports'; end if;
  r := public.sale_traceability(v1);
  if (r -> 'lots' -> 0 -> 'purchases' -> 0 ->> 'supplier') <> 'Fournisseur Beni' then raise exception 'ÉCHEC: traçabilité'; end if;
  passed := passed || text 'Tableau de bord (encaissements ≠ ventes à crédit), rapports, traçabilité vente → lot → achat → fournisseur';

  perform pg_temp.as_system();
  raise exception 'TESTS_OK (%) :: %', array_length(passed, 1), array_to_string(passed, ' | ');
end;
$test$;
