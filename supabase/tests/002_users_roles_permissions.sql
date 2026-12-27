-- =====================================================================
-- CACAO PROFIT — Tests du Prompt 3 : entreprises, utilisateurs, rôles,
-- permissions, zones, dépôts, budgets, prix autorisés, isolation et
-- protection des fonctions d'administration.
-- Exécution : npm run test:db. Tout est annulé à la fin (exception TESTS_OK).
-- =====================================================================
do $test$
declare
  o   uuid := 'a1000000-0000-4000-8000-000000000001'; -- propriétaire A
  ad  uuid := 'a1000000-0000-4000-8000-000000000002'; -- administrateur
  g   uuid := 'a1000000-0000-4000-8000-000000000003'; -- gestionnaire
  f   uuid := 'a1000000-0000-4000-8000-000000000004'; -- responsable financier
  a1  uuid := 'a1000000-0000-4000-8000-000000000005'; -- acheteur 1
  a2  uuid := 'a1000000-0000-4000-8000-000000000006'; -- acheteur 2
  m   uuid := 'a1000000-0000-4000-8000-000000000007'; -- magasinier
  i   uuid := 'a1000000-0000-4000-8000-000000000008'; -- invité (compte existant)
  x   uuid := 'b1000000-0000-4000-8000-000000000001'; -- propriétaire B
  k   uuid := 'c1000000-0000-4000-8000-000000000001'; -- administrateur KING TECH
  ca uuid; cb uuid;
  r_owner uuid; r_admin uuid; r_gest uuid; r_fin uuid; r_ach uuid; r_mag uuid; r_obs uuid; r_custom uuid; r_owner_b uuid;
  z1 uuid; z2 uuid; zb uuid; d1 uuid; d2 uuid; uz uuid; bud uuid; inv uuid;
  ap1 uuid := '0193e000-0000-7000-8000-000000000001';
  ap2 uuid := '0193e000-0000-7000-8000-000000000002';
  ap3 uuid := '0193e000-0000-7000-8000-000000000003';
  n int;
  r jsonb;
  t text;
  passed text[] := '{}';
