import type { OpStatus, OutboxOp, OutboxStore, SyncLogEntry } from './types';

/** File en mémoire — utilisée par les tests et comme référence de comportement du store SQLite. */
export class MemoryOutboxStore implements OutboxStore {
  readonly ops = new Map<string, OutboxOp>();
  readonly log: SyncLogEntry[] = [];

  add(op: OutboxOp): void {
    if (this.ops.has(op.id)) throw new Error(`Opération ${op.id} déjà présente.`);
    this.ops.set(op.id, op);
  }

  async listUnsent(): Promise<OutboxOp[]> {
    return [...this.ops.values()]
      .filter((o) => o.status === 'pending' || o.status === 'sending')
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
  }

  async getStatuses(ids: readonly string[]): Promise<Map<string, OpStatus>> {
    const m = new Map<string, OpStatus>();
    for (const id of ids) {
      const op = this.ops.get(id);
      if (op) m.set(id, op.status);
    }
    return m;
  }

  async update(id: string, patch: Partial<OutboxOp>): Promise<void> {
    const op = this.ops.get(id);
    if (!op) throw new Error(`Opération ${id} introuvable.`);
    this.ops.set(id, { ...op, ...patch });
  }

  async appendLog(entry: SyncLogEntry): Promise<void> {
    this.log.push(entry);
  }
}
