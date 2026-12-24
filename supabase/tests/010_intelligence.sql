-- =====================================================================
-- CACAO PROFIT — Tests du Prompt 11 : CACAO PROFIT INTELLIGENCE.
-- Rendement corrigé, données manquantes, zones, fournisseurs, capacité d'achat,
-- simulations privées hors connexion, précision, assistant, isolement et rapports.
-- Les formules de simulation (prix maximum, seuil, scénarios…) sont testées dans
-- packages/core/test/prompt11.test.ts. Tout est annulé à la fin (exception TESTS_OK).
-- =====================================================================
do $test$
declare
  o   uuid := 'ab000000-0000-4000-8000-000000000001'; -- propriétaire A
  a1  uuid := 'ab000000-0000-4000-8000-000000000002'; -- acheteur
  obs uuid := 'ab000000-0000-4000-8000-000000000003'; -- observateur
  x   uuid := 'bb000000-0000-4000-8000-000000000001'; -- propriétaire B
  ca uuid; cb uuid; r_obs uuid; r_ach uuid; d1 uuid; za uuid; zb uuid;
  s1  uuid := '01ab0000-0000-7000-8000-000000000001';
  s2  uuid := '01ab0000-0000-7000-8000-000000000002';
  p1  uuid := '01ab0000-0000-7000-8000-000000000011';
  p2  uuid := '01ab0000-0000-7000-8000-000000000012';
  p3  uuid := '01ab0000-0000-7000-8000-000000000013';
  p4  uuid := '01ab0000-0000-7000-8000-000000000014';
  l1  uuid := '01ab0000-0000-7000-8000-000000000021';
  l2  uuid := '01ab0000-0000-7000-8000-000000000022';
  l3  uuid := '01ab0000-0000-7000-8000-000000000023';
  c1  uuid := '01ab0000-0000-7000-8000-000000000031';
  v1  uuid := '01ab0000-0000-7000-8000-000000000041';
  sim1 uuid := '01ab0000-0000-7000-8000-000000000051';
  t text;
  k text;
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

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data,
                          raw_user_meta_data, created_at, updated_at, last_sign_in_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, '', '{}',
         jsonb_build_object('full_name', u.name), now(), now(), now()
  from (values (o, 'p11-o@cacao-profit.test', 'Propriétaire A'), (a1, 'p11-a1@cacao-profit.test', 'Kahindo Acheteur'),
               (obs, 'p11-obs@cacao-profit.test', 'Observateur A'), (x, 'p11-x@cacao-profit.test', 'Propriétaire B')) u(id, email, name);

  perform pg_temp.as_user(o);
  ca := public.create_company('Cacao P11 A', 'entreprise', 'USD');
  perform pg_temp.as_user(x);
  cb := public.create_company('Cacao P11 B', 'professionnel', 'USD');
  perform pg_temp.as_system();
  select id into r_obs from public.roles where company_id = ca and code = 'observateur';
  select id into r_ach from public.roles where company_id = ca and code = 'acheteur';
  perform public.svc_add_member(o, ca, obs, r_obs, 'Associé', null, null);
  perform public.svc_add_member(o, ca, a1, r_ach, 'Acheteur', null, null);

  perform pg_temp.as_user(o);
  insert into public.depots (company_id, name, created_by) values (ca, 'Dépôt Beni', o) returning id into d1;
  insert into public.zones (company_id, name, code, transport_cost_per_kg, transport_currency, created_by) values (ca, 'Oïcha', 'OIC', 0.05, 'USD', o) returning id into za;
  insert into public.zones (company_id, name, code, created_by) values (ca, 'Mangina', 'MAN', o) returning id into zb;
  perform pg_temp.ok(pg_temp.push1(ca, 'supplier.create', jsonb_build_object('id', s1, 'name', 'Kambale Producteur', 'zone_id', za)), 'fournisseur 1');
  perform pg_temp.ok(pg_temp.push1(ca, 'supplier.create', jsonb_build_object('id', s2, 'name', 'Coopérative Mangina', 'zone_id', zb)), 'fournisseur 2');

  -- Trois achats de 1 000 kg à 1,30 USD (12 %) chez le fournisseur 1 (Oïcha) ; un achat de 100 kg à 1,50 USD chez le fournisseur 2 (Mangina). Non payés.
  foreach t in array array[p1::text, p2::text, p3::text] loop
    perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', t, 'supplier_id', s1, 'zone_id', za, 'depot_id', d1, 'buyer_id', a1,
      'gross_kg', '1000', 'unit_price', '1.30', 'currency', 'USD', 'humidity_pct', '12')), 'achat ' || t);
  end loop;
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p4, 'supplier_id', s2, 'zone_id', zb, 'depot_id', d1,
    'gross_kg', '100', 'unit_price', '1.50', 'currency', 'USD', 'humidity_pct', '10')), 'achat 4');

  -- Trois lots (un par achat), terminés à 950 kg ; poids théorique fixé à 1 000 kg (jeu de test à résultat connu).
  foreach t in array array[l1::text, l2::text, l3::text] loop
    perform pg_temp.ok(pg_temp.push1(ca, 'lot.create', jsonb_build_object('id', t, 'depot_id', d1, 'zone_id', za, 'method', 'claies',
      'allocations', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'quantity_kg', '1000',
        'purchase_id', case t when l1::text then p1 when l2::text then p2 else p3 end)))), 'lot ' || t);
    perform pg_temp.ok(pg_temp.push1(ca, 'lot.operation', jsonb_build_object('id', gen_random_uuid(), 'lot_id', t, 'kind', 'mise_au_sechage')), 'mise au séchage');
    perform pg_temp.ok(pg_temp.push1(ca, 'lot.finish', jsonb_build_object('id', gen_random_uuid(), 'lot_id', t, 'final_kg', '950', 'final_moisture', '7.5')), 'fin du lot');
  end loop;
  perform pg_temp.as_system();
  update public.drying_lots set theoretical_final_kg = 1000 where id in (l1, l2, l3);

  -- Vente de 1 500 kg à 5 USD (non payée : créance de 7 500 USD).
  perform pg_temp.as_user(o);
  perform pg_temp.ok(pg_temp.push1(ca, 'customer.create', jsonb_build_object('id', c1, 'name', 'Exportateur Kivu')), 'client');
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.create', jsonb_build_object('id', v1, 'customer_id', c1, 'depot_id', d1, 'state', 'dry',
    'quantity_kg', '1500', 'unit_price', '5', 'currency', 'USD',
    'lots', jsonb_build_array(jsonb_build_object('lot_id', l1, 'quantity_kg', '950'), jsonb_build_object('lot_id', l2, 'quantity_kg', '550')))), 'vente');
  -- Trésorerie : caisse 10 000, banque 2 000, Mobile Money 500 USD.
  perform public.save_finance_account(ca, null, jsonb_build_object('name', 'Caisse principale', 'kind', 'caisse', 'currency', 'USD',
    'opening_balance', '10000', 'opening_date', (current_date - 30)::text));
  perform public.save_finance_account(ca, null, jsonb_build_object('name', 'Banque USD', 'kind', 'banque', 'currency', 'USD', 'bank_name', 'Equity',
    'holder_name', 'Cacao P11 A', 'account_ref', '****1234', 'opening_balance', '2000', 'opening_date', (current_date - 30)::text));
  perform public.save_finance_account(ca, null, jsonb_build_object('name', 'M-Pesa', 'kind', 'mobile_money', 'currency', 'USD', 'operator', 'M-Pesa',
    'opening_balance', '500', 'opening_date', (current_date - 30)::text));

  -- ---------------------------------------------------------------
  -- 1. Historique de rendement et estimation corrigée
  -- ---------------------------------------------------------------
  r := public.intelligence_yield(ca, '{}');
  perform pg_temp.expect((r ->> 'lots_count')::numeric, 3, 'lots terminés');
  perform pg_temp.expect((r ->> 'yield_pct')::numeric, 95.00, 'rendement pondéré');
  perform pg_temp.expect((r ->> 'real_vs_theoretical_pct')::numeric, 95.00, 'réel / théorique');
  perform pg_temp.expect((r -> 'correction' ->> 'factor')::numeric, 0.95, 'facteur de correction');
  perform pg_temp.expect_text(r -> 'correction' ->> 'confidence', 'low', 'confiance faible (3 lots)');
  passed := passed || text 'Test 1 : rendement réel 95 % du théorique sur 3 lots → facteur 0,95, confiance faible';

  -- 2. Données manquantes : moins de 3 lots → théorique uniquement ; repli zone → entreprise ; devise sans vente
  r := public.intelligence_context(ca, jsonb_build_object('zone_id', zb, 'currency', 'USD'));
  perform pg_temp.expect((r -> 'correction' ->> 'factor')::numeric, 0.95, 'repli sur l''historique de l''entreprise');
  perform pg_temp.expect_text(r -> 'correction' ->> 'scope', 'toute l’entreprise', 'portée du repli');
  perform pg_temp.expect((r -> 'zone' ->> 'avg_price_90d')::numeric, 1.50, 'prix moyen de la zone');
  if r -> 'zone' ->> 'transport_per_kg' is not null then raise exception 'ÉCHEC: transport non renseigné inventé'; end if;
  perform pg_temp.expect((r ->> 'avg_sale_price_90d')::numeric, 5, 'prix de vente moyen');
  r := public.intelligence_context(ca, jsonb_build_object('currency', 'CDF'));
  if r ->> 'avg_sale_price_90d' is not null then raise exception 'ÉCHEC: prix de vente en FC inventé'; end if;
  perform pg_temp.as_user(x);
  perform pg_temp.expect((public.intelligence_yield(cb, '{}') -> 'correction' ->> 'lots')::numeric, 0, 'entreprise B sans lot');
  if public.intelligence_yield(cb, '{}') -> 'correction' ->> 'factor' is not null then raise exception 'ÉCHEC: correction sans historique'; end if;
  passed := passed || text 'Test 2 : données manquantes signalées (aucun lot → théorique seul ; pas de prix de vente FC ni de transport inventés)';

  -- 3. Comparaison des zones : marge par kg sec, pas le seul prix d'achat
  perform pg_temp.as_user(o);
  r := public.intelligence_zones(ca, current_date - 30, current_date, 'USD');
  select e into j from jsonb_array_elements(r -> 'zones') e where e ->> 'name' = 'Oïcha';
  perform pg_temp.expect((j ->> 'cost_per_dry_kg')::numeric, 1.3684, 'coût du kg sec Oïcha');
  perform pg_temp.expect((j ->> 'margin_per_dry_kg')::numeric, 3.6316, 'marge par kg sec');
  perform pg_temp.expect((j ->> 'transport_per_kg')::numeric, 0.05, 'transport de la zone');
  perform pg_temp.expect_text(j ->> 'data', 'confirmed', 'données confirmées');
  perform pg_temp.expect_text(r ->> 'best', 'Oïcha', 'meilleure zone');
  select e into j from jsonb_array_elements(r -> 'zones') e where e ->> 'name' = 'Mangina';
  if j ->> 'margin_per_dry_kg' is not null or j ->> 'data' <> 'incomplete' then raise exception 'ÉCHEC: zone sans lot → %', j; end if;
  passed := passed || text 'Test 3 : zones — Oïcha coût 1,3684 et marge 3,6316 USD/kg sec ; Mangina sans lot non classée';

  -- 4. Fournisseurs : pas de note sous 3 livraisons
  r := public.intelligence_suppliers(ca, null, null, 'USD');
  select e into j from jsonb_array_elements(r -> 'suppliers') e where e ->> 'id' = s1::text;
  if j ->> 'score' is null or (j -> 'stats' ->> 'deliveries')::int <> 3 then raise exception 'ÉCHEC: note du fournisseur 1 → %', j; end if;
  perform pg_temp.expect((j -> 'stats' ->> 'avg_humidity')::numeric, 12, 'humidité moyenne');
  select e into j from jsonb_array_elements(r -> 'suppliers') e where e ->> 'id' = s2::text;
  if j ->> 'score' is not null or j ->> 'note' is null then raise exception 'ÉCHEC: fournisseur avec 1 livraison noté → %', j; end if;
  passed := passed || text 'Test 4 : fournisseur 1 noté (3 livraisons), fournisseur 2 non noté (1 livraison : données insuffisantes)';

  -- 5. Trésorerie et capacité d'achat : créances jamais comptées
  r := public.intelligence_capacity(ca, 'USD', 10) -> 'by_currency' -> 0;
  perform pg_temp.expect((r ->> 'available')::numeric, 12500, 'disponible');
  perform pg_temp.expect((r ->> 'debts_due')::numeric, 4050, 'dettes fournisseurs');
  perform pg_temp.expect((r ->> 'mobilizable')::numeric, 8450, 'mobilisable');
  perform pg_temp.expect((r ->> 'max_for_purchase')::numeric, 7605, 'maximum pour un achat');
  perform pg_temp.expect((r ->> 'receivables_not_counted')::numeric, 7500, 'créances non comptées');
  perform pg_temp.expect_text(r ->> 'risk', 'low', 'risque de liquidité');
  perform pg_temp.as_user(a1);
  if not pg_temp.fails(format('select public.intelligence_capacity(%L)', ca), 'Permission') then raise exception 'ÉCHEC: acheteur voit la trésorerie'; end if;
  passed := passed || text 'Test 5 : capacité — disponible 12 500, engagé 4 050, maximum 7 605 USD ; créances 7 500 non comptées ; acheteur refusé';

  -- 6. Simulation enregistrée hors connexion : privée par défaut, puis partagée
  perform pg_temp.ok(pg_temp.push1(ca, 'simulation.save', jsonb_build_object('id', sim1, 'kind', 'purchase', 'zone_id', za, 'supplier_id', s1,
    'quantity_kg', '1000', 'moisture_pct', '12', 'target_moisture', '8', 'unit_price', '1.30', 'currency', 'USD', 'costs_total', '0', 'sale_price', '5',
    'yield_pct', '95.65', 'yield_source', 'theoretical', 'predicted_dry_kg', '956.522', 'predicted_cost_per_kg', '1.3591', 'predicted_profit', '3482.61',
    'risk_level', 'moderate', 'inputs', jsonb_build_object('transport', '0')), sim1), 'simulation enregistrée');
  perform pg_temp.expect_text((select number from public.simulations where id = sim1), 'SIM-' || extract(year from now())::int || '-00001', 'numéro');
  perform pg_temp.as_user(o);
  perform pg_temp.expect((select count(*) from public.simulations where id = sim1), 0, 'simulation privée invisible au propriétaire');
  perform pg_temp.as_user(a1);
  perform pg_temp.ok(pg_temp.push1(ca, 'simulation.decision', jsonb_build_object('simulation_id', sim1, 'decision', 'bought', 'purchase_id', p1, 'shared', true),
    gen_random_uuid()), 'décision');
  perform pg_temp.as_user(o);
  perform pg_temp.expect((select count(*) from public.simulations where id = sim1), 1, 'simulation partagée visible');
  if pg_temp.push1(ca, 'simulation.decision', jsonb_build_object('simulation_id', sim1, 'decision', 'refused'), gen_random_uuid()) like 'applied%' then
    raise exception 'ÉCHEC: un autre utilisateur modifie la simulation';
  end if;
  perform pg_temp.as_user(obs);
  if pg_temp.push1(ca, 'simulation.save', jsonb_build_object('id', gen_random_uuid(), 'kind', 'purchase'), gen_random_uuid()) like 'applied%' then
    raise exception 'ÉCHEC: observateur sans permission enregistre une simulation';
  end if;
  passed := passed || text 'Test 6 : simulation hors connexion SIM-…-00001 privée, partagée par son auteur, non modifiable par autrui ; observateur refusé';

  -- 7. Précision : prévision ↔ résultat réel (956,522 prévus, 950 réels → +0,69 %)
  perform pg_temp.as_user(a1);
  r := public.simulation_accuracy(ca) -> 'simulations' -> 0;
  perform pg_temp.expect((r ->> 'real_dry_kg')::numeric, 950, 'poids sec réel');
  perform pg_temp.expect((r ->> 'dry_gap_pct')::numeric, 0.69, 'écart prévision / réel');
  perform pg_temp.expect_text(r ->> 'status', 'compared', 'statut comparé');
  passed := passed || text 'Test 7 : précision — 956,522 kg prévus contre 950 kg réels, écart +0,69 %';

  -- 8. Assistant : faits / estimations / recommandations / données manquantes, selon les droits
  perform pg_temp.as_user(o);
  r := public.intelligence_assistant(ca, 'Quel est mon rendement de séchage ?', 'USD');
  perform pg_temp.expect_text(r ->> 'intent', 'yield', 'intention rendement');
  if jsonb_array_length(r -> 'facts') = 0 or jsonb_array_length(r -> 'estimates') = 0 then raise exception 'ÉCHEC: assistant rendement → %', r; end if;
  r := public.intelligence_assistant(ca, 'Combien puis-je acheter avec ma trésorerie ?', 'USD');
  if (r -> 'facts' ->> 0) not like '%12500.00%' or (r -> 'estimates' ->> 0) not like '%7605.00%' then raise exception 'ÉCHEC: assistant trésorerie → %', r; end if;
  r := public.intelligence_assistant(ca, 'Bonjour, quelle météo demain ?', 'USD');
  if r ->> 'intent' <> 'unknown' or jsonb_array_length(r -> 'facts') <> 0 or jsonb_array_length(r -> 'missing') = 0 then raise exception 'ÉCHEC: question hors sujet → %', r; end if;
  perform pg_temp.as_user(a1);
  r := public.intelligence_assistant(ca, 'Quelle est ma trésorerie ?', 'USD');
  if jsonb_array_length(r -> 'facts') <> 0 or jsonb_array_length(r -> 'missing') = 0 then raise exception 'ÉCHEC: acheteur obtient la trésorerie → %', r; end if;
  passed := passed || text 'Test 8 : assistant — faits et estimations exacts, question hors sujet sans chiffre inventé, trésorerie cachée à l''acheteur';

  -- 9. Sécurité : isolement entre entreprises et journal des analyses sensibles
  perform pg_temp.as_user(x);
  if not pg_temp.fails(format('select public.intelligence_assistant(%L, %L)', ca, 'Quel est le rendement ?'), 'Accès refusé') then raise exception 'ÉCHEC: B interroge A'; end if;
  if not pg_temp.fails(format('select public.intelligence_zones(%L)', ca), 'Accès refusé') then raise exception 'ÉCHEC: B voit les zones de A'; end if;
  perform pg_temp.expect((select count(*) from public.simulations where company_id = ca), 0, 'B ne voit pas les simulations de A');
  r := public.intelligence_assistant(cb, 'Quel est mon rendement ?', 'USD');
  if r::text like '%95%' then raise exception 'ÉCHEC: données de A dans la réponse de B → %', r; end if;
  if not pg_temp.fails(format('select app.intel_correction(%L, null, null, null)', ca), 'permission denied') then raise exception 'ÉCHEC: aide interne accessible'; end if;
  perform pg_temp.as_user(o);
  if (select count(*) from public.intelligence_queries where company_id = ca and kind = 'assistant') < 3 then raise exception 'ÉCHEC: journal de l''assistant'; end if;
  perform pg_temp.as_user(a1);
  perform pg_temp.expect((select count(*) from public.intelligence_queries where user_id = o), 0, 'journal des autres caché à l''acheteur');
  perform pg_temp.as_user(obs);
  if not pg_temp.fails(format('select public.intelligence_context(%L)', ca), 'Permission') then raise exception 'ÉCHEC: observateur sans droit'; end if;
  passed := passed || text 'Test 9 : isolement (B refusé sur A, aucune donnée de A chez B, aides internes fermées) ; journal des analyses ; observateur refusé';

  -- 10. Rapports intelligents (9)
  perform pg_temp.as_user(o);
  foreach k in array array['forecast_profitability', 'zones', 'suppliers', 'yield_history', 'price_analysis', 'capacity', 'opportunities', 'profit_forecasts',
                           'forecast_vs_real'] loop
    r := public.intelligence_report(ca, k, current_date - 30, current_date, 'USD');
    if jsonb_typeof(r -> 'headers') <> 'array' or jsonb_typeof(r -> 'rows') <> 'array' or r ->> 'title' is null then raise exception 'ÉCHEC: rapport % → %', k, r; end if;
  end loop;
  perform pg_temp.expect(jsonb_array_length(public.intelligence_report(ca, 'yield_history') -> 'rows'), 3, 'lignes de l''historique');
  perform pg_temp.expect(jsonb_array_length(public.intelligence_report(ca, 'forecast_vs_real') -> 'rows'), 1, 'simulation comparée');
  if not pg_temp.fails(format('select public.intelligence_report(%L, %L)', ca, 'inconnu'), 'Rapport inconnu') then raise exception 'ÉCHEC: rapport inconnu'; end if;
  perform pg_temp.as_user(a1);
  if not pg_temp.fails(format('select public.intelligence_report(%L, %L)', ca, 'capacity'), 'Permission') then raise exception 'ÉCHEC: rapport financier pour l''acheteur'; end if;
  passed := passed || text 'Test 10 : les 9 rapports intelligents (en-têtes + lignes), droits respectés';

  raise exception 'TESTS_OK (%) :: %', array_length(passed, 1), array_to_string(passed, ' | ');
end
$test$;
