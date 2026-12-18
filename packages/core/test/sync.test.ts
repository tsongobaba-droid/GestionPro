import { describe, expect, it } from 'vitest';
import {
  isValidId,
  MemoryOutboxStore,
  newId,
  processQueue,
  type OutboxOp,
  type PushResult,
  type SyncTransport,
} from '../src';

let clock = 0;
function op(partial: Partial<OutboxOp> = {}): OutboxOp {
  clock++;
  return {
    id: newId(),
    companyId: 'c1',
    type: 'exchange_rate.create',
    payload: {},
    dependsOn: [],
    createdAt: new Date(Date.UTC(2026, 11, 17, 8, 0, clock)).toISOString(),
    userId: 'u1',
    deviceId: 'd1',
    status: 'pending',
    attempts: 0,
    lastError: null,
    serverMessage: null,
    ...partial,
  };
}

/** Faux serveur idempotent : mémorise les identifiants déjà reçus. */
class FakeServer implements SyncTransport {
  readonly received = new Set<string>();
  readonly applied: string[] = [];
  offline = false;
  rejectIds = new Set<string>();
  calls = 0;
  async push(ops: readonly OutboxOp[]): Promise<PushResult[]> {
    this.calls++;
    if (this.offline) throw new Error('Réseau indisponible');
    return ops.map((o) => {
      if (this.received.has(o.id)) return { id: o.id, status: 'duplicate' as const };
      if (this.rejectIds.has(o.id)) return { id: o.id, status: 'rejected' as const, message: 'Permission refusée' };
      this.received.add(o.id);
      this.applied.push(o.id);
      return { id: o.id, status: 'applied' as const };
    });
  }
}

describe('Identifiants hors ligne', () => {
  it('génère des UUID v7 uniques sans connexion', () => {
    const ids = new Set(Array.from({ length: 1000 }, newId));
    expect(ids.size).toBe(1000);
    expect([...ids].every(isValidId)).toBe(true);
  });
});

describe('File de synchronisation', () => {
  it("n'est « synchronisée » qu'après confirmation du serveur", async () => {
    const store = new MemoryOutboxStore();
    const a = op();
    store.add(a);
    const server = new FakeServer();
    const log = await processQueue(store, server, { trigger: 'manual' });
    expect(store.ops.get(a.id)?.status).toBe('synced');
    expect(log).toMatchObject({ sent: 1, synced: 1, waiting: 0, error: null });
  });

  it('hors connexion : rien n\'est perdu ni supprimé, tout reste en attente', async () => {
    const store = new MemoryOutboxStore();
    const a = op();
    store.add(a);
    const server = new FakeServer();
    server.offline = true;
    const log = await processQueue(store, server, { trigger: 'auto' });
    expect(store.ops.get(a.id)).toMatchObject({ status: 'pending', attempts: 1, lastError: 'Réseau indisponible' });
    expect(log.waiting).toBe(1);
    expect(store.ops.size).toBe(1);
  });

  it('opération envoyée deux fois : enregistrée une seule fois (idempotence)', async () => {
    const store = new MemoryOutboxStore();
    const a = op();
    store.add(a);
    const server = new FakeServer();
    await processQueue(store, server, { trigger: 'manual' });
    // Simule une réponse perdue : le téléphone renvoie la même opération.
    await store.update(a.id, { status: 'pending' });
    await processQueue(store, server, { trigger: 'manual' });
    expect(server.applied).toEqual([a.id]);
    expect(store.ops.get(a.id)?.status).toBe('synced');
  });

  it("synchronisation interrompue : les opérations 'sending' sont renvoyées", async () => {
    const store = new MemoryOutboxStore();
    const a = op({ status: 'sending', attempts: 1 });
    store.add(a);
    await processQueue(store, new FakeServer(), { trigger: 'auto' });
    expect(store.ops.get(a.id)?.status).toBe('synced');
  });

  it("une opération dépendante attend que sa dépendance soit synchronisée", async () => {
    const store = new MemoryOutboxStore();
    const parent = op();
    const child = op({ dependsOn: [parent.id] });
    store.add(parent);
    store.add(child);
    const server = new FakeServer();
    await processQueue(store, server, { trigger: 'manual' });
    expect(server.applied).toEqual([parent.id, child.id]); // ordre respecté
  });

  it('dépendance rejetée → l\'opération passe en conflit (pas d\'envoi aveugle)', async () => {
    const store = new MemoryOutboxStore();
    const parent = op({ status: 'rejected' });
    const child = op({ dependsOn: [parent.id] });
    store.add(parent);
    store.add(child);
    const server = new FakeServer();
    const log = await processQueue(store, server, { trigger: 'manual' });
    expect(store.ops.get(child.id)?.status).toBe('conflict');
    expect(server.calls).toBe(0);
    expect(log.conflicts).toBe(1);
  });

  it('refus serveur : motif conservé, opération jamais effacée', async () => {
    const store = new MemoryOutboxStore();
    const a = op();
    store.add(a);
    const server = new FakeServer();
    server.rejectIds.add(a.id);
    await processQueue(store, server, { trigger: 'manual' });
    expect(store.ops.get(a.id)).toMatchObject({ status: 'rejected', serverMessage: 'Permission refusée' });
  });

  it('envoie par lots et journalise chaque synchronisation', async () => {
    const store = new MemoryOutboxStore();
    for (let i = 0; i < 7; i++) store.add(op());
    const server = new FakeServer();
    await processQueue(store, server, { trigger: 'manual', batchSize: 3 });
    expect(server.calls).toBe(3);
    expect(store.log).toHaveLength(1);
    expect(store.log[0]).toMatchObject({ sent: 7, synced: 7, waiting: 0 });
  });
});
