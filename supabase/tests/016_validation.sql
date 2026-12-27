-- =====================================================================
-- CACAO PROFIT — Validation du Prompt 17 : une campagne complète avec les chiffres exacts du cahier des charges,
-- puis contrôle qu'aucun kilogramme et aucun franc n'est créé, perdu ou compté deux fois.
-- =====================================================================
do $test$
declare
  o uuid := 'c1000000-0000-4000-8000-000000000001'; x uuid := 'c1000000-0000-4000-8000-000000000002';
  sa uuid := '01c10000-0000-7000-8000-000000000001'; av uuid := '01c10000-0000-7000-8000-000000000002'; pa uuid := '01c10000-0000-7000-8000-000000000003';
  l1 uuid := '01c10000-0000-7000-8000-000000000004'; tf uuid := '01c10000-0000-7000-8000-000000000005'; v1 uuid := '01c10000-0000-7000-8000-000000000006';
  cl uuid := '01c10000-0000-7000-8000-000000000007'; ca uuid; da uuid; db uuid; dc uuid; za uuid; fc uuid; usd uuid; t text; r jsonb; n numeric;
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

  create function pg_temp.bal(p_account uuid) returns numeric language sql security definer as $f$ select app.account_balance(p_account) $f$;
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, last_sign_in_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, '', '{}', jsonb_build_object('full_name', u.name), now(), now(), now()
  from (values (o, 'p17-o@cacao-profit.test', 'Propriétaire'), (x, 'p17-x@cacao-profit.test', 'Autre entreprise')) u(id, email, name);
  perform pg_temp.as_user(o);
  ca := public.create_company('Cacao P17', 'entreprise', 'USD');
  insert into public.zones (company_id, name, code, created_by) values (ca, 'Oïcha', 'OIC', o) returning id into za;
  insert into public.depots (company_id, name, zone_id, created_by) values (ca, 'Dépôt A', za, o) returning id into da;
  insert into public.depots (company_id, name, zone_id, created_by) values (ca, 'Dépôt B', za, o) returning id into db;
  insert into public.depots (company_id, name, zone_id, created_by) values (ca, 'Dépôt C', za, o) returning id into dc;
  fc := (public.save_finance_account(ca, null, jsonb_build_object('name', 'Caisse FC', 'kind', 'caisse', 'currency', 'CDF', 'opening_balance', '5000000', 'opening_date', current_date::text)))::text::uuid;
  usd := (public.save_finance_account(ca, null, jsonb_build_object('name', 'Caisse USD', 'kind', 'caisse', 'currency', 'USD', 'opening_balance', '1000', 'opening_date', current_date::text)))::text::uuid;

  -- 1. Achat de Producteur A à Oïcha : 1 000 kg × 2 500 FC, avance 500 000 FC, reste 2 000 000 FC (P17 §3)
  perform pg_temp.ok(pg_temp.push1(ca, 'supplier.create', jsonb_build_object('id', sa, 'name', 'Producteur A', 'zone_id', za)), 'fournisseur');
  perform pg_temp.ok(pg_temp.push1(ca, 'advance.create', jsonb_build_object('id', av, 'supplier_id', sa, 'amount', '500000', 'currency', 'CDF', 'method', 'especes',
    'reason', 'Avance avant récolte', 'account_id', fc)), 'avance');
  perform pg_temp.expect(pg_temp.bal(fc), 4500000, 'la caisse baisse au versement de l''avance');
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', pa, 'supplier_id', sa, 'zone_id', za, 'depot_id', da, 'gross_kg', '1000', 'tare_kg', '0',
    'unit_price', '2500', 'currency', 'CDF', 'humidity_pct', '12', 'advances', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'advance_id', av, 'amount', '500000')))), 'achat');
  perform pg_temp.as_system();
  perform pg_temp.expect_text((select total_amount || '/' || advance_applied || '/' || balance from public.purchases where id = pa), '2500000.00/500000.00/2000000.00', 'total / avance / reste dû');
  perform pg_temp.expect((select remaining_amount from public.supplier_advances where id = av), 0, 'avance soldée');
  perform pg_temp.expect(pg_temp.bal(fc), 4500000, 'la régularisation ne sort pas l''argent une deuxième fois');
  perform pg_temp.expect((select count(*) from public.finance_entries where company_id = ca and amount in (500000, 2500000) and kind::text = 'expense'), 0, 'ni l''avance ni l''achat ne sont une dépense de fonctionnement');
  perform pg_temp.expect(pg_temp.lvl(da, 'wet'), 1000, 'stock humide');
  perform pg_temp.as_user(o);
  perform pg_temp.ok(pg_temp.push1(ca, 'payment.create', jsonb_build_object('id', gen_random_uuid(), 'purchase_id', pa, 'amount', '1200000', 'method', 'especes', 'account_id', fc)), 'paiement 1');
  perform pg_temp.ok(pg_temp.push1(ca, 'payment.create', jsonb_build_object('id', gen_random_uuid(), 'purchase_id', pa, 'amount', '300000', 'method', 'especes', 'account_id', fc)), 'paiement 2');
  perform pg_temp.expect((select balance from public.purchases where id = pa), 500000, 'dette restante');
  perform pg_temp.expect(pg_temp.bal(fc), 3000000, 'caisse après deux paiements');
  passed := passed || text 'P17 §3 : 1 000 kg × 2 500 FC = 2 500 000, avance 500 000, reste 2 000 000 puis 500 000 après deux paiements ; l''avance ne sort qu''une fois de la caisse';

  -- 2. Séchage de 12 % à 8 % (P17 §4) et coût du kilo sec
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.create', jsonb_build_object('id', l1, 'depot_id', da, 'target_moisture', '8',
    'allocations', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'purchase_id', pa, 'quantity_kg', '1000')))), 'lot');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.measure', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'kind', 'collective', 'weight_kg', '1000', 'moisture_pct', '12', 'measured_at', now())), 'mesure');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.operation', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'kind', 'mise_au_sechage', 'weight_kg', '1000')), 'mise au séchage');
  perform pg_temp.expect(pg_temp.lvl(da, 'wet') , 0, 'plus de stock humide');
  perform pg_temp.expect(pg_temp.lvl(da, 'drying'), 1000, 'en séchage');
  perform pg_temp.ko(pg_temp.push1(ca, 'lot.finish', jsonb_build_object('lot_id', l1, 'final_kg', '1000.001')), 'dépasse', 'plus lourd après séchage');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.finish', jsonb_build_object('lot_id', l1, 'final_kg', '1000', 'final_moisture', '8', 'destination_depot_id', da)), 'fin du séchage');
  perform pg_temp.expect((select theoretical_final_kg from public.drying_lots where id = l1), 956.522, 'poids sec théorique');
  perform pg_temp.expect(pg_temp.lvl(da, 'dry'), 1000, 'stock sec mesuré, jamais remplacé par la théorie');
  passed := passed || text 'P17 §4 : théorique 956,522 kg de 12 à 8 %, distinct du poids réellement pesé ; poids final supérieur au départ refusé';

  -- 3. Transfert de 100 kg du dépôt A vers le dépôt B (P17 §6)
  perform pg_temp.ok(pg_temp.push1(ca, 'transfer.create', jsonb_build_object('id', tf, 'from_depot_id', da, 'to_depot_id', db, 'state', 'dry', 'quantity_kg', '100')), 'transfert');
  perform pg_temp.expect(pg_temp.lvl(da, 'dry'), 1000, 'rien ne bouge avant le départ');
  perform pg_temp.ok(pg_temp.push1(ca, 'transfer.status', jsonb_build_object('transfer_id', tf, 'status', 'validated')), 'validation');
  perform pg_temp.ok(pg_temp.push1(ca, 'transfer.status', jsonb_build_object('transfer_id', tf, 'status', 'preparing')), 'préparation');
  perform pg_temp.ok(pg_temp.push1(ca, 'transfer.depart', jsonb_build_object('transfer_id', tf, 'shipped_kg', '100')), 'départ');
  perform pg_temp.expect_text(pg_temp.lvl(da, 'dry')::text || '/' || pg_temp.lvl(da, 'transit')::text || '/' || pg_temp.lvl(db, 'dry')::text, '900.000/100.000/0', 'après expédition');
  perform pg_temp.ok(pg_temp.push1(ca, 'transfer.receive', jsonb_build_object('id', gen_random_uuid(), 'transfer_id', tf, 'received_kg', '100')), 'réception');
  perform pg_temp.expect(pg_temp.lvl(da, 'dry'), 900, 'dépôt A après réception');
  perform pg_temp.expect(pg_temp.lvl(da, 'transit'), 0, 'plus rien en transit');
  perform pg_temp.expect(pg_temp.lvl(db, 'dry'), 100, 'dépôt B après réception');
  passed := passed || text 'P17 §6 : dépôt A 900, transit 100, dépôt B 0 ; puis 900 / 0 / 100 après réception';

  -- 4. Vente de 1 000 kg à 5 USD impossible (900 kg), puis 900 kg ; crédit et encaissements (P17 §8)
  perform pg_temp.as_user(o);
  perform pg_temp.ok(pg_temp.push1(ca, 'customer.create', jsonb_build_object('id', cl, 'name', 'Client B', 'kind', 'commercant')), 'client');
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.create', jsonb_build_object('id', gen_random_uuid(), 'customer_id', cl, 'depot_id', da, 'state', 'dry', 'quantity_kg', '1000', 'unit_price', '5', 'currency', 'USD')), 'vente trop grande');
  perform pg_temp.expect((select count(*) from public.sales where company_id = ca and status = 'validated'), 0, 'vente au-delà du stock non validée');
  perform pg_temp.ok(pg_temp.push1(ca, 'transfer.create', jsonb_build_object('id', dc, 'from_depot_id', db, 'to_depot_id', da, 'state', 'dry', 'quantity_kg', '100')), 'retour');
  perform pg_temp.ok(pg_temp.push1(ca, 'transfer.status', jsonb_build_object('transfer_id', dc, 'status', 'validated')), 'retour validé');
  perform pg_temp.ok(pg_temp.push1(ca, 'transfer.status', jsonb_build_object('transfer_id', dc, 'status', 'preparing')), 'retour préparé');
  perform pg_temp.ok(pg_temp.push1(ca, 'transfer.depart', jsonb_build_object('transfer_id', dc, 'shipped_kg', '100')), 'retour parti');
  perform pg_temp.ok(pg_temp.push1(ca, 'transfer.receive', jsonb_build_object('id', gen_random_uuid(), 'transfer_id', dc, 'received_kg', '100')), 'retour reçu');
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.create', jsonb_build_object('id', v1, 'customer_id', cl, 'depot_id', da, 'state', 'dry', 'quantity_kg', '1000', 'unit_price', '5', 'currency', 'USD')), 'vente 1 000 kg');
  perform pg_temp.expect_text((select status || '/' || net_amount || '/' || balance from public.sales where id = v1), 'validated/5000.00/5000.00', 'vente à crédit');
  perform pg_temp.expect(pg_temp.bal(usd), 1000, 'une vente à crédit n''entre pas en caisse');
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.payment', jsonb_build_object('id', gen_random_uuid(), 'sale_id', v1, 'amount', '2000', 'currency', 'USD', 'method', 'especes', 'account_id', usd)), 'versement 1');
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.payment', jsonb_build_object('id', gen_random_uuid(), 'sale_id', v1, 'amount', '1500', 'currency', 'USD', 'method', 'especes', 'account_id', usd)), 'versement 2');
  perform pg_temp.expect((select balance from public.customer_receivables where sale_id = v1), 1500, 'créance 1 500 USD');
  perform pg_temp.expect(pg_temp.bal(usd), 4500, 'caisse : seulement l''argent reçu');
  passed := passed || text 'P17 §8 : 1 000 kg × 5 USD = 5 000 ; 2 000 + 1 500 encaissés ; créance 1 500 ; vente à crédit absente de la caisse';

  -- 5. Bilan : kilogrammes et argent
  perform pg_temp.as_system();
  perform pg_temp.expect((select coalesce(sum(quantity_kg), 0) from public.stock_movements where company_id = ca and depot_id in (da, db)), 0, '1 000 kg achetés, 1 000 kg vendus : rien ne reste, rien ne manque');
  perform pg_temp.expect((select count(*) from (select depot_id, state from public.stock_movements where company_id = ca group by 1, 2 having sum(quantity_kg) < 0) q), 0, 'aucun stock négatif');
  perform pg_temp.expect((select sum(total_amount - advance_applied - balance) from public.purchases where company_id = ca), (select sum(amount) from public.purchase_payments where company_id = ca and status = 'active'), 'paiements = total − avance − reste');
  perform pg_temp.as_user(x);
  perform public.create_company('Autre P17', 'individuel', 'CDF');
  perform pg_temp.expect((select count(*) from public.purchases) + (select count(*) from public.sales) + (select count(*) from public.finance_movements where company_id = ca), 0, 'l''autre entreprise ne voit rien');
  passed := passed || text 'P17 §6–9 : bilan exact des kilogrammes et de l''argent ; aucune donnée visible par une autre entreprise';

  -- 6. Versions de l'application : brouillon invisible, publication réservée à KING TECH SOLUTIONS
  if not pg_temp.fails(format('select public.admin_release_save(%L::jsonb)', '{"version":"9.9.9","notes":"Faux"}'), 'réservée') then raise exception 'ÉCHEC: un client publie une version'; end if;
  if not pg_temp.fails('insert into public.app_releases (version, notes) values (''9.9.9'', ''Faux'')', 'permission denied') then raise exception 'ÉCHEC: écriture directe'; end if;
  perform pg_temp.as_system();
  insert into public.platform_admins (user_id) values (o);
  perform pg_temp.as_user(o);
  if not pg_temp.fails(format('select public.admin_release_save(%L::jsonb)', '{"version":"9.9.9","notes":"Lien","download_url":"javascript:alert(1)"}'), 'check constraint') then raise exception 'ÉCHEC: lien dangereux accepté'; end if;
  perform public.admin_release_save('{"version":"9.9.8","notes":"Brouillon"}');
  perform public.admin_release_save('{"version":"9.9.9","notes":"Nouveautés","published":true}');
  perform pg_temp.as_user(x);
  perform pg_temp.expect((select count(*) from public.app_releases where version in ('9.9.8', '9.9.9')), 1, 'un client ne voit que la version publiée');
  passed := passed || text 'P17 §19 : versions publiées par KING TECH seulement, brouillons invisibles, lien non sécurisé refusé';

  raise exception 'TESTS_OK (%) :: %', array_length(passed, 1), array_to_string(passed, ' | ');
end;
$test$;
