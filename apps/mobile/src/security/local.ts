import { DEFAULT_DEVICE_POLICY, NO_ATTEMPTS, type DevicePolicy, type LoginAttempts } from '@cacao/core';
import type { SQLiteDatabase } from 'expo-sqlite';

/** Réglages de sécurité gardés sur le téléphone (aucun secret ici : voir lib/secure-storage). */
export async function kvGet<T>(db: SQLiteDatabase, key: string, fallback: T): Promise<T> {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', [key]);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}
export async function kvPut(db: SQLiteDatabase, key: string, value: unknown): Promise<void> {
  await db.runAsync('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, JSON.stringify(value)]);
}
export const KEYS = {
  attempts: 'security:attempts', lastUser: 'security:last_user', notice: 'security:notice', lock: 'security:lock',
  policy: (companyId: string) => `security:policy:${companyId}`, online: (userId: string) => `security:online:${userId}`,
};
export const readAttempts = (db: SQLiteDatabase) => kvGet<LoginAttempts>(db, KEYS.attempts, NO_ATTEMPTS);
export const readPolicy = (db: SQLiteDatabase, companyId: string) => kvGet<DevicePolicy>(db, KEYS.policy(companyId), DEFAULT_DEVICE_POLICY);

/**
 * Appareil révoqué : efface les copies locales des données de l'entreprise. Les saisies pas encore envoyées
 * sont gardées (jamais perdues) et l'identifiant de l'appareil aussi, pour que la révocation reste valable.
 */
export async function wipeLocalData(db: SQLiteDatabase): Promise<void> {
  const tables = await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('kv', 'outbox')");
  await db.execAsync('PRAGMA foreign_keys = OFF;');
  try {
    await db.withTransactionAsync(async () => {
      for (const t of tables) await db.execAsync(`DELETE FROM "${t.name}"`);
      await db.execAsync("DELETE FROM outbox WHERE status = 'synced'; DELETE FROM kv WHERE key NOT LIKE 'device_id:%' AND key NOT LIKE 'security:%';");
    });
  } finally {
    await db.execAsync('PRAGMA foreign_keys = ON;');
  }
}
