-- =====================================================================
-- CACAO PROFIT — Tests du Prompt 10 : tableau de bord général, analyses,
-- indicateurs, comparaison de périodes, alertes, contrôles et rapports.
-- Exécution : npm run test:db. Tout est annulé à la fin (exception TESTS_OK).
-- =====================================================================
do $test$
declare
  o   uuid := 'aa000000-0000-4000-8000-000000000001'; -- propriétaire A
  f   uuid := 'aa000000-0000-4000-8000-000000000002'; -- responsable financier
  obs uuid := 'aa000000-0000-4000-8000-000000000003'; -- observateur
  a1  uuid := 'aa000000-0000-4000-8000-000000000004'; -- acheteur
  x   uuid := 'ba000000-0000-4000-8000-000000000001'; -- propriétaire B
  ca uuid; cb uuid; r_fin uuid; r_obs uuid; r_ach uuid; d1 uuid; d2 uuid; za uuid; zb uuid; sb1 uuid;
  s1  uuid := '01aa0000-0000-7000-8000-000000000001';
  s2  uuid := '01aa0000-0000-7000-8000-000000000002';
  p1  uuid := '01aa0000-0000-7000-8000-000000000011';
  p2  uuid := '01aa0000-0000-7000-8000-000000000012';
  p3  uuid := '01aa0000-0000-7000-8000-000000000013';
  p0  uuid := '01aa0000-0000-7000-8000-000000000014';
  p4  uuid := '01aa0000-0000-7000-8000-000000000015';
  l1  uuid := '01aa0000-0000-7000-8000-000000000021';
  l2  uuid := '01aa0000-0000-7000-8000-000000000022';
  c1  uuid := '01aa0000-0000-7000-8000-000000000031';
  v1  uuid := '01aa0000-0000-7000-8000-000000000041';
  t text;
  r jsonb;
  j jsonb;
  k text;
  t0 timestamptz;
  ms numeric;
  m_from date := date_trunc('month', current_date)::date;
  pm_from date := (date_trunc('month', current_date) - interval '1 month')::date;
  pm_to date := date_trunc('month', current_date)::date - 1;
  passed text[] := '{}';
