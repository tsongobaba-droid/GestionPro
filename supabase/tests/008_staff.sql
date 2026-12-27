-- =====================================================================
-- CACAO PROFIT — Tests du Prompt 9 : personnel, acheteurs, fonds confiés,
-- dépenses, commissions, salaires, objectifs et performances.
-- Exécution : npm run test:db. Tout est annulé à la fin (exception TESTS_OK).
-- =====================================================================
do $test$
declare
  o   uuid := 'a9000000-0000-4000-8000-000000000001'; -- propriétaire A
  f   uuid := 'a9000000-0000-4000-8000-000000000002'; -- responsable financier
  g   uuid := 'a9000000-0000-4000-8000-000000000003'; -- gestionnaire (superviseur)
  a1  uuid := 'a9000000-0000-4000-8000-000000000004'; -- acheteur 1
  a2  uuid := 'a9000000-0000-4000-8000-000000000005'; -- acheteur 2
  x   uuid := 'b9000000-0000-4000-8000-000000000001'; -- propriétaire B
  ca uuid; cb uuid; r_fin uuid; r_gest uuid; r_ach uuid; d1 uuid; za uuid; zb uuid;
  cash uuid; emp_drv uuid; emp_a1 uuid; emp_a2 uuid; slip uuid; slip_entry uuid; appr uuid; uz uuid;
  s1   uuid := '01990000-0000-7000-8000-000000000001';
  p1   uuid := '01990000-0000-7000-8000-000000000011';
  p2   uuid := '01990000-0000-7000-8000-000000000012';
  pay1 uuid := '01990000-0000-7000-8000-000000000013';
  av1  uuid := '01990000-0000-7000-8000-000000000014';
  rf1  uuid := '01990000-0000-7000-8000-000000000021';
  rt1  uuid := '01990000-0000-7000-8000-000000000022';
  ex1  uuid := '01990000-0000-7000-8000-000000000031';
  ex2  uuid := '01990000-0000-7000-8000-000000000032';
  ex3  uuid := '01990000-0000-7000-8000-000000000033';
  rep1 uuid := '01990000-0000-7000-8000-000000000041';
  t text;
  r jsonb;
  v numeric;
  m_from date := date_trunc('month', current_date)::date;
  passed text[] := '{}';
