/**
 * Sauvegarde CACAO PROFIT : outils communs (Prompt 14 §9-10).
 * Aucune donnée en clair n'est écrite sur le disque : tout passe en mémoire, puis dans un fichier chiffré (AES-256-GCM).
 */
import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

export const ROOT = join(import.meta.dirname, '..');
export const PRIVATE = join(ROOT, 'prive'); // dossier jamais envoyé sur GitHub
export const FOLDER = process.env.CACAO_BACKUP_DIR ?? join(PRIVATE, 'sauvegardes');
const KEY_FILE = join(PRIVATE, 'cle-de-sauvegarde.txt');
const MAGIC = Buffer.from('CPB1');
const win = process.platform === 'win32';

export function run(cmd, args, input = '') {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { shell: win, cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [], err = [];
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => err.push(d));
    p.on('error', reject);
    p.on('close', (code) => resolve({ code, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') }));
    p.stdin.end(input);
  });
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Requête SQL sur le projet lié, envoyée par l'entrée standard. Une coupure réseau est réessayée. */
export async function sql(text, { raw = false } = {}) {
  let last = '';
  for (let i = 0; i < 3; i++) {
    const r = await run('supabase', ['db', 'query', '--remote', '--yes', '-o', 'json', '--agent', 'no'], text);
    last = `${r.out}${r.err}`;
    if (raw && /ERROR:/.test(last)) return last;
    if (r.code === 0 && !/unexpected status/.test(last)) return JSON.parse(r.out.slice(r.out.indexOf('[')));
    if (/ERROR:/.test(last)) break;
    await pause(3000);
  }
  // Message d'erreur sans les données.
  throw new Error((last.match(/ERROR:[^"\\]{0,200}/) ?? ['Connexion à la base impossible (réseau ou connexion de la CLI Supabase).'])[0]);
}

export function backupKey(create = false) {
  const env = process.env.CACAO_BACKUP_KEY;
  if (!env && !existsSync(KEY_FILE)) {
    if (!create) throw new Error(`Clé de sauvegarde introuvable : ${KEY_FILE}`);
    mkdirSync(PRIVATE, { recursive: true });
    writeFileSync(KEY_FILE, `${randomBytes(32).toString('hex')}\n`, { flag: 'wx' });
    console.log(`Nouvelle clé créée : ${KEY_FILE}\nCopiez-la en lieu sûr, ailleurs que sur cet ordinateur : sans elle, les sauvegardes sont illisibles.`);
  }
  const key = Buffer.from((env ?? readFileSync(KEY_FILE, 'utf8')).trim(), 'hex');
  if (key.length !== 32) throw new Error('Clé de sauvegarde invalide.');
  return key;
}
export function encrypt(data, key) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(gzipSync(Buffer.from(JSON.stringify(data)))), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), body]);
}
export function decrypt(buf, key) {
  if (!buf.subarray(0, 4).equals(MAGIC)) throw new Error('Ce fichier n’est pas une sauvegarde CACAO PROFIT.');
  const d = createDecipheriv('aes-256-gcm', key, buf.subarray(4, 16));
  d.setAuthTag(buf.subarray(16, 32));
  try {
    return JSON.parse(gunzipSync(Buffer.concat([d.update(buf.subarray(32)), d.final()])).toString('utf8'));
  } catch {
    throw new Error('Sauvegarde illisible : clé incorrecte ou fichier abîmé.');
  }
}
export const sha256 = (b) => createHash('sha256').update(b).digest('hex');
export const listBackups = () => (existsSync(FOLDER) ? readdirSync(FOLDER).filter((f) => /^cacao-\d{4}-\d{2}-\d{2}T\d{6}Z\.cpb$/.test(f)).sort() : []);

/** Conservation : les 3 dernières, puis 7 derniers jours, 4 dernières semaines, 12 derniers mois (la plus récente de chaque période). */
export function toKeep(files) {
  const newest = [...files].sort().reverse();
  const keep = new Set(newest.slice(0, 3)); // toujours les 3 dernières, même du même jour
  const pick = (period, max) => {
    const seen = new Set();
    for (const f of newest) {
      const k = period(new Date(`${f.slice(6, 16)}T00:00:00Z`));
      if (seen.has(k)) continue;
      if (seen.size === max) break;
      seen.add(k);
      keep.add(f);
    }
  };
  pick((d) => d.toISOString().slice(0, 10), 7);
  pick((d) => Math.floor((d.getTime() / 86_400_000 + 3) / 7), 4);
  pick((d) => d.toISOString().slice(0, 7), 12);
  return keep;
}

const ident = (s) => `"${s.replace(/"/g, '""')}"`;
export const quote = (s) => (s === null || s === undefined ? 'null' : `'${String(s).replace(/'/g, "''")}'`);
export const tableName = (t) => t.split('.').map(ident).join('.');
/** Empreinte du contenu d'une table, indépendante de l'ordre des lignes. */
export const fingerprint = (from, cols) => `(select coalesce(md5(string_agg(h, '' order by h)), '-') from (select md5((${cols.map((c) => `coalesce(${ident(c)}::text, '∅')`).join(" || '¦' || ")})) h from ${from}) z)`;

/** Instructions qui recréent les lignes d'une table à partir de la sauvegarde. */
export function insertSql(t, target) {
  const cols = t.columns.map(ident).join(', ');
  let tag = 'cpb';
  while (t.json.includes(`$${tag}$`)) tag += 'x';
  return `insert into ${target} (${cols}) overriding system value select ${cols} from json_populate_recordset(null::${tableName(t.name)}, $${tag}$${t.json}$${tag}$::json);`;
}
export async function record(kind, status, startedAt, x = {}) {
  await sql(`insert into public.backup_runs (kind, status, started_at, size_bytes, tables, rows, sha256, details) values (${quote(kind)}, ${quote(status)}, ${quote(startedAt)},
    ${x.size ?? 'null'}, ${x.tables ?? 'null'}, ${x.rows ?? 'null'}, ${quote(x.sha256)}, ${quote(x.details)}) returning id`);
}
