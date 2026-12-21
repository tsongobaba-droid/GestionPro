-- =====================================================================
-- CACAO PROFIT — Migration 13 (Prompt 5) : téléchargement des affectations
-- de lots vers le téléphone, avec l'achat et le fournisseur d'origine
-- (traçabilité consultable hors connexion, prix masqué sans drying.costs).
-- =====================================================================
create or replace function public.lot_allocations_pull(p_company uuid, p_since timestamptz default null)
returns table (id uuid, lot_id uuid, purchase_id uuid, quantity_kg text, status public.entry_status, created_at timestamptz,
               purchase_number text, purchased_at timestamptz, supplier_name text, supplier_code text,
               purchase_net_kg text, humidity_pct text, unit_price text, currency public.currency_code)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_costs boolean := app.has_permission(p_company, 'drying.costs') or app.has_permission(p_company, 'purchases.read');
begin
  return query
  select lp.id, lp.lot_id, lp.purchase_id, lp.quantity_kg::text, lp.status, lp.created_at, p.number, p.purchased_at, s.name, s.code,
         p.net_kg::text, p.humidity_pct::text, case when v_costs then p.unit_price::text end, p.currency
  from public.lot_purchases lp
  join public.drying_lots l on l.id = lp.lot_id
  join public.purchases p on p.id = lp.purchase_id
  join public.suppliers s on s.id = p.supplier_id
  where lp.company_id = p_company and app.can_see_lot(l.company_id, l.depot_id)
    and (p_since is null or l.created_at >= p_since or l.status not in ('closed', 'cancelled'))
  order by lp.created_at
  limit 5000;
end;
$$;
revoke all on function public.lot_allocations_pull(uuid, timestamptz) from public, anon;
grant execute on function public.lot_allocations_pull(uuid, timestamptz) to authenticated;
