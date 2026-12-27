-- =====================================================================
-- CACAO PROFIT — Tests du Prompt 13 : abonnements, tarifs, paiements, factures et
-- administration commerciale KING TECH SOLUTIONS (les 16 contrôles demandés au §15).
-- Tout est annulé à la fin (exception TESTS_OK) : aucun prix ni client de test n'est conservé.
-- =====================================================================
do $test$
declare
  k   uuid := 'ad000000-0000-4000-8000-000000000001'; -- administrateur KING TECH
  kr  uuid := 'ad000000-0000-4000-8000-000000000002'; -- administrateur KING TECH, consultation seule
  o   uuid := 'ad000000-0000-4000-8000-000000000003'; -- propriétaire entreprise A
  g   uuid := 'ad000000-0000-4000-8000-000000000004'; -- gestionnaire de A
  i   uuid := 'ad000000-0000-4000-8000-000000000005'; -- acheteur indépendant
  u1  uuid := 'ad000000-0000-4000-8000-000000000006';
  u2  uuid := 'ad000000-0000-4000-8000-000000000007';
  ca uuid; ci uuid; r_gest uuid; r_obs uuid; d1 uuid; ord uuid; ord2 uuid; pay uuid; pay2 uuid; promo uuid; v_end timestamptz; v_old timestamptz;
  r jsonb; t text; n int;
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
  create function pg_temp.expect(p_got numeric, p_want numeric, p_what text) returns void language plpgsql as $f$
  begin
    if p_got is distinct from p_want then raise exception 'ÉCHEC: % : attendu %, obtenu %', p_what, p_want, p_got; end if;
  end $f$;
  create function pg_temp.expect_text(p_got text, p_want text, p_what text) returns void language plpgsql as $f$
  begin
    if p_got is distinct from p_want then raise exception 'ÉCHEC: % : attendu %, obtenu %', p_what, p_want, p_got; end if;
  end $f$;

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, last_sign_in_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, '', '{}', jsonb_build_object('full_name', u.name), now(), now(), now()
  from (values (k, 'p13-k@cacao-profit.test', 'Admin KTS'), (kr, 'p13-kr@cacao-profit.test', 'Lecteur KTS'), (o, 'p13-o@cacao-profit.test', 'Propriétaire A'),
               (g, 'p13-g@cacao-profit.test', 'Gestionnaire A'), (i, 'p13-i@cacao-profit.test', 'Acheteur indépendant'),
               (u1, 'p13-u1@cacao-profit.test', 'Membre 1'), (u2, 'p13-u2@cacao-profit.test', 'Membre 2')) u(id, email, name);
  insert into public.platform_admins (user_id) values (k);
  insert into public.platform_admins (user_id, permissions) values (kr, array['billing.read']);
  -- Repères indépendants des réglages réels de production.
  update public.billing_settings set trial_days = 30, trial_plan = 'essai', grace_days = 7;

  -- 1. Création d'une formule (administrateur autorisé uniquement)
  perform pg_temp.as_user(k);
  perform public.admin_plan_save('test_mini', jsonb_build_object('name', 'Test Mini', 'max_users', 2, 'max_depots', 1, 'max_zones', 1,
    'features', jsonb_build_array('company.read', 'subscription.manage', 'depots.manage', 'zones.manage', 'users.read', 'users.create', 'suppliers.read', 'reports.operational')));
  perform public.admin_plan_save('test_maxi', jsonb_build_object('name', 'Test Maxi', 'max_users', 50, 'max_depots', 20, 'excluded_features', jsonb_build_array('intelligence.analyses')));
  perform public.admin_price_save('test_mini', 'month', 'USD', 10);
  perform public.admin_price_save('test_mini', 'year', 'USD', 100);
  perform public.admin_price_save('test_mini', 'month', 'CDF', 28000);
  perform public.admin_price_save('test_maxi', 'month', 'USD', 40);
  if not pg_temp.fails($q$select public.admin_plan_save('x_bad', '{"name":"Erreur","features":["inconnue.x"]}')$q$, 'Fonctionnalité inconnue') then raise exception 'ÉCHEC: fonctionnalité inconnue acceptée'; end if;
  perform pg_temp.as_user(kr);
  if not pg_temp.fails($q$select public.admin_price_save('test_mini', 'month', 'USD', 1)$q$, 'billing.plans') then raise exception 'ÉCHEC: tarif modifiable en consultation seule'; end if;
  passed := passed || text 'Test 1 : formules et prix (USD et FC) créés par l''administration autorisée ; consultation seule refusée';

  -- 2. Période d'essai automatique ; historique ; membres couverts par l'entreprise
  perform pg_temp.as_user(o);
  ca := public.create_company('Cacao P13 A', 'entreprise', 'USD');
  perform pg_temp.as_user(i);
  ci := public.create_company('Kasereka Indépendant', 'individuel', 'CDF');
  perform pg_temp.as_system();
  perform pg_temp.expect((select extract(day from current_period_end - now())::numeric from public.company_subscriptions where company_id = ca), 30, 'essai de 30 jours');
  perform pg_temp.expect((select count(*) from public.billing_subscriptions where company_id = ca and kind = 'trial' and status = 'trial'), 1, 'essai historisé');
  select id into r_gest from public.roles where company_id = ca and code = 'gestionnaire';
  select id into r_obs from public.roles where company_id = ca and code = 'observateur';
  perform public.svc_add_member(o, ca, g, r_gest, 'Gestion', null, null);
  perform pg_temp.as_user(g);
  if not (select writable from public.my_companies() where company_id = ca) then raise exception 'ÉCHEC: membre non couvert par l''abonnement de l''entreprise'; end if;
  if not pg_temp.fails(format('select public.billing_subscribe(%L, %L, %L, %L)', ca, 'test_mini', 'month', 'USD'), 'propriétaire') then raise exception 'ÉCHEC: souscription par un gestionnaire'; end if;
  perform pg_temp.expect(jsonb_array_length(public.billing_overview(ca) -> 'payments'), 0, 'historique commercial masqué au gestionnaire');
  passed := passed || text 'Test 2 : essai de 30 jours automatique ; les membres sont couverts sans payer ; seul le propriétaire souscrit';

  -- 3. Souscription individuelle (FC) et entreprise (USD)
  perform pg_temp.as_user(i);
  r := public.billing_subscribe(ci, 'test_mini', 'month', 'CDF');
  perform pg_temp.expect((r ->> 'amount_due')::numeric, 28000, 'montant individuel en FC');
  if not pg_temp.fails(format('select public.billing_subscribe(%L, %L, %L, %L)', ci, 'test_maxi', 'month', 'CDF'), 'pas proposée') then raise exception 'ÉCHEC: prix absent accepté'; end if;
  perform pg_temp.as_user(o);
  r := public.billing_subscribe(ca, 'test_mini', 'month', 'USD');
  ord := (r ->> 'id')::uuid;
  perform pg_temp.expect_text(r ->> 'status', 'pending_payment', 'commande en attente');
  perform pg_temp.expect_text((select plan_code from public.my_companies() where company_id = ca), 'essai', 'pas d''activation sans paiement');
  passed := passed || text 'Test 3 : souscriptions individuelle (FC) et entreprise (USD) en attente de paiement, aucun accès donné avant confirmation';

  -- 4. Paiement déclaré = en attente ; référence obligatoire ; doubles paiements refusés
  if not pg_temp.fails(format('select public.billing_declare_payment(%L, %L, %L, null, current_date)', ca, ord, 'mobile_money'), 'référence') then raise exception 'ÉCHEC: référence manquante acceptée'; end if;
  pay := (public.billing_declare_payment(ca, ord, 'mobile_money', 'MP-TEST-0001', current_date) ->> 'id')::uuid;
  if not pg_temp.fails(format('select public.billing_declare_payment(%L, %L, %L, %L, current_date)', ca, ord, 'mobile_money', 'MP-TEST-0002'), 'déjà été déclaré') then raise exception 'ÉCHEC: deux paiements pour une commande'; end if;
  if not pg_temp.fails(format('select public.admin_payment_confirm(%L)', pay), 'KING TECH') then raise exception 'ÉCHEC: client qui confirme son paiement'; end if;
  perform pg_temp.as_user(i);
  if not pg_temp.fails(format('select public.billing_declare_payment(%L, %L, %L, %L, current_date)', ci, (select (x ->> 'id') from jsonb_array_elements(public.billing_overview(ci) -> 'orders') x where x ->> 'status' = 'pending_payment'), 'mobile_money', ' mp-test-0001 '), 'déjà été déclaré') then
    raise exception 'ÉCHEC: même référence utilisée deux fois'; end if;
  perform pg_temp.as_system();
  perform pg_temp.expect_text((select status from public.billing_payments where id = pay), 'pending', 'paiement non confirmé');
  perform pg_temp.expect_text((select status::text from public.company_subscriptions where company_id = ca), 'trial', 'abonnement inchangé');
  passed := passed || text 'Test 4 : paiement déclaré en attente, jamais confirmé par le client ; double paiement et référence réutilisée refusés';

  -- 5. Refus d'un paiement non vérifié
  perform pg_temp.as_user(kr);
  if not pg_temp.fails(format('select public.admin_payment_reject(%L, %L)', pay, 'Introuvable'), 'billing.payments') then raise exception 'ÉCHEC: refus sans permission'; end if;
  perform pg_temp.as_user(k);
  if not pg_temp.fails(format('select public.admin_payment_reject(%L, %L)', pay, ''), 'motif') then raise exception 'ÉCHEC: refus sans motif'; end if;
  perform public.admin_payment_reject(pay, 'Transaction introuvable');
  if not pg_temp.fails(format('select public.admin_payment_confirm(%L)', pay), 'déjà été traité') then raise exception 'ÉCHEC: paiement refusé puis confirmé'; end if;
  perform pg_temp.as_system();
  perform pg_temp.expect_text((select status::text from public.company_subscriptions where company_id = ca), 'trial', 'pas d''activation après refus');
  perform pg_temp.expect((select count(*) from public.notifications where user_id = o and code = 'payment.rejected'), 1, 'client prévenu du refus');
  passed := passed || text 'Test 5 : paiement refusé avec motif, client prévenu, aucun abonnement activé';

  -- 6. Confirmation : activation, une seule fois ; 7. facture et reçu numérotés, non modifiables
  perform pg_temp.as_user(o);
  pay := (public.billing_declare_payment(ca, ord, 'mobile_money', 'MP-TEST-0003', current_date) ->> 'id')::uuid;
  perform pg_temp.as_user(k);
  perform public.admin_payment_confirm(pay);
  if not pg_temp.fails(format('select public.admin_payment_confirm(%L)', pay), 'déjà été traité') then raise exception 'ÉCHEC: double confirmation'; end if;
  perform pg_temp.as_system();
  select current_period_end into v_end from public.company_subscriptions where company_id = ca and status = 'active' and plan_code = 'test_mini';
  if v_end is distinct from now() + interval '1 month' then raise exception 'ÉCHEC: échéance % ', v_end; end if;
  perform pg_temp.expect((select count(*) from public.billing_admin_log where action = 'payment.confirm' and company_id = ca), 1, 'validation journalisée');
  passed := passed || text 'Test 6 : paiement confirmé → abonnement actif un mois ; double confirmation impossible ; validation journalisée';
  perform pg_temp.as_user(o);
  r := public.billing_overview(ca) -> 'invoices' -> 0;
  if r ->> 'number' !~ '^FAC-[0-9]{4}-[0-9]{5}$' or r ->> 'receipt_number' !~ '^REC-[0-9]{4}-[0-9]{5}$' or r -> 'seller' ->> 'name' is null
     or r -> 'customer' ->> 'name' <> 'Cacao P13 A' or (r ->> 'amount')::numeric <> 10 or r ->> 'payment_reference' <> 'MP-TEST-0003' then raise exception 'ÉCHEC: facture %', r; end if;
  perform pg_temp.as_system();
  if not pg_temp.fails(format('update public.billing_invoices set amount = 1 where company_id = %L', ca), 'ne peut pas être modifiée') then raise exception 'ÉCHEC: facture modifiée'; end if;
  if not pg_temp.fails(format('delete from public.billing_invoices where company_id = %L', ca), 'ne peut pas être supprimée') then raise exception 'ÉCHEC: facture supprimée'; end if;
  passed := passed || text 'Test 7 : facture et reçu numérotés avec vendeur, client, période et référence ; ni modifiables ni supprimables';

  -- 8. Hausse de tarif : les anciens abonnements gardent leur prix
  perform pg_temp.as_user(k);
  perform public.admin_price_save('test_mini', 'month', 'USD', 15);
  perform pg_temp.as_system();
  perform pg_temp.expect((select price_amount from public.company_subscriptions where company_id = ca), 10, 'prix souscrit conservé');
  perform pg_temp.expect((select amount from public.billing_invoices where company_id = ca), 10, 'facture inchangée');
  perform pg_temp.expect((select count(*) from public.plan_price_history where plan_code = 'test_mini' and old_amount = 10 and new_amount = 15 and changed_by = k), 1, 'hausse historisée');
  passed := passed || text 'Test 8 : hausse de tarif 10 → 15 historisée, abonnement et facture existants inchangés à 10';

  -- 9. Fonctionnalités de la formule contrôlées côté serveur ; 10. limites
  perform pg_temp.as_user(o);
  if 'sales.create' = any ((select permissions from public.my_companies() where company_id = ca)::text[]) then raise exception 'ÉCHEC: fonctionnalité hors formule affichée'; end if;
  if not pg_temp.fails(format('select public.allocate_budget(%L, %L, 10, %L, %L)', ca, g, 'USD', 'Hors formule'), 'pas incluse dans votre formule') then raise exception 'ÉCHEC: fonctionnalité payante contournée'; end if;
  passed := passed || text 'Test 9 : fonctionnalité hors formule masquée et refusée par le serveur avec un message clair';
  insert into public.depots (company_id, name, created_by) values (ca, 'Dépôt 1', o) returning id into d1;
  if not pg_temp.fails(format('insert into public.depots (company_id, name, created_by) values (%L, %L, %L)', ca, 'Dépôt 2', o), 'Limite de votre formule') then raise exception 'ÉCHEC: deuxième dépôt accepté'; end if;
  perform pg_temp.as_system();
  if not pg_temp.fails(format('select public.svc_add_member(%L, %L, %L, %L, %L, null, null)', o, ca, u1, r_obs, 'Trop'), 'Limite de votre formule') then raise exception 'ÉCHEC: troisième utilisateur accepté'; end if;
  passed := passed || text 'Test 10 : 2e dépôt et 3e utilisateur bloqués par la limite de la formule';

  -- 11. Renouvellement anticipé : prolonge l'échéance, aucun jour perdu
  perform pg_temp.as_user(o);
  r := public.billing_subscribe(ca, 'test_mini', 'month', 'USD');
  perform pg_temp.expect((r ->> 'amount_due')::numeric, 15, 'nouveau tarif au renouvellement');
  ord2 := (r ->> 'id')::uuid;
  pay2 := (public.billing_declare_payment(ca, ord2, 'cash', null, current_date) ->> 'id')::uuid;
  if not pg_temp.fails(format('select public.billing_subscribe(%L, %L, %L, %L)', ca, 'test_mini', 'month', 'USD'), 'en cours de vérification') then raise exception 'ÉCHEC: nouvelle commande pendant une vérification'; end if;
  perform pg_temp.as_user(k);
  perform public.admin_payment_confirm(pay2);
  perform pg_temp.as_system();
  if (select current_period_end from public.company_subscriptions where company_id = ca) is distinct from v_end + interval '1 month' then raise exception 'ÉCHEC: jours perdus au renouvellement'; end if;
  perform pg_temp.expect_text((select kind from public.billing_subscriptions where id = ord2), 'renewal', 'renouvellement historisé');
  passed := passed || text 'Test 11 : renouvellement payé à l''avance → échéance prolongée d''un mois, sans jour perdu';

  -- 12. Codes promotionnels : réduction, une fois par client, dates, maximum d'utilisations
  perform pg_temp.as_user(k);
  promo := public.admin_promotion_save(null, jsonb_build_object('code', 'test20', 'description', 'Lancement', 'kind', 'percent', 'value', 20, 'max_uses', 1, 'periods', jsonb_build_array('year')));
  perform public.admin_promotion_save(null, jsonb_build_object('code', 'TESTFINI', 'description', 'Terminé', 'kind', 'fixed', 'value', 5, 'currency', 'USD', 'starts_at', now() - interval '9 days', 'ends_at', now() - interval '1 day'));
  perform pg_temp.as_user(o);
  if not pg_temp.fails(format('select public.billing_subscribe(%L, %L, %L, %L, %L)', ca, 'test_mini', 'year', 'USD', 'TESTFINI'), 'expiré') then raise exception 'ÉCHEC: code expiré accepté'; end if;
  if not pg_temp.fails(format('select public.billing_subscribe(%L, %L, %L, %L, %L)', ca, 'test_mini', 'month', 'USD', 'TEST20'), 'cette durée') then raise exception 'ÉCHEC: condition de durée ignorée'; end if;
  r := public.billing_subscribe(ca, 'test_mini', 'year', 'USD', ' test20 ');
  perform pg_temp.expect((r ->> 'amount_due')::numeric, 80, 'réduction de 20 %');
  perform pg_temp.as_user(k);
  perform public.admin_price_save('test_mini', 'year', 'CDF', 250000);
  perform pg_temp.as_user(i);
  if not pg_temp.fails(format('select public.billing_subscribe(%L, %L, %L, %L, %L)', ci, 'test_mini', 'year', 'CDF', 'TEST20'), 'nombre maximum') then raise exception 'ÉCHEC: maximum d''utilisations dépassé'; end if;
  perform pg_temp.as_user(o);
  perform public.billing_cancel_order(ca, (r ->> 'id')::uuid);
  passed := passed || text 'Test 12 : code −20 % (100 → 80 USD) ; code expiré, durée non prévue et maximum d''utilisations refusés';

  -- 13. Expiration : tolérance, puis 14. consultation seule sans perte de données
  perform pg_temp.as_system();
  update public.company_subscriptions set current_period_end = now() - interval '2 days' where company_id = ca;
  perform app.billing_scan();
  perform pg_temp.expect_text((select status::text from public.company_subscriptions where company_id = ca), 'past_due', 'période de tolérance');
  perform pg_temp.expect((select count(*) from public.notifications where user_id = o and code = 'subscription.expired'), 1, 'propriétaire prévenu');
  perform pg_temp.as_user(o);
  if not (select writable from public.my_companies() where company_id = ca) then raise exception 'ÉCHEC: bloqué pendant la tolérance'; end if;
  passed := passed || text 'Test 13 : abonnement échu → tolérance de 7 jours, travail encore possible, propriétaire prévenu';
  perform pg_temp.as_system();
  update public.company_subscriptions set current_period_end = now() - interval '8 days' where company_id = ca;
  perform pg_temp.as_user(o);
  if (select writable from public.my_companies() where company_id = ca) then raise exception 'ÉCHEC: tolérance dépassée encore inscriptible'; end if;
  perform pg_temp.as_system();
  perform app.billing_scan();
  perform pg_temp.expect_text((select status::text from public.company_subscriptions where company_id = ca), 'expired', 'expiré après tolérance');
  perform pg_temp.as_user(o);
  if not exists (select 1 from public.depots where company_id = ca) then raise exception 'ÉCHEC: données supprimées ou illisibles'; end if;
  begin
    update public.depots set name = 'Modifié' where id = d1;
    get diagnostics n = row_count;
  exception when insufficient_privilege then n := 0;
  end;
  perform pg_temp.expect(n, 0, 'écriture bloquée en consultation seule');
  r := public.billing_subscribe(ca, 'test_mini', 'month', 'USD');
  pay := (public.billing_declare_payment(ca, (r ->> 'id')::uuid, 'bank_deposit', 'BORD-777', current_date) ->> 'id')::uuid;
  perform pg_temp.as_user(k);
  perform public.admin_payment_confirm(pay);
  perform pg_temp.as_user(o);
  if not (select writable from public.my_companies() where company_id = ca) then raise exception 'ÉCHEC: réouverture après paiement'; end if;
  passed := passed || text 'Test 14 : après la tolérance → consultation seule, données conservées ; un paiement confirmé rouvre l''espace';

  -- 15. Suspension par KING TECH, tableau de bord : encaissé ≠ en attente ≠ remboursé
  perform pg_temp.as_user(k);
  perform public.admin_subscription_action(ca, 'suspend', 'Contrôle');
  perform pg_temp.as_user(o);
  if (select writable from public.my_companies() where company_id = ca) then raise exception 'ÉCHEC: suspendu mais inscriptible'; end if;
  if not pg_temp.fails(format('select public.billing_subscribe(%L, %L, %L, %L)', ca, 'test_mini', 'month', 'USD'), 'suspendu') then raise exception 'ÉCHEC: suspension contournée'; end if;
  perform pg_temp.as_user(k);
  perform public.admin_subscription_action(ca, 'reactivate', 'Contrôle terminé');
  perform pg_temp.as_user(i);
  perform public.billing_subscribe(ci, 'test_mini', 'month', 'CDF');
  perform public.billing_declare_payment(ci, (select (x ->> 'id')::uuid from jsonb_array_elements(public.billing_overview(ci) -> 'orders') x where x ->> 'status' = 'pending_payment'), 'mobile_money', 'MP-TEST-0009', current_date);
  perform pg_temp.as_user(kr);
  r := public.admin_billing_dashboard(jsonb_build_object('plan', 'test_mini'));
  perform pg_temp.expect((r -> 'money' -> 'USD' ->> 'collected')::numeric, 40, 'encaissé USD (10 + 15 + 15)');
  perform pg_temp.expect((r -> 'money' -> 'CDF' ->> 'collected')::numeric, 0, 'en attente non compté comme encaissé');
  perform pg_temp.expect((r -> 'money' -> 'CDF' ->> 'pending')::numeric, 28000, 'en attente FC');
  perform pg_temp.expect((r -> 'money' -> 'USD' ->> 'mrr')::numeric, 15, 'MRR');
  perform pg_temp.expect((r -> 'money' -> 'USD' ->> 'arr')::numeric, 180, 'ARR');
  perform pg_temp.expect((r ->> 'new_subscribers')::numeric, 1, 'nouveaux abonnés');
  perform pg_temp.expect((r ->> 'renewals')::numeric, 2, 'renouvellements');
  perform pg_temp.as_user(k);
  perform public.admin_payment_refund(pay, 'Geste commercial', true);
  r := public.admin_billing_dashboard(jsonb_build_object('plan', 'test_mini'));
  perform pg_temp.expect((r -> 'money' -> 'USD' ->> 'collected')::numeric, 25, 'remboursement retiré de l''encaissé');
  perform pg_temp.expect((r -> 'money' -> 'USD' ->> 'refunded')::numeric, 15, 'remboursé distinct');
  passed := passed || text 'Test 15 : suspension effective ; encaissé, en attente et remboursé distincts ; MRR 15 et ARR 180 USD exacts';

  -- 16. Isolation : clients ↔ administration, et administration ↔ données opérationnelles
  perform pg_temp.as_user(o);
  foreach t in array array['admin_billing_config()', 'admin_customers()', 'admin_payments()', 'admin_billing_dashboard()', 'admin_billing_log()'] loop
    if not pg_temp.fails('select public.' || t, 'KING TECH') then raise exception 'ÉCHEC: % accessible à un client', t; end if;
  end loop;
  foreach t in array array['billing_payments', 'billing_subscriptions', 'billing_invoices', 'billing_promotions', 'billing_admin_log', 'plan_prices', 'billing_settings', 'platform_admins'] loop
    if not pg_temp.fails('select * from public.' || t, 'permission denied') then raise exception 'ÉCHEC: table % lisible', t; end if;
  end loop;
  if not pg_temp.fails(format('select public.billing_overview(%L)', ci), 'Accès refusé') then raise exception 'ÉCHEC: abonnement d''un autre client visible'; end if;
  if not pg_temp.fails(format('select app.billing_confirm(%L)', pay), 'permission denied') then raise exception 'ÉCHEC: confirmation interne appelable'; end if;
  if not pg_temp.fails(format('select public.billing_provider_event(%L, %L, %L, %L, 1, %L, true)', 'x', 'y', ord, 'cash', 'USD'), 'permission denied') then raise exception 'ÉCHEC: événement prestataire appelable'; end if;
  perform pg_temp.expect(jsonb_array_length(public.platform_me() -> 'permissions'), 0, 'client sans droit d''administration');
  perform pg_temp.as_user(k);
  perform pg_temp.expect((select count(*) from public.depots where company_id = ca) + (select count(*) from public.zones where company_id = ca)
    + (select count(*) from public.purchases) + (select count(*) from public.suppliers), 0, 'KING TECH ne voit pas les données opérationnelles');
  perform pg_temp.as_system();
  if not pg_temp.fails(format('select public.billing_provider_event(%L, %L, %L, %L, 1, %L, true)', 'faux', 'z1', ord, 'mobile_money', 'USD'), 'non configuré') then raise exception 'ÉCHEC: faux prestataire accepté'; end if;
  passed := passed || text 'Test 16 : clients sans accès à l''administration ni aux autres clients ; KING TECH sans accès aux données opérationnelles';

  raise exception 'TESTS_OK (%) :: %', cardinality(passed), array_to_string(passed, ' | ');
end
$test$;
