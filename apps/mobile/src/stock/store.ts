import { dec, newId, toFixedString, type CurrencyCode, type StockState, type TransferStatus, type TransportStatus } from '@cacao/core';
import type { SQLiteDatabase } from 'expo-sqlite';
import { cacheKey, cacheSet } from '../db/cache';
import { enqueue } from '../db/outbox-store';
import { supabase } from '../lib/supabase';
import type { Actor } from '../purchases/store';

/**
 * Stocks, transferts, transports et inventaires sur le téléphone (Prompt 6 §13).
 * Les données du serveur sont copiées en cache à chaque synchronisation ; les saisies
 * partent par la file d'envoi (identifiant unique : jamais enregistrées deux fois).
 * Le stock affiché vient TOUJOURS du journal des mouvements validés par le serveur ;
 * les saisies en attente sont montrées à part, jamais ajoutées en silence.
 */
export interface DepotLevel {
  depot_id: string; name: string; code: string | null; type: string; status: string; location: string | null;
  manager_id: string | null; manager_phone: string | null;
  wet: string; drying: string; dry: string; transit: string; reserved_wet: string; reserved_dry: string;
}
export interface StockAlert { kind: string; text: string; depot_id?: string; transfer_id?: string; transport_id?: string; inventory_id?: string }
export interface StockOverview {
  depots: DepotLevel[];
  alerts: StockAlert[];
  flow: { entries_30d: string; dry_in_30d: string; exits_30d: string; losses_30d: string; transfers_open: number; awaiting_entry: number };
  value: { method: string; per_kg: Record<string, string>; purchases: number; lots: number } | null;
  settings: { low_stock_kg: string | null; transfer_overdue_hours: number; weight_gap_percent: string; old_stock_days: number };
}
export interface MovementRow {
  id: string; depot_id: string; state: StockState; kind: string; quantity_kg: string; moved_at: string; reference: string | null;
  notes: string | null; reason: string | null; purchase_id: string | null; lot_id: string | null; transfer_id: string | null;
  inventory_id: string | null; created_by: string | null;
}
export interface TransferRow {
  id: string; number: string; from_depot_id: string; to_depot_id: string; state: StockState; quantity_kg: string;
  shipped_kg: string | null; received_kg: string; status: TransferStatus; notes: string | null; requested_by: string | null;
  validated_at: string | null; departed_at: string | null; closed_at: string | null; gap_kg: string | null; gap_reason: string | null;
  gap_decision: string | null; status_reason: string | null; created_at: string;
  receipts: { id: string; received_kg: string; received_at: string; received_by: string | null; notes: string | null }[];
}
export interface TransportRow {
  id: string; number: string; kind: string; status: TransportStatus; from_depot_id: string | null; destination_depot_id: string | null;
  destination: string | null; transfer_id: string | null; vehicle: string | null; carrier: string | null; driver: string | null;
  departure_at: string | null; expected_at: string | null; arrived_at: string | null; loaded_kg: string | null; departure_kg: string | null;
  arrival_kg: string | null; cost: string; extra_costs: string; currency: CurrencyCode; responsible_id: string | null; notes: string | null;
  status_reason: string | null; created_at: string;
}
export interface CostAllocationRow {
  id: string; transport_id: string; target_type: string; target_id: string | null; target_label: string | null; amount: string;
  currency: CurrencyCode; method: string; notes: string | null; status: string; cancel_reason: string | null; created_at: string;
}
export interface InventoryRow {
  id: string; number: string; depot_id: string; status: 'submitted' | 'validated' | 'rejected'; counted_at: string; counted_by: string | null;
  notes: string | null; decided_at: string | null; decision_reason: string | null;
  lines: { state: StockState; theoretical_kg: string; counted_kg: string; gap_kg: string; justification: string | null }[];
}
export interface ReservationRow {
  id: string; depot_id: string; state: StockState; quantity_kg: string; customer: string; reference: string | null;
  expires_on: string | null; status: 'active' | 'released' | 'consumed'; notes: string | null; created_at: string; close_reason: string | null;
}
export interface AwaitingPurchase { purchase_id: string; number: string; purchased_at: string; supplier_name: string; net_kg: string; zone_id: string | null }
export interface PendingOp { id: string; type: string; payload: Record<string, unknown>; status: string; server_message: string | null; created_at: string }

