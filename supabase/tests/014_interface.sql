-- =====================================================================
-- CACAO PROFIT — Tests du Prompt 15 : chiffres de l'accueil selon le rôle, exacts et sans fuite ; profil et photo.
-- Menus, onglets et actions par rôle ou formule : packages/core/test/prompt15.test.ts.
-- =====================================================================
do $test$
declare
  o uuid := 'af000000-0000-4000-8000-000000000001'; b uuid := 'af000000-0000-4000-8000-000000000002'; m uuid := 'af000000-0000-4000-8000-000000000003';
  f uuid := 'af000000-0000-4000-8000-000000000004'; x uuid := 'bf000000-0000-4000-8000-000000000001';
  s1 uuid := '01af0000-0000-7000-8000-000000000001'; ca uuid; d1 uuid; d2 uuid; za uuid; r jsonb; t text; p uuid; k uuid;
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
  for t in select unnest(array['d1|100|2|USD', 'd2|50|5000|CDF']) loop
    p := gen_random_uuid();
    r := public.sync_push(jsonb_build_array(jsonb_build_object('id', p, 'company_id', ca, 'type', 'purchase.create', 'created_at', now(), 'depends_on', '[]'::jsonb, 'payload', jsonb_build_object('id', p, 'supplier_id', s1, 'zone_id', za,
      'depot_id', case split_part(t, '|', 1) when 'd1' then d1 else d2 end, 'gross_kg', split_part(t, '|', 2), 'unit_price', split_part(t, '|', 3), 'currency', split_part(t, '|', 4), 'humidity_pct', '12'))), 't');
    if r -> 0 ->> 'status' <> 'applied' then raise exception 'ÉCHEC: achat %', r; end if;
  end loop;

  -- 1. Propriétaire : chiffres exacts, devises jamais additionnées
  r := public.home_summary(ca);
  perform pg_temp.expect((r #>> '{purchases,kg}')::numeric, 150, 'kg achetés aujourd''hui');
  perform pg_temp.expect((select (a ->> 'amount')::numeric from jsonb_array_elements(r #> '{purchases,amounts}') a where a ->> 'currency' = 'USD'), 200, 'achats USD');
  perform pg_temp.expect((select (a ->> 'amount')::numeric from jsonb_array_elements(r #> '{purchases,amounts}') a where a ->> 'currency' = 'CDF'), 250000, 'achats FC');
  perform pg_temp.expect((r #>> '{stock,wet}')::numeric, 150, 'cacao humide');
  perform pg_temp.expect((r #>> '{stock,in_today}')::numeric, 150, 'entrées du jour');
  perform pg_temp.expect((select (a ->> 'amount')::numeric from jsonb_array_elements(r #> '{finance,treasury}') a where a ->> 'currency' = 'USD'), 1000, 'trésorerie USD');
  perform pg_temp.expect((select (a ->> 'amount')::numeric from jsonb_array_elements(r #> '{finance,debts}') a where a ->> 'currency' = 'USD'), 200, 'dettes : achats non payés');
  if not r ? 'result' then raise exception 'ÉCHEC: résultat absent'; end if;
  passed := passed || text 'Test 1 : accueil du propriétaire exact, USD et FC séparés';

  -- 2. Chaque rôle ne reçoit que ses parties
  perform pg_temp.as_user(b);
  r := public.home_summary(ca);
  if r ?| array['purchases', 'sales', 'stock', 'finance', 'result'] then raise exception 'ÉCHEC: données de l''entreprise envoyées à un acheteur : %', r; end if;
  perform pg_temp.as_user(m);
  r := public.home_summary(ca);
  if r ?| array['purchases', 'finance', 'result'] then raise exception 'ÉCHEC: argent ou achats envoyés au magasinier : %', r; end if;
  perform pg_temp.expect((r #>> '{stock,wet}')::numeric, 50, 'magasinier : son dépôt seulement');
  perform pg_temp.expect((r #>> '{stock,depots}')::numeric, 1, 'magasinier : un dépôt');
  perform pg_temp.as_user(f);
  if not public.home_summary(ca) ? 'finance' then raise exception 'ÉCHEC: finance absente pour le financier'; end if;
  perform pg_temp.as_user(x);
  if not pg_temp.fails(format('select public.home_summary(%L)', ca), 'Accès refusé') then raise exception 'ÉCHEC: accueil d''une autre entreprise'; end if;
  passed := passed || text 'Test 2 : acheteur sans chiffres de l''entreprise, magasinier limité à son dépôt, autre entreprise refusée';

  -- 3. Profil et photo
  perform pg_temp.as_user(b);
  perform public.profile_save('Kahindo P.', '+243 990 000 111', 'fr', b || '/photo.jpg');
  if not pg_temp.fails(format('select public.profile_save(%L, null, %L, %L)', 'Kahindo', 'fr', o || '/x.jpg'), 'Photo invalide') then raise exception 'ÉCHEC: photo d''un autre'; end if;
  if not pg_temp.fails('select public.profile_save(''K'', null)', 'nom complet') then raise exception 'ÉCHEC: nom vide'; end if;
  insert into storage.objects (bucket_id, name) values ('avatars', b || '/photo.jpg');
  if not pg_temp.fails(format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'avatars', o || '/faux.jpg'), 'row-level security') then raise exception 'ÉCHEC: photo déposée pour un autre'; end if;
  perform pg_temp.as_user(o);
  perform pg_temp.expect((select count(*) from storage.objects where bucket_id = 'avatars'), 1, 'collègue : photo visible');
  perform pg_temp.as_user(x);
  perform pg_temp.expect((select count(*) from storage.objects where bucket_id = 'avatars'), 0, 'autre entreprise : photo invisible');
  passed := passed || text 'Test 3 : profil modifiable par soi seul ; photo visible des collègues, invisible ailleurs';
  raise exception 'TESTS_OK (%) :: %', cardinality(passed), array_to_string(passed, ' | ');
end
$test$;
