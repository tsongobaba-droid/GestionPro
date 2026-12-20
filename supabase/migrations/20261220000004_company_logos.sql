-- =====================================================================
-- CACAO PROFIT — Migration 9 (Prompt 3) : logos des entreprises.
-- Bucket public en lecture (un logo n'est pas une donnée sensible),
-- écriture réservée aux membres ayant « company.update », dans le
-- dossier <company_id>/ de leur entreprise uniquement.
-- =====================================================================

create or replace function app.try_uuid(p text)
returns uuid language plpgsql immutable set search_path = '' as $$
begin
  return p::uuid;
exception when others then
  return null;
end;
$$;
grant execute on function app.try_uuid(text) to authenticated, service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('company-logos', 'company-logos', true, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy company_logos_select on storage.objects for select to authenticated
  using (bucket_id = 'company-logos' and app.is_member(app.try_uuid((storage.foldername(name))[1])));
create policy company_logos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'company-logos'
              and app.has_permission(app.try_uuid((storage.foldername(name))[1]), 'company.update'));
create policy company_logos_update on storage.objects for update to authenticated
  using (bucket_id = 'company-logos'
         and app.has_permission(app.try_uuid((storage.foldername(name))[1]), 'company.update'))
  with check (bucket_id = 'company-logos'
              and app.has_permission(app.try_uuid((storage.foldername(name))[1]), 'company.update'));
create policy company_logos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'company-logos'
         and app.has_permission(app.try_uuid((storage.foldername(name))[1]), 'company.update'));
