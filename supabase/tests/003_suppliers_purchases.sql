-- =====================================================================
-- CACAO PROFIT — Tests du Prompt 4 : fournisseurs, avances, achats,
-- paiements, contrôle des prix, budgets, hors connexion, sécurité.
-- Scénarios A à G du cahier des charges + isolation et permissions.
-- Exécution : npm run test:db. Tout est annulé à la fin (exception TESTS_OK).
-- =====================================================================
do $test$
declare
  o   uuid := 'a4000000-0000-4000-8000-000000000001'; -- propriétaire A
  g   uuid := 'a4000000-0000-4000-8000-000000000002'; -- gestionnaire (superviseur)
  f   uuid := 'a4000000-0000-4000-8000-000000000003'; -- responsable financier
  a1  uuid := 'a4000000-0000-4000-8000-000000000004'; -- acheteur 1
  a2  uuid := 'a4000000-0000-4000-8000-000000000005'; -- acheteur 2
  x   uuid := 'b4000000-0000-4000-8000-000000000001'; -- propriétaire B (autre entreprise)
  ca uuid; cb uuid; r_gest uuid; r_fin uuid; r_ach uuid;
  za uuid; zb uuid; rule_a uuid; rule_b uuid;
  -- Identifiants générés « par le téléphone »
  s1   uuid := '01940000-0000-7000-8000-000000000001';
  s2   uuid := '01940000-0000-7000-8000-000000000002';
  sb   uuid := '01940000-0000-7000-8000-000000000003';
  av1  uuid := '01940000-0000-7000-8000-000000000011';
  av2  uuid := '01940000-0000-7000-8000-000000000012';
  pa   uuid := '01940000-0000-7000-8000-000000000021';
  pc   uuid := '01940000-0000-7000-8000-000000000022';
  pd1  uuid := '01940000-0000-7000-8000-000000000023';
  pd2  uuid := '01940000-0000-7000-8000-000000000024';
  pe1  uuid := '01940000-0000-7000-8000-000000000025';
  pe2  uuid := '01940000-0000-7000-8000-000000000026';
  pf1  uuid := '01940000-0000-7000-8000-000000000027';
  pf2  uuid := '01940000-0000-7000-8000-000000000028';
  pg1  uuid := '01940000-0000-7000-8000-000000000029';
  pay1 uuid := '01940000-0000-7000-8000-000000000031';
  op_s uuid := '01940000-0000-7000-8000-000000000041';
  op_p uuid := '01940000-0000-7000-8000-000000000042';
  appr uuid;
  n int;
  r jsonb;
  t text;
  v numeric;
  passed text[] := '{}';
