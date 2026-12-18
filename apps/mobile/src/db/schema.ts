import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * Base locale SQLite (hors connexion). Migrations versionnées par PRAGMA user_version.
 * Règles : montants et poids stockés en TEXTE décimal exact ; identifiants UUID v7 ;
 * chaque ligne métier porte company_id.
 * Ne jamais modifier une migration publiée : en ajouter une nouvelle.
 */
const MIGRATIONS: readonly string[] = [
  // v1 — socle : paramètres, file d'envoi, journal de synchro, taux de change
  `
  CREATE TABLE IF NOT EXISTS kv (
    key   TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS outbox (
    id             TEXT PRIMARY KEY NOT NULL,
    company_id     TEXT NOT NULL,
    type           TEXT NOT NULL,
    payload        TEXT NOT NULL,
    depends_on     TEXT NOT NULL DEFAULT '[]',
    created_at     TEXT NOT NULL,
    user_id        TEXT NOT NULL,
    device_id      TEXT NOT NULL,
    status         TEXT NOT NULL CHECK (status IN ('pending','sending','synced','rejected','conflict')),
    attempts       INTEGER NOT NULL DEFAULT 0,
    last_error     TEXT,
    server_message TEXT,
    updated_at     TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS outbox_status_idx ON outbox (status, created_at);

  CREATE TABLE IF NOT EXISTS sync_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at  TEXT NOT NULL,
    finished_at TEXT NOT NULL,
    trigger     TEXT NOT NULL,
    sent        INTEGER NOT NULL,
    synced      INTEGER NOT NULL,
    rejected    INTEGER NOT NULL,
    conflicts   INTEGER NOT NULL,
    waiting     INTEGER NOT NULL,
    error       TEXT
  );

  CREATE TABLE IF NOT EXISTS exchange_rates (
    id            TEXT PRIMARY KEY NOT NULL,
    company_id    TEXT NOT NULL,
    from_currency TEXT NOT NULL,
    to_currency   TEXT NOT NULL,
    rate          TEXT NOT NULL,
    rate_date     TEXT NOT NULL,
    cancelled_at  TEXT,
    created_at    TEXT NOT NULL,
    sync_state    TEXT NOT NULL DEFAULT 'synced' CHECK (sync_state IN ('local','synced'))
  );
  CREATE INDEX IF NOT EXISTS exchange_rates_company_idx ON exchange_rates (company_id, rate_date DESC);
  `,
];

export const LOCAL_SCHEMA_VERSION = MIGRATIONS.length;

export async function migrateLocalDb(db: SQLiteDatabase): Promise<void> {
  await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  let version = row?.user_version ?? 0;
  while (version < MIGRATIONS.length) {
    const sql = MIGRATIONS[version];
    if (!sql) break;
    await db.withTransactionAsync(async () => {
      await db.execAsync(sql);
      await db.execAsync(`PRAGMA user_version = ${version + 1}`);
    });
    version++;
  }
}
