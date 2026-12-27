import { newId, type OpStatus, type OutboxOp, type OutboxStore, type SyncLogEntry } from '@cacao/core';
import type { SQLiteDatabase } from 'expo-sqlite';

interface OutboxRow {
  id: string;
  company_id: string;
  type: string;
  payload: string;
  depends_on: string;
  created_at: string;
  user_id: string;
  device_id: string;
  status: OpStatus;
  attempts: number;
  last_error: string | null;
  server_message: string | null;
}

function toOp(r: OutboxRow): OutboxOp {
  return {
    id: r.id,
    companyId: r.company_id,
    type: r.type,
    payload: JSON.parse(r.payload) as Record<string, unknown>,
    dependsOn: JSON.parse(r.depends_on) as string[],
    createdAt: r.created_at,
    userId: r.user_id,
    deviceId: r.device_id,
    status: r.status,
    attempts: r.attempts,
    lastError: r.last_error,
    serverMessage: r.server_message,
  };
}

/** File d'envoi persistée dans SQLite (même comportement que MemoryOutboxStore testé dans @cacao/core). */
export class SqliteOutboxStore implements OutboxStore {
  private readonly db: SQLiteDatabase;
  private readonly userId: string;

  constructor(db: SQLiteDatabase, userId: string) {
    this.db = db;
    this.userId = userId;
  }

  /** Téléphone partagé : seules les saisies de la personne connectée partent, jamais celles d'une autre sous son nom. */
  async listUnsent(): Promise<OutboxOp[]> {
    const rows = await this.db.getAllAsync<OutboxRow>(
      "SELECT * FROM outbox WHERE status IN ('pending','sending') AND user_id = ? ORDER BY created_at, id",
      [this.userId],
    );
    return rows.map(toOp);
  }

  async getStatuses(ids: readonly string[]): Promise<Map<string, OpStatus>> {
    const map = new Map<string, OpStatus>();
    if (ids.length === 0) return map;
    const placeholders = ids.map(() => '?').join(',');
    const rows = await this.db.getAllAsync<{ id: string; status: OpStatus }>(
      `SELECT id, status FROM outbox WHERE id IN (${placeholders})`,
      [...ids],
    );
    for (const r of rows) map.set(r.id, r.status);
    return map;
  }

  async update(
    id: string,
    patch: Partial<Pick<OutboxOp, 'status' | 'attempts' | 'lastError' | 'serverMessage'>>,
  ): Promise<void> {
    const sets: string[] = ['updated_at = ?'];
    const params: (string | number | null)[] = [new Date().toISOString()];
    if (patch.status !== undefined) { sets.push('status = ?'); params.push(patch.status); }
    if (patch.attempts !== undefined) { sets.push('attempts = ?'); params.push(patch.attempts); }
    if (patch.lastError !== undefined) { sets.push('last_error = ?'); params.push(patch.lastError); }
    if (patch.serverMessage !== undefined) { sets.push('server_message = ?'); params.push(patch.serverMessage); }
    params.push(id);
    await this.db.runAsync(`UPDATE outbox SET ${sets.join(', ')} WHERE id = ?`, params);
  }

  async appendLog(e: SyncLogEntry): Promise<void> {
    await this.db.runAsync(
      `INSERT INTO sync_log (started_at, finished_at, trigger, sent, synced, rejected, conflicts, waiting, error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [e.startedAt, e.finishedAt, e.trigger, e.sent, e.synced, e.rejected, e.conflicts, e.waiting, e.error],
    );
  }
}

export interface EnqueueInput {
  companyId: string;
  userId: string;
  deviceId: string;
  type: string;
  payload: Record<string, unknown>;
  dependsOn?: string[];
  /** Identifiant d'opération imposé (ex. = id de la ligne créée). */
  id?: string;
}

/** Ajoute une opération à la file. À appeler DANS la même transaction que l'écriture locale. */
export async function enqueue(db: SQLiteDatabase, input: EnqueueInput): Promise<string> {
  const id = input.id ?? newId();
  const now = new Date().toISOString();
  await db.runAsync(
    `INSERT INTO outbox (id, company_id, type, payload, depends_on, created_at, user_id, device_id, status, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    [id, input.companyId, input.type, JSON.stringify(input.payload), JSON.stringify(input.dependsOn ?? []),
     now, input.userId, input.deviceId, now],
  );
  return id;
}

export async function countUnsent(db: SQLiteDatabase, userId?: string): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>(
    userId
      ? "SELECT COUNT(*) AS n FROM outbox WHERE status IN ('pending','sending') AND user_id = ?"
      : "SELECT COUNT(*) AS n FROM outbox WHERE status IN ('pending','sending')",
    userId ? [userId] : [],
  );
  return row?.n ?? 0;
}