begin
  -- Le test lit des calculs internes, fermés aux utilisateurs depuis le Prompt 14 : ouverture limitée à cette transaction annulée.
  execute (select string_agg(format('grant execute on function %s to authenticated', p.oid::regprocedure), '; ') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'app' and p.proname in ('has_depot_permission', 'has_permission_for', 'role_permission_codes'));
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
  -- Vrai si la requête échoue avec un message contenant p_expected ; erreur si elle réussit autrement.
  create function pg_temp.fails(p_sql text, p_expected text) returns boolean language plpgsql as $f$
  begin
    execute p_sql;
    return false;
  exception when others then
    if sqlerrm ilike '%' || p_expected || '%' then return true; end if;
    raise exception 'ÉCHEC: erreur inattendue pour [%] : %', p_sql, sqlerrm;
  end $f$;
  create function pg_temp.op(p_id uuid, p_company uuid, p_payload jsonb) returns jsonb language sql as $f$
    select jsonb_build_array(jsonb_build_object('id', p_id, 'company_id', p_company,
             'type', 'price_approval.request', 'created_at', now(), 'payload', p_payload || jsonb_build_object('id', p_id)));
  $f$;

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data,
                          raw_user_meta_data, created_at, updated_at, last_sign_in_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, '', '{}',
         jsonb_build_object('full_name', u.name), now(), now(), now()
  from (values (o, 'p3-o@cacao-profit.test', 'Propriétaire A'), (ad, 'p3-ad@cacao-profit.test', 'Admin A'),
               (g, 'p3-g@cacao-profit.test', 'Gestionnaire A'), (f, 'p3-f@cacao-profit.test', 'Financier A'),
               (a1, 'p3-a1@cacao-profit.test', 'Acheteur Un'), (a2, 'p3-a2@cacao-profit.test', 'Acheteur Deux'),
               (m, 'p3-m@cacao-profit.test', 'Magasinier A'), (i, 'p3-i@cacao-profit.test', 'Invité'),
               (x, 'p3-x@cacao-profit.test', 'Propriétaire B'), (k, 'p3-k@cacao-profit.test', 'KING TECH')) u(id, email, name);

  -- ---------------------------------------------------------------
  -- 1. Création d'une entreprise et de son propriétaire
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  ca := public.create_company('Cacao P3 A', 'entreprise', 'USD', '+243810000000', 'Beni', 'cd', null, 'contact@a.test');
  perform pg_temp.as_user(x);
  cb := public.create_company('Cacao P3 B', 'professionnel', 'CDF');
  perform pg_temp.as_system();

  if (select status::text from public.companies where id = ca) <> 'active'
     or (select manager_name from public.companies where id = ca) <> 'Propriétaire A'
     or (select country from public.companies where id = ca) <> 'CD' then
    raise exception 'ÉCHEC: informations de l''entreprise incorrectes';
  end if;
  if not exists (select 1 from public.company_subscriptions where company_id = ca and plan_code = 'essai' and status = 'trial') then
    raise exception 'ÉCHEC: abonnement non associé';
  end if;
  select count(*) into n from public.roles where company_id = ca and is_system;
  if n <> 7 then raise exception 'ÉCHEC: % rôles de départ au lieu de 7', n; end if;
  select id into r_owner from public.roles where company_id = ca and code = 'proprietaire';
  select id into r_admin from public.roles where company_id = ca and code = 'administrateur';
  select id into r_gest from public.roles where company_id = ca and code = 'gestionnaire';
  select id into r_fin from public.roles where company_id = ca and code = 'responsable_financier';
  select id into r_ach from public.roles where company_id = ca and code = 'acheteur';
  select id into r_mag from public.roles where company_id = ca and code = 'magasinier';
  select id into r_obs from public.roles where company_id = ca and code = 'observateur';
  select id into r_owner_b from public.roles where company_id = cb and code = 'proprietaire';

  perform pg_temp.as_user(o);
  select count(*) into n from public.my_companies() mc
  where mc.company_id = ca and mc.is_owner and mc.writable
    and mc.permissions @> array['subscription.manage', 'users.create', 'prices.approve', 'audit.read'];
  if n <> 1 then raise exception 'ÉCHEC: le propriétaire n''a pas toutes les permissions'; end if;
  passed := passed || text 'Entreprise créée : statut actif, abonnement d''essai, 7 rôles, propriétaire avec tous les droits';

  -- ---------------------------------------------------------------
  -- 2. Ajout de plusieurs utilisateurs (fonction serveur manage-users)
  -- ---------------------------------------------------------------
  perform pg_temp.as_system();
  perform public.svc_add_member(o, ca, ad, r_admin, 'Directeur administratif', null, null);
  perform public.svc_add_member(o, ca, g, r_gest, 'Superviseur Beni', null, '+243820000000');
  perform public.svc_add_member(ad, ca, f, r_fin, 'Comptable', null, null);
  perform public.svc_add_member(ad, ca, a1, r_ach, 'Acheteur terrain', null, null);
  perform public.svc_add_member(ad, ca, a2, r_ach, 'Acheteur terrain', null, null);
  perform public.svc_add_member(ad, ca, m, r_mag, 'Magasinier', null, null);
  if not pg_temp.fails(format('select public.svc_add_member(%L, %L, %L, %L, null, null, null)', g, ca, i, r_obs),
                       'users.create') then raise exception 'ÉCHEC: un gestionnaire a ajouté un utilisateur'; end if;
  if not pg_temp.fails(format('select public.svc_add_member(%L, %L, %L, %L, null, null, null)', ad, ca, i, r_owner),
                       'droits que vous n''avez pas') then raise exception 'ÉCHEC: l''admin a créé un propriétaire'; end if;
  if not pg_temp.fails(format('select public.svc_add_member(%L, %L, %L, %L, null, null, null)', o, ca, i, r_owner_b),
                       'introuvable') then raise exception 'ÉCHEC: rôle d''une autre entreprise accepté'; end if;
  if (select actor_id from public.audit_logs where table_name = 'company_users' and record_id is not null
      and new_data ->> 'user_id' = f::text) <> ad then
    raise exception 'ÉCHEC: auteur de l''ajout non journalisé';
  end if;
  perform pg_temp.as_user(a1);
  if not pg_temp.fails(format('select public.svc_add_member(%L, %L, %L, %L, null, null, null)', a1, ca, i, r_ach),
                       'permission denied') then raise exception 'ÉCHEC: svc_add_member appelable depuis l''application'; end if;
  perform pg_temp.as_user(o);
  select count(*) into n from public.company_members(ca);
  if n <> 7 then raise exception 'ÉCHEC: % membres au lieu de 7', n; end if;
  passed := passed || text 'Ajout de 6 utilisateurs avec leur rôle ; ajout refusé sans permission ou avec un rôle supérieur';

  -- ---------------------------------------------------------------
  -- 3. Connexion des utilisateurs
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a1);
  perform public.record_login(ca, 'tel-a1');
  perform public.record_login(ca, 'tel-a1'); -- limité à une entrée par 30 minutes
  perform pg_temp.as_user(x);
  perform public.record_login(ca, 'tel-x'); -- non membre : ignoré
  perform pg_temp.as_system();
  select count(*) into n from public.audit_logs where company_id = ca and action = 'login';
  if n <> 1 then raise exception 'ÉCHEC: % connexions journalisées au lieu de 1', n; end if;
  perform pg_temp.as_user(a1);
  if (select count(*) from public.my_companies()) <> 1 then raise exception 'ÉCHEC: l''acheteur ne voit pas son entreprise'; end if;
  if not pg_temp.fails(format('select * from public.company_members(%L)', ca), 'users.read') then
    raise exception 'ÉCHEC: l''acheteur consulte la liste des utilisateurs';
  end if;
  perform pg_temp.as_user(o);
  if (select last_login_at from public.company_members(ca) where user_id = a1) is null then
    raise exception 'ÉCHEC: dernière connexion absente';
  end if;
  passed := passed || text 'Connexion : journalisée (une fois par 30 min), dernière connexion visible ; liste réservée à users.read';

  -- ---------------------------------------------------------------
  -- 4. Attribution des rôles et protection contre l'élévation de privilèges
  -- ---------------------------------------------------------------
  perform public.set_member_role(ca, a2, r_mag);
  perform public.set_member_role(ca, a2, r_ach);
  perform pg_temp.as_user(ad);
  if not pg_temp.fails(format('select public.set_member_role(%L, %L, %L)', ca, a2, r_owner), 'droits que vous n''avez pas') then
    raise exception 'ÉCHEC: l''admin a attribué le rôle propriétaire';
  end if;
  if not pg_temp.fails(format('select public.set_member_role(%L, %L, %L)', ca, ad, r_obs), 'propre accès') then
    raise exception 'ÉCHEC: l''admin a changé son propre rôle';
  end if;
  if not pg_temp.fails(format('select public.set_member_role(%L, %L, %L)', ca, o, r_obs), 'supérieurs aux vôtres') then
    raise exception 'ÉCHEC: l''admin a rétrogradé le propriétaire';
  end if;
  perform pg_temp.as_user(g);
  if not pg_temp.fails(format('select public.set_member_role(%L, %L, %L)', ca, a1, r_gest), 'users.update') then
    raise exception 'ÉCHEC: le gestionnaire a changé un rôle';
  end if;
  -- Deux propriétaires : l'un peut rétrograder l'autre, jamais lui-même.
  perform pg_temp.as_user(o);
  perform public.set_member_role(ca, ad, r_owner);
  perform pg_temp.as_user(ad);
  perform public.set_member_role(ca, o, r_admin);
  perform pg_temp.as_user(o);
  if not pg_temp.fails(format('select public.set_member_role(%L, %L, %L)', ca, ad, r_admin), 'supérieurs aux vôtres') then
    raise exception 'ÉCHEC: un admin a rétrogradé un propriétaire';
  end if;
  perform pg_temp.as_user(ad);
  perform public.set_member_role(ca, o, r_owner);
  perform pg_temp.as_user(o);
  perform public.set_member_role(ca, ad, r_admin);
  passed := passed || text 'Rôles : attribution, refus de s''auto-modifier, de dépasser ses droits ou de toucher un propriétaire';

  -- ---------------------------------------------------------------
  -- 5. Rôles personnalisés
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(ad);
  r_custom := public.save_role(ca, null, 'Superviseur des achats', 'Contrôle des achats',
                               array['purchases.read', 'prices.approve', 'budgets.read']);
  if app.role_permission_codes(r_custom) <> array['budgets.read', 'prices.approve', 'purchases.read'] then
    raise exception 'ÉCHEC: permissions du rôle personnalisé incorrectes';
  end if;
  if not pg_temp.fails(format('select public.save_role(%L, null, %L, null, %L)', ca, 'Super', array['subscription.manage']),
                       'que vous n''avez pas') then raise exception 'ÉCHEC: rôle créé avec une permission non détenue'; end if;
  if not pg_temp.fails(format('select public.save_role(%L, %L, %L, null, null)', ca, r_owner, 'Patron'), 'Propriétaire ne peut pas') then
    raise exception 'ÉCHEC: le rôle propriétaire a été modifié';
  end if;
  if not pg_temp.fails(format('select public.save_role(%L, null, %L, null, null)', ca, 'gestionnaire'), 'déjà ce nom') then
    raise exception 'ÉCHEC: nom de rôle en double accepté';
  end if;
  if not pg_temp.fails(format('select public.save_role(%L, null, %L, null, %L)', ca, 'Mauvais', array['inexistant.code']), 'inconnue') then
    raise exception 'ÉCHEC: permission inconnue acceptée';
  end if;
  if not pg_temp.fails(format('select public.delete_role(%L)', r_ach), 'rôles de départ') then
    raise exception 'ÉCHEC: rôle de départ supprimé';
  end if;
  perform public.set_member_role(ca, g, r_custom);
  if not pg_temp.fails(format('select public.delete_role(%L)', r_custom), 'attribué à 1') then
    raise exception 'ÉCHEC: rôle attribué supprimé';
  end if;
  perform public.set_member_role(ca, g, r_gest);
  perform pg_temp.as_user(g);
  if not pg_temp.fails(format('select public.save_role(%L, null, %L, null, null)', ca, 'Nouveau'), 'roles.manage') then
    raise exception 'ÉCHEC: le gestionnaire a créé un rôle';
  end if;
  perform pg_temp.as_user(ad);
  perform public.delete_role(r_custom);
  perform pg_temp.as_user(a1);
  if not pg_temp.fails(format('insert into public.roles (company_id, code, name) values (%L, %L, %L)', ca, 'pirate', 'Pirate'),
                       'permission denied') then raise exception 'ÉCHEC: écriture directe sur les rôles'; end if;
  passed := passed || text 'Rôles personnalisés : création, contrôle des droits, noms uniques, suppression protégée';

  -- ---------------------------------------------------------------
  -- 6. Modification des permissions (individuelles et par rôle)
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  perform public.set_member_permissions(ca, a1, array['budgets.read'], '{}');
  if not app.has_permission_for(a1, ca, 'budgets.read') then raise exception 'ÉCHEC: permission ajoutée inactive'; end if;
  perform public.set_member_permissions(ca, a1, '{}', array['purchases.create']);
  if app.has_permission_for(a1, ca, 'purchases.create') then raise exception 'ÉCHEC: permission retirée encore active'; end if;
  perform public.set_member_permissions(ca, a1, '{}', '{}');
  if not pg_temp.fails(format('select public.set_member_permissions(%L, %L, %L, null)', ca, o, array['audit.read']), 'propre accès') then
    raise exception 'ÉCHEC: auto-modification des permissions';
  end if;
  perform pg_temp.as_user(ad);
  if not pg_temp.fails(format('select public.set_member_permissions(%L, %L, %L, null)', ca, a1, array['subscription.manage']),
                       'que vous n''avez pas') then raise exception 'ÉCHEC: l''admin a accordé une permission non détenue'; end if;
  if not pg_temp.fails(format('select public.set_member_permissions(%L, %L, null, %L)', ca, o, array['audit.read']),
                       'supérieurs aux vôtres') then raise exception 'ÉCHEC: permissions du propriétaire modifiées'; end if;
  -- Retirer une permission au rôle magasinier s'applique à ses membres.
  perform public.save_role(ca, r_mag, 'Magasinier', null, array['stock.read', 'stock.entries', 'stock.transfers', 'stock.inventory']);
  if app.has_permission_for(m, ca, 'stock.exits') then raise exception 'ÉCHEC: permission de rôle retirée encore active'; end if;
  perform public.save_role(ca, r_mag, 'Magasinier', null, array['stock.read', 'stock.entries', 'stock.exits', 'stock.transfers', 'stock.inventory']);
  passed := passed || text 'Permissions : ajout et retrait individuels, modification par rôle, élévation refusée';

  -- ---------------------------------------------------------------
  -- 7. Affectation aux zones
  -- ---------------------------------------------------------------
  insert into public.zones (company_id, name, territory, created_by) values (ca, 'Zone Beni', 'Beni', ad) returning id into z1;
  insert into public.zones (company_id, name, territory, created_by) values (ca, 'Zone Lubero', 'Lubero', ad) returning id into z2;
  perform pg_temp.as_user(x);
  insert into public.zones (company_id, name, created_by) values (cb, 'Zone B', x) returning id into zb;
  if not pg_temp.fails(format('insert into public.zones (company_id, name, created_by) values (%L, %L, %L)', ca, 'Intrus', x),
                       'row-level security') then raise exception 'ÉCHEC: zone créée dans une autre entreprise'; end if;
  perform pg_temp.as_user(ad);
  uz := public.assign_zone(ca, a1, z1, true, g);
  perform public.assign_zone(ca, a1, z2, false, g);
  perform public.assign_zone(ca, a1, z2, true, g); -- nouvelle zone principale
  if (select count(*) from public.user_zones where user_id = a1 and status = 'active' and is_primary) <> 1
     or not (select is_primary from public.user_zones where user_id = a1 and zone_id = z2 and status = 'active') then
    raise exception 'ÉCHEC: zone principale incorrecte';
  end if;
  if not pg_temp.fails(format('select public.assign_zone(%L, %L, %L, false, null)', ca, a1, zb), 'introuvable') then
    raise exception 'ÉCHEC: zone d''une autre entreprise affectée';
  end if;
  perform pg_temp.as_user(a1);
  select count(*) into n from public.zones;
  if n <> 2 then raise exception 'ÉCHEC: l''acheteur voit % zones au lieu de 2', n; end if;
  perform pg_temp.as_user(m);
  select count(*) into n from public.zones;
  if n <> 0 then raise exception 'ÉCHEC: le magasinier voit des zones non affectées'; end if;
  perform pg_temp.as_user(g);
  if not exists (select 1 from public.user_zones where user_id = a1 and supervisor_id = g) then
    raise exception 'ÉCHEC: le superviseur ne voit pas ses acheteurs';
  end if;
  perform pg_temp.as_user(ad);
  perform public.end_zone_assignment(uz, 'Réorganisation');
  perform pg_temp.as_user(a1);
  if exists (select 1 from public.zones where id = z1) then raise exception 'ÉCHEC: zone visible après fin d''affectation'; end if;
  if not exists (select 1 from public.user_zones where id = uz and status = 'ended') then
    raise exception 'ÉCHEC: historique d''affectation perdu';
  end if;
  passed := passed || text 'Zones : principale/secondaires, superviseur, visibilité limitée, historique conservé';

  -- ---------------------------------------------------------------
  -- 8. Affectation aux dépôts
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(ad);
  insert into public.depots (company_id, name, zone_id, created_by) values (ca, 'Dépôt Beni', z1, ad) returning id into d1;
  insert into public.depots (company_id, name, created_by) values (ca, 'Dépôt Butembo', ad) returning id into d2;
  if not pg_temp.fails(format('insert into public.depots (company_id, name, zone_id, created_by) values (%L, %L, %L, %L)',
                              ca, 'Mauvais', zb, ad), 'foreign key') then raise exception 'ÉCHEC: dépôt lié à une zone étrangère'; end if;
  perform public.assign_depot(ca, m, d1, true, array['stock.read', 'stock.entries']);
  if not pg_temp.fails(format('select public.assign_depot(%L, %L, %L, false, %L)', ca, m, d2, array['finance.read']),
                       'invalide') then raise exception 'ÉCHEC: permission non liée au stock acceptée pour un dépôt'; end if;
  perform pg_temp.as_user(m);
  select count(*) into n from public.depots;
  if n <> 1 then raise exception 'ÉCHEC: le magasinier voit % dépôts au lieu de 1', n; end if;
  if not app.has_depot_permission(d1, 'stock.entries') then raise exception 'ÉCHEC: entrée refusée dans son dépôt'; end if;
  if app.has_depot_permission(d1, 'stock.exits') then raise exception 'ÉCHEC: permission de dépôt non limitée'; end if;
  if app.has_depot_permission(d2, 'stock.read') then raise exception 'ÉCHEC: accès à un dépôt non affecté'; end if;
  passed := passed || text 'Dépôts : accès limité aux dépôts affectés, permissions spécifiques par dépôt';

  -- ---------------------------------------------------------------
  -- 9. Budgets des acheteurs et alertes
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(f);
  bud := public.allocate_budget(ca, a1, 1000.00, 'USD', 'Campagne de décembre');
  if not pg_temp.fails(format('select public.allocate_budget(%L, %L, 10.555, %L, %L)', ca, a1, 'USD', 'Test'), 'Montant invalide') then
    raise exception 'ÉCHEC: montant à 3 décimales accepté';
  end if;
  perform pg_temp.as_user(a1);
  if not exists (select 1 from public.buyer_budgets where id = bud) then raise exception 'ÉCHEC: l''acheteur ne voit pas son budget'; end if;
  if not pg_temp.fails(format('select public.allocate_budget(%L, %L, 50, %L, %L)', ca, a1, 'USD', 'Moi-même'), 'budgets.manage') then
    raise exception 'ÉCHEC: l''acheteur s''est attribué un budget';
  end if;
  select count(*) into n from public.buyer_budget_summary(ca);
  if n <> 1 then raise exception 'ÉCHEC: l''acheteur voit % lignes de synthèse au lieu de 1', n; end if;
  perform pg_temp.as_user(a2);
  if exists (select 1 from public.buyer_budgets where id = bud) then raise exception 'ÉCHEC: budget visible par un autre acheteur'; end if;
  perform pg_temp.as_system();
  if (select remaining_amount from public.buyer_budgets where id = bud) <> 1000.00 then raise exception 'ÉCHEC: solde initial'; end if;
  update public.buyer_budgets set used_amount = 850 where id = bud;
  perform pg_temp.as_user(f);
  select alert into t from public.buyer_budget_summary(ca) where buyer_id = a1;
  if t <> 'low' then raise exception 'ÉCHEC: alerte « presque épuisé » attendue, obtenu %', t; end if;
  select alert into t from public.buyer_budget_summary(ca) where buyer_id = a2;
  if t <> 'needs_allocation' then raise exception 'ÉCHEC: alerte « allocation nécessaire » attendue, obtenu %', t; end if;
  perform pg_temp.as_system();
  update public.buyer_budgets set used_amount = 1000 where id = bud;
  perform pg_temp.as_user(f);
  if (select alert from public.buyer_budget_summary(ca) where buyer_id = a1) <> 'exhausted' then raise exception 'ÉCHEC: alerte épuisé'; end if;
  perform pg_temp.as_system();
  update public.buyer_budgets set used_amount = 1100 where id = bud;
  perform pg_temp.as_user(f);
  if (select alert from public.buyer_budget_summary(ca) where buyer_id = a1) <> 'exceeded' then raise exception 'ÉCHEC: alerte dépassé'; end if;
  if not pg_temp.fails(format('select public.close_budget(%L, %L, %L)', bud, 'cancelled', 'Erreur'), 'déjà utilisé') then
    raise exception 'ÉCHEC: budget utilisé annulé';
  end if;
  perform public.close_budget(bud, 'closed', 'Fin de campagne');
  passed := passed || text 'Budgets : allocation, visibilité limitée, alertes presque épuisé / épuisé / dépassé / nouvelle allocation';

  -- ---------------------------------------------------------------
  -- 10. Prix maximal autorisé et alertes
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(g);
  if not pg_temp.fails(format('select public.create_price_rule(%L, %L, 2.5, 3)', ca, 'USD'), 'prices.manage') then
    raise exception 'ÉCHEC: le gestionnaire a fixé un prix';
  end if;
  perform pg_temp.as_user(o);
  perform public.create_price_rule(ca, 'USD', 2.50, 3.00);                          -- toute l'entreprise
  perform public.create_price_rule(ca, 'USD', 2.60, 3.20, z2);                      -- zone Lubero
  perform public.create_price_rule(ca, 'USD', 2.70, 3.50, null, null, r_ach, current_date, null, 'Acheteurs'); -- groupe
  if not pg_temp.fails(format('select public.create_price_rule(%L, %L, 3, 2)', ca, 'USD'), 'check') then
    raise exception 'ÉCHEC: prix maximal inférieur au prix indicatif accepté';
  end if;
  perform pg_temp.as_user(m); -- magasinier : seule la règle générale s'applique
  r := public.check_purchase_price(ca, 'USD', 3.10);
  if r ->> 'level' <> 'above_max' or r ->> 'max_price' <> '3.00' then raise exception 'ÉCHEC: alerte prix (général) : %', r; end if;
  perform pg_temp.as_user(a1); -- acheteur : règle de son groupe (plus précise)
  r := public.check_purchase_price(ca, 'USD', 3.10);
  if r ->> 'level' <> 'above_indicative' or r ->> 'max_price' <> '3.50' then raise exception 'ÉCHEC: règle de groupe : %', r; end if;
  r := public.check_purchase_price(ca, 'USD', 3.60, z2);
  if r ->> 'level' <> 'above_max' then raise exception 'ÉCHEC: alerte prix maximal : %', r; end if;
  r := public.check_purchase_price(ca, 'CDF', 9000);
  if r ->> 'level' <> 'no_rule' then raise exception 'ÉCHEC: devise sans règle : %', r; end if;
  passed := passed || text 'Prix autorisés : règle la plus précise (groupe > zone > entreprise), alertes au-delà du prix maximal';

  -- ---------------------------------------------------------------
  -- 11. Approbation exceptionnelle (demande hors ligne via synchro)
  -- ---------------------------------------------------------------
  r := public.sync_push(pg_temp.op(ap1, ca, jsonb_build_object('currency', 'USD', 'requested_price', '3.80',
         'max_price', '9.99', 'quantity_kg', '120.5', 'justification', 'Cacao bien sec, forte concurrence')), 'tel-a1');
  if r -> 0 ->> 'status' <> 'applied' then raise exception 'ÉCHEC: demande d''approbation : %', r; end if;
  if (select max_price from public.price_approvals where id = ap1) <> 3.50 then
    raise exception 'ÉCHEC: le prix maximal du téléphone a été retenu au lieu de celui du serveur';
  end if;
  r := public.sync_push(pg_temp.op(ap2, ca, jsonb_build_object('currency', 'USD', 'requested_price', '3.00',
         'justification', 'Test')), 'tel-a1');
  if r -> 0 ->> 'status' <> 'rejected' or r -> 0 ->> 'message' not like '%approbation inutile%' then
    raise exception 'ÉCHEC: demande inutile acceptée : %', r;
  end if;
  if not pg_temp.fails(format('select public.decide_price_approval(%L, true, null)', ap1), 'prices.approve') then
    raise exception 'ÉCHEC: l''acheteur a approuvé sa demande';
  end if;
  perform pg_temp.as_user(a2);
  if exists (select 1 from public.price_approvals where id = ap1) then raise exception 'ÉCHEC: demande visible par un autre acheteur'; end if;
  perform pg_temp.as_user(g);
  if not pg_temp.fails(format('select public.decide_price_approval(%L, false, null)', ap1), 'motif') then
    raise exception 'ÉCHEC: refus sans motif accepté';
  end if;
  perform public.decide_price_approval(ap1, true, 'Qualité exceptionnelle');
  if not pg_temp.fails(format('select public.decide_price_approval(%L, false, %L)', ap1, 'Changement'), 'déjà traitée') then
    raise exception 'ÉCHEC: décision modifiée après coup';
  end if;
  perform pg_temp.as_system();
  if not exists (select 1 from public.price_approvals where id = ap1 and status = 'approved' and decided_by = g)
     or not exists (select 1 from public.audit_logs where table_name = 'price_approvals' and record_id = ap1::text
                    and action = 'update' and actor_id = g and reason = 'Qualité exceptionnelle') then
    raise exception 'ÉCHEC: historique de la décision absent';
  end if;
  passed := passed || text 'Approbation : demande hors ligne, prix maximal recalculé par le serveur, décision tracée et définitive';

  -- ---------------------------------------------------------------
  -- 12. Désactivation d'un compte
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(a2);
  r := public.sync_push(pg_temp.op(ap3, ca, jsonb_build_object('currency', 'USD', 'requested_price', '4.00',
         'justification', 'Avant désactivation')), 'tel-a2');
  if r -> 0 ->> 'status' <> 'applied' then raise exception 'ÉCHEC: opération de A2 : %', r; end if;
  perform pg_temp.as_user(ad);
  if not pg_temp.fails(format('select public.set_member_status(%L, %L, %L, null)', ca, a2, 'suspended'), 'motif') then
    raise exception 'ÉCHEC: désactivation sans motif';
  end if;
  if not pg_temp.fails(format('select public.set_member_status(%L, %L, %L, %L)', ca, o, 'suspended', 'Coup d''état'),
                       'supérieurs aux vôtres') then raise exception 'ÉCHEC: l''admin a désactivé le propriétaire'; end if;
  perform public.set_member_status(ca, a2, 'suspended', 'Fin de contrat');
  perform pg_temp.as_user(a2);
  if exists (select 1 from public.companies where id = ca) or (select count(*) from public.my_companies()) <> 0
     or exists (select 1 from public.price_approvals) then
    raise exception 'ÉCHEC: le compte désactivé accède encore à l''entreprise';
  end if;
  r := public.sync_push(pg_temp.op(gen_random_uuid(), ca, jsonb_build_object('currency', 'USD', 'requested_price', '4.10',
         'justification', 'Après désactivation')), 'tel-a2');
  if r -> 0 ->> 'status' <> 'rejected' then raise exception 'ÉCHEC: synchro d''un compte désactivé : %', r; end if;
  perform pg_temp.as_system();
  if not exists (select 1 from public.price_approvals where id = ap3 and requested_by = a2) then
    raise exception 'ÉCHEC: les opérations du compte désactivé ont été supprimées';
  end if;
  perform pg_temp.as_user(ad);
  perform public.set_member_status(ca, a2, 'active', 'Retour');
  perform pg_temp.as_user(a2);
  if (select count(*) from public.my_companies()) <> 1 then raise exception 'ÉCHEC: réactivation'; end if;
  passed := passed || text 'Désactivation : accès et synchro coupés, opérations passées conservées, motif obligatoire, réactivation';

  -- ---------------------------------------------------------------
  -- 13. Permissions hors connexion : le serveur revérifie à la synchro
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  perform public.set_member_permissions(ca, a1, '{}', array['purchases.create']); -- retirée pendant que A1 est hors ligne
  perform pg_temp.as_user(a1);
  r := public.sync_push(pg_temp.op(gen_random_uuid(), ca, jsonb_build_object('currency', 'USD', 'requested_price', '3.90',
         'justification', 'Saisie hors ligne')), 'tel-a1');
  if r -> 0 ->> 'status' <> 'rejected' or r -> 0 ->> 'message' not like '%purchases.create%' then
    raise exception 'ÉCHEC: opération hors ligne acceptée sans permission : %', r;
  end if;
  perform pg_temp.as_user(o);
  perform public.set_member_permissions(ca, a1, '{}', '{}');
  passed := passed || text 'Hors connexion : une permission retirée entre-temps est refusée par le serveur à la synchronisation';

  -- ---------------------------------------------------------------
  -- 14. Invitations
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(ad);
  if not pg_temp.fails(format('select public.invite_member(%L, %L, %L)', ca, 'p3-i@cacao-profit.test', r_owner),
                       'droits que vous n''avez pas') then raise exception 'ÉCHEC: invitation au rôle propriétaire par l''admin'; end if;
  if not pg_temp.fails(format('select public.invite_member(%L, %L, %L)', ca, 'p3-a1@cacao-profit.test', r_ach), 'déjà membre') then
    raise exception 'ÉCHEC: invitation d''un membre actif';
  end if;
  inv := public.invite_member(ca, 'P3-I@cacao-profit.test', r_ach, 'Acheteur Oicha');
  perform pg_temp.as_user(x);
  if exists (select 1 from public.my_invitations()) or exists (select 1 from public.company_invitations) then
    raise exception 'ÉCHEC: invitation visible par un autre compte';
  end if;
  if not pg_temp.fails(format('select public.respond_invitation(%L, true)', inv), 'autre compte') then
    raise exception 'ÉCHEC: invitation acceptée par un autre compte';
  end if;
  perform pg_temp.as_user(i);
  if (select count(*) from public.my_invitations()) <> 1 then raise exception 'ÉCHEC: l''invité ne voit pas son invitation'; end if;
  perform public.respond_invitation(inv, true);
  if not exists (select 1 from public.my_companies() where company_id = ca and role_code = 'acheteur') then
    raise exception 'ÉCHEC: invitation acceptée sans adhésion';
  end if;
  passed := passed || text 'Invitations : rôle contrôlé, réservée au compte invité, adhésion à l''acceptation';

  -- ---------------------------------------------------------------
  -- 15. Historique des activités
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(o);
  select count(*) into n from public.member_activity(ca, null, 500);
  if n < 20 then raise exception 'ÉCHEC: historique incomplet (% lignes)', n; end if;
  if not exists (select 1 from public.member_activity(ca, g, 100) where table_name = 'price_approvals') then
    raise exception 'ÉCHEC: validation absente de l''historique du gestionnaire';
  end if;
  perform pg_temp.as_user(a1);
  select count(*) into n from public.member_activity(ca, a1, 100);
  if n = 0 then raise exception 'ÉCHEC: l''acheteur ne voit pas sa propre activité'; end if;
  if not pg_temp.fails(format('select * from public.member_activity(%L, %L, 10)', ca, g), 'audit.read') then
    raise exception 'ÉCHEC: l''acheteur consulte l''activité d''un autre';
  end if;
  passed := passed || text 'Historique : actions associées à leur auteur et à leur date ; chacun voit la sienne, audit.read voit tout';

  -- ---------------------------------------------------------------
  -- 16. Isolation entre deux entreprises
  -- ---------------------------------------------------------------
  perform pg_temp.as_user(x);
  if exists (select 1 from public.zones where company_id = ca) or exists (select 1 from public.depots where company_id = ca)
     or exists (select 1 from public.buyer_budgets where company_id = ca) or exists (select 1 from public.price_rules where company_id = ca)
     or exists (select 1 from public.price_approvals where company_id = ca) or exists (select 1 from public.user_zones where company_id = ca)
     or exists (select 1 from public.company_subscriptions where company_id = ca) or exists (select 1 from public.company_users where company_id = ca) then
    raise exception 'ÉCHEC: B voit des données de A';
  end if;
  if not pg_temp.fails(format('select * from public.company_members(%L)', ca), 'users.read') then raise exception 'ÉCHEC: B liste les membres de A'; end if;
  if not pg_temp.fails(format('select public.assign_zone(%L, %L, %L)', ca, x, z2), 'zones.manage') then raise exception 'ÉCHEC: B affecte dans A'; end if;
  if not pg_temp.fails(format('select public.check_purchase_price(%L, %L, 3)', ca, 'USD'), 'Accès refusé') then raise exception 'ÉCHEC: B lit les prix de A'; end if;
  if not pg_temp.fails(format('select * from public.buyer_budget_summary(%L)', ca), 'Accès refusé') then raise exception 'ÉCHEC: B lit les budgets de A'; end if;
  if not pg_temp.fails(format('select public.allocate_budget(%L, %L, 10, %L, %L)', ca, a1, 'USD', 'Intrusion'), 'budgets.manage') then
    raise exception 'ÉCHEC: B attribue un budget dans A';
  end if;
  perform pg_temp.as_user(o);
  if exists (select 1 from public.zones where company_id = cb) then raise exception 'ÉCHEC: A voit les zones de B'; end if;
  passed := passed || text 'Isolation : aucune donnée ni fonction de A accessible depuis B (zones, dépôts, budgets, prix, membres)';

  -- ---------------------------------------------------------------
  -- 17. Protection des fonctions d'administration KING TECH et abonnement
  -- ---------------------------------------------------------------
  if not pg_temp.fails(format('select public.admin_set_company_status(%L, %L, %L)', ca, 'active', 'x'), 'KING TECH') then
    raise exception 'ÉCHEC: le propriétaire change le statut de son entreprise';
  end if;
  if not pg_temp.fails(format('select public.admin_set_subscription(%L, %L, %L, null)', ca, 'premium', 'active'), 'KING TECH') then
    raise exception 'ÉCHEC: le propriétaire s''attribue une formule';
  end if;
  if not pg_temp.fails(format('update public.companies set status = %L where id = %L', 'active', ca), 'permission denied') then
    raise exception 'ÉCHEC: statut modifiable directement';
  end if;
  if not pg_temp.fails('select * from public.platform_admins', 'permission denied') then raise exception 'ÉCHEC: liste des admins lisible'; end if;
  if not pg_temp.fails(format('insert into public.plans (code, name) values (%L, %L)', 'gratuit', 'Gratuit'), 'permission denied') then
    raise exception 'ÉCHEC: formule créée par un client';
  end if;
  if not pg_temp.fails(format('update public.company_subscriptions set status = %L where company_id = %L', 'active', ca), 'permission denied') then
    raise exception 'ÉCHEC: abonnement modifiable par un client';
  end if;
  if not pg_temp.fails(format('update public.permissions set read_only = true where code = %L', 'users.create'), 'permission denied') then
    raise exception 'ÉCHEC: catalogue de permissions modifiable';
  end if;
  -- L'administration KING TECH expire l'abonnement : lecture seule, aucune donnée supprimée.
  perform pg_temp.as_system();
  insert into public.platform_admins (user_id) values (k);
  perform pg_temp.as_user(k);
  perform public.admin_set_subscription(ca, 'starter', 'expired', now() - interval '1 day');
  perform pg_temp.as_user(o);
  if (select writable from public.my_companies() where company_id = ca) then raise exception 'ÉCHEC: abonnement expiré encore inscriptible'; end if;
  if not pg_temp.fails(format('select public.allocate_budget(%L, %L, 10, %L, %L)', ca, a1, 'USD', 'Expiré'), 'lecture seule') then
    raise exception 'ÉCHEC: écriture avec un abonnement expiré';
  end if;
  if not exists (select 1 from public.zones where company_id = ca) or (select count(*) from public.company_members(ca)) <> 8 then
    raise exception 'ÉCHEC: données inaccessibles en lecture seule';
  end if;
  perform pg_temp.as_user(k);
  perform public.admin_set_subscription(ca, 'business', 'active', now() + interval '30 days');
  perform pg_temp.as_user(o);
  if not (select writable from public.my_companies() where company_id = ca) then raise exception 'ÉCHEC: réactivation de l''abonnement'; end if;
  passed := passed || text 'Administration KING TECH protégée ; abonnement expiré = lecture seule sans perte de données';

  -- ---------------------------------------------------------------
  -- Accès anonyme aux nouvelles fonctions
  -- ---------------------------------------------------------------
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  if not pg_temp.fails(format('select * from public.company_members(%L)', ca), 'permission denied')
     or not pg_temp.fails('select * from public.zones', 'permission denied') then
    raise exception 'ÉCHEC: accès anonyme';
  end if;
  perform pg_temp.as_system();
  passed := passed || text 'Aucun accès anonyme aux nouvelles tables et fonctions';

  raise exception 'TESTS_OK (%) :: %', array_length(passed, 1), array_to_string(passed, ' | ');
end
$test$;
