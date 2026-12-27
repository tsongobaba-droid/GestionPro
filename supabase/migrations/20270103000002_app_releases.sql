-- =====================================================================
-- CACAO PROFIT — Prompt 17 §19 : versions de l'application mobile et avis de mise à jour.
-- KING TECH SOLUTIONS publie une version avec ses nouveautés ; les téléphones plus anciens affichent un avis.
-- Une version « importante » est signalée plus fortement mais ne bloque jamais l'application :
-- des opérations hors connexion peuvent encore attendre leur envoi.
-- =====================================================================
create table public.app_releases (
  version      text primary key check (version ~ '^[0-9]{1,4}[.][0-9]{1,4}[.][0-9]{1,4}$'),
  released_on  date not null default current_date,
  notes        text not null check (char_length(btrim(notes)) between 3 and 4000),
  important    boolean not null default false,
  download_url text check (download_url ~ '^https://[^[:space:]]+$' and char_length(download_url) <= 500),
  published    boolean not null default false,
  created_by   uuid,
  updated_at   timestamptz not null default now()
);
alter table public.app_releases enable row level security;
revoke all on public.app_releases from public, anon, authenticated;
grant select on public.app_releases to authenticated;
create policy app_releases_read on public.app_releases for select to authenticated
  using (published or (select app.platform_can('billing.settings')));

create or replace function public.admin_release_save(p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_version text := btrim(p_data ->> 'version');
begin
  perform app.platform_assert('billing.settings');
  insert into public.app_releases as t (version, released_on, notes, important, download_url, published, created_by)
  values (v_version, coalesce(nullif(p_data ->> 'released_on', '')::date, current_date), btrim(p_data ->> 'notes'),
          coalesce((p_data ->> 'important')::boolean, false), nullif(btrim(p_data ->> 'download_url'), ''),
          coalesce((p_data ->> 'published')::boolean, false), auth.uid())
  on conflict (version) do update set released_on = excluded.released_on, notes = excluded.notes, important = excluded.important,
    download_url = excluded.download_url, published = excluded.published, updated_at = now();
  perform app.billing_log('release.save', 'release', v_version, null, p_data);
end;
$$;
revoke all on function public.admin_release_save(jsonb) from public, anon;
grant execute on function public.admin_release_save(jsonb) to authenticated;
