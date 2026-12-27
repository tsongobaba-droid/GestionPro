// Contrôle permanent : aucun secret dans le dépôt, session du téléphone protégée (Prompt 14 §12, §16).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..', '..', '..');

describe('Prompt 14 — secrets et stockage local', () => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n')
    .filter((f) => /\.(ts|tsx|js|mjs|cjs|json|sql|md|toml|yml|yaml|example)$/.test(f) && !f.endsWith('package-lock.json'));
  const read = (f) => readFileSync(join(root, f), 'utf8');
  it('aucune clé secrète dans les fichiers du dépôt', () => {
    const secret = /sbp_[0-9a-f]{20,}|sb_secret_[A-Za-z0-9_-]{10,}|\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{10,}|sk_live_[A-Za-z0-9]+|-----BEGIN [A-Z ]*PRIVATE KEY|eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}/;
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((f) => secret.test(read(f)))).toEqual([]);
  });
  it('le code mobile n’utilise que la clé publiable, en HTTPS', () => {
    const mobile = files.filter((f) => f.startsWith('apps/mobile/') && /\.(ts|tsx|json|example)$/.test(f));
    expect(mobile.filter((f) => /service_role|SERVICE_ROLE|SECRET_KEY/.test(read(f).replace(/^#.*$/gm, '')))).toEqual([]);
    expect(mobile.filter((f) => /['"`]http:\/\/(?!localhost|www\.w3\.org)/.test(read(f)))).toEqual([]);
  });
  it('la session du téléphone est dans le stockage sécurisé, pas en clair', () => {
    const client = read('apps/mobile/src/lib/supabase.ts');
    expect(client).toContain('storage: secureStorage');
    expect(client).not.toMatch(/storage:\s*localStorage/);
    expect(read('apps/mobile/app.json')).toContain('"useSQLCipher": true');
  });
});
