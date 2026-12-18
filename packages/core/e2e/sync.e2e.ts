/**
 * Test de bout en bout de la synchronisation contre le VRAI projet Supabase.
 * Lancement : npm run test:e2e (racine). Variables requises (fournies par scripts/test-e2e.mjs) :
 *   SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY (jamais versionnée, lue à l'exécution).
 * Le test crée un utilisateur et une entreprise de test, puis les supprime.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryOutboxStore, newId, processQueue, type OutboxOp, type PushResult, type SyncTransport } from '../src';

const url = process.env.SUPABASE_URL ?? '';
const publishable = process.env.SUPABASE_PUBLISHABLE_KEY ?? '';
const secret = process.env.SUPABASE_SECRET_KEY ?? '';

const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
let client: SupabaseClient;
let userId = '';
let companyId = '';
const email = `e2e-${Date.now()}@cacao-profit.test`;

function transport(c: SupabaseClient, deviceId: string): SyncTransport {
  return {
    async push(ops: readonly OutboxOp[]): Promise<PushResult[]> {
      const { data, error } = await c.rpc('sync_push', {
        p_ops: ops.map((o) => ({
          id: o.id, company_id: o.companyId, type: o.type, payload: o.payload,
          depends_on: o.dependsOn, created_at: o.createdAt,
        })),
        p_device_id: deviceId,
      });
      if (error) throw new Error(error.message);
      return data as PushResult[];
    },
  };
}

function rateOp(rate: string, extra: Partial<OutboxOp> = {}): OutboxOp {
  const id = newId();
  return {
    id, companyId, type: 'exchange_rate.create',
    payload: { id, from_currency: 'USD', to_currency: 'CDF', rate, rate_date: '2026-12-18' },
    dependsOn: [], createdAt: new Date().toISOString(), userId, deviceId: 'e2e-device',
    status: 'pending', attempts: 0, lastError: null, serverMessage: null, ...extra,
  };
}

beforeAll(async () => {
  if (!url || !publishable || !secret) throw new Error('Variables Supabase manquantes (voir scripts/test-e2e.mjs).');
  const password = `T${newId()}!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true,
    user_metadata: { full_name: 'Test E2E' } });
  if (created.error) throw created.error;
  userId = created.data.user.id;
  client = createClient(url, publishable, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (signed.error) throw signed.error;
}, 60_000);

afterAll(async () => {
  // Nettoyage complet (clé secrète, hors RLS) : entreprise puis utilisateur.
  if (companyId) {
    const del = await admin.from('companies').delete().eq('id', companyId);
    if (del.error) throw new Error(`Nettoyage impossible : ${del.error.message}`);
    // L'historique d'audit survit volontairement à une purge : on l'efface ici car il s'agit d'un test.
    await admin.from('audit_logs').delete().eq('company_id', companyId);
  }
  if (userId) await admin.auth.admin.deleteUser(userId);
}, 60_000);

describe('Bout en bout : application ↔ Supabase', () => {
  it("crée l'entreprise via create_company et la retrouve via my_companies", async () => {
    const { data, error } = await client.rpc('create_company', {
      p_name: 'Entreprise E2E', p_type: 'professionnel', p_default_currency: 'USD',
    });
    expect(error).toBeNull();
    companyId = data as string;
    const mine = await client.rpc('my_companies');
    expect(mine.error).toBeNull();
    expect(mine.data).toEqual([
      expect.objectContaining({ company_id: companyId, role_code: 'proprietaire',
        permissions: expect.arrayContaining(['exchange_rates.manage']) }),
    ]);
  });

  it('synchronise une file hors ligne puis renvoie sans doublon', async () => {
    const store = new MemoryOutboxStore();
    const a = rateOp('2850.12345678');
    const b = rateOp('2860', { dependsOn: [a.id] });
    store.add(a);
    store.add(b);

    // 1) Hors ligne : rien n'est envoyé, rien n'est perdu.
    const offline: SyncTransport = { push: async () => { throw new Error('Réseau indisponible'); } };
    const log1 = await processQueue(store, offline, { trigger: 'auto' });
    expect(log1).toMatchObject({ synced: 0, waiting: 2, error: 'Réseau indisponible' });

    // 2) Retour de la connexion : envoi réel vers sync_push.
    const t = transport(client, 'e2e-device');
    const log2 = await processQueue(store, t, { trigger: 'manual' });
    expect(log2).toMatchObject({ synced: 2, rejected: 0, conflicts: 0, waiting: 0, error: null });

    // 3) Réponse perdue → renvoi : le serveur reconnaît les opérations.
    await store.update(a.id, { status: 'pending' });
    await store.update(b.id, { status: 'pending' });
    const log3 = await processQueue(store, t, { trigger: 'manual' });
    expect(log3).toMatchObject({ synced: 2, waiting: 0 });

    const { data: rates, error } = await client
      .from('exchange_rates').select('id, rate:rate::text').eq('company_id', companyId).order('rate');
    expect(error).toBeNull();
    expect(rates).toEqual([
      { id: a.id, rate: '2850.12345678' },
      { id: b.id, rate: '2860.00000000' },
    ]);
  }, 60_000);

  it('rejette côté serveur une opération invalide et conserve le motif', async () => {
    const store = new MemoryOutboxStore();
    const bad = rateOp('-5');
    store.add(bad);
    const log = await processQueue(store, transport(client, 'e2e-device'), { trigger: 'manual' });
    expect(log.rejected).toBe(1);
    expect(store.ops.get(bad.id)?.status).toBe('rejected');
    expect(store.ops.get(bad.id)?.serverMessage).toMatch(/check|contrainte|violates/i);
  }, 60_000);

  it("refuse une opération ciblant une entreprise à laquelle l'utilisateur n'appartient pas", async () => {
    const store = new MemoryOutboxStore();
    const foreign = { ...rateOp('2900'), companyId: '00000000-0000-4000-8000-000000000000' };
    store.add(foreign);
    await processQueue(store, transport(client, 'e2e-device'), { trigger: 'manual' });
    expect(store.ops.get(foreign.id)).toMatchObject({ status: 'rejected', serverMessage: 'Accès refusé à cette entreprise.' });
  }, 60_000);

  it('refuse la synchronisation depuis un appareil révoqué', async () => {
    const deviceId = newId();
    const reg = await client.from('user_devices').insert({ id: deviceId, user_id: userId, company_id: companyId, platform: 'android' });
    expect(reg.error).toBeNull();
    const rev = await client.from('user_devices').update({ revoked_at: new Date().toISOString(), revoked_by: userId }).eq('id', deviceId);
    expect(rev.error).toBeNull();
    const store = new MemoryOutboxStore();
    const op = rateOp('2950');
    store.add(op);
    const log = await processQueue(store, transport(client, deviceId), { trigger: 'manual' });
    expect(log.error).toMatch(/révoqué/);
    expect(store.ops.get(op.id)?.status).toBe('pending'); // conservée, jamais perdue
  }, 60_000);
});
