// Téléphone partagé : les saisies en attente d'une personne ne partent jamais sous le nom d'une autre (vraie base SQLite, vrai code mobile).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { processQueue } from '../src/index';
import { SqliteOutboxStore, countUnsent, enqueue } from '../../../apps/mobile/src/db/outbox-store';

const schema = readFileSync(join(import.meta.dirname, '..', '..', '..', 'apps', 'mobile', 'src', 'db', 'schema.ts'), 'utf8');
const tables = ['outbox', 'sync_log'].map((t) => new RegExp(`CREATE TABLE IF NOT EXISTS ${t} \\([\\s\\S]*?\\n  \\);`).exec(schema)[0]).join('\n');

it('deux personnes sur le même téléphone : chacune envoie seulement ses saisies', async () => {
  const sql = new DatabaseSync(':memory:');
  sql.exec(tables);
  const db = {
    getAllAsync: async (q, p = []) => sql.prepare(q).all(...p),
    getFirstAsync: async (q, p = []) => sql.prepare(q).get(...p) ?? null,
    runAsync: async (q, p = []) => sql.prepare(q).run(...p),
  };
  const add = (id, userId) => enqueue(db, { id, companyId: 'c', userId, deviceId: 'd', type: 'purchase.create', payload: {} });
  await add('achat-alice', 'alice');
  await add('achat-bruno', 'bruno');

  const sent = [];
  const transport = { push: async (ops) => { sent.push(...ops.map((o) => o.id)); return ops.map((o) => ({ id: o.id, status: 'applied', message: null })); } };
  await processQueue(new SqliteOutboxStore(db, 'bruno'), transport, { trigger: 'auto' });
  expect(sent).toEqual(['achat-bruno']);
  expect(await countUnsent(db, 'alice')).toBe(1);

  await processQueue(new SqliteOutboxStore(db, 'alice'), transport, { trigger: 'auto' });
  expect(sent).toEqual(['achat-bruno', 'achat-alice']);
  expect(await countUnsent(db)).toBe(0);
});
