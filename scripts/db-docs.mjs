#!/usr/bin/env node
/** Écrit docs/base-de-donnees.md d'après la base réelle : tables, colonnes, accès et fonctions. Aucune donnée n'est lue. */
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, sql } from './backup-lib.mjs';

const [tables, functions, buckets, jobs] = await Promise.all([
  sql(`select c.relname as name, coalesce(obj_description(c.oid), '') as note,
      (select string_agg(a.attname || case when a.attnotnull then '' else '?' end, ', ' order by a.attnum) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as columns,
      has_any_column_privilege('authenticated', c.oid, 'select') and exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as readable
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 1`),
  sql(`select p.proname as name, pg_get_function_identity_arguments(p.oid) as args, has_function_privilege('authenticated', p.oid, 'execute') as open
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype order by 1`),
  sql('select id, file_size_limit as size, public from storage.buckets order by 1'),
  sql('select jobname as name, schedule from cron.job order by 1'),
]);
const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\s+/g, ' ');
const fn = (list) => list.map((f) => `- \`${f.name}(${cell(f.args)})\``).join('\n');
writeFileSync(join(ROOT, 'docs', 'base-de-donnees.md'), `# Dictionnaire de la base

<!-- Fichier produit par « npm run docs:base ». Ne pas modifier à la main. -->

${tables.length} tables, ${functions.length} fonctions, ${readdirSync(join(ROOT, 'supabase', 'migrations')).length} migrations dans \`supabase/migrations\`, appliquées dans l'ordre de leur nom.

- **Lecture directe** : l'application lit la table, limitée par les règles RLS à l'entreprise et aux droits de la personne.
- **Par fonction** : la table est fermée ; seule une fonction SQL contrôlée y accède.
- Les écritures passent presque toutes par des fonctions. Une colonne suivie de \`?\` peut rester vide.

## Tables

| Table | Accès | Colonnes |
|---|---|---|
${tables.map((t) => `| \`${t.name}\`${t.note ? `<br>${cell(t.note)}` : ''} | ${t.readable ? 'Lecture directe' : 'Par fonction'} | ${cell(t.columns)} |`).join('\n')}

## Fichiers

| Dossier | Taille maximale | Visible sans connexion |
|---|---|---|
${buckets.map((b) => `| \`${b.id}\` | ${(b.size / 1048576).toFixed(0)} Mo | ${b.public ? 'oui' : 'non'} |`).join('\n')}

## Tâches planifiées (heure UTC)

${jobs.map((j) => `- \`${j.name}\` : \`${j.schedule}\``).join('\n')}

## Fonctions appelées par l'application

${fn(functions.filter((f) => f.open))}

## Fonctions réservées au serveur

${fn(functions.filter((f) => !f.open))}
`);
console.log(`docs/base-de-donnees.md : ${tables.length} tables, ${functions.length} fonctions.`);