begin
  -- Le test lit des calculs internes, fermés aux utilisateurs depuis le Prompt 14 : ouverture limitée à cette transaction annulée.
  execute (select string_agg(format('grant execute on function %s to authenticated', p.oid::regprocedure), '; ') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'app' and p.proname in ('pct_change'));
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
  create function pg_temp.kpi(p_company uuid, p_code text, p_from date, p_to date, p_currency text) returns numeric language sql as $f$
    select (e ->> 'value')::numeric from jsonb_array_elements(public.analytics_kpis(p_company, p_from, p_to, jsonb_build_object('currency', p_currency)) -> 'kpis') e
    where e ->> 'code' = p_code;
  $f$;
  create function pg_temp.cur(p_list jsonb, p_currency text, p_key text) returns text language sql as $f$
    select e ->> p_key from jsonb_array_elements(p_list) e where e ->> 'currency' = p_currency limit 1;
  $f$;

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data,
                          raw_user_meta_data, created_at, updated_at, last_sign_in_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, '', '{}',
         jsonb_build_object('full_name', u.name), now(), now(), now()
  from (values (o, 'p10-o@cacao-profit.test', 'Propriétaire A'), (f, 'p10-f@cacao-profit.test', 'Financier A'),
               (obs, 'p10-obs@cacao-profit.test', 'Observateur A'), (a1, 'p10-a1@cacao-profit.test', 'Kahindo Acheteur'),
               (x, 'p10-x@cacao-profit.test', 'Propriétaire B')) u(id, email, name);

  perform pg_temp.as_user(o);
  ca := public.create_company('Cacao P10 A', 'entreprise', 'USD');
  perform pg_temp.as_user(x);
  cb := public.create_company('Cacao P10 B', 'professionnel', 'USD');
  perform pg_temp.as_system();
  select id into r_fin from public.roles where company_id = ca and code = 'responsable_financier';
  select id into r_obs from public.roles where company_id = ca and code = 'observateur';
  select id into r_ach from public.roles where company_id = ca and code = 'acheteur';
  perform public.svc_add_member(o, ca, f, r_fin, 'Financier', null, null);
  perform public.svc_add_member(o, ca, obs, r_obs, 'Associé', null, null);
  perform public.svc_add_member(o, ca, a1, r_ach, 'Acheteur', null, null);

  perform pg_temp.as_user(o);
  insert into public.depots (company_id, name, created_by) values (ca, 'Dépôt Beni', o) returning id into d1;
  insert into public.depots (company_id, name, created_by) values (ca, 'Dépôt Butembo', o) returning id into d2;
  insert into public.zones (company_id, name, code, created_by) values (ca, 'Oïcha', 'OIC', o) returning id into za;
  insert into public.zones (company_id, name, code, created_by) values (ca, 'Mangina', 'MAN', o) returning id into zb;
  perform pg_temp.ok(pg_temp.push1(ca, 'supplier.create', jsonb_build_object('id', s1, 'name', 'Kambale Producteur', 'zone_id', za)), 'fournisseur 1');
  perform pg_temp.ok(pg_temp.push1(ca, 'supplier.create', jsonb_build_object('id', s2, 'name', 'Coopérative Mangina', 'zone_id', zb)), 'fournisseur 2');

  -- Ce mois : 1 000 kg à 1,30 USD (Oïcha, D1) ; 100 kg à 1,50 USD (Mangina, D1, acheteur a1) ; 200 kg à 3 000 FC (Oïcha, D2).
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p1, 'supplier_id', s1, 'zone_id', za, 'depot_id', d1,
    'gross_kg', '1000', 'unit_price', '1.30', 'currency', 'USD', 'humidity_pct', '12')), 'achat 1');
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p2, 'supplier_id', s2, 'zone_id', zb, 'depot_id', d1, 'buyer_id', a1,
    'gross_kg', '100', 'unit_price', '1.50', 'currency', 'USD', 'humidity_pct', '10')), 'achat 2 (acheteur a1)');
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p3, 'supplier_id', s1, 'zone_id', za, 'depot_id', d2,
    'gross_kg', '200', 'unit_price', '3000', 'currency', 'CDF')), 'achat 3 en FC');
  -- Mois précédent : 400 kg à 1,20 USD. Il y a plus d'un mois : un achat sans dépôt (donnée incomplète).
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p0, 'supplier_id', s1, 'zone_id', za, 'depot_id', d1,
    'gross_kg', '400', 'unit_price', '1.20', 'currency', 'USD', 'purchased_at', (m_from - 10)::timestamptz)), 'achat du mois précédent');
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p4, 'supplier_id', s2, 'zone_id', zb,
    'gross_kg', '50', 'unit_price', '1.40', 'currency', 'USD', 'purchased_at', (pm_from - 20)::timestamptz)), 'achat sans dépôt');

  -- Lots : L1 = achat 1 seul (1 000 → 600 kg, transport 100 USD) ; L2 mélangé = 100 kg de l'achat 2 + 100 kg de l'achat du mois précédent (200 → 150 kg).
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.create', jsonb_build_object('id', l1, 'depot_id', d1, 'zone_id', za, 'method', 'claies',
    'allocations', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'purchase_id', p1, 'quantity_kg', '1000')))), 'lot 1');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.create', jsonb_build_object('id', l2, 'depot_id', d1, 'zone_id', zb, 'method', 'soleil',
    'allocations', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'purchase_id', p2, 'quantity_kg', '100'),
                                     jsonb_build_object('id', gen_random_uuid(), 'purchase_id', p0, 'quantity_kg', '100')))), 'lot 2 mélangé');
  foreach t in array array[l1::text, l2::text] loop
    perform pg_temp.ok(pg_temp.push1(ca, 'lot.operation', jsonb_build_object('id', gen_random_uuid(), 'lot_id', t, 'kind', 'mise_au_sechage')), 'mise au séchage');
  end loop;
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.finish', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'final_kg', '600', 'final_moisture', '7.5')), 'fin L1');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.finish', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l2, 'final_kg', '150', 'final_moisture', '7.5')), 'fin L2');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.cost', jsonb_build_object('id', gen_random_uuid(), 'lot_id', l1, 'category', 'transport',
    'amount', '100', 'currency', 'USD')), 'transport L1');

  -- Vente de 500 kg du lot 1 à 5 USD (non payée).
  perform pg_temp.ok(pg_temp.push1(ca, 'customer.create', jsonb_build_object('id', c1, 'name', 'Exportateur Kivu')), 'client');
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.create', jsonb_build_object('id', v1, 'customer_id', c1, 'depot_id', d1, 'state', 'dry',
    'quantity_kg', '500', 'unit_price', '5', 'currency', 'USD', 'lots', jsonb_build_array(jsonb_build_object('lot_id', l1, 'quantity_kg', '500')))), 'vente 500 kg');
  perform pg_temp.as_system();
  perform pg_temp.expect_text((select status::text from public.sales where id = v1), 'validated', 'vente validée');

  -- ---------------------------------------------------------------
  -- 1. Total des achats (devises séparées)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  r := public.analytics_section(ca, 'purchases', m_from, current_date, '{}');
  perform pg_temp.expect((r ->> 'count')::numeric, 3, 'nombre d''achats du mois');
  perform pg_temp.expect((r ->> 'kg')::numeric, 1300, 'kg achetés du mois');
  perform pg_temp.expect(pg_temp.cur(r -> 'by_currency', 'USD', 'amount')::numeric, 1450, 'montant USD');
  perform pg_temp.expect(pg_temp.cur(r -> 'by_currency', 'CDF', 'amount')::numeric, 600000, 'montant FC séparé');
  passed := passed || text 'Test 1 : total des achats (3 achats, 1 300 kg ; 1 450 USD et 600 000 FC jamais additionnés)';

  -- 2. Prix moyen pondéré : 1 450 / 1 100 = 1,3182 (et non (1,30 + 1,50) / 2 = 1,40)
  perform pg_temp.expect(pg_temp.cur(r -> 'by_currency', 'USD', 'avg_price')::numeric, 1.3182, 'prix moyen pondéré');
  perform pg_temp.expect(pg_temp.cur(r -> 'by_currency', 'USD', 'min_price')::numeric, 1.30, 'prix min');
  perform pg_temp.expect(pg_temp.cur(r -> 'by_currency', 'USD', 'max_price')::numeric, 1.50, 'prix max');
  perform pg_temp.expect(pg_temp.kpi(ca, 'avg_purchase_price', m_from, current_date, 'USD'), 1.3182, 'KPI prix moyen d''achat');
  passed := passed || text 'Test 2 : prix moyen pondéré 1,3182 (montant ÷ kg), min 1,30 et max 1,50';

  -- 3. Rendement pondéré : (600 + 150) / (1 000 + 200) = 62,50 % (et non (60 + 75) / 2 = 67,5 %)
  r := public.analytics_section(ca, 'drying', m_from, current_date, '{}');
  perform pg_temp.expect((r ->> 'yield_pct')::numeric, 62.50, 'rendement pondéré');
  perform pg_temp.expect((r ->> 'real_loss_kg')::numeric, 450, 'perte réelle');
  perform pg_temp.expect((r ->> 'finished_count')::numeric, 2, 'lots terminés');
  perform pg_temp.expect_text(r ->> 'status', 'confirmed', 'statut du rendement');
  if (select count(*) from jsonb_array_elements(r -> 'compare' -> 'method')) <> 2 then raise exception 'ÉCHEC: comparaison par méthode'; end if;
  perform pg_temp.expect(pg_temp.kpi(ca, 'drying_loss_rate', m_from, current_date, 'USD'), 37.50, 'taux de pertes');
  passed := passed || text 'Test 3 : rendement pondéré 62,50 % (pas 67,5 %), perte réelle 450 kg, comparaison par méthode';

  -- 4. Coût de revient du kg sec : L1 (1 300 + 100) / 600 = 2,3333 ; global (1 400 + 150 + 120) / 750 = 2,2267
  r := public.analytics_section(ca, 'profit', m_from, current_date, '{}');
  select e into j from jsonb_array_elements(r -> 'by_lot') e where e ->> 'id' = l1::text;
  perform pg_temp.expect((j ->> 'cost_per_kg')::numeric, 2.3333, 'coût du kg sec L1');
  perform pg_temp.expect(pg_temp.kpi(ca, 'cost_per_dry_kg', m_from, current_date, 'USD'), 2.2267, 'coût du kg sec global');
  passed := passed || text 'Test 4 : coût du kg sec = coût total du lot ÷ poids sec (L1 2,3333 ; global 2,2267)';

  -- 5. Marges : L1 = 2 500 − 2,3333 × 500 = 1 333,35 (estimée tant que le lot n'est pas clôturé) ; lot mélangé sans attribution
  perform pg_temp.expect((j ->> 'margin')::numeric, 1333.35, 'marge L1');
  perform pg_temp.expect_text(j ->> 'kind', 'estimated', 'marge estimée (lot ouvert)');
  if j ->> 'forecast_margin' is null then raise exception 'ÉCHEC: marge prévisionnelle des 100 kg non vendus'; end if;
  select e into j from jsonb_array_elements(r -> 'by_purchase') e where e ->> 'id' = p2::text;
  if not (j ->> 'mixed')::boolean or j ->> 'cost_per_dry_kg' is not null or j ->> 'note' is null then
    raise exception 'ÉCHEC: achat d''un lot mélangé : aucune marge attribuée au fournisseur → %', j;
  end if;
  select e into j from jsonb_array_elements(r -> 'by_purchase') e where e ->> 'id' = p1::text;
  if (j ->> 'mixed')::boolean or (j ->> 'cost_per_dry_kg')::numeric <> 2.3333 then raise exception 'ÉCHEC: achat d''un lot à fournisseur unique → %', j; end if;
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.status', jsonb_build_object('lot_id', l1, 'status', 'available')), 'L1 disponible');
  perform pg_temp.ok(pg_temp.push1(ca, 'lot.status', jsonb_build_object('lot_id', l1, 'status', 'closed')), 'clôture L1');
  r := public.analytics_section(ca, 'profit', m_from, current_date, '{}');
  select e into j from jsonb_array_elements(r -> 'by_lot') e where e ->> 'id' = l1::text;
  perform pg_temp.expect_text(j ->> 'kind', 'real', 'marge réelle (lot clôturé)');
  passed := passed || text 'Test 5 : marge L1 1 333,35 USD estimée puis réelle à la clôture ; lot mélangé sans marge par fournisseur';

  -- 6. Résultat estimé (compte de résultat : CA ≠ bénéfice)
  perform pg_temp.expect(pg_temp.cur(r -> 'income_statement' -> 'by_currency', 'USD', 'revenue')::numeric, 2500, 'chiffre d''affaires');
  if pg_temp.cur(r -> 'income_statement' -> 'by_currency', 'USD', 'net_result') is null
     or pg_temp.cur(r -> 'income_statement' -> 'by_currency', 'USD', 'net_result')::numeric >= 2500 then
    raise exception 'ÉCHEC: le résultat estimé doit déduire le coût des ventes';
  end if;
  passed := passed || text 'Test 6 : résultat estimé = marge − charges (le chiffre d''affaires de 2 500 USD n''est pas le bénéfice)';

  -- 7. Comparaison de deux périodes (et pourcentage non calculé sans base)
  r := public.analytics_compare(ca, m_from, current_date, pm_from, pm_to, '{}');
  select e into j from jsonb_array_elements(r -> 'metrics') e where e ->> 'code' = 'purchases_kg';
  perform pg_temp.expect((j ->> 'diff')::numeric, 900, 'écart kg');
  perform pg_temp.expect((j ->> 'pct')::numeric, 225, 'évolution kg (1 300 vs 400)');
  select e into j from jsonb_array_elements(r -> 'metrics') e where e ->> 'code' = 'revenue';
  if j ->> 'pct' is not null or j ->> 'note' is null then raise exception 'ÉCHEC: pas de pourcentage sans vente sur la 2e période → %', j; end if;
  select e into j from jsonb_array_elements(r -> 'metrics') e where e ->> 'code' = 'drying_yield';
  if j ->> 'pct' is not null then raise exception 'ÉCHEC: rendement absent sur une période : pas de pourcentage'; end if;
  perform pg_temp.expect((app.pct_change(0, 0) ->> 'pct')::numeric, 0, 'zéro contre zéro');
  passed := passed || text 'Test 7 : comparaison de deux périodes (+900 kg, +225 %), aucun pourcentage trompeur sur zéro ou absence';

  -- 8. Filtre dépôt
  r := public.analytics_section(ca, 'purchases', m_from, current_date, jsonb_build_object('depot_id', d2));
  perform pg_temp.expect((r ->> 'kg')::numeric, 200, 'filtre dépôt D2');
  r := public.analytics_section(ca, 'stock', null, null, jsonb_build_object('depot_id', d1));
  perform pg_temp.expect((r ->> 'dry_kg')::numeric, 250, 'stock sec D1 (750 − 500 vendus)');
  passed := passed || text 'Test 8 : filtre par dépôt (achats D2 200 kg ; stock sec D1 250 kg)';

  -- 9. Filtre zone
  r := public.analytics_section(ca, 'purchases', m_from, current_date, jsonb_build_object('zone_id', za));
  perform pg_temp.expect((r ->> 'kg')::numeric, 1200, 'filtre zone Oïcha');
  r := public.analytics_section(ca, 'zones', m_from, current_date, '{}');
  select e into j from jsonb_array_elements(r -> 'zones') e where e ->> 'id' = za::text;
  perform pg_temp.expect((j ->> 'yield_pct')::numeric, 60, 'rendement zone Oïcha');
  perform pg_temp.expect((j ->> 'transport_per_dry_kg')::numeric, 0.1667, 'transport par kg sec Oïcha');
  passed := passed || text 'Test 9 : filtre et comparaison par zone (Oïcha 1 200 kg, rendement 60 %, transport 0,1667 USD/kg sec)';

  -- 10. Filtre acheteur (et un acheteur ne filtre jamais sur un collègue)
  r := public.analytics_section(ca, 'purchases', m_from, current_date, jsonb_build_object('buyer_id', a1));
  perform pg_temp.expect((r ->> 'kg')::numeric, 100, 'filtre acheteur a1');
  perform pg_temp.as_user(a1);
  if not pg_temp.fails(format('select public.analytics_section(%L, ''purchases'', null, null, %L)', ca, jsonb_build_object('buyer_id', o)), 'propres opérations') then
    raise exception 'ÉCHEC: un acheteur filtre sur un collègue';
  end if;
  passed := passed || text 'Test 10 : filtre par acheteur (100 kg pour a1) ; un acheteur ne voit pas les opérations d''un collègue';

  -- 11. Multi-devises
  perform pg_temp.as_user(o);
  perform pg_temp.expect(pg_temp.kpi(ca, 'avg_purchase_price', m_from, current_date, 'CDF'), 3000, 'prix moyen FC');
  r := public.analytics_kpis(ca, m_from, current_date, jsonb_build_object('currency', 'CDF'));
  perform pg_temp.expect_text(r ->> 'currency', 'CDF', 'devise des indicateurs');
  r := public.analytics_section(ca, 'purchases', m_from, current_date, jsonb_build_object('currency', 'CDF'));
  perform pg_temp.expect((r ->> 'kg')::numeric, 200, 'filtre devise FC');
  r := public.analytics_section(ca, 'profit', m_from, current_date, jsonb_build_object('currency', 'CDF'));
  select e into j from jsonb_array_elements(r -> 'by_lot') e where e ->> 'id' = l1::text;
  if j ->> 'cost' is not null or j ->> 'kind' <> 'unavailable' then raise exception 'ÉCHEC: sans taux de change, coût en FC non disponible → %', j; end if;
  passed := passed || text 'Test 11 : FC et USD séparés ; sans taux enregistré, la conversion est « non disponible » (jamais inventée)';

  -- 12. Données incomplètes
  r := public.data_quality_checks(ca);
  select e into j from jsonb_array_elements(r) e where e ->> 'code' = 'purchase_without_depot';
  perform pg_temp.expect((j ->> 'count')::numeric, 1, 'achat sans dépôt détecté');
  perform pg_temp.expect_text(j ->> 'status', 'warning', 'statut du contrôle');
  r := public.analytics_section(ca, 'drying', pm_from, pm_to, '{}');
  if r ->> 'yield_pct' is not null or r ->> 'status' <> 'unavailable' then raise exception 'ÉCHEC: rendement sans lot terminé doit être non disponible'; end if;
  r := public.analytics_kpis(ca, pm_from, pm_to, '{}');
  select e into j from jsonb_array_elements(r -> 'kpis') e where e ->> 'code' = 'drying_yield';
  if j ->> 'value' is not null or j ->> 'data_status' <> 'unavailable' then raise exception 'ÉCHEC: KPI sans données'; end if;
  passed := passed || text 'Test 12 : données incomplètes détectées (achat sans dépôt) ; valeurs manquantes « non disponibles »';

  -- 13. Permissions
  perform pg_temp.as_user(obs);
  r := public.analytics_dashboard(ca, m_from, current_date, '{}');
  if r -> 'purchases' ? 'restricted' or not (r -> 'profit' ? 'restricted') or not (r -> 'finance' ? 'restricted') then
    raise exception 'ÉCHEC: observateur : opérations visibles, finance et rentabilité masquées';
  end if;
  if not pg_temp.fails(format('select public.save_analytics_settings(%L, ''{}'')', ca), 'analytics.settings') then raise exception 'ÉCHEC: réglages par l''observateur'; end if;
  perform pg_temp.as_user(a1);
  r := public.analytics_dashboard(ca, m_from, current_date, '{}');
  if not (r -> 'purchases' ? 'restricted') or not (r -> 'profit' ? 'restricted') then raise exception 'ÉCHEC: acheteur sans droit de consultation'; end if;
  perform pg_temp.as_user(f);
  r := public.analytics_dashboard(ca, m_from, current_date, '{}');
  if r -> 'profit' ? 'restricted' or r -> 'finance' ? 'restricted' then raise exception 'ÉCHEC: le financier voit la finance et la rentabilité'; end if;
  perform pg_temp.as_user(o);
  perform public.save_analytics_settings(ca, jsonb_build_object('max_purchase_price_usd', '1.40', 'min_margin_pct', '10'));
  perform public.save_kpi_target(ca, 'drying_yield', null, 65, 60, null);
  r := public.analytics_kpis(ca, m_from, current_date, '{}');
  select e into j from jsonb_array_elements(r -> 'kpis') e where e ->> 'code' = 'drying_yield';
  perform pg_temp.expect_text(j ->> 'status', 'ok', 'rendement 62,5 % au-dessus du seuil 60 %');
  perform pg_temp.expect((j ->> 'target')::numeric, 65, 'objectif du rendement');
  r := public.analytics_alerts(ca);
  if not exists (select 1 from jsonb_array_elements(r) e where e ->> 'kind' = 'purchase_price') then raise exception 'ÉCHEC: alerte prix d''achat au-dessus de la limite'; end if;
  if exists (select 1 from jsonb_array_elements(r) e where e ->> 'text' ~* '(fraude|vol|voleur)') then raise exception 'ÉCHEC: formulation accusatoire'; end if;
  passed := passed || text 'Test 13 : permissions (observateur sans finance, acheteur sans analyses, réglages réservés) ; objectifs et alertes neutres';

  -- 14. Isolation des entreprises
  perform pg_temp.as_user(x);
  if not pg_temp.fails(format('select public.analytics_dashboard(%L)', ca), 'Accès refusé') then raise exception 'ÉCHEC: B lit le tableau de bord de A'; end if;
  if not pg_temp.fails(format('select public.analytics_report(%L, ''general'')', ca), 'Accès refusé') then raise exception 'ÉCHEC: B lit un rapport de A'; end if;
  r := public.analytics_dashboard(cb, m_from, current_date, '{}');
  perform pg_temp.expect((r -> 'purchases' ->> 'count')::numeric, 0, 'B ne voit aucun achat de A');
  passed := passed || text 'Test 14 : isolation stricte des entreprises (tableau de bord et rapports)';

  -- 15. Rapports PDF / Excel (13 rapports : titre, période, colonnes, lignes, indicateurs, observations, synthèse)
  perform pg_temp.as_user(o);
  foreach k in array array['purchases_daily', 'purchases_weekly', 'purchases_monthly', 'drying', 'yield', 'stock', 'sales', 'finance',
                           'profitability', 'debts', 'buyers', 'zones', 'general'] loop
    r := public.analytics_report(ca, k, m_from, current_date, '{}');
    if r ->> 'title' is null or r ->> 'company' <> 'Cacao P10 A' or jsonb_typeof(r -> 'columns') <> 'array' or jsonb_typeof(r -> 'rows') <> 'array'
       or r ->> 'summary' is null or r ->> 'generated_at' is null then
      raise exception 'ÉCHEC: rapport % incomplet → %', k, r;
    end if;
    if jsonb_array_length(r -> 'rows') > 0 and jsonb_array_length(r -> 'rows' -> 0) <> jsonb_array_length(r -> 'columns') then
      raise exception 'ÉCHEC: rapport % : colonnes et lignes ne correspondent pas', k;
    end if;
  end loop;
  r := public.analytics_report(ca, 'purchases_daily', m_from, current_date, '{}');
  if jsonb_array_length(r -> 'rows') < 1 then raise exception 'ÉCHEC: lignes du rapport journalier'; end if;
  r := public.analytics_report(ca, 'debts', null, null, '{}');
  if not exists (select 1 from jsonb_array_elements(r -> 'rows') e where e ->> 0 = 'Créance client' and (e ->> 4)::numeric = 2500) then
    raise exception 'ÉCHEC: créance client de 2 500 USD dans le rapport des dettes et créances';
  end if;
  perform pg_temp.as_user(obs);
  if not pg_temp.fails(format('select public.analytics_report(%L, ''profitability'')', ca), 'autorisation') then raise exception 'ÉCHEC: rapport de rentabilité par l''observateur'; end if;
  passed := passed || text 'Test 15 : 13 rapports exportables (structure PDF/Excel complète), rapport financier refusé sans droit';

  -- 16. Performance sur un historique important (12 000 achats sur 3 ans)
  perform pg_temp.as_user(x);
  perform pg_temp.ok(pg_temp.push1(cb, 'supplier.create', jsonb_build_object('id', '01aa0000-0000-7000-8000-000000000099', 'name', 'Fournisseur B')), 'fournisseur B');
  perform pg_temp.as_system();
  insert into public.purchases (id, company_id, number, purchased_at, supplier_id, buyer_id, gross_kg, tare_kg, unit_price, currency, total_amount, status, price_level, created_by)
  select gen_random_uuid(), cb, 'ACH-H-' || g, now() - make_interval(days => g % 1095), '01aa0000-0000-7000-8000-000000000099', x,
         100 + g % 400, 0, 1.2 + (g % 30) / 100.0, 'USD', round((100 + g % 400) * (1.2 + (g % 30) / 100.0), 2), 'validated', 'no_rule', x
  from generate_series(1, 12000) g;
  perform pg_temp.as_user(x);
  t0 := clock_timestamp();
  r := public.analytics_dashboard(cb, current_date - 1095, current_date, '{}');
  r := public.analytics_report(cb, 'purchases_monthly', current_date - 1095, current_date, '{}');
  r := public.analytics_compare(cb, current_date - 364, current_date, current_date - 729, current_date - 365, '{}');
  ms := extract(epoch from clock_timestamp() - t0) * 1000;
  perform pg_temp.expect((public.analytics_section(cb, 'purchases', current_date - 1095, current_date, '{}') ->> 'count')::numeric, 12000, 'historique complet');
  if ms > 8000 then raise exception 'ÉCHEC: analyses trop lentes sur 12 000 achats : % ms', round(ms); end if;
  passed := passed || ('Test 16 : 12 000 achats sur 3 ans — tableau de bord, rapport mensuel et comparaison en ' || round(ms) || ' ms');

  raise exception 'TESTS_OK (%) :: %', array_length(passed, 1), array_to_string(passed, ' | ');
end
$test$;
