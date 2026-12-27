#!/usr/bin/env node
/**
 * Sauvegarde complète et chiffrée : toutes les tables, les comptes, et les fichiers (justificatifs, logos).
 * Le fichier est relu et vérifié avant d'être déclaré réussi, puis les anciennes sauvegardes sont triées.
 * Usage : npm run backup      (nécessite la CLI supabase connectée)
 */
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { backupKey, decrypt, encrypt, fingerprint, FOLDER, listBackups, quote, record, ROOT, run, sha256, sql, tableName, toKeep } from './backup-lib.mjs';

const startedAt = new Date().toISOString();
const BATCH = 4 * 1024 * 1024; // taille maximale lue par requête

async function readTables() {
  const list = await sql(`select n.nspname || '.' || c.relname as name, pg_relation_size(c.oid)::bigint as size,
      (select json_agg(a.attname order by a.attnum) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = '') as columns
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and (n.nspname = 'public' or (n.nspname = 'auth' and c.relname in ('users', 'identities'))) order by 1`);
  const groups = [];
  let size = Infinity;
  for (const t of list) {
    if (size + Number(t.size) > BATCH) { groups.push([]); size = 0; }
    groups.at(-1).push(t);
    size += Number(t.size);
  }
  // Quatre groupes à la fois : plus rapide, et moins de temps écoulé entre la première et la dernière table.
  const out = [];
  const queue = [...groups];
  const worker = async () => {
    for (let g = queue.shift(); g; g = queue.shift()) {
      const parts = g.map((t) => `select ${quote(t.name)} as name, count(*)::int as rows, coalesce(json_agg(t)::text, '[]') as json, ${fingerprint(tableName(t.name), t.columns)} as md5 from ${tableName(t.name)} t`);
      const got = await sql(parts.join('\nunion all\n'));
      for (const r of got) out.push({ ...r, columns: g.find((t) => t.name === r.name).columns });
      process.stdout.write(`\rLecture : ${out.length} / ${list.length} tables`);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  if (out.length !== list.length) throw new Error(`${out.length} tables lues sur ${list.length}`);
  out.sort((x, y) => list.findIndex((t) => t.name === x.name) - list.findIndex((t) => t.name === y.name));
  console.log();
  return out;
}

async function readFiles() {
  const objects = await sql('select bucket_id as bucket, name, metadata ->> \'mimetype\' as type from storage.objects order by 1, 2');
  if (!objects.length) return [];
  // Clé lue à l'exécution par la CLI connectée, gardée en mémoire seulement.
  const ref = readFileSync(join(ROOT, 'supabase', '.temp', 'project-ref'), 'utf8').trim();
  const r = await run('supabase', ['projects', 'api-keys', '--remote', ref, '--reveal', '-o', 'json', '--agent', 'no']);
  const key = JSON.parse(r.out.slice(r.out.indexOf('['))).find((k) => k.type === 'secret')?.api_key;
  const files = [];
  for (const o of objects) {
    const res = await fetch(`https://${ref}.supabase.co/storage/v1/object/${o.bucket}/${o.name.split('/').map(encodeURIComponent).join('/')}`, { headers: { apikey: key, authorization: `Bearer ${key}` } });
    if (!res.ok) throw new Error(`Fichier illisible : ${o.bucket}/${o.name} (HTTP ${res.status})`);
    files.push({ ...o, b64: Buffer.from(await res.arrayBuffer()).toString('base64') });
  }
  return files;
}

try {
  const key = backupKey(true);
  const [tables, files, migrations] = [await readTables(), await readFiles(), await sql('select version from supabase_migrations.schema_migrations order by 1')];
  const rows = tables.reduce((n, t) => n + t.rows, 0);
  const data = { format: 1, created_at: startedAt, migrations: migrations.map((m) => m.version), tables, files };
  const buf = encrypt(data, key);
  mkdirSync(FOLDER, { recursive: true });
  const name = `cacao-${startedAt.slice(0, 19).replace(/:/g, '')}Z.cpb`;
  const tmp = join(FOLDER, `${name}.tmp`);
  writeFileSync(tmp, buf);
  // Vérification : le fichier écrit est relu, déchiffré et comparé.
  const back = decrypt(readFileSync(tmp), key);
  if (back.tables.length !== tables.length || back.files.length !== files.length || back.tables.some((t, i) => t.md5 !== tables[i].md5 || JSON.parse(t.json).length !== t.rows)) {
    throw new Error('Vérification échouée : la sauvegarde écrite ne correspond pas aux données lues.');
  }
  renameSync(tmp, join(FOLDER, name));
  const all = listBackups();
  const keep = toKeep(all);
  for (const f of all) if (!keep.has(f)) unlinkSync(join(FOLDER, f));
  await record('backup', 'success', startedAt, { size: buf.length, tables: tables.length, rows, sha256: sha256(buf), details: `${files.length} fichier(s) joint(s)` })
    .catch((e) => console.warn(`! Sauvegarde valable, mais non inscrite dans le suivi : ${e.message}`));
  console.log(`✔ Sauvegarde réussie et vérifiée : ${join(FOLDER, name)}\n  ${tables.length} tables, ${rows} lignes, ${files.length} fichier(s), ${Math.round(buf.length / 1024)} Ko chiffrés. ${keep.size} sauvegarde(s) conservée(s).`);
} catch (e) {
  console.error(`✘ Sauvegarde ÉCHOUÉE : ${e.message}`);
  await record('backup', 'failed', startedAt, { details: String(e.message).slice(0, 300) }).catch(() => {});
  process.exit(1);
}
