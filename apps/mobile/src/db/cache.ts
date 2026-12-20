import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * Copie locale de données serveur (prix autorisés, budget, zones…) pour le travail
 * HORS CONNEXION. Rafraîchie à chaque synchronisation. Le serveur revérifie tout.
 */
export const cacheKey = (companyId: string, name: string) => `cache:${companyId}:${name}`;

export async function cacheSet(db: SQLiteDatabase, key: string, value: unknown): Promise<void> {
  await db.runAsync(
    'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, JSON.stringify({ at: new Date().toISOString(), value })],
  );
}

export async function cacheGet<T>(db: SQLiteDatabase, key: string): Promise<{ at: string; value: T } | null> {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', [key]);
  return row ? (JSON.parse(row.value) as { at: string; value: T }) : null;
}

