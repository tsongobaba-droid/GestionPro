import { processQueue, type OutboxOp, type PushResult, type SyncLogEntry, type SyncTransport } from '@cacao/core';
import type { SQLiteDatabase } from 'expo-sqlite';
import { SqliteOutboxStore } from '../db/outbox-store';
import { supabase } from '../lib/supabase';

/** Transport réel : fonction PostgreSQL `sync_push` (idempotente, validée côté serveur). */
export function supabaseTransport(deviceId: string): SyncTransport {
  return {
    async push(ops: readonly OutboxOp[]): Promise<PushResult[]> {
      const { data, error } = await supabase.rpc('sync_push', {
        p_ops: ops.map((o) => ({
          id: o.id,
          company_id: o.companyId,
          type: o.type,
          payload: o.payload,
          depends_on: o.dependsOn,
          created_at: o.createdAt,
        })),
        p_device_id: deviceId,
      });
      if (error) throw new Error(error.message);
      return (data ?? []) as PushResult[];
    },
  };
}

interface RemoteRate {
  id: string;
  company_id: string;
  from_currency: string;
  to_currency: string;
  rate: string | number;
  rate_date: string;
  cancelled_at: string | null;
  created_at: string;
}

/** Récupère les données serveur visibles par l'utilisateur (RLS) et met à jour la copie locale. */
export async function pullCompanyData(db: SQLiteDatabase, companyId: string): Promise<void> {
  const { data, error } = await supabase
    .from('exchange_rates')
    // rate::text : le montant exact est transmis en chaîne (aucun passage par un flottant JSON).
    .select('id, company_id, from_currency, to_currency, rate:rate::text, rate_date, cancelled_at, created_at')
    .eq('company_id', companyId)
    .order('rate_date', { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as RemoteRate[];
  await db.withTransactionAsync(async () => {
    for (const r of rows) {
      await db.runAsync(
        `INSERT INTO exchange_rates (id, company_id, from_currency, to_currency, rate, rate_date, cancelled_at, created_at, sync_state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'synced')
         ON CONFLICT(id) DO UPDATE SET rate = excluded.rate, rate_date = excluded.rate_date,
           cancelled_at = excluded.cancelled_at, sync_state = 'synced'`,
        [r.id, r.company_id, r.from_currency, r.to_currency, String(r.rate), r.rate_date, r.cancelled_at, r.created_at],
      );
    }
  });
}

/** Une synchronisation complète : envoi de la file puis récupération des données. */
export async function runSync(
  db: SQLiteDatabase,
  params: { deviceId: string; companyId: string | null; trigger: 'auto' | 'manual' },
): Promise<SyncLogEntry> {
  const log = await processQueue(new SqliteOutboxStore(db), supabaseTransport(params.deviceId), {
    trigger: params.trigger,
  });
  if (!log.error && params.companyId) {
    await pullCompanyData(db, params.companyId);
  }
  return log;
}
