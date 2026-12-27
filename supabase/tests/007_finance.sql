-- =====================================================================
-- CACAO PROFIT — Tests du Prompt 8 : finance et trésorerie.
-- Exécution : npm run test:db. Tout est annulé à la fin (exception TESTS_OK).
-- =====================================================================
do $test$
declare
  o   uuid := 'a8000000-0000-4000-8000-000000000001'; -- propriétaire A
  f   uuid := 'a8000000-0000-4000-8000-000000000002'; -- responsable financier
  g   uuid := 'a8000000-0000-4000-8000-000000000003'; -- gestionnaire (consulte seulement)
  x   uuid := 'b8000000-0000-4000-8000-000000000001'; -- propriétaire B
  ca uuid; cb uuid; r_fin uuid; r_gest uuid; d1 uuid;
  cash_usd uuid; cash_cdf uuid; bank uuid; mm1 uuid; mm2 uuid; loan uuid; clo uuid;
  s1 uuid := '01980000-0000-7000-8000-000000000001';
  p1 uuid := '01980000-0000-7000-8000-000000000011';
  p2 uuid := '01980000-0000-7000-8000-000000000012';
  a1 uuid := '01980000-0000-7000-8000-000000000021';
  e_cap uuid := '01980000-0000-7000-8000-000000000031';
  e_fuel uuid := '01980000-0000-7000-8000-000000000032';
  e_rent uuid := '01980000-0000-7000-8000-000000000033';
  e_com uuid := '01980000-0000-7000-8000-000000000034';
  ob1 uuid := '01980000-0000-7000-8000-000000000041';
  pay_ob uuid := '01980000-0000-7000-8000-000000000042';
  c1 uuid := '01980000-0000-7000-8000-000000000051';
  v1 uuid := '01980000-0000-7000-8000-000000000052';
  sp1 uuid := '01980000-0000-7000-8000-000000000053';
  t1 uuid := '01980000-0000-7000-8000-000000000061';
  t2 uuid := '01980000-0000-7000-8000-000000000062';
  pay_com uuid := '01980000-0000-7000-8000-000000000071';
  t text;
  r jsonb;
  passed text[] := '{}';