begin
  -- ---------------------------------------------------------------
  -- Outils de test (temporaires, annulés avec le reste)
  -- ---------------------------------------------------------------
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
  -- Une opération hors connexion (identifiant = celui de l'enregistrement, comme dans l'application).
  create function pg_temp.op(p_company uuid, p_type text, p_payload jsonb, p_deps uuid[] default '{}', p_op uuid default null)
  returns jsonb language sql as $f$
    select jsonb_build_object('id', coalesce(p_op, (p_payload ->> 'id')::uuid), 'company_id', p_company, 'type', p_type,
                              'created_at', now(), 'payload', p_payload, 'depends_on', to_jsonb(p_deps));
  $f$;
  -- Envoie une opération et renvoie « statut : message ».
  create function pg_temp.push1(p_op jsonb) returns text language sql as $f$
    select (r ->> 'status') || ' : ' || coalesce(r ->> 'message', '')
    from (select (public.sync_push(jsonb_build_array(p_op), 'tel-test')) -> 0 as r) s;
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
  from (values (o, 'p4-o@cacao-profit.test', 'Propriétaire A'), (g, 'p4-g@cacao-profit.test', 'Gestionnaire A'),
               (f, 'p4-f@cacao-profit.test', 'Financier A'), (a1, 'p4-a1@cacao-profit.test', 'Acheteur Un'),
               (a2, 'p4-a2@cacao-profit.test', 'Acheteur Deux'), (x, 'p4-x@cacao-profit.test', 'Propriétaire B')) u(id, email, name);

  perform pg_temp.as_user(o);
  ca := public.create_company('Cacao P4 A', 'entreprise', 'USD');
  perform pg_temp.as_user(x);
  cb := public.create_company('Cacao P4 B', 'professionnel', 'USD');
  perform pg_temp.as_system();
  select id into r_gest from public.roles where company_id = ca and code = 'gestionnaire';
  select id into r_fin from public.roles where company_id = ca and code = 'responsable_financier';
  select id into r_ach from public.roles where company_id = ca and code = 'acheteur';
  perform public.svc_add_member(o, ca, g, r_gest, 'Superviseur', null, null);
  perform public.svc_add_member(o, ca, f, r_fin, 'Comptable', null, null);
  perform public.svc_add_member(o, ca, a1, r_ach, 'Acheteur', null, null);
  perform public.svc_add_member(o, ca, a2, r_ach, 'Acheteur', null, null);

  -- Zones, affectations, prix par zone, budget
  perform pg_temp.as_user(o);
  insert into public.zones (company_id, name, code, territory, created_by) values (ca, 'Oïcha', 'OIC', 'Beni', o) returning id into za;
  insert into public.zones (company_id, name, code, territory, created_by) values (ca, 'Ndalya', 'NDA', 'Irumu', o) returning id into zb;
  perform public.assign_zone(ca, a1, za, true, g);
  perform public.assign_zone(ca, a1, zb, false, g);
  perform public.assign_zone(ca, a2, za, true, null);
  rule_a := public.create_price_rule(ca, 'USD', 1.30, 1.40, za, null, null, current_date - 30);
  rule_b := public.create_price_rule(ca, 'USD', 1.45, 1.55, zb, null, null, current_date - 30);
  perform pg_temp.as_user(f);
  perform public.allocate_budget(ca, a1, 2000, 'USD', 'Campagne de décembre');

  -- ---------------------------------------------------------------
  -- 1. Fournisseurs : création hors connexion, code unique, idempotence
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  t := pg_temp.push1(pg_temp.op(ca, 'supplier.create', jsonb_build_object('id', s1, 'name', 'Kambale Producteur',
         'phone', '+243 970 000 001', 'zone_id', za, 'category', 'producteur')));
  perform pg_temp.ok(t, 'création fournisseur');
  t := pg_temp.push1(pg_temp.op(ca, 'supplier.create', jsonb_build_object('id', s1, 'name', 'Kambale Producteur', 'zone_id', za)));
  if t not like 'duplicate%' then raise exception 'ÉCHEC: double envoi du fournisseur → %', t; end if;
  perform pg_temp.as_user(a2);
  t := pg_temp.push1(pg_temp.op(ca, 'supplier.create', jsonb_build_object('id', gen_random_uuid(), 'name', 'Hors zone', 'zone_id', zb)));
  perform pg_temp.ko(t, 'Zone non autorisée', 'fournisseur dans une zone non affectée');
  perform pg_temp.as_system();
  if (select code from public.suppliers where id = s1) <> 'F-00001' or (select count(*) from public.suppliers where company_id = ca) <> 1 then
    raise exception 'ÉCHEC: code fournisseur ou doublon';
  end if;
  passed := passed || text 'Fournisseur créé hors connexion avec code unique F-00001, double envoi ignoré, zone non affectée refusée';

  -- ---------------------------------------------------------------
  -- 2. Avances (créances, pas des dépenses) + budget de l'acheteur
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  perform pg_temp.ok(pg_temp.push1(pg_temp.op(ca, 'advance.create', jsonb_build_object('id', av1, 'supplier_id', s1,
    'amount', '200', 'currency', 'USD', 'method', 'especes', 'reason', 'Avance avant récolte'))), 'avance 200');
  perform pg_temp.ok(pg_temp.push1(pg_temp.op(ca, 'advance.create', jsonb_build_object('id', av2, 'supplier_id', s1,
    'amount', '300', 'currency', 'USD', 'method', 'mobile_money', 'reason', 'Deuxième avance'))), 'avance 300');
  perform pg_temp.ko(pg_temp.push1(pg_temp.op(ca, 'advance.create', jsonb_build_object('id', gen_random_uuid(), 'supplier_id', s1,
    'amount', '10.555', 'currency', 'USD', 'reason', 'Montant faux'))), 'invalide', 'avance à 3 décimales');
  perform pg_temp.as_system();
  if (select string_agg(number, ',' order by number) from public.supplier_advances where company_id = ca)
     <> format('AV-%s-00001,AV-%s-00002', extract(year from now()), extract(year from now())) then
    raise exception 'ÉCHEC: numérotation des avances';
  end if;
  if (select used_amount from public.buyer_budgets where company_id = ca and buyer_id = a1) <> 500 then
    raise exception 'ÉCHEC: les avances versées par l''acheteur doivent consommer son budget';
  end if;
  passed := passed || text 'Avances numérotées AV-…, montants invalides refusés, budget de l''acheteur consommé (500 / 2000)';

  -- ---------------------------------------------------------------
  -- 3. Scénario A : 500 kg à 1,50 USD/kg = 750 USD
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  perform pg_temp.ok(pg_temp.push1(pg_temp.op(ca, 'purchase.create', jsonb_build_object('id', pa, 'supplier_id', s1,
    'zone_id', zb, 'gross_kg', '520', 'tare_kg', '20', 'unit_price', '1.50', 'currency', 'USD', 'humidity_pct', '7.5',
    'quality', 'bonne'))), 'scénario A');
  perform pg_temp.as_system();
  select total_amount into v from public.purchases where id = pa;
  if v <> 750 or (select net_kg from public.purchases where id = pa) <> 500
     or (select status::text || price_level from public.purchases where id = pa) <> 'validatedabove_indicative'
     or (select number from public.purchases where id = pa) <> format('ACH-%s-00001', extract(year from now())) then
    raise exception 'ÉCHEC: scénario A (total %)', v;
  end if;
  perform pg_temp.as_user(a1);
  perform pg_temp.ko(pg_temp.push1(pg_temp.op(ca, 'purchase.create', jsonb_build_object('id', gen_random_uuid(), 'supplier_id', s1,
    'zone_id', zb, 'gross_kg', '20', 'tare_kg', '20', 'unit_price', '1.50', 'currency', 'USD'))), 'poids net doit être positif', 'poids net nul');
  passed := passed || text 'Scénario A : 500 kg × 1,50 = 750 USD, numéro ACH-…-00001, poids net nul refusé';

  -- ---------------------------------------------------------------
  -- 4. Scénario B : paiement partiel (750 − 500 = 250) + paiements distincts
  -- ---------------------------------------------------------------
  perform pg_temp.ok(pg_temp.push1(pg_temp.op(ca, 'payment.create', jsonb_build_object('id', pay1, 'purchase_id', pa,
    'amount', '500', 'method', 'especes'))), 'paiement 500');
  if (select balance from public.purchases where id = pa) <> 250 then raise exception 'ÉCHEC: scénario B'; end if;
  perform pg_temp.ko(pg_temp.push1(pg_temp.op(ca, 'payment.create', jsonb_build_object('id', gen_random_uuid(), 'purchase_id', pa,
    'amount', '300'))), 'dépasse le solde', 'paiement supérieur au solde');
  perform pg_temp.as_user(a2);
  perform pg_temp.ko(pg_temp.push1(pg_temp.op(ca, 'payment.create', jsonb_build_object('id', gen_random_uuid(), 'purchase_id', pa,
    'amount', '10'))), 'finance.payments', 'paiement de l''achat d''un autre acheteur');
  perform pg_temp.as_user(f);
  perform pg_temp.ok(pg_temp.push1(pg_temp.op(ca, 'payment.create', jsonb_build_object('id', gen_random_uuid(), 'purchase_id', pa,
    'amount', '100', 'method', 'banque', 'reference', 'VIR-1'))), 'paiement par le financier');
  perform pg_temp.as_system();
  if (select count(*) from public.purchase_payments where purchase_id = pa and status = 'active') <> 2
     or (select balance from public.purchases where id = pa) <> 150 then
    raise exception 'ÉCHEC: historique des paiements';
  end if;
  passed := passed || text 'Scénario B : 750 − 500 = 250, deuxième paiement distinct (solde 150), dépassement et paiement non autorisé refusés';

  -- ---------------------------------------------------------------
  -- 5. Scénario C : avance 200, livraison 500 → solde 300
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  perform pg_temp.ok(pg_temp.push1(pg_temp.op(ca, 'purchase.create', jsonb_build_object('id', pc, 'supplier_id', s1,
    'zone_id', za, 'gross_kg', '400', 'unit_price', '1.25', 'currency', 'USD',
    'advances', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'advance_id', av1, 'amount', '200'))))), 'scénario C');
  perform pg_temp.as_system();
  if (select total_amount || '/' || advance_applied || '/' || balance from public.purchases where id = pc) <> '500.00/200.00/300.00'
     or (select remaining_amount from public.supplier_advances where id = av1) <> 0
     or (select amount from public.supplier_advances where id = av1) <> 200 then
    raise exception 'ÉCHEC: scénario C';
  end if;
  passed := passed || text 'Scénario C : livraison 500 − avance 200 = 300 à payer, avance initiale conservée et soldée';

  -- ---------------------------------------------------------------
  -- 6. Scénario D : une avance de 300 régularisée sur deux livraisons
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  perform pg_temp.ok(pg_temp.push1(pg_temp.op(ca, 'purchase.create', jsonb_build_object('id', pd1, 'supplier_id', s1,
    'zone_id', zb, 'gross_kg', '120', 'unit_price', '1.50', 'currency', 'USD',
    'advances', jsonb_build_array(jsonb_build_object('advance_id', av2, 'amount', '180'))))), 'livraison D1');
  perform pg_temp.ok(pg_temp.push1(pg_temp.op(ca, 'purchase.create', jsonb_build_object('id', pd2, 'supplier_id', s1,
    'zone_id', zb, 'gross_kg', '100', 'unit_price', '1.50', 'currency', 'USD'))), 'livraison D2');
  perform pg_temp.ko(pg_temp.push1(pg_temp.op(ca, 'advance.regularize', jsonb_build_object('id', gen_random_uuid(),
    'advance_id', av2, 'purchase_id', pd2, 'amount', '150'))), 'reliquat', 'imputation supérieure au reliquat');
  perform pg_temp.ok(pg_temp.push1(pg_temp.op(ca, 'advance.regularize', jsonb_build_object('id', gen_random_uuid(),
    'advance_id', av2, 'purchase_id', pd2, 'amount', '120'))), 'régularisation du reliquat');
  perform pg_temp.ko(pg_temp.push1(pg_temp.op(ca, 'advance.regularize', jsonb_build_object('id', gen_random_uuid(),
    'advance_id', av2, 'purchase_id', pd1, 'amount', '0.01'))), 'reliquat', 'avance déduite deux fois');
  if not pg_temp.fails(format($s$insert into public.advance_regularizations (id, company_id, advance_id, purchase_id, amount)
                               values (gen_random_uuid(), %L, %L, %L, 1)$s$, ca, av2, pd1), 'permission denied') then
    raise exception 'ÉCHEC: écriture directe d''une régularisation';
  end if;
  perform pg_temp.as_system();
  if (select count(*) from public.advance_regularizations where advance_id = av2 and status = 'active') <> 2
     or (select settled_amount || '/' || remaining_amount from public.supplier_advances where id = av2) <> '300.00/0.00'
     or (select balance from public.purchases where id = pd2) <> 30 then
    raise exception 'ÉCHEC: scénario D';
  end if;
  passed := passed || text 'Scénario D : avance 300 = 180 + 120 sur deux livraisons, reliquat suivi, jamais déduite deux fois';

  -- ---------------------------------------------------------------
  -- 7. Scénario E : prix au-dessus du maximum → approbation exceptionnelle
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  perform pg_temp.ko(pg_temp.push1(pg_temp.op(ca, 'purchase.create', jsonb_build_object('id', gen_random_uuid(), 'supplier_id', s1,
    'zone_id', za, 'gross_kg', '100', 'unit_price', '1.60', 'currency', 'USD'))), 'justification', 'prix > max sans justification');
  perform pg_temp.ok(pg_temp.push1(pg_temp.op(ca, 'purchase.create', jsonb_build_object('id', pe1, 'supplier_id', s1,
    'zone_id', za, 'gross_kg', '100', 'unit_price', '1.60', 'currency', 'USD', 'justification', 'Cacao très sec'))), 'prix > max justifié');
  perform pg_temp.ok(pg_temp.push1(pg_temp.op(ca, 'purchase.create', jsonb_build_object('id', pe2, 'supplier_id', s1,
    'zone_id', za, 'gross_kg', '50', 'unit_price', '1.70', 'currency', 'USD', 'justification', 'Concurrence'))), 'deuxième demande');
  perform pg_temp.as_system();
  select approval_id into appr from public.purchases where id = pe1;
  if (select status::text from public.purchases where id = pe1) <> 'pending_approval'
     or (select max_price from public.price_approvals where id = appr) <> 1.40
     or (select context ->> 'purchase_id' from public.price_approvals where id = appr) <> pe1::text then
    raise exception 'ÉCHEC: scénario E (demande)';
  end if;
  perform pg_temp.as_user(a1);
  if not pg_temp.fails(format('select public.decide_price_approval(%L, true)', appr), 'prices.approve') then
    raise exception 'ÉCHEC: l''acheteur a approuvé son propre prix';
  end if;
  perform pg_temp.as_user(g);
  perform public.decide_price_approval(appr, true, 'Qualité exceptionnelle');
  perform public.decide_price_approval((select approval_id from public.purchases where id = pe2), false, 'Prix trop élevé');
  perform pg_temp.as_system();
  if (select status::text from public.purchases where id = pe1) <> 'validated'
     or (select status::text from public.purchases where id = pe2) <> 'rejected'
     or (select decided_by from public.price_approvals where id = appr) <> g then
    raise exception 'ÉCHEC: scénario E (décision)';
  end if;
  perform pg_temp.as_user(a1);
  perform pg_temp.ko(pg_temp.push1(pg_temp.op(ca, 'payment.create', jsonb_build_object('id', gen_random_uuid(), 'purchase_id', pe2,
    'amount', '10'))), 'refusé', 'paiement d''un achat refusé');
  perform pg_temp.as_system();
  update public.company_settings set max_price_policy = 'block' where company_id = ca;
  perform pg_temp.as_user(a1);
  perform pg_temp.ko(pg_temp.push1(pg_temp.op(ca, 'purchase.create', jsonb_build_object('id', gen_random_uuid(), 'supplier_id', s1,
    'zone_id', za, 'gross_kg', '10', 'unit_price', '1.41', 'currency', 'USD', 'justification', 'x x x'))), 'interdit', 'politique bloquer');
  perform pg_temp.as_system();
  update public.company_settings set max_price_policy = 'approval' where company_id = ca;
  passed := passed || text 'Scénario E : prix > maximum → achat en attente, approuvé ou refusé par le responsable (auteur, motif, date), interdit en mode « bloquer »';

  -- ---------------------------------------------------------------
  -- 8. Scénario F : chaque achat utilise le prix et les règles de sa zone
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  perform pg_temp.ok(pg_temp.push1(pg_temp.op(ca, 'purchase.create', jsonb_build_object('id', pf1, 'supplier_id', s1,
    'zone_id', za, 'gross_kg', '10', 'unit_price', '1.50', 'currency', 'USD', 'justification', 'Zone A au-dessus'))), 'F zone A');
  perform pg_temp.ok(pg_temp.push1(pg_temp.op(ca, 'purchase.create', jsonb_build_object('id', pf2, 'supplier_id', s1,
    'zone_id', zb, 'gross_kg', '10', 'unit_price', '1.50', 'currency', 'USD'))), 'F zone B');
  perform pg_temp.as_user(o);
  perform public.cancel_price_rule(rule_a, 'Nouveau prix');
  perform public.create_price_rule(ca, 'USD', 1.10, 1.20, za);
  perform pg_temp.as_system();
  if (select status::text || '/' || max_price || '/' || price_rule_id from public.purchases where id = pf1) <> format('pending_approval/1.40/%s', rule_a)
     or (select status::text || '/' || max_price || '/' || price_rule_id from public.purchases where id = pf2) <> format('validated/1.55/%s', rule_b)
     or (select unit_price from public.purchases where id = pf1) <> 1.50 then
    raise exception 'ÉCHEC: scénario F';
  end if;
  passed := passed || text 'Scénario F : 1,50 USD/kg dépasse le maximum de la zone A (1,40) mais pas de la zone B (1,55) ; un nouveau prix ne modifie pas les anciens achats';

  -- ---------------------------------------------------------------
  -- 9. Scénario G : achat hors connexion synchronisé une seule fois
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a2);
  r := public.sync_push(jsonb_build_array(
         pg_temp.op(ca, 'supplier.create', jsonb_build_object('id', s2, 'name', 'Masika Collectrice', 'zone_id', za,
                    'category', 'collecteur'), '{}', op_s),
         pg_temp.op(ca, 'purchase.create', jsonb_build_object('id', pg1, 'supplier_id', s2, 'zone_id', za,
                    'gross_kg', '80', 'unit_price', '1.20', 'currency', 'USD',
                    'payments', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'amount', '96'))), array[op_s], op_p)),
       'tel-a2');
  if r -> 0 ->> 'status' <> 'applied' or r -> 1 ->> 'status' <> 'applied' then raise exception 'ÉCHEC: scénario G → %', r; end if;
  r := public.sync_push(jsonb_build_array(
         pg_temp.op(ca, 'purchase.create', jsonb_build_object('id', pg1, 'supplier_id', s2, 'zone_id', za,
                    'gross_kg', '80', 'unit_price', '1.20', 'currency', 'USD'), array[op_s], op_p)), 'tel-a2');
  perform pg_temp.as_system();
  if r -> 0 ->> 'status' <> 'duplicate' or (select count(*) from public.purchases where supplier_id = s2) <> 1
     or (select count(*) from public.purchase_payments where purchase_id = pg1) <> 1
     or (select balance from public.purchases where id = pg1) <> 0 then
    raise exception 'ÉCHEC: scénario G (doublon)';
  end if;
  passed := passed || text 'Scénario G : fournisseur + achat payé hors connexion envoyés ensemble, renvoi ignoré (un seul achat, un seul paiement)';

  -- ---------------------------------------------------------------
  -- 10. Budget de l'acheteur : confié, payé, avances, disponible
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  select entrusted || '/' || purchases_paid || '/' || advances_given || '/' || available
    into t from public.buyer_situation(ca, a1) where currency = 'USD';
  if t <> '2000.00/500.00/500.00/1000.00' then raise exception 'ÉCHEC: situation de l''acheteur → %', t; end if;
  perform pg_temp.as_user(a2);
  if not pg_temp.fails(format('select * from public.buyer_situation(%L, %L)', ca, a1), 'Accès refusé') then
    raise exception 'ÉCHEC: un acheteur voit la situation d''un autre';
  end if;
  passed := passed || text 'Budget : 2 000 confiés − 500 payés − 500 d''avances = 1 000 disponibles (allocation ≠ dépense)';

  -- ---------------------------------------------------------------
  -- 11. Devises : conversion au taux enregistré, jamais recalculée
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  perform pg_temp.ko(pg_temp.push1(pg_temp.op(ca, 'payment.create', jsonb_build_object('id', gen_random_uuid(), 'purchase_id', pd2,
    'amount', '28000', 'currency', 'CDF'))), 'taux de change', 'conversion sans taux');
  perform pg_temp.as_system();
  insert into public.exchange_rates (company_id, from_currency, to_currency, rate, rate_date, created_by)
  values (ca, 'USD', 'CDF', 2800, current_date, o);
  perform pg_temp.as_user(a1);
  perform pg_temp.ok(pg_temp.push1(pg_temp.op(ca, 'payment.create', jsonb_build_object('id', gen_random_uuid(), 'purchase_id', pd2,
    'amount', '28000', 'currency', 'CDF', 'method', 'especes'))), 'paiement en FC');
  perform pg_temp.as_system();
  insert into public.exchange_rates (company_id, from_currency, to_currency, rate, rate_date, created_by)
  values (ca, 'USD', 'CDF', 3000, current_date, o);
  if (select amount_applied || '/' || exchange_rate::numeric(10,0) from public.purchase_payments where purchase_id = pd2 and currency = 'CDF') <> '10.00/2800'
     or (select balance from public.purchases where id = pd2) <> 20 or (select currency::text from public.purchases where id = pd2) <> 'USD' then
    raise exception 'ÉCHEC: conversion de devise';
  end if;
  passed := passed || text 'Devises : 28 000 FC à 2 800 = 10 USD imputés, taux conservé ; un nouveau taux ne change rien';

  -- ---------------------------------------------------------------
  -- 12. Corrections et annulations (motif, historique, soldes recalculés)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  if not pg_temp.fails(format('select public.correct_purchase(%L, 600, 0, 1.50, null, null, false, null, null, %L)', pa, 'Erreur de pesée'),
                       'purchases.update') then raise exception 'ÉCHEC: correction par l''acheteur'; end if;
  perform pg_temp.as_user(g);
  if not pg_temp.fails(format('select public.correct_purchase(%L, 100, 0, 1.50, null, null, false, null, null, %L)', pa, 'Erreur'),
                       'Annulez d''abord') then raise exception 'ÉCHEC: correction sous les paiements'; end if;
  if not pg_temp.fails(format('select public.correct_purchase(%L, 600, 0, 1.50, null, null, false, null, null, %L)', pa, ''),
                       'motif') then raise exception 'ÉCHEC: correction sans motif'; end if;
  perform public.correct_purchase(pa, 600, 10, 1.50, 7, 'moyenne', false, null, null, 'Erreur de pesée');
  perform pg_temp.as_user(o);
  if not pg_temp.fails(format('select public.cancel_advance(%L, %L)', av2, 'Erreur'), 'déjà régularisée') then
    raise exception 'ÉCHEC: annulation d''une avance régularisée';
  end if;
  perform public.cancel_purchase(pc, 'Livraison en double');
  perform pg_temp.as_user(f);
  perform public.cancel_payment(pay1, 'Paiement saisi deux fois');
  perform pg_temp.as_system();
  if (select total_amount || '/' || balance from public.purchases where id = pa) <> '885.00/785.00'
     or not exists (select 1 from public.audit_logs where table_name = 'purchases' and record_id = pa::text and action = 'update'
                    and reason = 'Erreur de pesée')
     or (select status::text from public.purchases where id = pc) <> 'cancelled'
     or (select remaining_amount from public.supplier_advances where id = av1) <> 200
     or (select count(*) from public.purchases where id = pc) <> 1
     or (select used_amount from public.buyer_budgets where company_id = ca and buyer_id = a1) <> 500 then
    raise exception 'ÉCHEC: corrections et annulations';
  end if;
  passed := passed || text 'Corrections avec motif journalisé, totaux recalculés ; annulation d''achat : avance rendue à 200, paiement annulé, budget recalculé, rien supprimé';

  -- ---------------------------------------------------------------
  -- 13. Visibilité : chacun ses achats, le superviseur son équipe, aucune autre entreprise
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a2);
  select count(*) into n from public.purchases where buyer_id = a1;
  if n <> 0 or (select count(*) from public.purchases where buyer_id = a2) <> 1 then raise exception 'ÉCHEC: visibilité acheteur 2'; end if;
  perform pg_temp.as_user(a1);
  if (select count(*) from public.purchases where buyer_id = a2) <> 0 then raise exception 'ÉCHEC: visibilité acheteur 1'; end if;
  perform pg_temp.as_user(g);
  if (select count(*) from public.purchases where company_id = ca) < 9 then raise exception 'ÉCHEC: visibilité du gestionnaire'; end if;
  perform pg_temp.as_user(x);
  if (select count(*) from public.purchases) + (select count(*) from public.suppliers) + (select count(*) from public.supplier_advances)
     + (select count(*) from public.purchase_payments) <> 0 then
    raise exception 'ÉCHEC: une autre entreprise voit les données';
  end if;
  t := pg_temp.push1(pg_temp.op(ca, 'purchase.create', jsonb_build_object('id', gen_random_uuid(), 'supplier_id', s1,
         'gross_kg', '10', 'unit_price', '1', 'currency', 'USD')));
  perform pg_temp.ko(t, 'Accès refusé', 'achat dans une autre entreprise');
  perform pg_temp.as_system();
  passed := passed || text 'Isolation : un acheteur ne voit que ses achats, le gestionnaire toute l''équipe, l''entreprise B rien';

  -- ---------------------------------------------------------------
  -- 14. Écritures directes interdites, fiche fournisseur, tableau de bord
  -- ---------------------------------------------------------------
  begin
    perform pg_temp.as_user(o);
    if not pg_temp.fails(format('update public.purchases set total_amount = 1 where id = %L', pa), 'permission denied')
       or not pg_temp.fails(format('update public.supplier_advances set settled_amount = 0 where id = %L', av2), 'permission denied')
       or not pg_temp.fails(format($s$insert into public.purchase_payments (id, company_id, purchase_id, paid_at, amount, currency,
                                     amount_applied, method, paid_by) values (gen_random_uuid(), %L, %L, now(), 1, 'USD', 1, 'especes', %L)$s$,
                                   ca, pa, o), 'permission denied') then
      raise exception 'ÉCHEC: écriture directe autorisée';
    end if;
  end;
  select deliveries || '/' || quantity_kg || '/' || advances_given || '/' || advances_outstanding
    into t from public.supplier_summary(s1) where currency = 'USD';
  -- Livraisons non annulées de S1 : A, D1, D2, E1, E2, F1, F2 = 7.
  if t not like '7/%/500.00/200.00' then raise exception 'ÉCHEC: fiche fournisseur → %', t; end if;
  r := public.purchase_dashboard(ca);
  if (r ->> 'count')::int < 8 or jsonb_array_length(r -> 'by_zone') < 2 or (r -> 'by_currency' -> 0 ->> 'currency') <> 'USD'
     or (r ->> 'pending_approval')::int <> 1 then
    raise exception 'ÉCHEC: tableau de bord → %', r;
  end if;
  r := public.purchase_dashboard(ca, p_buyer => a2);
  if (r ->> 'count')::int <> 1 or (r -> 'by_currency' -> 0 ->> 'total') <> '96.00' then raise exception 'ÉCHEC: filtre acheteur → %', r; end if;
  perform pg_temp.as_system();
  passed := passed || text 'Écritures directes interdites ; fiche fournisseur (7 livraisons, avances 500 dont 200 non régularisées) ; tableau de bord et filtres';

  -- ---------------------------------------------------------------
  -- 15. Accès anonyme
  -- ---------------------------------------------------------------
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  if not pg_temp.fails('select * from public.purchases', 'permission denied')
     or not pg_temp.fails(format('select public.purchase_dashboard(%L)', ca), 'permission denied') then
    raise exception 'ÉCHEC: accès anonyme';
  end if;
  perform pg_temp.as_system();
  passed := passed || text 'Aucun accès anonyme aux achats et à leurs fonctions';

  raise exception 'TESTS_OK (%) :: %', array_length(passed, 1), array_to_string(passed, ' | ');
end
$test$;
