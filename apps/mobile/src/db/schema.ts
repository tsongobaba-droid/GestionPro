import type { SQLiteDatabase } from 'expo-sqlite';
import { databaseKey } from '../lib/secure-storage';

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
  // v2 — Prompt 4 : fournisseurs, avances, achats, paiements, régularisations (copies locales)
  `
  CREATE TABLE IF NOT EXISTS suppliers (
    id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL, code TEXT, name TEXT NOT NULL, phone TEXT, address TEXT,
    zone_id TEXT, category TEXT NOT NULL, notes TEXT, status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL,
    sync_state TEXT NOT NULL DEFAULT 'synced' CHECK (sync_state IN ('local','synced'))
  );
  CREATE INDEX IF NOT EXISTS suppliers_company_idx ON suppliers (company_id, name);

  CREATE TABLE IF NOT EXISTS advances (
    id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL, number TEXT, supplier_id TEXT NOT NULL, advance_date TEXT NOT NULL,
    amount TEXT NOT NULL, currency TEXT NOT NULL, method TEXT NOT NULL, given_by TEXT NOT NULL, reason TEXT NOT NULL,
    receipt_ref TEXT, settled_amount TEXT NOT NULL DEFAULT '0.00', remaining_amount TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL,
    sync_state TEXT NOT NULL DEFAULT 'synced' CHECK (sync_state IN ('local','synced'))
  );
  CREATE INDEX IF NOT EXISTS advances_supplier_idx ON advances (company_id, supplier_id, advance_date);

  CREATE TABLE IF NOT EXISTS purchases (
    id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL, number TEXT, purchased_at TEXT NOT NULL, supplier_id TEXT NOT NULL,
    zone_id TEXT, buyer_id TEXT NOT NULL, depot_id TEXT, mode TEXT NOT NULL, gross_kg TEXT NOT NULL, tare_kg TEXT NOT NULL,
    net_kg TEXT NOT NULL, humidity_pct TEXT, quality TEXT, impurities INTEGER NOT NULL DEFAULT 0, quality_notes TEXT,
    unit_price TEXT NOT NULL, currency TEXT NOT NULL, total_amount TEXT NOT NULL, advance_applied TEXT NOT NULL,
    paid_amount TEXT NOT NULL, balance TEXT NOT NULL, status TEXT NOT NULL, price_level TEXT, indicative_price TEXT,
    max_price TEXT, approval_id TEXT, notes TEXT, attachments TEXT NOT NULL DEFAULT '[]', cancel_reason TEXT,
    created_at TEXT NOT NULL, sync_state TEXT NOT NULL DEFAULT 'synced' CHECK (sync_state IN ('local','synced'))
  );
  CREATE INDEX IF NOT EXISTS purchases_company_idx ON purchases (company_id, purchased_at DESC);
  CREATE INDEX IF NOT EXISTS purchases_supplier_idx ON purchases (supplier_id, purchased_at DESC);

  CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL, purchase_id TEXT NOT NULL, paid_at TEXT NOT NULL,
    amount TEXT NOT NULL, currency TEXT NOT NULL, amount_applied TEXT NOT NULL, exchange_rate TEXT, method TEXT NOT NULL,
    reference TEXT, paid_by TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', cancel_reason TEXT,
    sync_state TEXT NOT NULL DEFAULT 'synced' CHECK (sync_state IN ('local','synced'))
  );
  CREATE INDEX IF NOT EXISTS payments_purchase_idx ON payments (purchase_id, paid_at);

  CREATE TABLE IF NOT EXISTS regularizations (
    id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL, advance_id TEXT NOT NULL, purchase_id TEXT NOT NULL,
    amount TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL,
    sync_state TEXT NOT NULL DEFAULT 'synced' CHECK (sync_state IN ('local','synced'))
  );
  CREATE INDEX IF NOT EXISTS regularizations_purchase_idx ON regularizations (purchase_id);
  CREATE INDEX IF NOT EXISTS regularizations_advance_idx ON regularizations (advance_id);
  `,
  // v3 — Prompt 5 : lots de séchage, affectations d'achats, humidité, journal, pertes, coûts.
  `
  CREATE TABLE IF NOT EXISTS lots (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    number TEXT,
    depot_id TEXT,
    zone_id TEXT,
    responsible_id TEXT,
    status TEXT NOT NULL,
    method TEXT NOT NULL,
    quality TEXT,
    target_moisture TEXT NOT NULL,
    initial_kg TEXT NOT NULL DEFAULT '0.000',
    initial_moisture TEXT,
    initial_moisture_source TEXT,
    theoretical_final_kg TEXT,
    final_kg TEXT,
    final_moisture TEXT,
    finished_at TEXT,
    destination_depot_id TEXT,
    notes TEXT,
    final_notes TEXT,
    status_reason TEXT,
    created_at TEXT NOT NULL,
    sync_state TEXT NOT NULL DEFAULT 'synced' CHECK (sync_state IN ('local','synced'))
  );
  CREATE INDEX IF NOT EXISTS lots_company_idx ON lots (company_id, created_at);
  CREATE TABLE IF NOT EXISTS lot_allocations (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    lot_id TEXT NOT NULL,
    purchase_id TEXT NOT NULL,
    quantity_kg TEXT NOT NULL,
    purchase_number TEXT,
    purchased_at TEXT,
    supplier_name TEXT,
    supplier_code TEXT,
    purchase_net_kg TEXT,
    humidity_pct TEXT,
    unit_price TEXT,
    currency TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    sync_state TEXT NOT NULL DEFAULT 'synced' CHECK (sync_state IN ('local','synced'))
  );
  CREATE INDEX IF NOT EXISTS lot_allocations_lot_idx ON lot_allocations (lot_id);
  CREATE INDEX IF NOT EXISTS lot_allocations_purchase_idx ON lot_allocations (purchase_id);
  CREATE TABLE IF NOT EXISTS lot_entries (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    lot_id TEXT NOT NULL,
    entry TEXT NOT NULL CHECK (entry IN ('measure','operation','loss','cost')),
    kind TEXT NOT NULL,
    at TEXT NOT NULL,
    purchase_id TEXT,
    stage TEXT,
    weight_kg TEXT,
    moisture_pct TEXT,
    quantity_kg TEXT,
    amount TEXT,
    currency TEXT,
    cause TEXT,
    text TEXT,
    justification TEXT,
    author_id TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    cancel_reason TEXT,
    sync_state TEXT NOT NULL DEFAULT 'synced' CHECK (sync_state IN ('local','synced'))
  );
  CREATE INDEX IF NOT EXISTS lot_entries_lot_idx ON lot_entries (lot_id, entry, at);
  `,
];

export const LOCAL_SCHEMA_VERSION = MIGRATIONS.length;

export async function migrateLocalDb(db: SQLiteDatabase): Promise<void> {
  // Base chiffrée (SQLCipher) dans l'application installée : la clé doit être donnée avant toute autre commande.
  // Dans Expo Go, SQLCipher n'existe pas : cette ligne est sans effet et la base n'est pas chiffrée.
  const key = await databaseKey();
  if (key) await db.execAsync(`PRAGMA key = "x'${key}'"`);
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
