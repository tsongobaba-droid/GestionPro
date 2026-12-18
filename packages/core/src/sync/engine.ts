import type { OpStatus, OutboxOp, OutboxStore, SyncLogEntry, SyncTransport } from './types';

export interface SyncOptions {
  readonly trigger: 'auto' | 'manual';
  /** Nombre maximal d'opérations par envoi (réseaux lents). */
  readonly batchSize?: number;
  readonly now?: () => Date;
}

/**
 * Traite la file d'envoi. Garanties :
 * - une opération n'est 'synced' qu'après confirmation explicite du serveur ;
 * - aucune opération n'est supprimée ;
 * - une opération dont une dépendance n'est pas encore synchronisée attend ;
 *   si la dépendance est rejetée ou en conflit, l'opération passe en conflit ;
 * - une coupure réseau laisse les opérations en attente (renvoi sans risque
 *   de doublon grâce à l'idempotence serveur).
 */
export async function processQueue(
  store: OutboxStore,
  transport: SyncTransport,
  options: SyncOptions,
): Promise<SyncLogEntry> {
  const now = options.now ?? (() => new Date());
  const batchSize = options.batchSize ?? 50;
  const startedAt = now().toISOString();
  let sent = 0;
  let synced = 0;
  let rejected = 0;
  let conflicts = 0;
  let error: string | null = null;

  const unsent = await store.listUnsent();

  // Reprise après interruption : 'sending' redevient 'pending'.
  for (const op of unsent) {
    if (op.status === 'sending') await store.update(op.id, { status: 'pending' });
  }

  // Statut connu de chaque opération (file + dépendances externes).
  const depIds = new Set<string>();
  for (const op of unsent) for (const d of op.dependsOn) depIds.add(d);
  const statuses = new Map<string, OpStatus>(await store.getStatuses([...depIds]));
  for (const op of unsent) statuses.set(op.id, 'pending');

  const ready: OutboxOp[] = [];
  const queueIds = new Set(unsent.map((o) => o.id));
  for (const op of unsent) {
    const blocking = op.dependsOn.map((d) => [d, statuses.get(d)] as const);
    const failedDep = blocking.find(([, s]) => s === 'rejected' || s === 'conflict');
    if (failedDep) {
      await store.update(op.id, {
        status: 'conflict',
        serverMessage: `Dépendance ${failedDep[0]} non synchronisée (${failedDep[1]}).`,
      });
      statuses.set(op.id, 'conflict');
      conflicts++;
      continue;
    }
    // Une dépendance est satisfaite si elle est déjà synchronisée, ou si elle part
    // dans le même lot AVANT cette opération (le serveur traite le lot dans l'ordre).
    const allOk = op.dependsOn.every(
      (d) => statuses.get(d) === 'synced' || (queueIds.has(d) && ready.some((r) => r.id === d)),
    );
    if (allOk) ready.push(op);
  }

  for (let i = 0; i < ready.length; i += batchSize) {
    const batch = ready.slice(i, i + batchSize);
    for (const op of batch) await store.update(op.id, { status: 'sending', attempts: op.attempts + 1 });
    let results;
    try {
      results = await transport.push(batch);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      for (const op of batch) await store.update(op.id, { status: 'pending', lastError: error });
      break; // réseau indisponible : on réessaiera plus tard
    }
    sent += batch.length;
    const byId = new Map(results.map((r) => [r.id, r]));
    for (const op of batch) {
      const r = byId.get(op.id);
      if (!r) {
        await store.update(op.id, { status: 'pending', lastError: 'Aucune réponse du serveur pour cette opération.' });
        continue;
      }
      const message = r.message ?? null;
      if (r.status === 'applied' || r.status === 'duplicate') {
        await store.update(op.id, { status: 'synced', lastError: null, serverMessage: message });
        statuses.set(op.id, 'synced');
        synced++;
      } else if (r.status === 'rejected') {
        await store.update(op.id, { status: 'rejected', serverMessage: message });
        statuses.set(op.id, 'rejected');
        rejected++;
      } else {
        await store.update(op.id, { status: 'conflict', serverMessage: message });
        statuses.set(op.id, 'conflict');
        conflicts++;
      }
    }
  }

  const remaining = await store.listUnsent();
  const entry: SyncLogEntry = {
    startedAt,
    finishedAt: now().toISOString(),
    trigger: options.trigger,
    sent,
    synced,
    rejected,
    conflicts,
    waiting: remaining.length,
    error,
  };
  await store.appendLog(entry);
  return entry;
}
