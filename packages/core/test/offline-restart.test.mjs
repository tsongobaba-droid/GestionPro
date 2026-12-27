// Prompt 17 §15 : connexion perdue, plusieurs saisies, application fermée puis rouverte, retour d'Internet (vrai fichier SQLite, vrai code mobile).
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { processQueue } from '../src/index';
import { SqliteOutboxStore, countUnsent, enqueue } from '../../../apps/mobile/src/db/outbox-store';

const schema = readFileSync(join(import.meta.dirname, '..', '..', '..', 'apps', 'mobile', 'src', 'db', 'schema.ts'), 'utf8');
const tables = ['outbox', 'sync_log'].map((t) => new RegExp(`CREATE TABLE IF NOT EXISTS ${t} \\([\\s\\S]*?\\n  \\);`).exec(schema)[0]).join('\n');
const open = (file) => {
  const sql = new DatabaseSync(file);
  sql.exec(tables);
  return {
    getAllAsync: async (q, p = []) => sql.prepare(q).all(...p),
    getFirstAsync: async (q, p = []) => sql.prepare(q).get(...p) ?? null,
    runAsync: async (q, p = []) => sql.prepare(q).run(...p),
    close: () => sql.close(),
  };
};

it('rien n’est perdu ni envoyé deux fois après fermeture, coupures et retour d’Internet', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cacao-hors-ligne-'));
  const file = join(dir, 'telephone.db');
  let db = open(file);
  try {
    const add = (id, type) => enqueue(db, { id, companyId: 'c', userId: 'u', deviceId: 'd', type, payload: { id } });
    await add('achat-1', 'purchase.create');
    await add('achat-2', 'purchase.create');
    await add('depense', 'finance.entry');
    await add('stock', 'stock.exit');
    const offline = { push: async () => { throw new TypeError('Network request failed'); } };
    await processQueue(new SqliteOutboxStore(db, 'u'), offline, { trigger: 'auto', now: () => new Date('2027-01-01T08:00:00Z') });
    expect(await countUnsent(db, 'u')).toBe(4);
    db.close();

    db = open(file);
    expect(await countUnsent(db, 'u')).toBe(4);

    // Le serveur enregistre tout, mais la réponse se perd : le téléphone devra renvoyer les mêmes opérations.
    const server = new Map();
    let cut = true;
    const network = {
      push: async (ops) => {
        const results = ops.map((o) => {
          if (o.id === 'stock') return { id: o.id, status: 'rejected', message: 'Stock insuffisant.' };
          const known = server.has(o.id);
          server.set(o.id, (server.get(o.id) ?? 0) + (known ? 0 : 1));
          return { id: o.id, status: known ? 'duplicate' : 'applied', message: null };
        });
        if (cut) { cut = false; throw new Error('Délai dépassé'); }
        return results;
      },
    };
    await processQueue(new SqliteOutboxStore(db, 'u'), network, { trigger: 'manual', now: () => new Date('2027-01-01T18:00:00Z') });
    db.close();
    db = open(file);
    await processQueue(new SqliteOutboxStore(db, 'u'), network, { trigger: 'manual', now: () => new Date('2027-01-02T08:00:00Z') });

    expect([...server.entries()]).toEqual([['achat-1', 1], ['achat-2', 1], ['depense', 1]]);
    const rows = await db.getAllAsync('SELECT id, status, server_message FROM outbox ORDER BY id');
    expect(rows.find((r) => r.id === 'stock')).toMatchObject({ status: 'rejected', server_message: 'Stock insuffisant.' });
    expect(rows.filter((r) => r.status === 'synced').map((r) => r.id)).toEqual(['achat-1', 'achat-2', 'depense']);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
