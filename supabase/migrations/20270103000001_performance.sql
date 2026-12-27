-- =====================================================================
-- CACAO PROFIT — Prompt 17 §16 : rapports rapides avec de gros volumes.
-- Mesuré avec supabase/volumes/volumes.sql : l'écran Stock mettait 3 s avec 1 500 mouvements, car les droits
-- étaient recalculés à chaque ligne DANS les fonctions de rapport (les règles des tables sont traitées en 20270102).
-- Les mêmes droits sont maintenant lus une fois par requête. Le corps des fonctions ne change pas ailleurs.
-- =====================================================================
do $perf$
declare
  f record;
  a text;
  src text;
  done text[] := '{}';
begin
  for f in select p.oid, p.oid::regprocedure::text as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname in ('public', 'app') and p.prokind = 'f' and p.proname not like 'can[_]%'
             and p.prosrc ~ 'app[.](can_see_buyer_ops|can_see_sale|can_see_lot)[(][a-z]+[.]|app[.]can_access_depot[(]p_company, depot_id[)]|app[.]purchase_entry_depot[(]p[.]id[)] is null' loop
    src := pg_get_functiondef(f.oid);
    foreach a in array array['x', 'p', 'l', 'd', 's', 'sa', 'lp'] loop
      src := replace(src, format('app.can_see_buyer_ops(%1$s.company_id, %1$s.buyer_id)', a),
        format('(%1$s.company_id in (select app.my_companies(''purchases.read'')) or (%1$s.buyer_id = auth.uid() and %1$s.company_id in (select app.my_companies())) or (%1$s.company_id, %1$s.buyer_id) in (select zz.company_id, zz.user_id from app.my_supervised() zz))', a));
      src := replace(src, format('app.can_see_sale(%1$s.company_id, %1$s.depot_id, %1$s.seller_id)', a),
        format('(%1$s.company_id in (select app.my_companies(''sales.read'', ''sales.create'', ''sales.validate'', ''customers.manage'', ''sales.deliveries'', ''sales.payments'')) and (%1$s.seller_id = auth.uid() or %1$s.depot_id is null or %1$s.depot_id in (select app.my_depots())))', a));
      src := replace(src, format('app.can_see_lot(%1$s.company_id, %1$s.depot_id)', a),
        format('(%1$s.company_id in (select app.my_companies(''drying.read'', ''drying.manage'', ''drying.close'', ''drying.costs'')) and (%1$s.depot_id is null or %1$s.depot_id in (select app.my_depots())))', a));
    end loop;
    src := replace(src, 'app.can_access_depot(p_company, depot_id)', 'depot_id in (select app.my_depots())');
    src := replace(src, 'app.purchase_entry_depot(p.id) is null', 'not exists (select 1 from public.stock_movements zm where zm.source_key = ''purchase:'' || p.id::text)');
    execute src;
    done := done || f.name;
  end loop;
  if cardinality(done) < 8 then raise exception 'Fonctions de rapport introuvables : %', done; end if;
  raise notice 'Fonctions accélérées : %', array_to_string(done, ', ');
end;
$perf$;
