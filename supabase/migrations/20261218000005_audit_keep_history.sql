-- =====================================================================
-- CACAO PROFIT — Migration 5 : le journal d'audit survit à la suppression
-- d'une entreprise (purge administrative KING TECH).
-- Avant : la clé étrangère audit_logs.company_id empêchait de journaliser
-- la suppression (l'entreprise n'existait plus) et bloquait donc la purge.
-- La lecture reste protégée par RLS (permission audit.read de l'entreprise).
-- =====================================================================

alter table public.audit_logs drop constraint if exists audit_logs_company_id_fkey;
comment on column public.audit_logs.company_id is
  'Entreprise concernée (sans clé étrangère : l''historique est conservé même après purge).';
