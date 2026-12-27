-- =====================================================================
-- CACAO PROFIT — Migration 23 (Prompt 15) : interface.
--  * home_summary : les chiffres de l'accueil en UN seul appel, copiés sur le téléphone. Chaque partie
--    n'est renvoyée que si la personne a le droit de la voir (absente sinon, jamais remplacée par zéro).
--  * profile_save, photo de profil (stockage privé).
-- =====================================================================

create or replace function public.home_summary(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Africa/Lubumbashi')::date;
  v_start timestamptz := v_today::timestamp at time zone 'Africa/Lubumbashi';
  v jsonb;
  v_depots uuid[];
begin
  if not app.is_member(p_company) then raise exception 'Accès refusé à cette entreprise.' using errcode = '42501'; end if;
  v := jsonb_build_object('date', v_today, 'generated_at', now());

  if app.has_permission(p_company, 'purchases.read') or app.has_permission(p_company, 'reports.dashboard') then
    v := v || jsonb_build_object('purchases', (select jsonb_build_object('count', count(*), 'kg', coalesce(sum(net_kg), 0)::text,
        'amounts', (select coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'amount', a::text)), '[]'::jsonb) from (
          select currency, sum(total_amount) a from public.purchases where company_id = p_company and status = 'validated' and purchased_at >= v_start
            and (app.has_permission(p_company, 'reports.dashboard') or app.can_see_buyer_ops(p_company, buyer_id)) group by currency) x))
      from public.purchases where company_id = p_company and status = 'validated' and purchased_at >= v_start
            and (app.has_permission(p_company, 'reports.dashboard') or app.can_see_buyer_ops(p_company, buyer_id))));
  end if;

  -- Seulement les ventes que la personne peut déjà consulter (un magasinier : celles de ses dépôts).
  if app.has_permission(p_company, 'sales.read') or app.has_permission(p_company, 'reports.dashboard') then
    v := v || jsonb_build_object('sales', (select jsonb_build_object('count', count(*), 'kg', coalesce(sum(quantity_kg), 0)::text,
        'amounts', (select coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'amount', a::text)), '[]'::jsonb) from (
          select currency, sum(net_amount) a from public.sales where company_id = p_company and status = 'validated' and sold_at >= v_start
            and (app.has_permission(p_company, 'reports.dashboard') or app.can_see_sale(p_company, depot_id, seller_id)) group by currency) x))
      from public.sales where company_id = p_company and status = 'validated' and sold_at >= v_start
            and (app.has_permission(p_company, 'reports.dashboard') or app.can_see_sale(p_company, depot_id, seller_id))));
  end if;

  -- Stock : tous les dépôts pour la direction ; seulement les siens pour un responsable de dépôt.
  if app.has_stock_access(p_company) or app.has_permission(p_company, 'reports.dashboard') then
    select coalesce(array_agg(d.id), '{}') into v_depots from public.depots d
    where d.company_id = p_company and (app.has_permission(p_company, 'reports.dashboard') or app.can_access_depot(p_company, d.id));
    v := v || jsonb_build_object('stock', (select jsonb_build_object(
        'wet', coalesce(sum(quantity_kg) filter (where state = 'wet'), 0)::text, 'drying', coalesce(sum(quantity_kg) filter (where state = 'drying'), 0)::text,
        'dry', coalesce(sum(quantity_kg) filter (where state = 'dry'), 0)::text, 'transit', coalesce(sum(quantity_kg) filter (where state = 'transit'), 0)::text,
        'in_today', coalesce(sum(quantity_kg) filter (where quantity_kg > 0 and moved_at >= v_start and kind::text in ('purchase_in', 'transfer_in', 'return_in')), 0)::text,
        'out_today', coalesce(-sum(quantity_kg) filter (where quantity_kg < 0 and moved_at >= v_start and kind::text in ('sale_out', 'transfer_out', 'transport_out')), 0)::text,
        'depots', cardinality(v_depots),
        'transfers_to_receive', (select count(*) from public.stock_transfers t where t.company_id = p_company and t.status = 'in_transit' and t.to_depot_id = any (v_depots)),
        'transfers_open', (select count(*) from public.stock_transfers t where t.company_id = p_company and t.status in ('validated', 'preparing', 'in_transit', 'partially_received')
          and (t.to_depot_id = any (v_depots) or t.from_depot_id = any (v_depots))),
        'lots_open', (select count(*) from public.drying_lots l where l.company_id = p_company and l.status in ('preparation', 'waiting', 'drying', 'control')
          and (l.depot_id is null or l.depot_id = any (v_depots))))
      from public.stock_movements where company_id = p_company and depot_id = any (v_depots)));
  end if;

  if app.has_finance_access(p_company) or app.has_permission(p_company, 'reports.financial') then
    v := v || jsonb_build_object('finance', jsonb_build_object(
      'expenses_today', (select coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'amount', a::text)), '[]'::jsonb) from (
          select currency, sum(amount) a from public.finance_entries where company_id = p_company and kind = 'expense' and status = 'validated' and entry_date = v_today group by currency) x),
      'treasury', (select coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'amount', a::text)), '[]'::jsonb) from (
          select currency, sum(app.account_balance(id)) a from public.cash_accounts where company_id = p_company and status = 'active' group by currency) x),
      'receivables', (select coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'amount', a::text)), '[]'::jsonb) from (
          select currency, sum(b) a from (
            select currency, balance b from public.customer_receivables where company_id = p_company and balance > 0
            union all select currency, balance from public.finance_obligations where company_id = p_company and direction = 'receivable' and status = 'active' and balance > 0) y group by currency) x),
      'debts', (select coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'amount', a::text)), '[]'::jsonb) from (
          select currency, sum(b) a from (
            select currency, balance b from public.purchases where company_id = p_company and status = 'validated' and balance > 0
            union all select currency, balance from public.finance_entries where company_id = p_company and kind = 'expense' and status = 'validated' and balance > 0
            union all select currency, balance from public.finance_obligations where company_id = p_company and direction = 'payable' and status = 'active' and balance > 0
            union all select currency, balance from public.loans where company_id = p_company and status = 'active' and source_kind <> 'equity' and balance > 0) y group by currency) x)));
  end if;

  -- Résultat du mois : « provisoire » (toutes les ventes, coûts connus) et « réalisé » (ventes livrées, coûts définitifs).
  if app.has_permission(p_company, 'finance.read') or app.has_permission(p_company, 'reports.financial') then
    v := v || jsonb_build_object('result', (select coalesce(jsonb_agg(jsonb_build_object('currency', r ->> 'currency', 'estimated', r ->> 'net_result', 'realized', r ->> 'realized_net',
        'unknown_cost_sales', r -> 'unknown_cost_sales')), '[]'::jsonb)
      from jsonb_array_elements(public.income_statement(p_company, date_trunc('month', v_today)::date, v_today, '{}'::jsonb) -> 'by_currency') r));
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- Profil : photo facultative, visible par les personnes de la même entreprise
-- ---------------------------------------------------------------------
alter table public.profiles add column avatar_path text check (avatar_path is null or char_length(avatar_path) <= 200);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
create policy avatars_select on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (app.try_uuid((storage.foldername(name))[1]) = auth.uid() or app.shares_company(app.try_uuid((storage.foldername(name))[1]))));
create policy avatars_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and app.try_uuid((storage.foldername(name))[1]) = auth.uid());
create policy avatars_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and app.try_uuid((storage.foldername(name))[1]) = auth.uid());

create or replace function public.profile_save(p_full_name text, p_phone text, p_locale text default 'fr', p_avatar text default null)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or app.session_state() <> 'ok' then raise exception 'Authentification requise.' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_full_name, ''))) not between 2 and 120 then raise exception 'Indiquez votre nom complet.' using errcode = '22023'; end if;
  if nullif(btrim(p_phone), '') is not null and btrim(p_phone) !~ '^[+]?[0-9 ]{6,20}$' then raise exception 'Numéro de téléphone invalide.' using errcode = '22023'; end if;
  if p_avatar is not null and p_avatar not like auth.uid()::text || '/%' then raise exception 'Photo invalide.' using errcode = '22023'; end if;
  update public.profiles set full_name = btrim(p_full_name), phone = nullif(btrim(p_phone), ''), locale = coalesce(nullif(p_locale, ''), 'fr'), avatar_path = p_avatar where id = auth.uid();
  return 'Profil enregistré.';
end;
$$;

revoke all on function public.home_summary(uuid), public.profile_save(text, text, text, text) from public, anon;
grant execute on function public.home_summary(uuid), public.profile_save(text, text, text, text) to authenticated;
