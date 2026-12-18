import { newId } from '@cacao/core';
import type { SQLiteDatabase } from 'expo-sqlite';

/** Identifiant de cet appareil pour cet utilisateur (stable, créé hors ligne). */
export async function getDeviceId(db: SQLiteDatabase, userId: string): Promise<string> {
  const key = `device_id:${userId}`;
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', [key]);
  if (row) return row.value;
  const id = newId();
  await db.runAsync('INSERT INTO kv (key, value) VALUES (?, ?)', [key, id]);
  return id;
}
