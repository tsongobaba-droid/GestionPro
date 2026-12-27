#!/usr/bin/env node
/**
 * Lance les tests SQL de supabase/tests sur le projet Supabase lié.
 * Chaque fichier se termine par une exception « TESTS_OK » qui annule
 * toutes les données créées : le test ne laisse aucune trace dans la base.
 * Usage : npm run test:db            (projet lié)
 *         npm run test:db -- --local (base locale jetable, utilisée par GitHub)
 */
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(import.meta.dirname, '..', 'supabase', 'tests');
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
let failures = 0;
const target = process.argv.includes('--local') ? [] : ['--remote', '--yes'];

function runFile(file) {
  try {
    return execFileSync(
      'supabase',
      ['db', 'query', ...target, '-f', join(dir, file), '--agent', 'no'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' },
    );
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error('Outil « supabase » introuvable : npm install --global supabase');
    return `${e.stdout ?? ''}${e.stderr ?? ''}`;
  }
}

for (const file of files) {
  let output = runFile(file);
  // Coupure réseau (ni succès ni erreur SQL) : une seule nouvelle tentative.
  for (let attempt = 1; attempt <= 2 && !/TESTS_OK|ERROR:/.test(output); attempt++) {
    console.warn(`… ${file} : connexion interrompue, nouvelle tentative (${attempt}/2)`);
    output = runFile(file);
  }
  const ok = output.match(/TESTS_OK \((\d+)\) :: ([^"]*)/);
  if (ok) {
    console.log(`✔ ${file} — ${ok[1]} vérifications réussies`);
    // Le CLI Supabase peut tronquer les messages longs : le nombre ci-dessus fait foi.
    for (const name of ok[2].split(' | ')) {
      const clean = name.split(/\r?\n|\\n/)[0].trim();
      if (clean) console.log(`    ✔ ${clean}`);
    }
  } else {
    failures++;
    const err = output.match(/ERROR:\s+(.*?)(\\n|")/);
    console.error(`✘ ${file} — ${err ? err[1] : output.trim().slice(-500)}`);
  }
}

process.exit(failures ? 1 : 0);
