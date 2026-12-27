#!/usr/bin/env node
/**
 * Test de volumes (Prompt 17 §16) sur la base LOCALE jetable : jamais sur la base de production.
 * Usage : npm run test:volumes [-- nombre d'achats]   (10 000 par défaut, soit 50 000 mouvements de stock)
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const count = Number(process.argv[2] ?? 10_000);
if (!Number.isInteger(count) || count < 10 || count > 200_000) throw new Error('Nombre d’achats entre 10 et 200 000.');
const dir = mkdtempSync(join(tmpdir(), 'cacao-volumes-'));
const file = join(dir, 'volumes.sql');
writeFileSync(file, readFileSync(join(import.meta.dirname, '..', 'supabase', 'volumes', 'volumes.sql'), 'utf8').replaceAll('{{ACHATS}}', String(count)));
let output;
try {
  output = execFileSync('supabase', ['db', 'query', '-f', file, '--agent', 'no'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
} catch (e) {
  output = `${e.stdout ?? ''}${e.stderr ?? ''}${e.code === 'ENOENT' ? 'Outil « supabase » introuvable.' : ''}`;
} finally {
  rmSync(dir, { recursive: true });
}
const ok = /TESTS_OK \(\d+\) :: ([^"]*)/.exec(output);
console.log(ok ? ok[1].split(/\r?\n|\\n/)[0].split(' | ').join('\n') : output.slice(-4000).split(' | ').join('\n'));
if (!ok) process.exit(1);