export const STOCK_OP_TYPES = ['stock.purchase_entry', 'stock.exit', 'stock.return', 'stock.adjust', 'reservation.create',
  'transfer.create', 'transfer.status', 'transfer.depart', 'transfer.receive', 'transfer.close',
  'transport.create', 'transport.update', 'transport.allocate', 'inventory.create'] as const;

export const STOCK_CACHE = {
  overview: 'stock_overview', movements: 'stock_movements', transfers: 'transfers', transports: 'transports',
  allocations: 'transport_allocations', inventories: 'inventories', reservations: 'reservations', awaiting: 'awaiting_entry',
} as const;

// ---------------------------------------------------------------------
// Opérations en attente (file d'envoi)
// ---------------------------------------------------------------------
export async function listPendingStockOps(db: SQLiteDatabase, companyId: string): Promise<PendingOp[]> {
  const rows = await db.getAllAsync<{ id: string; type: string; payload: string; status: string; server_message: string | null; created_at: string }>(
    `SELECT id, type, payload, status, server_message, created_at FROM outbox
     WHERE company_id = ? AND type IN (${STOCK_OP_TYPES.map(() => '?').join(',')}) AND status IN ('pending','sending','rejected','conflict')
     ORDER BY created_at DESC LIMIT 200`, [companyId, ...STOCK_OP_TYPES]);
  return rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) as Record<string, unknown> }));
}