begin
  -- Le test lit des calculs internes, fermés aux utilisateurs depuis le Prompt 14 : ouverture limitée à cette transaction annulée.
  execute (select string_agg(format('grant execute on function %s to authenticated', p.oid::regprocedure), '; ') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'app' and p.proname in ('account_balance', 'account_ledger'));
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
  create function pg_temp.bal(p_account uuid) returns numeric language sql as $f$ select app.account_balance(p_account) $f$;
  create function pg_temp.expect(p_got numeric, p_want numeric, p_what text) returns void language plpgsql as $f$
  begin
    if p_got is distinct from p_want then raise exception 'ÉCHEC: % : attendu %, obtenu %', p_what, p_want, p_got; end if;
  end $f$;

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data,
                          raw_user_meta_data, created_at, updated_at, last_sign_in_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, '', '{}',
         jsonb_build_object('full_name', u.name), now(), now(), now()
  from (values (o, 'p8-o@cacao-profit.test', 'Propriétaire A'), (f, 'p8-f@cacao-profit.test', 'Financier A'),
               (g, 'p8-g@cacao-profit.test', 'Gestionnaire A'), (x, 'p8-x@cacao-profit.test', 'Propriétaire B')) u(id, email, name);

  perform pg_temp.as_user(o);
  ca := public.create_company('Cacao P8 A', 'entreprise', 'USD');
  perform pg_temp.as_user(x);
  cb := public.create_company('Cacao P8 B', 'professionnel', 'USD');
  perform pg_temp.as_system();
  select id into r_fin from public.roles where company_id = ca and code = 'responsable_financier';
  select id into r_gest from public.roles where company_id = ca and code = 'gestionnaire';
  perform public.svc_add_member(o, ca, f, r_fin, 'Financier', null, null);
  perform public.svc_add_member(o, ca, g, r_gest, 'Gestionnaire', null, null);
  -- Taux historiques : 2 800 il y a 20 jours, 2 900 il y a 2 jours.
  insert into public.exchange_rates (company_id, from_currency, to_currency, rate, rate_date, created_by) values
    (ca, 'USD', 'CDF', 2800, current_date - 20, o), (ca, 'USD', 'CDF', 2900, current_date - 2, o);
  perform pg_temp.as_user(o);
  insert into public.depots (company_id, name, created_by) values (ca, 'Dépôt Oïcha', o) returning id into d1;

  -- ---------------------------------------------------------------
  -- 1. Deux caisses en devises différentes (+ banque et Mobile Money)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(f);
  cash_usd := public.save_finance_account(ca, null, jsonb_build_object('name', 'Caisse principale', 'code', 'CP', 'kind', 'caisse', 'currency', 'USD',
    'opening_balance', '1000', 'opening_date', (current_date - 30)::text, 'manager_id', f, 'location', 'Beni', 'low_balance', '100'));
  cash_cdf := public.save_finance_account(ca, null, jsonb_build_object('name', 'Caisse Oïcha', 'kind', 'caisse', 'currency', 'CDF',
    'opening_balance', '500000', 'opening_date', (current_date - 30)::text));
  bank := public.save_finance_account(ca, null, jsonb_build_object('name', 'Banque Equity USD', 'kind', 'banque', 'currency', 'USD',
    'bank_name', 'Equity', 'holder_name', 'Cacao P8 A', 'account_ref', '****1234', 'opening_date', (current_date - 30)::text));
  mm1 := public.save_finance_account(ca, null, jsonb_build_object('name', 'M-Pesa 1', 'kind', 'mobile_money', 'currency', 'USD', 'operator', 'M-Pesa',
    'opening_balance', '200', 'opening_date', (current_date - 30)::text));
  mm2 := public.save_finance_account(ca, null, jsonb_build_object('name', 'Airtel 1', 'kind', 'mobile_money', 'currency', 'USD', 'operator', 'Airtel Money',
    'opening_date', (current_date - 30)::text));
  perform pg_temp.expect(pg_temp.bal(cash_usd), 1000, 'solde initial USD');
  perform pg_temp.expect(pg_temp.bal(cash_cdf), 500000, 'solde initial FC');
  if not pg_temp.fails(format('select public.save_finance_account(%L, %L, %L)', ca, cash_usd, '{"opening_balance":"5000"}'), 'mouvement') then
    raise exception 'ÉCHEC: modification directe du solde';
  end if;
  perform pg_temp.as_user(g);
  if not pg_temp.fails(format('select public.save_finance_account(%L, null, %L)', ca, '{"name":"X","kind":"caisse","currency":"USD"}'), 'finance.cash') then
    raise exception 'ÉCHEC: caisse créée sans permission';
  end if;
  if (select jsonb_array_length(public.finance_accounts(ca))) <> 5 then raise exception 'ÉCHEC: liste des comptes'; end if;
  passed := passed || text 'Test 1 : caisses USD et FC, banque, Mobile Money ; solde jamais modifiable directement';

  -- ---------------------------------------------------------------
  -- 2. Recette (apport de capital) — une entrée d'argent n'est pas un chiffre d'affaires
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(f);
  perform pg_temp.ok(pg_temp.push1(ca, 'finance.entry.create', jsonb_build_object('id', e_cap, 'kind', 'income', 'category', 'apport_capital',
    'amount', '500', 'currency', 'USD', 'counterparty', 'Associé', 'payment', jsonb_build_object('id', gen_random_uuid(), 'account_id', cash_usd, 'amount', '500'))), 'apport');
  perform pg_temp.expect(pg_temp.bal(cash_usd), 1500, 'caisse après apport');
  perform pg_temp.ko(pg_temp.push1(ca, 'finance.entry.create', jsonb_build_object('id', gen_random_uuid(), 'kind', 'income', 'category', 'vente',
    'amount', '100', 'currency', 'USD')), 'sur la vente', 'recette « vente » saisie à la main');
  passed := passed || text 'Test 2 : recette (apport de capital) encaissée ; paiement de vente saisi à la main refusé (double comptage)';

  -- ---------------------------------------------------------------
  -- 3–4. Dépense payée et dépense non payée
  -- ---------------------------------------------------------------
  perform pg_temp.ok(pg_temp.push1(ca, 'finance.entry.create', jsonb_build_object('id', e_fuel, 'kind', 'expense', 'category', 'carburant',
    'amount', '50', 'currency', 'USD', 'depot_id', d1, 'counterparty', 'Station Total',
    'payment', jsonb_build_object('id', gen_random_uuid(), 'account_id', cash_usd, 'amount', '50'))), 'carburant payé');
  perform pg_temp.expect(pg_temp.bal(cash_usd), 1450, 'caisse après dépense payée');
  perform pg_temp.ok(pg_temp.push1(ca, 'finance.entry.create', jsonb_build_object('id', e_rent, 'kind', 'expense', 'category', 'location_depot',
    'amount', '200', 'currency', 'USD', 'due_date', (current_date + 3)::text)), 'loyer non payé');
  perform pg_temp.expect(pg_temp.bal(cash_usd), 1450, 'une dépense non payée ne touche pas la caisse');
  perform pg_temp.expect((select balance from public.finance_entries where id = e_rent), 200, 'dette de fonctionnement');
  perform pg_temp.ko(pg_temp.push1(ca, 'finance.entry.create', jsonb_build_object('id', gen_random_uuid(), 'kind', 'expense', 'category', 'achat_cacao',
    'amount', '100', 'currency', 'USD')), 'achats', 'achat de cacao saisi en dépense');
  passed := passed || text 'Tests 3–4 : dépense payée (−50) ; dépense non payée sans effet sur la trésorerie (dette 200)';

  -- ---------------------------------------------------------------
  -- 5. Paiement partiel d'un fournisseur (module achats, lu par la finance)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  perform pg_temp.ok(pg_temp.push1(ca, 'supplier.create', jsonb_build_object('id', s1, 'name', 'Producteur Mangina')), 'fournisseur');
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p1, 'supplier_id', s1, 'gross_kg', '500', 'tare_kg', '0',
    'unit_price', '2', 'currency', 'USD', 'depot_id', d1,
    'payments', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'amount', '300', 'currency', 'USD', 'method', 'especes', 'account_id', cash_usd)))), 'achat 1 000 USD');
  perform pg_temp.expect((select balance from public.purchases where id = p1), 700, 'reste dû au fournisseur');
  perform pg_temp.expect(pg_temp.bal(cash_usd), 1150, 'caisse après paiement partiel');
  perform pg_temp.expect((select count(*) from public.finance_movements where company_id = ca and entry_id is null and obligation_id is null and loan_id is null
    and transfer_id is null and closing_id is null), 0, 'aucune copie');
  passed := passed || text 'Test 5 : paiement partiel fournisseur (300 sur 1 000), compté une seule fois dans la caisse';

  -- ---------------------------------------------------------------
  -- 6–7. Avance fournisseur puis régularisation sur livraison
  -- ---------------------------------------------------------------
  perform pg_temp.ok(pg_temp.push1(ca, 'advance.create', jsonb_build_object('id', a1, 'supplier_id', s1, 'amount', '200', 'currency', 'USD',
    'method', 'especes', 'account_id', cash_usd, 'reason', 'Avance de campagne')), 'avance 200');
  perform pg_temp.expect(pg_temp.bal(cash_usd), 950, 'la trésorerie baisse au versement de l''avance');
  perform pg_temp.as_user(f);
  r := public.finance_dashboard(ca, null, null, '{}'::jsonb);
  if not exists (select 1 from jsonb_array_elements(r -> 'receivables') e where e ->> 'type' = 'advances' and (e ->> 'amount')::numeric = 200) then
    raise exception 'ÉCHEC: avance non vue comme créance';
  end if;
  perform pg_temp.as_user(o);
  perform pg_temp.ok(pg_temp.push1(ca, 'purchase.create', jsonb_build_object('id', p2, 'supplier_id', s1, 'gross_kg', '250', 'tare_kg', '0',
    'unit_price', '2', 'currency', 'USD', 'depot_id', d1)), 'livraison 500 USD');
  perform pg_temp.ok(pg_temp.push1(ca, 'advance.regularize', jsonb_build_object('id', gen_random_uuid(), 'advance_id', a1, 'purchase_id', p2, 'amount', '200')), 'régularisation');
  perform pg_temp.expect((select balance from public.purchases where id = p2), 300, '500 − avance 200 = 300 à payer');
  perform pg_temp.expect((select remaining_amount from public.supplier_advances where id = a1), 0, 'avance soldée');
  perform pg_temp.expect(pg_temp.bal(cash_usd), 950, 'la régularisation ne fait pas sortir l''argent une 2e fois');
  passed := passed || text 'Tests 6–7 : avance 200 (créance, trésorerie −200) régularisée sur une livraison de 500 → 300 à payer, sans double sortie';

  -- ---------------------------------------------------------------
  -- 8–9. Dette et remboursement partiel
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(f);
  perform pg_temp.ok(pg_temp.push1(ca, 'finance.obligation.create', jsonb_build_object('id', ob1, 'direction', 'payable', 'kind', 'transport',
    'counterparty', 'Transporteur Kasereka', 'amount', '400', 'currency', 'USD', 'due_date', (current_date + 10)::text)), 'dette transport');
  perform pg_temp.ok(pg_temp.push1(ca, 'finance.obligation.pay', jsonb_build_object('id', pay_ob, 'obligation_id', ob1, 'account_id', cash_usd, 'amount', '150')), 'remboursement 150');
  perform pg_temp.ko(pg_temp.push1(ca, 'finance.obligation.pay', jsonb_build_object('id', gen_random_uuid(), 'obligation_id', ob1, 'account_id', cash_usd, 'amount', '300')),
    'dépasse', 'remboursement au-delà du reste');
  perform pg_temp.expect((select balance from public.finance_obligations where id = ob1), 250, 'reste de la dette');
  perform pg_temp.expect(pg_temp.bal(cash_usd), 800, 'caisse après remboursement');
  passed := passed || text 'Tests 8–9 : dette de 400, remboursement partiel de 150 → reste 250 ; dépassement refusé';

  -- ---------------------------------------------------------------
  -- 10–11. Créance client (vente à crédit) et encaissement partiel
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  perform pg_temp.ok(pg_temp.push1(ca, 'customer.create', jsonb_build_object('id', c1, 'name', 'Exportateur Butembo', 'payment_days', '15')), 'client');
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.create', jsonb_build_object('id', v1, 'customer_id', c1, 'depot_id', d1, 'state', 'wet',
    'quantity_kg', '100', 'unit_price', '3', 'currency', 'USD')), 'vente à crédit 300');
  perform pg_temp.expect((select balance from public.customer_receivables where sale_id = v1), 300, 'créance client créée');
  perform pg_temp.expect(pg_temp.bal(cash_usd), 800, 'une vente à crédit n''entre pas en caisse');
  perform pg_temp.ok(pg_temp.push1(ca, 'sale.payment', jsonb_build_object('id', sp1, 'sale_id', v1, 'amount', '100', 'currency', 'USD',
    'method', 'especes', 'account_id', cash_usd)), 'encaissement 100');
  perform pg_temp.expect((select balance from public.customer_receivables where sale_id = v1), 200, 'créance après encaissement');
  perform pg_temp.expect(pg_temp.bal(cash_usd), 900, 'caisse après encaissement');
  passed := passed || text 'Tests 10–11 : créance client de 300, encaissement partiel de 100 → reste 200, caisse +100';

  -- ---------------------------------------------------------------
  -- 12–13. Transferts caisse → banque et Mobile Money → Mobile Money (frais à part)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(f);
  perform pg_temp.ok(pg_temp.push1(ca, 'finance.transfer.create', jsonb_build_object('id', t1, 'from_account_id', cash_usd, 'to_account_id', bank,
    'amount', '300', 'fee', '2', 'reference', 'Dépôt bancaire')), 'caisse → banque');
  perform pg_temp.expect(pg_temp.bal(cash_usd), 598, 'caisse − 300 − 2 de frais');
  perform pg_temp.expect(pg_temp.bal(bank), 300, 'banque + 300');
  perform pg_temp.ok(pg_temp.push1(ca, 'finance.transfer.create', jsonb_build_object('id', t2, 'from_account_id', mm1, 'to_account_id', mm2,
    'amount', '100', 'fee', '1')), 'M-Pesa → Airtel');
  perform pg_temp.expect(pg_temp.bal(mm1), 99, 'M-Pesa 200 − 100 − 1');
  perform pg_temp.expect(pg_temp.bal(mm2), 100, 'Airtel + 100');
  perform pg_temp.expect((select count(*) from public.finance_entries e join public.finance_categories c on c.id = e.category_id
    where e.company_id = ca and e.origin_type = 'transfer' and c.code in ('frais_financiers', 'frais_mobile_money')), 2, 'frais enregistrés en dépenses séparées');
  perform pg_temp.expect((select count(*) from public.finance_entries where company_id = ca and origin_type = 'transfer' and amount in (300, 100)), 0,
    'un transfert n''est ni une recette ni une dépense');
  passed := passed || text 'Tests 12–13 : transferts caisse→banque et Mobile Money→Mobile Money, frais en dépenses séparées, montant transféré hors recettes/dépenses';

  -- ---------------------------------------------------------------
  -- 15. Taux de change historiques (FC → dépense en USD)
  -- ---------------------------------------------------------------
  perform pg_temp.ok(pg_temp.push1(ca, 'finance.entry.create', jsonb_build_object('id', e_com, 'kind', 'expense', 'category', 'communication',
    'amount', '10', 'currency', 'USD', 'entry_date', (current_date - 10)::text)), 'crédit téléphone 10 USD');
  perform pg_temp.ok(pg_temp.push1(ca, 'finance.entry.pay', jsonb_build_object('id', pay_com, 'entry_id', e_com, 'account_id', cash_cdf,
    'amount', '28000', 'moved_at', (current_date - 10)::text)), 'payé 28 000 FC');
  perform pg_temp.as_system();
  insert into public.exchange_rates (company_id, from_currency, to_currency, rate, rate_date, created_by) values (ca, 'USD', 'CDF', 2850, current_date - 12, o);
  perform pg_temp.expect((select exchange_rate from public.finance_movements where id = pay_com), 2800, 'taux du jour de l''opération conservé');
  perform pg_temp.expect((select applied_amount from public.finance_movements where id = pay_com), 10, '28 000 FC = 10 USD');
  perform pg_temp.expect((select currency::text = 'CDF' from public.finance_movements where id = pay_com)::int, 1, 'devise d''origine conservée');
  perform pg_temp.expect(pg_temp.bal(cash_cdf), 472000, 'caisse FC − 28 000');
  passed := passed || text 'Test 15 : taux historique 2 800 conservé (nouveau taux sans effet), devise d''origine FC gardée, 28 000 FC = 10 USD';

  -- Emprunt : capital reçu (pas un revenu) et remboursement capital + intérêts distingués.
  perform pg_temp.as_user(f);
  loan := public.create_loan(ca, jsonb_build_object('source_kind', 'bank', 'lender', 'Banque Equity', 'principal', '1000', 'currency', 'USD',
    'account_id', bank, 'interest_rate', '12', 'duration_months', '5', 'first_due', (current_date + 30)::text, 'received_at', current_date::text));
  perform pg_temp.ok(pg_temp.push1(ca, 'finance.loan.repay', jsonb_build_object('id', gen_random_uuid(), 'loan_id', loan, 'account_id', bank,
    'principal', '200', 'interest', '15')), 'remboursement emprunt');
  perform pg_temp.expect((select balance from public.loans where id = loan), 800, 'capital restant');
  perform pg_temp.expect((select interest_paid from public.loans where id = loan), 15, 'intérêts séparés');
  perform pg_temp.expect(pg_temp.bal(bank), 1085, 'banque 300 + 1 000 − 215');
  perform pg_temp.expect((select count(*) from public.finance_installments where loan_id = loan), 5, 'échéancier');

  -- ---------------------------------------------------------------
  -- 16. Absence de double comptabilisation et résultat cohérent
  -- ---------------------------------------------------------------
  perform pg_temp.as_system();
  perform pg_temp.expect((select count(*) from app.account_ledger(ca) l where l.source_id = p1), 1, 'paiement d''achat lu une seule fois');
  perform pg_temp.expect((select count(*) from app.account_ledger(ca) l where l.id = sp1), 1, 'encaissement lu une seule fois');
  perform pg_temp.expect((select count(*) from app.account_ledger(ca) l where l.id = a1), 1, 'avance lue une seule fois');
  perform pg_temp.as_user(f);
  r := public.income_statement(ca, current_date - 30, current_date, '{}'::jsonb) -> 'by_currency' -> 0;
  perform pg_temp.expect((r ->> 'revenue')::numeric, 300, 'CA = la vente (pas l''apport, pas l''emprunt, pas les encaissements)');
  perform pg_temp.expect((r ->> 'cocoa_acquisition')::numeric, 200, 'coût du cacao vendu 100 kg × 2');
  perform pg_temp.expect((r ->> 'other_attributable')::numeric, 250, 'carburant 50 + loyer du dépôt 200 (payé ou non)');
  perform pg_temp.expect((r ->> 'operating')::numeric, 10, 'communication 10 USD');
  perform pg_temp.expect((r ->> 'financial')::numeric, 18, 'frais 2 + 1 + intérêts 15 (capital exclu)');
  perform pg_temp.expect((r ->> 'net_result')::numeric, -178, 'résultat net estimé');
  passed := passed || text 'Test 16 : chaque paiement lu une seule fois ; résultat = CA − coût du cacao − charges (apport, emprunt et capital remboursé exclus)';

  -- ---------------------------------------------------------------
  -- 18. Synchronisation hors connexion : renvoi sans doublon, conflit signalé
  -- ---------------------------------------------------------------
  t := pg_temp.push1(ca, 'finance.obligation.pay', jsonb_build_object('id', pay_ob, 'obligation_id', ob1, 'account_id', cash_usd, 'amount', '150'));
  if t not like 'duplicate%' then raise exception 'ÉCHEC: renvoi du remboursement → %', t; end if;
  perform pg_temp.expect((select balance from public.finance_obligations where id = ob1), 250, 'dette inchangée après renvoi');
  perform pg_temp.ok(pg_temp.push1(ca, 'finance.entry.create', jsonb_build_object('id', gen_random_uuid(), 'kind', 'expense', 'category', 'manutention',
    'amount', '150', 'currency', 'USD', 'payment', jsonb_build_object('id', gen_random_uuid(), 'account_id', mm1, 'amount', '150'))), 'dépense hors connexion au-delà du solde');
  perform pg_temp.expect((select count(*) from public.finance_movements where account_id = mm1 and conflict), 1, 'conflit de trésorerie signalé');
  if not exists (select 1 from jsonb_array_elements(public.finance_alerts(ca)) a where a ->> 'kind' = 'negative_balance') then
    raise exception 'ÉCHEC: alerte de solde négatif';
  end if;
  passed := passed || text 'Test 18 : renvoi hors connexion sans doublon ; dépense arrivée au-delà du solde enregistrée mais signalée en conflit';

  -- ---------------------------------------------------------------
  -- 14. Clôture de caisse avec écart (en dernier : la journée est ensuite figée)
  -- ---------------------------------------------------------------
  clo := gen_random_uuid();
  perform pg_temp.ko(pg_temp.push1(ca, 'finance.closing.submit', jsonb_build_object('id', gen_random_uuid(), 'account_id', cash_usd, 'declared', '590')),
    'justification', 'écart sans justification');
  perform pg_temp.ok(pg_temp.push1(ca, 'finance.closing.submit', jsonb_build_object('id', clo, 'account_id', cash_usd, 'declared', '590',
    'justification', 'Billet abîmé refusé et monnaie manquante')), 'clôture soumise');
  perform pg_temp.expect((select theoretical from public.cash_closings where id = clo), 598, 'solde théorique');
  perform pg_temp.expect((select gap from public.cash_closings where id = clo), -8, 'écart −8');
  r := public.validate_cash_closing(clo, true, 'Vu avec le caissier');
  perform pg_temp.expect(pg_temp.bal(cash_usd), 590, 'écart régularisé par un mouvement tracé');
  if not pg_temp.fails(format('update public.cash_closings set declared = 600 where id = %L', clo), 'permission denied') then
    raise exception 'ÉCHEC: clôture modifiable';
  end if;
  perform pg_temp.as_system();
  if not pg_temp.fails(format('update public.cash_closings set declared = 600 where id = %L', clo), 'validée') then
    raise exception 'ÉCHEC: clôture validée modifiée';
  end if;
  perform pg_temp.as_user(f);
  perform pg_temp.ko(pg_temp.push1(ca, 'finance.entry.create', jsonb_build_object('id', gen_random_uuid(), 'kind', 'expense', 'category', 'fournitures',
    'amount', '5', 'currency', 'USD', 'payment', jsonb_build_object('id', gen_random_uuid(), 'account_id', cash_usd, 'amount', '5'))), 'clôturé',
    'opération dans une journée clôturée');
  passed := passed || text 'Test 14 : clôture avec écart (598 théorique, 590 compté) justifiée, validée, régularisée par mouvement ; clôture figée';

  -- ---------------------------------------------------------------
  -- 17. Séparation des entreprises
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(x);
  perform pg_temp.expect((select count(*) from public.finance_entries), 0, 'B ne voit pas les dépenses de A');
  perform pg_temp.expect((select count(*) from public.finance_movements), 0, 'B ne voit pas les mouvements de A');
  perform pg_temp.expect((select count(*) from public.loans), 0, 'B ne voit pas les emprunts de A');
  perform pg_temp.ko(pg_temp.push1(ca, 'finance.entry.create', jsonb_build_object('id', gen_random_uuid(), 'kind', 'expense', 'category', 'carburant',
    'amount', '1', 'currency', 'USD')), 'Accès refusé', 'dépense de B dans A');
  perform pg_temp.ko(pg_temp.push1(cb, 'finance.transfer.create', jsonb_build_object('id', gen_random_uuid(), 'from_account_id', cash_usd, 'to_account_id', bank,
    'amount', '1')), 'introuvable', 'transfert de B avec les comptes de A');
  if not pg_temp.fails(format('select public.finance_accounts(%L)', ca), 'Accès refusé') then raise exception 'ÉCHEC: comptes de A lus par B'; end if;
  if not pg_temp.fails(format('select public.account_journal(%L)', cash_usd), 'accès refusé') then raise exception 'ÉCHEC: journal de A lu par B'; end if;
  passed := passed || text 'Test 17 : séparation des données entre entreprises (lecture, écriture, soldes, journaux)';

  -- Rapports et tableau de bord.
  perform pg_temp.as_user(f);
  r := public.finance_report(ca, 'cash_journal', null, null, '{}'::jsonb);
  if jsonb_array_length(r -> 'rows') < 5 then raise exception 'ÉCHEC: journal de caisse'; end if;
  r := public.finance_report(ca, 'supplier_payments', null, null, '{}'::jsonb);
  if jsonb_array_length(r -> 'rows') <> 2 then raise exception 'ÉCHEC: rapport fournisseurs'; end if;
  perform public.finance_report(ca, k, null, null, '{}'::jsonb)
  from unnest(array['bank_journal', 'mobile_journal', 'treasury', 'receipts', 'expenses', 'customer_payments', 'advances', 'debts',
                    'receivables', 'loans', 'transfers', 'results']) k;
  r := public.finance_dashboard(ca, current_date - 30, current_date, '{}'::jsonb);
  if jsonb_array_length(r -> 'balances') < 3 or jsonb_array_length(r -> 'debts') < 3 or jsonb_array_length(r -> 'evolution') < 1 then
    raise exception 'ÉCHEC: tableau de bord financier';
  end if;
  passed := passed || text 'Tableau de bord (soldes, dettes, créances, évolution, alertes) et 14 rapports financiers';

  perform pg_temp.as_system();
  raise exception 'TESTS_OK (%) :: %', array_length(passed, 1), array_to_string(passed, ' | ');
end;
$test$;
