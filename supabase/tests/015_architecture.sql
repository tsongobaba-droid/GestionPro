-- =====================================================================
-- CACAO PROFIT — Tests du Prompt 16 : index, règles d'accès rapides, opérations tout ou rien, doublons,
-- rapidité avec 4 000 achats, pannes sans donnée personnelle.
-- =====================================================================
do $test$
declare
  o uuid := 'af000000-0000-4000-8000-000000000001'; b uuid := 'af000000-0000-4000-8000-000000000002'; m uuid := 'af000000-0000-4000-8000-000000000003';
  f uuid := 'af000000-0000-4000-8000-000000000004'; x uuid := 'bf000000-0000-4000-8000-000000000001';
  s1 uuid := '01af0000-0000-7000-8000-000000000001'; ca uuid; d1 uuid; d2 uuid; za uuid; r jsonb; t text; p uuid; k uuid; op jsonb; n int; t0 timestamptz; ms1 numeric; ms2 numeric; ms3 numeric;
  passed text[] := '{}';
  sample uuid[];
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
  from (values (o, 'p15-o@cacao-profit.test', 'Propriétaire'), (b, 'p15-b@cacao-profit.test', 'Acheteur'), (m, 'p15-m@cacao-profit.test', 'Magasinier'), (f, 'p15-f@cacao-profit.test', 'Finances'), (x, 'p15-x@cacao-profit.test', 'Autre')) u(id, email, name);
  perform pg_temp.as_user(o);
  ca := public.create_company('Cacao P15', 'entreprise', 'USD');
  perform pg_temp.as_system();
  perform public.svc_add_member(o, ca, b, (select id from public.roles where company_id = ca and code = 'acheteur'), 'A', null, null);
  perform public.svc_add_member(o, ca, m, (select id from public.roles where company_id = ca and code = 'magasinier'), 'M', null, null);
  perform public.svc_add_member(o, ca, f, (select id from public.roles where company_id = ca and code = 'responsable_financier'), 'F', null, null);
  perform pg_temp.as_user(o);
  insert into public.depots (company_id, name, created_by) values (ca, 'Beni', o) returning id into d1;
  insert into public.depots (company_id, name, created_by) values (ca, 'Butembo', o) returning id into d2;
  insert into public.zones (company_id, name, code, created_by) values (ca, 'Oïcha', 'OIC', o) returning id into za;
  perform public.assign_depot(ca, m, d2, true, null);
  perform public.save_finance_account(ca, null, jsonb_build_object('name', 'Caisse USD', 'kind', 'caisse', 'currency', 'USD', 'opening_balance', '1000', 'opening_date', current_date::text));
  perform public.save_finance_account(ca, null, jsonb_build_object('name', 'Caisse FC', 'kind', 'caisse', 'currency', 'CDF', 'opening_balance', '500000', 'opening_date', current_date::text));
  perform public.sync_push(jsonb_build_array(jsonb_build_object('id', s1, 'company_id', ca, 'type', 'supplier.create', 'created_at', now(), 'payload', jsonb_build_object('id', s1, 'name', 'Planteur', 'zone_id', za), 'depends_on', '[]'::jsonb)), 't');

  -- 1. Règles permanentes : elles échoueront si une future mise à jour les oublie
  perform pg_temp.as_system();
  select string_agg(q.t || '.' || q.col, ', ') into t from (
    select c.conrelid, c.conrelid::regclass::text t, (select a.attname::text from pg_attribute a where a.attrelid = c.conrelid and a.attnum = c.conkey[array_length(c.conkey, 1)]) col
    from pg_constraint c where c.contype = 'f' and c.connamespace = 'public'::regnamespace) q
  where q.col <> 'company_id' and q.col !~ '_by$' and not exists (
    select 1 from pg_index i where i.indrelid = q.conrelid and (
      (select attname from pg_attribute where attrelid = i.indrelid and attnum = i.indkey[0]) = q.col
      or ((select attname from pg_attribute where attrelid = i.indrelid and attnum = i.indkey[0]) = 'company_id'
        and (select attname from pg_attribute where attrelid = i.indrelid and attnum = i.indkey[1]) = q.col)));
  if t is not null then raise exception 'ÉCHEC: liaison sans index : %', t; end if;
  select string_agg(tablename || '.' || policyname, ', ') into t from pg_policies where schemaname = 'public'
    and regexp_replace(coalesce(qual, '') || coalesce(with_check, ''), 'SELECT auth[.]uid[(][)]', '', 'gi') like '%auth.uid()%';
  if t is not null then raise exception 'ÉCHEC: identité relue à chaque ligne : %', t; end if;
  select string_agg(table_name || '.' || column_name, ', ') into t from information_schema.columns where table_schema = 'public' and data_type in ('real', 'double precision');
  if t is not null then raise exception 'ÉCHEC: nombre approximatif : %', t; end if;
  passed := passed || text 'Test 1 : liaisons indexées, règles rapides, aucun nombre approximatif';

  -- 2. Renvoi du même achat : aucun doublon ; opération refusée : rien n'est écrit
  perform pg_temp.as_user(o);
  p := gen_random_uuid();
  op := jsonb_build_array(jsonb_build_object('id', p, 'company_id', ca, 'type', 'purchase.create', 'created_at', now(), 'depends_on', '[]'::jsonb,
    'payload', jsonb_build_object('id', p, 'supplier_id', s1, 'zone_id', za, 'depot_id', d1, 'gross_kg', '10', 'unit_price', '2', 'currency', 'USD', 'humidity_pct', '12')));
  if public.sync_push(op, 't') -> 0 ->> 'status' <> 'applied' then raise exception 'ÉCHEC: achat'; end if;
  if public.sync_push(op, 't') -> 0 ->> 'status' <> 'duplicate' then raise exception 'ÉCHEC: doublon non reconnu'; end if;
  perform pg_temp.expect((select count(*) from public.purchases where company_id = ca), 1, 'un seul achat');
  perform pg_temp.expect((select count(*) from public.stock_movements where company_id = ca), 1, 'un seul mouvement de stock');
  k := gen_random_uuid();
  r := public.sync_push(jsonb_build_array(jsonb_build_object('id', k, 'company_id', ca, 'type', 'purchase.create', 'created_at', now(), 'depends_on', '[]'::jsonb,
    'payload', jsonb_build_object('id', k, 'supplier_id', s1, 'zone_id', za, 'depot_id', d1, 'gross_kg', '10', 'tare_kg', '20', 'unit_price', '2', 'currency', 'USD'))), 't');
  if r -> 0 ->> 'status' <> 'rejected' then raise exception 'ÉCHEC: tare supérieure acceptée : %', r; end if;
  perform pg_temp.expect((select count(*) from public.purchases where id = k) + (select count(*) from public.stock_movements where company_id = ca), 1, 'rien d''écrit après un refus');
  passed := passed || text 'Test 2 : renvoi sans doublon ; opération refusée sans aucune trace dans les achats ni le stock';

  -- 3. Rapidité avec 4 000 achats
  perform pg_temp.as_system();
  insert into public.purchases (id, company_id, number, purchased_at, supplier_id, zone_id, buyer_id, depot_id, gross_kg, unit_price, currency, total_amount, price_level)
  select gen_random_uuid(), ca, 'CHARGE-' || g, now() - (g % 300) * interval '1 day', s1, za, case when g % 4 = 0 then b else o end, case when g % 5 = 0 then d2 else d1 end, 50, 2, 'USD', 100, 'no_rule' from generate_series(1, 4000) g;
  -- Ventes, lots, transferts et stock répartis sur deux dépôts : chaque profil doit en voir une partie différente (test 4).
  insert into public.customers (id, company_id, code, name, kind) values (x, ca, 'CLI-CHARGE', 'Client', 'particulier');
  insert into public.sales (id, company_id, number, customer_id, depot_id, seller_id, quantity_kg, unit_price, currency, gross_amount, net_amount, balance, state)
  select gen_random_uuid(), ca, 'CHARGE-V' || g, x, case when g % 2 = 0 then d1 else d2 end, case when g % 3 = 0 then b else o end, 1, 2, 'USD', 2, 2, 2, 'dry' from generate_series(1, 12) g;
  insert into public.drying_lots (id, company_id, number, depot_id) select gen_random_uuid(), ca, 'CHARGE-L' || g, case g when 1 then d1 when 2 then d2 end from generate_series(1, 3) g;
  insert into public.stock_transfers (id, company_id, number, from_depot_id, to_depot_id, state, quantity_kg)
  select gen_random_uuid(), ca, 'CHARGE-T' || g, case g when 1 then d1 else d2 end, case g when 1 then d2 else d1 end, 'dry', 1 from generate_series(1, 2) g;
  analyze public.purchases;
  perform pg_temp.as_user(o);
  t0 := clock_timestamp(); perform public.home_summary(ca); ms1 := extract(epoch from clock_timestamp() - t0) * 1000;
  t0 := clock_timestamp(); select count(*) into n from (select * from public.purchases where company_id = ca and purchased_at > now() - interval '90 days' order by purchased_at desc limit 1000) q; ms2 := extract(epoch from clock_timestamp() - t0) * 1000;
  perform pg_temp.expect(n, 1000, 'liste des achats');
  perform pg_temp.as_user(b);
  t0 := clock_timestamp(); select count(*) into n from public.purchases where company_id = ca; ms3 := extract(epoch from clock_timestamp() - t0) * 1000;
  perform pg_temp.expect(n, 1000, 'acheteur : ses achats seulement');
  if greatest(ms1, ms2, ms3) > 1500 then raise exception 'ÉCHEC: trop lent (ms) : accueil %, liste %, acheteur %', round(ms1), round(ms2), round(ms3); end if;
  passed := passed || format('Test 3 : 4 000 achats : accueil %s ms, liste %s ms, acheteur %s ms', round(ms1), round(ms2), round(ms3));

  -- 4. Les règles rapides donnent exactement le même résultat que les règles détaillées, pour chaque profil
  perform pg_temp.as_system();
  select array_agg(id) into sample from (select id from public.purchases where company_id = ca order by number limit 60) q;
  select sample || array_agg(id) into sample from (select id from public.stock_movements where company_id = ca order by quantity_kg, depot_id, id limit 30) q;
  select sample || array_agg(id) into sample from (select id from public.stock_movements where company_id = ca and depot_id = d2 limit 30) q;
  for k in select unnest(array[o, b, m, f, x]) loop
    perform pg_temp.as_system();
    perform set_config('request.jwt.claims', json_build_object('sub', k, 'role', 'authenticated')::text, true);
    select count(*) filter (where app.can_see_buyer_ops(company_id, buyer_id)) into n from public.purchases where id = any (sample);
    select count(*) filter (where app.can_see_stock(company_id, depot_id)) into ms2 from public.stock_movements where id = any (sample);
    select count(*) filter (where app.can_see_suppliers(company_id)) into ms3 from public.suppliers where company_id = ca;
    select jsonb_build_object('sales', (select count(*) from public.sales where company_id = ca and app.can_see_sale(company_id, depot_id, seller_id)),
      'lots', (select count(*) from public.drying_lots where company_id = ca and app.can_see_lot(company_id, depot_id)),
      'transfers', (select count(*) from public.stock_transfers where company_id = ca and (app.can_see_stock(company_id, from_depot_id) or app.can_see_stock(company_id, to_depot_id))),
      'entries', (select count(*) from public.finance_entries where company_id = ca and (app.has_finance_access(company_id) or (app.is_member(company_id) and (created_by = k or responsible_id = k)))),
      'movements', (select count(*) from public.finance_movements where company_id = ca and (app.has_finance_access(company_id) or (app.is_member(company_id) and created_by = k)))) into r;
    if k = o and (r ->> 'sales')::int + (r ->> 'lots')::int + (r ->> 'transfers')::int <> 17 then raise exception 'ÉCHEC: propriétaire incomplet %', r; end if;
    if k = m and (r ->> 'sales')::int not between 1 and 11 then raise exception 'ÉCHEC: comparaison sans intérêt %', r; end if;
    perform pg_temp.as_user(k);
    perform pg_temp.expect((select count(*) from public.purchases where id = any (sample)), n, 'achats identiques');
    perform pg_temp.expect((select count(*) from public.stock_movements where id = any (sample)), ms2, 'stock identique');
    perform pg_temp.expect((select count(*) from public.suppliers where company_id = ca), ms3, 'fournisseurs identiques');
    perform pg_temp.expect((select count(*) from public.sales where company_id = ca), (r ->> 'sales')::numeric, 'ventes identiques');
    perform pg_temp.expect((select count(*) from public.drying_lots where company_id = ca), (r ->> 'lots')::numeric, 'lots identiques');
    perform pg_temp.expect((select count(*) from public.stock_transfers where company_id = ca), (r ->> 'transfers')::numeric, 'transferts identiques');
    perform pg_temp.expect((select count(*) from public.finance_entries where company_id = ca), (r ->> 'entries')::numeric, 'écritures identiques');
    perform pg_temp.expect((select count(*) from public.finance_movements where company_id = ca), (r ->> 'movements')::numeric, 'mouvements identiques');
  end loop;
  passed := passed || text 'Test 4 : règles rapides et règles détaillées identiques pour 5 profils';

  -- 5. Pannes : regroupées, sans donnée personnelle, réservées à KING TECH
  perform pg_temp.as_user(b);
  perform public.app_error_report('/achats/' || p, 'Erreur pour jean@exemple.cd montant 1250.50 fournisseur "Kambale"', '1.0', 'android');
  perform public.app_error_report('/achats/' || k, 'Erreur pour paul@exemple.cd montant 99.10 fournisseur "Paluku"', '1.0', 'android');
  if not pg_temp.fails('select * from public.app_errors', 'permission denied') then raise exception 'ÉCHEC: pannes lisibles'; end if;
  if not pg_temp.fails('select public.admin_app_health()', '') then raise exception 'ÉCHEC: état technique ouvert à un client'; end if;
  perform pg_temp.as_system();
  select count(*), sum(occurrences) into n, ms1 from public.app_errors where message like 'Erreur pour%';
  perform pg_temp.expect(n, 1, 'pannes regroupées');
  perform pg_temp.expect(ms1, 2, 'occurrences');
  select screen || ' ' || message into t from public.app_errors where message like 'Erreur pour%';
  if t ~ '[0-9]|@|Kambale|jean' then raise exception 'ÉCHEC: donnée personnelle gardée : %', t; end if;
  passed := passed || text 'Test 5 : pannes regroupées, sans donnée personnelle, invisibles pour les clients';
  raise exception 'TESTS_OK (%) :: %', cardinality(passed), array_to_string(passed, ' | ');
end
$test$;