/** Opérations encore à envoyer qui concernent un même transfert ou transport (ordre d'envoi garanti). */
async function pendingFor(db: SQLiteDatabase, key: string | undefined): Promise<string[]> {
  if (!key) return [];
  const rows = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM outbox WHERE status IN ('pending','sending')
       AND (id = ? OR json_extract(payload, '$.transfer_id') = ? OR json_extract(payload, '$.transport_id') = ?)
     ORDER BY created_at`, [key, key, key]);
  return rows.map((r) => r.id);
}

/** Envoie une opération de stock par la file (hors connexion possible). */
export async function stockOp(db: SQLiteDatabase, actor: Actor, type: (typeof STOCK_OP_TYPES)[number], payload: Record<string, unknown>): Promise<string> {
  const id = (payload.id as string | undefined) ?? newId();
  const deps = await pendingFor(db, (payload.transfer_id ?? payload.transport_id) as string | undefined);
  await enqueue(db, { id, companyId: actor.companyId, userId: actor.userId, deviceId: actor.deviceId, type, dependsOn: deps,
    payload: { ...payload, id, client_created_at: new Date().toISOString() } });
  return id;
}

/**
 * Disponible estimé sur le téléphone : stock validé − réservé − sorties encore en attente d'envoi.
 * Sert seulement à prévenir l'utilisateur ; le serveur revérifie à la synchronisation.
 */
export function localAvailable(levels: DepotLevel | undefined, state: 'wet' | 'dry', pending: PendingOp[]): string {
  if (!levels) return '0.000';
  let v = dec(levels[state]).minus(dec(state === 'wet' ? levels.reserved_wet : levels.reserved_dry));
  for (const op of pending) {
    if (op.status !== 'pending' && op.status !== 'sending') continue;
    const p = op.payload;
    const sameDepot = p.depot_id === levels.depot_id || p.from_depot_id === levels.depot_id;
    if (!sameDepot || (p.state ?? 'dry') !== state) continue;
    if (op.type === 'stock.exit' && !p.reservation_id) v = v.minus(dec(String(p.quantity_kg ?? '0')));
    if (op.type === 'reservation.create') v = v.minus(dec(String(p.quantity_kg ?? '0')));
  }
  return toFixedString(v, 3);
}

// ---------------------------------------------------------------------
// Téléchargement (synchronisation)
// ---------------------------------------------------------------------
const MOVE_COLS = 'id, depot_id, state, kind, quantity_kg:quantity_kg::text, moved_at, reference, notes, reason, purchase_id, lot_id, transfer_id, inventory_id, created_by';
const TRANSFER_COLS = 'id, number, from_depot_id, to_depot_id, state, quantity_kg:quantity_kg::text, shipped_kg:shipped_kg::text, received_kg:received_kg::text, status, notes, requested_by, validated_at, departed_at, closed_at, gap_kg:gap_kg::text, gap_reason, gap_decision, status_reason, created_at, receipts:transfer_receipts(id, received_kg:received_kg::text, received_at, received_by, notes)';
const TRANSPORT_COLS = 'id, number, kind, status, from_depot_id, destination_depot_id, destination, transfer_id, vehicle, carrier, driver, departure_at, expected_at, arrived_at, loaded_kg:loaded_kg::text, departure_kg:departure_kg::text, arrival_kg:arrival_kg::text, cost:cost::text, extra_costs:extra_costs::text, currency, responsible_id, notes, status_reason, created_at';

export async function pullStockData(db: SQLiteDatabase, companyId: string, permissions: string[]): Promise<void> {
  const has = (p: string) => permissions.includes(p);
  const stock = ['stock.read', 'stock.entries', 'stock.exits', 'stock.transfers', 'stock.inventory', 'stock.validate'].some(has);
  const transport = has('transport.manage');
  if (!stock && !transport) return;
  const since = new Date(Date.now() - 180 * 86400000).toISOString();
  const empty = Promise.resolve({ data: [] as unknown[], error: null });
  const [overview, moves, transfers, transports, allocs, inventories, reservations, awaiting] = await Promise.all([
    stock ? supabase.rpc('stock_overview', { p_company: companyId }) : Promise.resolve({ data: null, error: null }),
    stock ? supabase.from('stock_movements').select(MOVE_COLS).eq('company_id', companyId).order('moved_at', { ascending: false }).limit(400) : empty,
    stock ? supabase.from('stock_transfers').select(TRANSFER_COLS).eq('company_id', companyId)
      .or(`created_at.gte.${since},status.not.in.(closed,cancelled)`).order('created_at', { ascending: false }).limit(200) : empty,
    supabase.from('transports').select(TRANSPORT_COLS).eq('company_id', companyId).order('created_at', { ascending: false }).limit(200),
    transport || has('stock.value')
      ? supabase.from('transport_cost_allocations').select('id, transport_id, target_type, target_id, target_label, amount:amount::text, currency, method, notes, status, cancel_reason, created_at').eq('company_id', companyId).limit(500)
      : empty,
    stock ? supabase.from('inventories').select('id, number, depot_id, status, counted_at, counted_by, notes, decided_at, decision_reason, lines:inventory_lines(state, theoretical_kg:theoretical_kg::text, counted_kg:counted_kg::text, gap_kg:gap_kg::text, justification)')
      .eq('company_id', companyId).order('counted_at', { ascending: false }).limit(100) : empty,
    stock ? supabase.from('stock_reservations').select('id, depot_id, state, quantity_kg:quantity_kg::text, customer, reference, expires_on, status, notes, created_at, close_reason')
      .eq('company_id', companyId).or(`status.eq.active,created_at.gte.${since}`).order('created_at', { ascending: false }).limit(200) : empty,
    stock && (has('stock.entries') || has('stock.read')) ? supabase.rpc('purchases_awaiting_entry', { p_company: companyId }) : empty,
  ]);
  for (const r of [overview, moves, transfers, transports, allocs, inventories, reservations, awaiting]) {
    if (r.error) throw new Error(r.error.message);
  }
  const put = (name: string, value: unknown) => cacheSet(db, cacheKey(companyId, name), value);
  if (stock) await put(STOCK_CACHE.overview, overview.data);
  await put(STOCK_CACHE.movements, moves.data ?? []);
  await put(STOCK_CACHE.transfers, transfers.data ?? []);
  await put(STOCK_CACHE.transports, transports.data ?? []);
  await put(STOCK_CACHE.allocations, allocs.data ?? []);
  await put(STOCK_CACHE.inventories, inventories.data ?? []);
  await put(STOCK_CACHE.reservations, reservations.data ?? []);
  await put(STOCK_CACHE.awaiting, awaiting.data ?? []);
}
