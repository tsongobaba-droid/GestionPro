#!/usr/bin/env node
/**
 * Test de bout en bout de la synchronisation contre le projet Supabase lié.
 * Les clés sont lues à l'exécution via la CLI supabase (connectée) et passées
 * au test en variables d'environnement : elles ne sont JAMAIS écrites sur disque.
 * Usage : npm run test:e2e
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const ref = readFileSync(join(root, 'supabase', '.temp', 'project-ref'), 'utf8').trim();
const win = process.platform === 'win32';

const raw = execFileSync('supabase', ['projects', 'api-keys', '--remote', ref, '--reveal', '-o', 'json', '--agent', 'no'], {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], shell: win,
});
const keys = JSON.parse(raw.slice(raw.indexOf('[')));
const pick = (type) => keys.find((k) => k.type === type)?.api_key;

execFileSync('npx', ['vitest', 'run', '--config', 'vitest.e2e.config.mts'], {
  cwd: join(root, 'packages', 'core'),
  stdio: 'inherit',
  shell: win,
  env: {
    ...process.env,
    SUPABASE_URL: `https://${ref}.supabase.co`,
    SUPABASE_PUBLISHABLE_KEY: pick('publishable'),
    SUPABASE_SECRET_KEY: pick('secret'),
  },
});
