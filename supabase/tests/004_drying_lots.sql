-- =====================================================================
-- CACAO PROFIT — Tests du Prompt 5 : lots de séchage, humidité,
-- rendement théorique et réel, pertes, coûts, traçabilité, sécurité.
-- Tests A à G du cahier des charges + permissions, dépôts et isolation.
-- Exécution : npm run test:db. Tout est annulé à la fin (exception TESTS_OK).
-- =====================================================================
do $test$
declare
  o   uuid := 'a5000000-0000-4000-8000-000000000001'; -- propriétaire A
  g   uuid := 'a5000000-0000-4000-8000-000000000002'; -- gestionnaire (séchage complet)
  m   uuid := 'a5000000-0000-4000-8000-000000000003'; -- magasinier (dépôt 1 uniquement)
  a1  uuid := 'a5000000-0000-4000-8000-000000000004'; -- acheteur
  x   uuid := 'b5000000-0000-4000-8000-000000000001'; -- propriétaire B (autre entreprise)
  ca uuid; cb uuid; r_gest uuid; r_mag uuid; r_ach uuid; d1 uuid; d2 uuid;
  sa uuid := '01950000-0000-7000-8000-000000000001';
  sb uuid := '01950000-0000-7000-8000-000000000002';
  sc uuid := '01950000-0000-7000-8000-000000000003';
  p1 uuid := '01950000-0000-7000-8000-000000000011';
  p2 uuid := '01950000-0000-7000-8000-000000000012';
  p3 uuid := '01950000-0000-7000-8000-000000000013';
  p4 uuid := '01950000-0000-7000-8000-000000000014';
  l1 uuid := '01950000-0000-7000-8000-000000000021';
  la uuid := '01950000-0000-7000-8000-000000000022';
  lb uuid := '01950000-0000-7000-8000-000000000023';
  lz uuid := '01950000-0000-7000-8000-000000000024';
  al uuid;
  mv record;
  n int;
  r jsonb;
  t text;
  v numeric;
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

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data,
                          raw_user_meta_data, created_at, updated_at, last_sign_in_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, '', '{}',
         jsonb_build_object('full_name', u.name), now(), now(), now()
  from (values (o, 'p5-o@cacao-profit.test', 'Propriétaire A'), (g, 'p5-g@cacao-profit.test', 'Gestionnaire A'),
               (m, 'p5-m@cacao-profit.test', 'Magasinier A'), (a1, 'p5-a1@cacao-profit.test', 'Acheteur A'),
               (x, 'p5-x@cacao-profit.test', 'Propriétaire B')) u(id, email, name);

  perform pg_temp.as_user(o);
  ca := public.create_company('Cacao P5 A', 'entreprise', 'USD');
  perform pg_temp.as_user(x);
  cb := public.create_company('Cacao P5 B', 'professionnel', 'USD');
  perform pg_temp.as_system();
  select id into r_gest from public.roles where company_id = ca and code = 'gestionnaire';
  select id into r_mag from public.roles where company_id = ca and code = 'magasinier';
  select id into r_ach from public.roles where company_id = ca and code = 'acheteur';
  perform public.svc_add_member(o, ca, g, r_gest, 'Superviseur', null, null);
  perform public.svc_add_member(o, ca, m, r_mag, 'Magasinier', null, null);
  perform public.svc_add_member(o, ca, a1, r_ach, 'Acheteur', null, null);
  perform pg_temp.as_user(o);
  insert into public.depots (company_id, name, created_by) values (ca, 'Dépôt Beni', o) returning id into d1;
  insert into public.depots (company_id, name, created_by) values (ca, 'Dépôt Butembo', o) returning id into d2;
  perform public.assign_depot(ca, m, d1, true, null);

  -- Achats de l'acheteur (fournisseurs A, B, C) : 300 kg à 12 %, 450 kg à 10 %, 250 kg à 14 %, 500 kg à 9 %.
  perform pg_temp.as_user(a1);
  perform pg_temp.ok(pg_temp.push1(ca, 'supplier.create', jsonb_build_object('id', sa, 'name', 'Fournisseur A')), 'fournisseur A');
  perform pg_temp.ok(pg_temp.push1(ca, 'supplier.create', jsonb_build_object('id', sb, 'name', 'Fournisseur B')), 'fournisseur B');
  perform pg_temp.ok(pg_temp.push1(ca, 'supplier.create', jsonb_build_object('id', sc, 'name', 'Fournisseur C')), 'fournisseur C');
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p1, 'supplier_id', sa, 'gross_kg', '300',
    'tare_kg', '0', 'unit_price', '1.5', 'currency', 'USD', 'humidity_pct', '12')), 'achat 1');
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p2, 'supplier_id', sb, 'gross_kg', '455',
    'tare_kg', '5', 'unit_price', '1.5', 'currency', 'USD', 'humidity_pct', '10')), 'achat 2');
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p3, 'supplier_id', sc, 'gross_kg', '250',
    'tare_kg', '0', 'unit_price', '1.5', 'currency', 'USD', 'humidity_pct', '14')), 'achat 3');
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p4, 'supplier_id', sa, 'gross_kg', '500',
    'tare_kg', '0', 'unit_price', '1.5', 'currency', 'USD', 'humidity_pct', '9')), 'achat 4');

  -- ---------------------------------------------------------------
  -- 1. Test C : regroupement de trois achats dans un lot (hors connexion)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(g);
  t := pg_temp.push1(ca, 'lot.create', jsonb_build_object('id', l1, 'depot_id', d1, 'method', 'claies', 'target_moisture', '8',
         'allocations', jsonb_build_array(
           jsonb_build_object('id', gen_random_uuid(), 'purchase_id', p1, 'quantity_kg', '300'),
           jsonb_build_object('id', gen_random_uuid(), 'purchase_id', p2, 'quantity_kg', '450'),
           jsonb_build_object('id', gen_random_uuid(), 'purchase_id', p3, 'quantity_kg', '250'))));
  perform pg_temp.ok(t, 'création du lot L1');
  t := pg_temp.push1(ca, 'lot.create', jsonb_build_object('id', l1, 'depot_id', d1));
  if t not like 'duplicate%' then raise exception 'ÉCHEC: double envoi du lot → %', t; end if;
  perform pg_temp.as_system();
  if (select initial_kg from public.drying_lots where id = l1) <> 1000
     or (select number from public.drying_lots where id = l1) <> 'LOT-' || extract(year from now()) || '-00001'
     or (select status from public.drying_lots where id = l1) <> 'preparation' then
    raise exception 'ÉCHEC: lot L1 (quantité, numéro ou statut)';
  end if;
  passed := passed || text 'Test C : 300 + 450 + 250 = 1 000 kg dans le lot LOT-…-00001, double envoi ignoré';

  -- ---------------------------------------------------------------
  -- 2. Test D : division d'un achat de 500 kg (300 + 200), jamais plus
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(g);
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.create', jsonb_build_object('id', la, 'depot_id', d1,
    'allocations', jsonb_build_array(jsonb_build_object('purchase_id', p4, 'quantity_kg', '300')))), 'lot A');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.create', jsonb_build_object('id', lb, 'depot_id', d2)), 'lot B');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.allocate', jsonb_build_object('id', gen_random_uuid(), 'lot_id', lb,
    'purchase_id', p4, 'quantity_kg', '200')), 'affectation 200 kg au lot B');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.create', jsonb_build_object('id', lz, 'depot_id', d1)), 'lot Z');
  perform pg_temp.ko(pg_temp.push1(ca, 'lot.allocate', jsonb_build_object('id', gen_random_uuid(), 'lot_id', lz,
    'purchase_id', p4, 'quantity_kg', '0.001')), 'disponible', 'dépassement de la quantité de l''achat');
  perform pg_temp.ko(pg_temp.push1(ca, 'lot.allocate', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1,
    'purchase_id', p1, 'quantity_kg', '1')), 'déjà dans ce lot', 'même achat deux fois dans un lot');
  perform pg_temp.as_system();
  select coalesce(sum(quantity_kg), 0), count(*) into v, n from public.lot_purchases where purchase_id = p4 and status = 'active';
  if v <> 500 or n <> 2 or (select initial_kg from public.drying_lots where id = la) <> 300
     or (select initial_kg from public.drying_lots where id = lb) <> 200 then
    raise exception 'ÉCHEC: division de l''achat (% kg, % lignes)', v, n;
  end if;
  passed := passed || text 'Test D : 500 kg = 300 (lot A) + 200 (lot B), aucun reste ni doublon, dépassement refusé';

  -- ---------------------------------------------------------------
  -- 3. Test B : humidité pondérée, mesure collective, estimation
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(g);
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.measure', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'kind', 'individual',
    'purchase_id', p1, 'weight_kg', '300', 'moisture_pct', '12', 'measured_at', now())), 'mesure A');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.measure', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'kind', 'individual',
    'purchase_id', p2, 'weight_kg', '450', 'moisture_pct', '10', 'measured_at', now())), 'mesure B');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.measure', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'kind', 'individual',
    'purchase_id', p3, 'weight_kg', '250', 'moisture_pct', '14', 'measured_at', now())), 'mesure C');
  -- Une mesure d'un autre jour n'est pas mélangée automatiquement.
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.measure', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'kind', 'individual',
    'weight_kg', '1000', 'moisture_pct', '30', 'measured_at', now() - interval '3 days')), 'mesure ancienne');
  perform pg_temp.ko(pg_temp.push1(ca, 'lot.measure', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'kind', 'individual',
    'purchase_id', p4, 'weight_kg', '10', 'moisture_pct', '9')), 'ne fait pas partie', 'mesure sur un achat hors du lot');
  perform pg_temp.ko(pg_temp.push1(ca, 'lot.measure', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'kind', 'collective',
    'moisture_pct', '100')), 'Humidité mesurée invalide', 'humidité de 100 %');
  perform pg_temp.as_system();
  select * into mv from app.lot_initial_moisture(l1);
  if mv.value <> 11.60 or mv.source <> 'weighted' then raise exception 'ÉCHEC: moyenne pondérée → % (%)', mv.value, mv.source; end if;
  select * into mv from app.lot_initial_moisture(la);
  if mv.value <> 9.00 or mv.source <> 'estimate' then raise exception 'ÉCHEC: estimation → % (%)', mv.value, mv.source; end if;
  perform pg_temp.as_user(g);
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.measure', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'kind', 'collective',
    'weight_kg', '1000', 'moisture_pct', '12', 'measured_at', now())), 'mesure collective');
  perform pg_temp.as_system();
  select * into mv from app.lot_initial_moisture(l1);
  if mv.value <> 12.00 or mv.source <> 'collective' then raise exception 'ÉCHEC: mesure collective → % (%)', mv.value, mv.source; end if;
  passed := passed || text 'Test B : moyenne pondérée 11,6 % (mesure d''un autre jour écartée), mesure collective prioritaire, estimation depuis les achats';

  -- ---------------------------------------------------------------
  -- 4. Journal, séchage, tests A et E (rendement théorique et réel)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(g);
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.operation', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1,
    'kind', 'mise_au_sechage', 'weight_kg', '1000', 'notes', 'Claies n° 3, temps ensoleillé')), 'mise au séchage');
  perform pg_temp.as_system();
  if (select status from public.drying_lots where id = l1) <> 'drying' then raise exception 'ÉCHEC: statut après mise au séchage'; end if;
  perform pg_temp.as_user(g);
  perform pg_temp.ko(pg_temp.push1(ca, 'lot.allocate', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1,
    'purchase_id', p4, 'quantity_kg', '1')), 'déjà au séchage', 'ajout d''achat pendant le séchage');
  select id into al from public.lot_purchases where lot_id = l1 and purchase_id = p1;
  if not pg_temp.fails(format('select public.cancel_lot_allocation(%L, %L)', al, 'Erreur'), 'mélangé') then
    raise exception 'ÉCHEC: retrait d''un achat mélangé';
  end if;
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.operation', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1,
    'kind', 'brassage')), 'brassage');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.operation', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1,
    'kind', 'pesee', 'weight_kg', '975', 'moisture_pct', '10')), 'pesée intermédiaire');
  perform pg_temp.ko(pg_temp.push1(ca, 'lot.status', jsonb_build_object('lot_id', l1, 'status', 'dried')), 'impossible',
    '« séché » sans poids final');
  perform pg_temp.ko(pg_temp.push1(ca, 'lot.finish', jsonb_build_object('lot_id', l1, 'final_kg', '1001')), 'dépasse',
    'poids final supérieur au poids initial');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.finish', jsonb_build_object('lot_id', l1, 'final_kg', '940', 'final_moisture', '7.8',
    'destination_depot_id', d1, 'notes', 'Pesée de fin')), 'poids final');
  perform pg_temp.as_system();
  select * into mv from public.drying_lots where id = l1;
  if mv.status <> 'dried' or mv.final_kg <> 940 or mv.initial_moisture <> 12 or mv.initial_moisture_source <> 'collective'
     or mv.theoretical_final_kg <> 956.522 or mv.finished_by <> g then
    raise exception 'ÉCHEC: fin de séchage → %', row_to_json(mv);
  end if;
  -- Test A : 1 000 × (100 − 12) / (100 − 8) = 956,522 kg ; perte 43,478 kg ; 4,35 %.
  if round(1000 - mv.theoretical_final_kg, 3) <> 43.478 or round((1000 - mv.theoretical_final_kg) / 10, 2) <> 4.35 then
    raise exception 'ÉCHEC: test A';
  end if;
  -- Test E : 1 000 → 940 kg : perte 60 kg, 6 %, rendement 94 %.
  if mv.initial_kg - mv.final_kg <> 60 or round((mv.initial_kg - mv.final_kg) / mv.initial_kg * 100, 2) <> 6.00
     or round(mv.final_kg / mv.initial_kg * 100, 2) <> 94.00 then
    raise exception 'ÉCHEC: test E';
  end if;
  passed := passed || text 'Tests A et E : théorique 956,522 kg (perte 43,478 kg, 4,35 %), réel 940 kg (perte 60 kg, 6 %, rendement 94 %), humidité et provenance figées';

  -- ---------------------------------------------------------------
  -- 5. Test F : traçabilité des achats et fournisseurs d'origine
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(m);
  select count(*), string_agg(supplier_name || '=' || quantity_kg, ',' order by supplier_name) into n, t
  from public.lot_traceability(l1);
  if n <> 3 or t <> 'Fournisseur A=300.000,Fournisseur B=450.000,Fournisseur C=250.000' then
    raise exception 'ÉCHEC: traçabilité → % %', n, t;
  end if;
  if exists (select 1 from public.lot_traceability(l1) where unit_price is not null) then
    raise exception 'ÉCHEC: prix visible sans permission de coûts';
  end if;
  perform pg_temp.as_system();
  passed := passed || text 'Test F : chaque achat et fournisseur d''origine retrouvé avec sa quantité (prix masqué sans « drying.costs »)';

  -- ---------------------------------------------------------------
  -- 6. Test G : coûts sans double comptabilisation
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(g);
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.cost', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'category', 'transport',
    'amount', '50', 'currency', 'USD')), 'coût de transport');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.cost', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'category', 'sechage',
    'amount', '30', 'currency', 'USD')), 'coût de séchage');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.cost', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'category', 'main_oeuvre',
    'amount', '28000', 'currency', 'CDF')), 'main-d''œuvre en FC');
  perform pg_temp.ko(pg_temp.push1(ca, 'lot.cost', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'category', 'transport',
    'amount', '0', 'currency', 'USD')), 'Montant', 'coût nul');
  select string_agg(currency || ':' || purchase_cost || '+' || other_costs || '=' || total || '/' || coalesce(per_dry_kg, '-'), ' ' order by currency)
    into t from public.lot_cost_summary(l1);
  if t <> 'CDF:0.00+28000.00=28000.00/29.7872 USD:1500.00+80.00=1580.00/1.6809' then
    raise exception 'ÉCHEC: coûts du lot → %', t;
  end if;
  -- L'achat de 500 kg réparti 300 / 200 est compté une seule fois (450 + 300 = 750 USD = son montant).
  select (select purchase_cost::numeric from public.lot_cost_summary(la)) + (select purchase_cost::numeric from public.lot_cost_summary(lb))
    into v;
  if v <> (select total_amount from public.purchases where id = p4) then raise exception 'ÉCHEC: double comptabilisation (%)', v; end if;
  if (select per_dry_kg from public.lot_cost_summary(la)) is not null then raise exception 'ÉCHEC: coût/kg sec inventé'; end if;
  perform pg_temp.as_user(m);
  perform pg_temp.ko(pg_temp.push1(ca, 'lot.cost', jsonb_build_object('id', gen_random_uuid(), 'lot_id', la, 'category', 'transport',
    'amount', '10', 'currency', 'USD')), 'drying.costs', 'coût sans permission');
  if not pg_temp.fails(format('select * from public.lot_cost_summary(%L)', l1), 'drying.costs') then
    raise exception 'ÉCHEC: coûts visibles sans permission';
  end if;
  if (select count(*) from public.lot_costs) <> 0 then raise exception 'ÉCHEC: lignes de coût visibles par le magasinier'; end if;
  perform pg_temp.as_system();
  passed := passed || text 'Test G : 1 500 + 80 = 1 580 USD → 1,6809 USD/kg sec, FC séparés, achat réparti compté une fois, pas de coût/kg sans poids sec';

  -- ---------------------------------------------------------------
  -- 7. Pertes : estimées / réelles, motif, justification
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(m);
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.loss', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'kind', 'actual',
    'cause', 'impuretes', 'quantity_kg', '25', 'reason', 'Tri des impuretés', 'justification', 'Pesée des déchets')), 'perte réelle');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.loss', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'kind', 'estimated',
    'cause', 'manipulation', 'quantity_kg', '5', 'reason', 'Estimation habituelle')), 'perte estimée');
  perform pg_temp.ko(pg_temp.push1(ca, 'lot.loss', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'kind', 'actual',
    'cause', 'autre', 'quantity_kg', '5', 'reason', 'x')), 'reason', 'perte sans motif');
  perform pg_temp.as_system();
  if (select count(*) from public.lot_losses where lot_id = l1 and kind = 'actual') <> 1
     or (select created_by from public.lot_losses where lot_id = l1 and kind = 'actual') <> m then
    raise exception 'ÉCHEC: pertes';
  end if;
  passed := passed || text 'Pertes réelles et estimées distinguées, motif obligatoire, auteur enregistré';

  -- ---------------------------------------------------------------
  -- 8. Dépôts et isolation entre entreprises
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(m);
  if (select count(*) from public.drying_lots where id in (l1, la)) <> 2 or exists (select 1 from public.drying_lots where id = lb) then
    raise exception 'ÉCHEC: visibilité des lots par dépôt';
  end if;
  perform pg_temp.ko(pg_temp.push1(ca, 'lot.measure', jsonb_build_object('id', gen_random_uuid(), 'lot_id', lb, 'kind', 'collective',
    'moisture_pct', '10')), 'Dépôt non autorisé', 'mesure sur un lot d''un autre dépôt');
  perform pg_temp.ko(pg_temp.push1(ca, 'lot.finish', jsonb_build_object('lot_id', la, 'final_kg', '280')), 'drying.close',
    'poids final sans permission');
  perform pg_temp.as_user(a1);
  if exists (select 1 from public.drying_lots) then raise exception 'ÉCHEC: acheteur voit les lots'; end if;
  perform pg_temp.ko(pg_temp.push1(ca, 'lot.create', jsonb_build_object('id', gen_random_uuid())), 'drying.manage', 'lot par un acheteur');
  perform pg_temp.as_user(x);
  if exists (select 1 from public.drying_lots) or exists (select 1 from public.lot_purchases) or exists (select 1 from public.moisture_measures) then
    raise exception 'ÉCHEC: isolation entre entreprises';
  end if;
  if not pg_temp.fails(format('select * from public.lot_traceability(%L)', l1), 'introuvable')
     or not pg_temp.fails(format('select public.drying_history(%L)', ca), 'permission') then
    raise exception 'ÉCHEC: fonctions accessibles à une autre entreprise';
  end if;
  perform pg_temp.as_system();
  passed := passed || text 'Magasinier limité à ses dépôts et sans clôture ; acheteur sans accès ; aucune donnée visible par une autre entreprise';

  -- ---------------------------------------------------------------
  -- 9. Achats protégés, achats disponibles
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  if not pg_temp.fails(format('select public.cancel_purchase(%L, %L)', p1, 'Erreur de saisie'), 'réparti dans des lots')
     or not pg_temp.fails(format('select public.correct_purchase(%L, 400, 0, 1.5, 9, null, false, null, null, %L)', p4, 'Repesée'),
                          'inférieur à la quantité') then
    raise exception 'ÉCHEC: protection des achats mis en lot';
  end if;
  perform pg_temp.as_user(g);
  select count(*) into n from public.allocatable_purchases(ca) where id in (p1, p2, p3, p4);
  if n <> 0 then raise exception 'ÉCHEC: achats entièrement répartis encore proposés (%)', n; end if;
  perform pg_temp.as_system();
  passed := passed || text 'Un achat mis en lot ne peut être ni annulé ni réduit sous la quantité répartie ; achats épuisés non proposés';

  -- ---------------------------------------------------------------
  -- 10. Statuts, clôture, annulation, réouverture, historique
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(g);
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.status', jsonb_build_object('lot_id', l1, 'status', 'available')), 'disponible à la vente');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.status', jsonb_build_object('lot_id', l1, 'status', 'closed')), 'clôture');
  perform pg_temp.ko(pg_temp.push1(ca, 'lot.measure', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'kind', 'collective',
    'moisture_pct', '7')), 'clôturé', 'mesure sur un lot clôturé');
  perform pg_temp.ko(pg_temp.push1(ca, 'lot.status', jsonb_build_object('lot_id', lb, 'status', 'cancelled')), 'Motif', 'annulation sans motif');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.status', jsonb_build_object('lot_id', lb, 'status', 'cancelled', 'reason', 'Lot fusionné')), 'annulation');
  perform pg_temp.as_system();
  if (select coalesce(sum(quantity_kg), 0) from public.lot_purchases where purchase_id = p4 and status = 'active') <> 300 then
    raise exception 'ÉCHEC: quantité non libérée par l''annulation';
  end if;
  perform pg_temp.as_user(g);
  -- Réouverture d'un lot séché : le poids final est effacé (gardé dans l'audit).
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.status', jsonb_build_object('lot_id', la, 'status', 'drying')), 'mise au séchage A');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.finish', jsonb_build_object('lot_id', la, 'final_kg', '280')), 'fin A');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.status', jsonb_build_object('lot_id', la, 'status', 'control', 'reason', 'Repesée')), 'réouverture');
  perform pg_temp.as_system();
  if (select final_kg from public.drying_lots where id = la) is not null
     or not exists (select 1 from public.audit_logs where record_id = la::text and reason = 'Repesée') then
    raise exception 'ÉCHEC: réouverture';
  end if;
  perform pg_temp.as_user(g);
  select id into al from public.moisture_measures where lot_id = la limit 1;
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.measure', jsonb_build_object('id', gen_random_uuid(), 'lot_id', la, 'kind', 'collective',
    'moisture_pct', '9.5')), 'mesure A');
  select id into al from public.moisture_measures where lot_id = la limit 1;
  perform public.cancel_drying_entry('measure', al, 'Appareil mal étalonné');
  r := public.drying_history(ca);
  if (r ->> 'lots')::int <> 1 or r ->> 'loss_pct' <> '6.00' or r ->> 'theoretical_loss_pct' <> '4.35'
     or not exists (select 1 from jsonb_array_elements(r -> 'groups') e where e ->> 'dim' = 'method' and e ->> 'key' = 'claies') then
    raise exception 'ÉCHEC: historique → %', r;
  end if;
  perform pg_temp.as_system();
  if (select status from public.moisture_measures where id = al) <> 'cancelled' then raise exception 'ÉCHEC: annulation de mesure'; end if;
  passed := passed || text 'Statuts contrôlés, clôture, annulation avec motif (achats libérés), réouverture auditée, historique 6 % réel / 4,35 % théorique';

  -- ---------------------------------------------------------------
  -- 11. Écritures directes et accès anonyme interdits
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  if not pg_temp.fails(format('insert into public.drying_lots (id, company_id, number) values (gen_random_uuid(), %L, %L)', ca, 'X'),
                       'permission denied')
     or not pg_temp.fails(format('update public.drying_lots set final_kg = 1 where id = %L', l1), 'permission denied') then
    raise exception 'ÉCHEC: écriture directe';
  end if;
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  if not pg_temp.fails('select * from public.drying_lots', 'permission denied')
     or not pg_temp.fails(format('select public.drying_history(%L)', ca), 'permission denied') then
    raise exception 'ÉCHEC: accès anonyme';
  end if;
  perform pg_temp.as_system();
  passed := passed || text 'Écritures directes et accès anonyme refusés';

  raise exception 'TESTS_OK (%) :: %', array_length(passed, 1), array_to_string(passed, ' | ');
end
$test$;
