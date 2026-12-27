-- =====================================================================
-- CACAO PROFIT — Test de volumes (Prompt 17 §16). Scénario de charge, pas une garantie de capacité.
-- 10 000 achats, 50 000 mouvements de stock, 10 000 paiements, 400 fournisseurs, 5 dépôts, 9 acheteurs.
-- Lancer avec « npm run test:volumes » (base locale jetable) : le nombre d'achats remplace {{ACHATS}}. Tout est annulé à la fin.
-- =====================================================================
do $test$
declare
  n int := {{ACHATS}}; o uuid := 'c2000000-0000-4000-8000-000000000000'; ca uuid; za uuid; acc uuid; ids uuid[]; deps uuid[]; sups uuid[]; buyers uuid[]; b uuid;
  t0 timestamptz; ms numeric; q record; passed text[] := '{}'; slow text[] := '{}'; k bigint; res jsonb;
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

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, last_sign_in_at)
  select ('c2000000-0000-4000-8000-00000000000' || g)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p17-vol' || g || '@cacao-profit.test', '', '{}',
         jsonb_build_object('full_name', 'Personne ' || g), now(), now(), now() from generate_series(0, 9) g;
  perform pg_temp.as_user(o);
  ca := public.create_company('Cacao Volumes', 'entreprise', 'USD');
  insert into public.zones (company_id, name, code, created_by) values (ca, 'Oïcha', 'OIC', o) returning id into za;
  acc := (public.save_finance_account(ca, null, jsonb_build_object('name', 'Caisse', 'kind', 'caisse', 'currency', 'USD', 'opening_balance', '1000', 'opening_date', (current_date - 400)::text)))::text::uuid;
  perform pg_temp.as_system();
  for i in 1..9 loop
    b := ('c2000000-0000-4000-8000-00000000000' || i)::uuid;
    perform public.svc_add_member(o, ca, b, (select id from public.roles where company_id = ca and code = 'acheteur'), 'A', null, null);
    buyers := buyers || b;
  end loop;
  -- Formule la plus large : la limite d'achats par formule est vérifiée ailleurs (012_billing).
  update public.company_subscriptions set plan_code = 'premium' where company_id = ca;
  with d as (insert into public.depots (company_id, name, zone_id, created_by) select ca, 'Dépôt ' || g, za, o from generate_series(1, 2) g returning id) select array_agg(id) into deps from d;
  with s as (insert into public.suppliers (id, company_id, code, name, zone_id) select gen_random_uuid(), ca, 'VOL-' || g, 'Planteur ' || g, za from generate_series(1, 400) g returning id) select array_agg(id) into sups from s;
  t0 := clock_timestamp();
  with p as (insert into public.purchases (id, company_id, number, purchased_at, supplier_id, zone_id, buyer_id, depot_id, gross_kg, unit_price, currency, total_amount, price_level)
    select gen_random_uuid(), ca, 'VOL-' || g, now() - (g % 365) * interval '1 day', sups[1 + g % 400], za, buyers[1 + g % 9], deps[1 + g % 2], 50, 2, 'USD', 100, 'no_rule' from generate_series(1, n) g returning id)
  select array_agg(id) into ids from p;
  insert into public.purchase_payments (id, company_id, purchase_id, paid_at, amount, currency, amount_applied, method, paid_by, account_id)
  select gen_random_uuid(), ca, ids[g], now() - (g % 365) * interval '1 day', 60, 'USD', 60, 'especes', buyers[1 + g % 9], acc from generate_series(1, n) g;
  insert into public.stock_movements (company_id, depot_id, state, kind, quantity_kg, source_key, moved_at)
  select ca, deps[1 + g % 2], 'dry', 'adjustment', case when g % 2 = 0 then 3 else 1 end, 'vol:' || g, now() - (g % 365) * interval '1 day' from generate_series(1, n * 4) g;
  ms := extract(epoch from clock_timestamp() - t0) * 1000;
  select count(*) into k from public.stock_movements where company_id = ca;
  passed := passed || format('Volume : %s achats, %s mouvements de stock, %s paiements, 400 fournisseurs (créés en %s s)', n, k, n, round(ms / 1000));
  if k <> n * 5 then raise exception 'ÉCHEC: % mouvements', k; end if;
  analyze public.purchases; analyze public.purchase_payments; analyze public.stock_movements; analyze public.suppliers;

  for q in select * from (values
    (o, 'accueil', format('select public.home_summary(%L)', ca)),
    (o, 'tableau de bord (90 jours)', format('select public.analytics_dashboard(%L, current_date - 90, current_date)', ca)),
    (o, 'tableau de bord (1 an)', format('select public.analytics_dashboard(%L, current_date - 365, current_date)', ca)),
    (o, 'finances (30 jours)', format('select public.finance_dashboard(%L, current_date - 30, current_date)', ca)),
    (o, 'comptes et soldes', format('select public.finance_accounts(%L)', ca)),
    (o, 'stock par dépôt', format('select to_jsonb(count(x)) from public.stock_overview(%L) x', ca)),
    (o, 'performance des acheteurs (1 an)', format('select to_jsonb(count(x)) from public.buyer_performance(%L, current_date - 365, current_date) x', ca)),
    (o, 'comparaison des fournisseurs (1 an)', format('select to_jsonb(count(x)) from public.intelligence_suppliers(%L, current_date - 365, current_date) x', ca)),
    (o, 'comparaison des zones (1 an)', format('select to_jsonb(count(x)) from public.intelligence_zones(%L, current_date - 365, current_date) x', ca)),
    (o, 'liste des achats (1 000)', format('select to_jsonb(count(*)) from (select * from public.purchases where company_id = %L order by purchased_at desc limit 1000) x', ca)),
    (o, 'mouvements de stock (500)', format('select to_jsonb(count(*)) from (select * from public.stock_movements where company_id = %L order by moved_at desc limit 500) x', ca)),
    (buyers[1], 'achats d''un acheteur', format('select to_jsonb(count(*)) from (select * from public.purchases where company_id = %L order by purchased_at desc limit 1000) x', ca)),
    (buyers[1], 'accueil d''un acheteur', format('select public.home_summary(%L)', ca)),
    (o, 'enregistrement d''un achat', format('select public.sync_push(%L::jsonb, %L)', jsonb_build_array(jsonb_build_object('id', ids[1], 'company_id', ca, 'type', 'purchase.create', 'created_at', now(), 'depends_on', '[]'::jsonb,
      'payload', jsonb_build_object('id', gen_random_uuid(), 'zone_id', za, 'supplier_id', sups[1], 'gross_kg', '10', 'unit_price', '2', 'currency', 'USD'))), 't'))
  ) v(who, label, sql) loop
    perform pg_temp.as_user(q.who);
    t0 := clock_timestamp();
    execute q.sql into res;
    ms := round(extract(epoch from clock_timestamp() - t0) * 1000);
    passed := passed || format('%s : %s ms', q.label, ms);
    if q.label like 'enregistrement%' and res -> 0 ->> 'status' <> 'applied' then raise exception 'ÉCHEC: achat refusé %', res; end if;
    if ms > 2000 then slow := slow || format('%s %s ms', q.label, ms); end if;
  end loop;
  if cardinality(slow) > 0 then raise exception 'ÉCHEC: trop lent : % || %', array_to_string(slow, ', '), array_to_string(passed, ' | '); end if;
  raise exception 'TESTS_OK (%) :: %', cardinality(passed), array_to_string(passed, ' | ');
end;
$test$;