begin
  -- Le test lit des calculs internes, fermés aux utilisateurs depuis le Prompt 14 : ouverture limitée à cette transaction annulée.
  execute (select string_agg(format('grant execute on function %s to authenticated', p.oid::regprocedure), '; ') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'app' and p.proname in ('account_balance', 'buyer_cash', 'scaled_target'));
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
  create function pg_temp.expect(p_got numeric, p_want numeric, p_what text) returns void language plpgsql as $f$
  begin
    if p_got is distinct from p_want then raise exception 'ÉCHEC: % : attendu %, obtenu %', p_what, p_want, p_got; end if;
  end $f$;
  create function pg_temp.cash_of(p_company uuid, p_buyer uuid, p_col text) returns numeric language plpgsql as $f$
  declare v numeric;
  begin
    execute format('select %I from app.buyer_cash(%L, %L) where currency = ''USD''', p_col, p_company, p_buyer) into v;
    return coalesce(v, 0);
  end $f$;

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data,
                          raw_user_meta_data, created_at, updated_at, last_sign_in_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, '', '{}',
         jsonb_build_object('full_name', u.name), now(), now(), now()
  from (values (o, 'p9-o@cacao-profit.test', 'Propriétaire A'), (f, 'p9-f@cacao-profit.test', 'Financier A'),
               (g, 'p9-g@cacao-profit.test', 'Gestionnaire A'), (a1, 'p9-a1@cacao-profit.test', 'Kasereka Acheteur'),
               (a2, 'p9-a2@cacao-profit.test', 'Muhindo Acheteur'), (x, 'p9-x@cacao-profit.test', 'Propriétaire B')) u(id, email, name);

  perform pg_temp.as_user(o);
  ca := public.create_company('Cacao P9 A', 'entreprise', 'USD');
  perform pg_temp.as_user(x);
  cb := public.create_company('Cacao P9 B', 'professionnel', 'USD');
  perform pg_temp.as_system();
  select id into r_fin from public.roles where company_id = ca and code = 'responsable_financier';
  select id into r_gest from public.roles where company_id = ca and code = 'gestionnaire';
  select id into r_ach from public.roles where company_id = ca and code = 'acheteur';
  perform public.svc_add_member(o, ca, f, r_fin, 'Financier', null, null);
  perform public.svc_add_member(o, ca, g, r_gest, 'Superviseur', null, null);
  perform public.svc_add_member(o, ca, a1, r_ach, 'Acheteur', null, null);
  perform public.svc_add_member(o, ca, a2, r_ach, 'Acheteur', null, null);
  perform pg_temp.as_user(o);
  insert into public.depots (company_id, name, created_by) values (ca, 'Dépôt Beni', o) returning id into d1;
  insert into public.zones (company_id, name, code, created_by) values (ca, 'Oïcha', 'OIC', o) returning id into za;
  insert into public.zones (company_id, name, code, created_by) values (ca, 'Mangina', 'MAN', o) returning id into zb;
  perform pg_temp.as_user(f);
  cash := public.save_finance_account(ca, null, jsonb_build_object('name', 'Caisse principale', 'kind', 'caisse', 'currency', 'USD',
    'opening_balance', '10000', 'opening_date', (current_date - 40)::text));

  -- ---------------------------------------------------------------
  -- 1. Créer un employé (sans accès à l'application)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  emp_drv := public.save_employee(ca, null, jsonb_build_object('full_name', 'Paluku Chauffeur', 'category', 'chauffeur', 'phone', '+243 990 000 111',
    'contract_type', 'journalier', 'salary', '150', 'salary_currency', 'USD', 'depot_id', d1, 'hired_on', (current_date - 100)::text));
  if (select number || '/' || category || '/' || status from public.employees where id = emp_drv) <> 'EMP-00001/chauffeur/active' then
    raise exception 'ÉCHEC: fiche employé';
  end if;
  perform pg_temp.as_user(g);
  if not pg_temp.fails(format('select public.save_employee(%L, null, %L)', ca, '{"full_name":"Intrus","category":"autre"}'), 'staff.create') then
    raise exception 'ÉCHEC: employé créé sans permission';
  end if;
  perform pg_temp.as_user(o);
  perform public.set_employee_status(emp_drv, 'suspended', 'Congé sans solde');
  if not pg_temp.fails(format('select public.set_employee_status(%L, %L, null)', emp_drv, 'inactive'), 'Motif') then
    raise exception 'ÉCHEC: statut sans motif';
  end if;
  perform pg_temp.as_system();
  if not exists (select 1 from public.audit_logs where table_name = 'employees' and record_id = emp_drv::text and reason = 'Congé sans solde') then
    raise exception 'ÉCHEC: audit du changement de statut';
  end if;
  passed := passed || text 'Test 1 : employé créé (EMP-00001), suspendu avec motif audité ; création refusée sans staff.create';

  -- ---------------------------------------------------------------
  -- 2. Créer un acheteur (compte obligatoire, prix maximum)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  if not pg_temp.fails(format('select public.save_employee(%L, null, %L)', ca, '{"full_name":"Sans compte","category":"acheteur"}'), 'compte utilisateur') then
    raise exception 'ÉCHEC: acheteur sans compte';
  end if;
  emp_a1 := public.save_employee(ca, null, jsonb_build_object('full_name', 'Kasereka Acheteur', 'category', 'acheteur', 'user_id', a1,
    'work_currency', 'USD', 'max_price', '1.40', 'indicative_price', '1.30', 'zone_id', za, 'depot_id', d1, 'salary', '300', 'salary_currency', 'USD'));
  emp_a2 := public.save_employee(ca, null, jsonb_build_object('full_name', 'Muhindo Acheteur', 'category', 'acheteur', 'user_id', a2,
    'work_currency', 'USD', 'max_price', '1.40'));
  if not pg_temp.fails(format('select public.save_employee(%L, null, %L)', ca, jsonb_build_object('full_name', 'Doublon', 'category', 'acheteur', 'user_id', a1)), 'employees_user_key') then
    raise exception 'ÉCHEC: deux fiches pour le même compte';
  end if;
  perform pg_temp.as_system();
  if (select count(*) from public.price_rules where company_id = ca and user_id = a1 and max_price = 1.40 and cancelled_at is null) <> 1 then
    raise exception 'ÉCHEC: prix maximum de l''acheteur';
  end if;
  passed := passed || text 'Test 2 : acheteur relié à son compte, prix maximum 1,40 USD/kg enregistré ; acheteur sans compte refusé';

  -- ---------------------------------------------------------------
  -- 3. Affectation à une zone (permanente, temporaire, changement, historique)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(g);
  perform public.assign_buyer_zone(ca, a1, za, true, g, 'permanent');
  if not pg_temp.fails(format('select public.assign_buyer_zone(%L, %L, %L, false, null, %L)', ca, a1, zb, 'temporary'), 'date de fin') then
    raise exception 'ÉCHEC: affectation temporaire sans fin';
  end if;
  perform public.assign_buyer_zone(ca, a1, zb, false, g, 'temporary', current_date + 15, 'Renfort');
  perform pg_temp.as_user(o);
  perform public.save_staff_settings(ca, '{"buyer_multi_zone": false}');
  perform pg_temp.as_user(g);
  perform public.assign_buyer_zone(ca, a2, za, true, null);
  perform public.assign_buyer_zone(ca, a2, zb, true, null);
  perform pg_temp.as_system();
  if (select count(*) from public.user_zones where user_id = a1 and status = 'active') <> 2
     or (select assignment_kind from public.user_zones where user_id = a1 and zone_id = zb) <> 'temporary'
     or (select count(*) from public.user_zones where user_id = a2) <> 2
     or (select status from public.user_zones where user_id = a2 and zone_id = za) <> 'ended'
     or (select zone_id from public.employees where id = emp_a2) <> zb then
    raise exception 'ÉCHEC: affectations de zones';
  end if;
  passed := passed || text 'Test 3 : zones permanente + temporaire (multi-zones) ; en mono-zone, le changement termine l''ancienne affectation (historique gardé)';

  -- ---------------------------------------------------------------
  -- 4. Budget attribué de 5 000 USD (pas une sortie d'argent)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(f);
  perform public.allocate_budget(ca, a1, 5000, 'USD', 'Campagne de décembre');
  perform pg_temp.expect(app.account_balance(cash), 10000, 'caisse inchangée après budget');
  perform pg_temp.expect(pg_temp.cash_of(ca, a1, 'allocated'), 5000, 'budget attribué');
  perform pg_temp.expect(pg_temp.cash_of(ca, a1, 'received'), 0, 'rien reçu encore');
  passed := passed || text 'Test 4 : budget de 5 000 USD attribué, la caisse ne bouge pas';

  -- ---------------------------------------------------------------
  -- 5. Remise réelle de 5 000 USD (sortie de caisse, pas une dépense)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  perform pg_temp.ko(pg_temp.push1(ca, 'buyer.funds.create', jsonb_build_object('id', gen_random_uuid(), 'buyer_id', a1, 'direction', 'remit',
    'amount', '100', 'currency', 'USD', 'account_id', cash)), 'staff.funds', 'l''acheteur se remet des fonds');
  perform pg_temp.as_user(f);
  perform pg_temp.ok(pg_temp.push1(ca, 'buyer.funds.create', jsonb_build_object('id', rf1, 'buyer_id', a1, 'direction', 'remit',
    'amount', '5000', 'currency', 'USD', 'account_id', cash, 'reason', 'Fonds pour la campagne', 'reference', 'BON-01')), 'remise 5000');
  t := pg_temp.push1(ca, 'buyer.funds.create', jsonb_build_object('id', rf1, 'buyer_id', a1, 'direction', 'remit',
    'amount', '5000', 'currency', 'USD', 'account_id', cash));
  if t not like 'duplicate%' then raise exception 'ÉCHEC: double envoi de la remise → %', t; end if;
  perform pg_temp.expect(app.account_balance(cash), 5000, 'caisse après remise');
  perform pg_temp.expect(pg_temp.cash_of(ca, a1, 'received'), 5000, 'fonds reçus');
  perform pg_temp.as_system();
  if exists (select 1 from public.finance_entries where company_id = ca) then
    raise exception 'ÉCHEC: la remise de fonds ne doit pas créer de dépense';
  end if;
  if (select number from public.buyer_funds where id = rf1) <> format('RF-%s-00001', extract(year from now())) then
    raise exception 'ÉCHEC: numéro de remise';
  end if;
  passed := passed || text 'Test 5 : 5 000 USD remis (RF-…), caisse 10 000 → 5 000, aucune dépense créée, double envoi ignoré';

  -- ---------------------------------------------------------------
  -- 6. Achats et avances payés par l'acheteur sur ses fonds
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  perform pg_temp.ok(pg_temp.push1(ca, 'supplier.create', jsonb_build_object('id', s1, 'name', 'Coopérative Oïcha', 'zone_id', za)), 'fournisseur');
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p1, 'supplier_id', s1, 'zone_id', za,
    'gross_kg', '1000', 'unit_price', '1.30', 'currency', 'USD', 'quality', 'bonne')), 'achat 1000 kg');
  perform pg_temp.ok(pg_temp.push1(ca, 'payment.create', jsonb_build_object('id', pay1, 'purchase_id', p1, 'amount', '1300', 'method', 'especes')), 'paiement 1300');
  perform pg_temp.ok(pg_temp.push1(ca, 'advance.create', jsonb_build_object('id', av1, 'supplier_id', s1, 'amount', '200', 'currency', 'USD',
    'method', 'especes', 'reason', 'Avance avant récolte')), 'avance 200');
  perform pg_temp.expect(pg_temp.cash_of(ca, a1, 'purchases_paid'), 1300, 'achats payés sur les fonds');
  perform pg_temp.expect(pg_temp.cash_of(ca, a1, 'advances'), 200, 'avances sur les fonds');
  perform pg_temp.expect(app.account_balance(cash), 5000, 'caisse non touchée par les achats de l''acheteur');
  perform pg_temp.as_system();
  if (select zone_id from public.purchases where id = p1) <> za then raise exception 'ÉCHEC: zone réelle de l''achat'; end if;
  passed := passed || text 'Test 6 : achat 1 000 kg × 1,30 = 1 300 USD et avance 200 USD payés sur les fonds de l''acheteur, zone réelle gardée';

  -- ---------------------------------------------------------------
  -- 7. Dépenses de l'acheteur : déclarée → validée (payée sur ses fonds)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  perform pg_temp.ko(pg_temp.push1(ca, 'buyer.expense.create', jsonb_build_object('id', gen_random_uuid(), 'category', 'apport_capital',
    'amount', '10', 'currency', 'USD', 'reason', 'X')), 'non autorisée', 'catégorie interdite');
  perform pg_temp.ok(pg_temp.push1(ca, 'buyer.expense.create', jsonb_build_object('id', ex1, 'category', 'transport', 'amount', '50',
    'currency', 'USD', 'reason', 'Moto Oïcha – Beni', 'zone_id', za, 'purchase_id', p1, 'client_created_at', (now() - interval '2 hours')::text)), 'dépense transport');
  t := pg_temp.push1(ca, 'buyer.expense.create', jsonb_build_object('id', ex1, 'category', 'transport', 'amount', '50', 'currency', 'USD', 'reason', 'Moto'));
  if t not like 'duplicate%' then raise exception 'ÉCHEC: double envoi de la dépense → %', t; end if;
  perform pg_temp.expect(pg_temp.cash_of(ca, a1, 'expenses_pending'), 50, 'dépense en attente');
  perform pg_temp.expect(pg_temp.cash_of(ca, a1, 'expenses_validated'), 0, 'pas encore validée');
  if not pg_temp.fails(format('select public.validate_finance_entry(%L, true)', ex1), 'staff.expenses') then
    raise exception 'ÉCHEC: l''acheteur a validé sa dépense';
  end if;
  perform pg_temp.ok(pg_temp.push1(ca, 'buyer.expense.create', jsonb_build_object('id', ex2, 'category', 'restauration', 'amount', '15',
    'currency', 'USD', 'reason', 'Repas')), 'dépense repas');
  perform pg_temp.as_user(g);
  perform public.validate_finance_entry(ex1, true, 'Justificatif reçu');
  if not pg_temp.fails(format('select public.validate_finance_entry(%L, false, null)', ex2), 'Motif') then
    raise exception 'ÉCHEC: rejet sans motif';
  end if;
  perform public.validate_finance_entry(ex2, false, 'Pas de justificatif');
  perform pg_temp.as_system();
  if (select status || '/' || paid_amount || '/' || balance from public.finance_entries where id = ex1) <> 'validated/50.00/0.00'
     or (select status from public.finance_entries where id = ex2) <> 'rejected'
     or (select client_created_at from public.finance_entries where id = ex1) is null then
    raise exception 'ÉCHEC: validation des dépenses';
  end if;
  perform pg_temp.expect(app.account_balance(cash), 5000, 'la dépense de l''acheteur ne sort pas de la caisse');
  passed := passed || text 'Test 7 : dépense déclarée en attente, validée par le responsable (payée sur les fonds, aucune dette), autre rejetée avec motif';

  -- ---------------------------------------------------------------
  -- 8. Solde restant à justifier = reçu − justifié − retourné
  -- ---------------------------------------------------------------
  perform pg_temp.expect(pg_temp.cash_of(ca, a1, 'justified'), 1550, 'justifié = 1300 + 200 + 50');
  perform pg_temp.expect(pg_temp.cash_of(ca, a1, 'to_justify'), 3450, 'à justifier avant retour');
  perform pg_temp.as_user(f);
  perform pg_temp.ko(pg_temp.push1(ca, 'buyer.funds.create', jsonb_build_object('id', gen_random_uuid(), 'buyer_id', a1, 'direction', 'return',
    'amount', '4000', 'currency', 'USD', 'account_id', cash)), 'trop élevé', 'retour supérieur au solde');
  perform pg_temp.ok(pg_temp.push1(ca, 'buyer.funds.create', jsonb_build_object('id', rt1, 'buyer_id', a1, 'direction', 'return',
    'amount', '450', 'currency', 'USD', 'account_id', cash, 'reason', 'Reliquat rendu')), 'retour 450');
  perform pg_temp.expect(pg_temp.cash_of(ca, a1, 'to_justify'), 3000, '5000 − 1550 − 450');
  perform pg_temp.expect(app.account_balance(cash), 5450, 'caisse après retour');
  passed := passed || text 'Test 8 : à justifier = 5 000 − 1 550 − 450 = 3 000 USD ; retour trop élevé refusé ; caisse 5 450';

  -- ---------------------------------------------------------------
  -- 9. Dépassement de budget détecté (et approbation spéciale)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  t := pg_temp.push1(ca, 'buyer.expense.create', jsonb_build_object('id', ex3, 'category', 'chargement', 'amount', '3600',
    'currency', 'USD', 'reason', 'Chargement de 3 camions'));
  perform pg_temp.ok(t, 'grosse dépense');
  if t not ilike '%dépasse%' then raise exception 'ÉCHEC: message de dépassement → %', t; end if;
  perform pg_temp.as_user(g);
  if not pg_temp.fails(format('select public.validate_finance_entry(%L, true)', ex3), 'budgets.override') then
    raise exception 'ÉCHEC: dépassement validé sans permission';
  end if;
  perform pg_temp.as_user(o);
  perform public.validate_finance_entry(ex3, true, 'Dépassement accepté : récolte abondante');
  perform pg_temp.expect(pg_temp.cash_of(ca, a1, 'overrun'), 150, 'dépassement 1550 + 3600 − 5000');
  if not exists (select 1 from jsonb_array_elements(public.staff_alerts(ca)) a where a ->> 'kind' = 'budget_overrun' and a ->> 'buyer_id' = a1::text) then
    raise exception 'ÉCHEC: alerte de dépassement';
  end if;
  passed := passed || text 'Test 9 : dépassement de 150 USD détecté, validation réservée à budgets.override, alerte neutre';

  -- ---------------------------------------------------------------
  -- 10–11. Prix au-dessus du maximum + demande d'autorisation exceptionnelle
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  perform pg_temp.ko(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', gen_random_uuid(), 'supplier_id', s1, 'zone_id', za,
    'gross_kg', '100', 'unit_price', '1.50', 'currency', 'USD')), 'justification', 'prix > max sans justification');
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p2, 'supplier_id', s1, 'zone_id', za,
    'gross_kg', '100', 'unit_price', '1.50', 'currency', 'USD', 'quality', 'moyenne', 'justification', 'Cacao très sec, concurrence')), 'demande exceptionnelle');
  perform pg_temp.as_system();
  select approval_id into appr from public.purchases where id = p2;
  if (select status::text || '/' || price_level::text || '/' || max_price from public.purchases where id = p2) <> 'pending_approval/above_max/1.40' then
    raise exception 'ÉCHEC: prix au-dessus du maximum de l''acheteur';
  end if;
  perform pg_temp.as_user(o);
  perform public.decide_price_approval(appr, true, 'Qualité exceptionnelle');
  perform pg_temp.as_system();
  if (select status from public.purchases where id = p2) <> 'validated'
     or (select decided_by from public.price_approvals where id = appr) <> o then
    raise exception 'ÉCHEC: autorisation exceptionnelle';
  end if;
  perform pg_temp.as_user(o);
  if not exists (select 1 from jsonb_array_elements(public.staff_alerts(ca)) a where a ->> 'kind' = 'price_above_max' and a ->> 'buyer_id' = a1::text) then
    raise exception 'ÉCHEC: alerte prix au-dessus du maximum';
  end if;
  passed := passed || text 'Test 10 : achat à 1,50 > prix max 1,40 de l''acheteur détecté (above_max), alerte affichée';
  passed := passed || text 'Test 11 : autorisation exceptionnelle demandée, approuvée par un responsable, validateur enregistré';

  -- ---------------------------------------------------------------
  -- 12–13. Commission calculée, prime validée (calculé ≠ validé ≠ payé)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(g);
  if not pg_temp.fails(format('select public.save_commission_rule(%L, null, %L)', ca, '{"name":"X","kind":"per_kg","rate":"0.01","currency":"USD"}'), 'staff.commissions') then
    raise exception 'ÉCHEC: règle créée sans permission';
  end if;
  perform pg_temp.as_user(o);
  perform public.save_commission_rule(ca, null, jsonb_build_object('name', 'Commission au kg', 'kind', 'per_kg', 'rate', '0.01', 'currency', 'USD', 'valid_from', m_from));
  perform public.save_commission_rule(ca, null, jsonb_build_object('name', 'Prime de volume', 'kind', 'volume_bonus', 'rate', '25', 'min_kg', '500', 'currency', 'USD', 'valid_from', m_from));
  perform public.save_commission_rule(ca, null, jsonb_build_object('name', 'Prime respect des prix', 'kind', 'price_respect', 'rate', '20', 'currency', 'USD', 'valid_from', m_from));
  r := public.calculate_commissions(ca, m_from, current_date);
  perform pg_temp.as_system();
  perform pg_temp.expect((select amount from public.commissions c join public.commission_rules cr on cr.id = c.rule_id where c.buyer_id = a1 and cr.kind = 'per_kg'), 11, 'commission 1100 kg × 0,01');
  perform pg_temp.expect((select amount from public.commissions c join public.commission_rules cr on cr.id = c.rule_id where c.buyer_id = a1 and cr.kind = 'volume_bonus'), 25, 'prime de volume');
  if exists (select 1 from public.commissions c join public.commission_rules cr on cr.id = c.rule_id where cr.kind = 'price_respect')
     or exists (select 1 from public.commissions where buyer_id = a2)
     or exists (select 1 from public.commissions where status <> 'calculated') then
    raise exception 'ÉCHEC: prime de respect des prix ou commissions non prévisionnelles';
  end if;
  perform pg_temp.as_user(o);
  perform public.validate_commission((select c.id from public.commissions c join public.commission_rules cr on cr.id = c.rule_id where c.buyer_id = a1 and cr.kind = 'volume_bonus'), true, 'Objectif de volume atteint');
  perform public.validate_commission((select c.id from public.commissions c join public.commission_rules cr on cr.id = c.rule_id where c.buyer_id = a1 and cr.kind = 'per_kg'), true);
  r := public.calculate_commissions(ca, m_from, current_date);
  if (r ->> 'calculated')::int <> 0 then raise exception 'ÉCHEC: commission validée recalculée'; end if;
  r := public.staff_report(ca, 'commissions', m_from, current_date);
  if exists (select 1 from jsonb_array_elements(r -> 'rows') j where j ->> 8 <> 'non') then raise exception 'ÉCHEC: commission marquée payée trop tôt'; end if;
  passed := passed || text 'Test 12 : commission 1 100 kg × 0,01 = 11 USD calculée ; pas de prime « respect des prix » (achat au-dessus du max)';
  passed := passed || text 'Test 13 : prime de volume 25 USD validée par un responsable, non recalculée, non payée tant que la paie n''est pas réglée';

  -- Paie : base 300 + commissions validées 36 = 336, puis paiement par la finance.
  perform pg_temp.as_user(f);
  slip := public.create_payslip(ca, jsonb_build_object('employee_id', emp_a1, 'period_start', m_from, 'period_end', current_date, 'currency', 'USD'));
  perform pg_temp.expect((select net_amount from public.payslips where id = slip), 336, 'net à payer');
  slip_entry := public.validate_payslip(slip);
  perform pg_temp.expect((select balance from public.finance_entries where id = slip_entry), 336, 'salaire dû (dette)');
  perform pg_temp.ok(pg_temp.push1(ca, 'finance.entry.pay', jsonb_build_object('id', gen_random_uuid(), 'entry_id', slip_entry, 'account_id', cash, 'amount', '336')), 'paiement du salaire');
  perform pg_temp.expect(app.account_balance(cash), 5450 - 336, 'caisse après salaire');
  r := public.staff_report(ca, 'commissions', m_from, current_date);
  if exists (select 1 from jsonb_array_elements(r -> 'rows') j where j ->> 8 <> 'oui') then raise exception 'ÉCHEC: commission payée par la paie'; end if;

  -- ---------------------------------------------------------------
  -- 14. Performance mensuelle (objectifs, score, classement)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  perform public.save_objective(ca, jsonb_build_object('buyer_id', a1, 'metric', 'kg', 'period', 'month', 'target', '3000', 'valid_from', m_from));
  perform public.save_objective(ca, jsonb_build_object('buyer_id', a1, 'metric', 'avg_price_max', 'period', 'month', 'target', '1.40', 'currency', 'USD', 'valid_from', m_from));
  r := public.buyer_performance(ca, m_from, current_date);
  select j into r from jsonb_array_elements(r -> 'buyers') j where j ->> 'buyer_id' = a1::text;
  v := round(1100 * 100 / app.scaled_target(3000, 'kg', 'month', m_from, current_date), 2);
  if (select (o2 ->> 'pct')::numeric from jsonb_array_elements(r -> 'objectives') o2 where o2 ->> 'metric' = 'kg') <> v
     or (r ->> 'rank')::int <> 1 or (r ->> 'score') is null
     or (r -> 'stats' ->> 'kg')::numeric <> 1100 or (r -> 'stats' ->> 'above_max')::int <> 1 then
    raise exception 'ÉCHEC: performance mensuelle : %', r;
  end if;
  -- Prix moyen 1 450 / 1 100 = 1,3182 ≤ 1,40 → objectif de prix respecté (100 %).
  if (select (o2 ->> 'pct')::numeric from jsonb_array_elements(r -> 'objectives') o2 where o2 ->> 'metric' = 'avg_price_max') <> 100 then
    raise exception 'ÉCHEC: objectif de prix moyen';
  end if;
  passed := passed || text 'Test 14 : performance du mois — objectif kg en %, prix moyen respecté, score multicritère, classement';

  -- Tableau de bord et 11 rapports
  r := public.staff_dashboard(ca);
  if (r ->> 'active_buyers')::int <> 2 then raise exception 'ÉCHEC: tableau de bord : %', r; end if;
  foreach t in array array['individual', 'purchases', 'comparison', 'objectives', 'expenses', 'budgets', 'funds', 'advances', 'commissions', 'payroll', 'zones'] loop
    r := public.staff_report(ca, t, m_from, current_date, jsonb_build_object('buyer_id', a1));
    if jsonb_array_length(r -> 'rows') = 0 then raise exception 'ÉCHEC: rapport % vide', t; end if;
  end loop;

  -- ---------------------------------------------------------------
  -- 15. Isolation entre entreprises
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(x);
  if exists (select 1 from public.employees) or exists (select 1 from public.buyer_funds) or exists (select 1 from public.commissions) then
    raise exception 'ÉCHEC: données visibles par une autre entreprise';
  end if;
  if not pg_temp.fails(format('select public.buyer_summary(%L, %L)', ca, a1), 'propres') then raise exception 'ÉCHEC: synthèse d''une autre entreprise'; end if;
  perform pg_temp.ko(pg_temp.push1(ca, 'buyer.funds.create', jsonb_build_object('id', gen_random_uuid(), 'buyer_id', a1, 'direction', 'remit',
    'amount', '1', 'currency', 'USD', 'account_id', cash)), 'Accès refusé', 'remise depuis une autre entreprise');
  if not pg_temp.fails(format('select public.save_employee(%L, null, %L)', cb, jsonb_build_object('full_name', 'Vol', 'category', 'acheteur', 'user_id', a1)), 'introuvable') then
    raise exception 'ÉCHEC: acheteur d''une autre entreprise';
  end if;
  passed := passed || text 'Test 15 : entreprise B ne voit ni employés, ni fonds, ni commissions de A ; aucune écriture croisée';

  -- ---------------------------------------------------------------
  -- 16. Permissions : un acheteur ne voit jamais un autre acheteur
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a2);
  if exists (select 1 from public.buyer_funds where buyer_id = a1) or exists (select 1 from public.employees where user_id <> a2)
     or exists (select 1 from public.finance_entries where buyer_id = a1) or exists (select 1 from public.payslips) then
    raise exception 'ÉCHEC: un acheteur voit les données d''un autre';
  end if;
  if not pg_temp.fails(format('select public.buyer_summary(%L, %L)', ca, a1), 'propres') then raise exception 'ÉCHEC: synthèse d''un autre acheteur'; end if;
  if jsonb_array_length(public.buyer_performance(ca, m_from, current_date) -> 'buyers') <> 1 then raise exception 'ÉCHEC: classement visible par un acheteur'; end if;
  if not pg_temp.fails(format('select public.staff_dashboard(%L)', ca), 'staff.read') then raise exception 'ÉCHEC: tableau de bord visible par un acheteur'; end if;
  perform pg_temp.as_user(a1);
  r := public.buyer_summary(ca);
  if (select (c ->> 'to_justify')::numeric from jsonb_array_elements(r -> 'cash') c where c ->> 'currency' = 'USD') <> -600 then
    raise exception 'ÉCHEC: synthèse de l''acheteur : %', r -> 'cash';
  end if;
  perform pg_temp.as_user(g); -- superviseur : voit son acheteur, pas la paie
  if not exists (select 1 from public.buyer_funds where buyer_id = a1) or exists (select 1 from public.payslips) then
    raise exception 'ÉCHEC: portée du superviseur';
  end if;
  passed := passed || text 'Test 16 : un acheteur ne voit que ses fonds, dépenses et performances ; le superviseur voit ses acheteurs mais pas la paie';

  -- ---------------------------------------------------------------
  -- 17. Synchronisation hors connexion (rapport, pas de doublon, date réelle)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  perform pg_temp.ok(pg_temp.push1(ca, 'buyer.report.create', jsonb_build_object('id', rep1, 'report_date', (current_date - 1)::text,
    'zone_id', za, 'kg_declared', '1100', 'summary', 'Bonne journée à Oïcha', 'client_created_at', (now() - interval '1 day')::text)), 'rapport');
  t := pg_temp.push1(ca, 'buyer.report.create', jsonb_build_object('id', rep1, 'summary', 'Bonne journée à Oïcha'));
  if t not like 'duplicate%' then raise exception 'ÉCHEC: double envoi du rapport → %', t; end if;
  perform pg_temp.as_system();
  if (select count(*) from public.buyer_reports where company_id = ca) <> 1
     or (select report_date from public.buyer_reports where id = rep1) <> current_date - 1
     or (select count(*) from public.finance_entries where buyer_id = a1) <> 3 then
    raise exception 'ÉCHEC: synchronisation hors connexion';
  end if;
  passed := passed || text 'Test 17 : remises, dépenses et rapports envoyés hors connexion sans doublon, date réelle conservée';

  raise exception 'TESTS_OK (%) :: %', array_length(passed, 1), array_to_string(passed, ' | ');
end;
$test$;
