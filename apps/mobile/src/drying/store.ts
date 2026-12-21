import {
  dec, lotInitialMoisture, newId, theoreticalYield, toFixedString, type CurrencyCode, type DryingMethod, type DryingOperation,
  type LossCause, type LossKind, type LotCostCategory, type LotStatus,
} from '@cacao/core';
import type { SQLiteDatabase } from 'expo-sqlite';
import { cacheKey, cacheSet } from '../db/cache';
import { enqueue } from '../db/outbox-store';
import { supabase } from '../lib/supabase';
import type { Actor } from '../purchases/store';

/**
 * Lots de séchage sur le téléphone (Prompt 5 §16) : tout s'enregistre hors connexion
 * (base locale + file d'envoi dans la même transaction) ; le serveur revérifie tout.
 * Les valeurs locales (statut, poids final…) restent « non synchronisées » tant que
 * le serveur n'a pas confirmé.
 */
export interface LotRow {
  id: string; company_id: string; number: string | null; depot_id: string | null; zone_id: string | null;
  responsible_id: string | null; status: LotStatus; method: DryingMethod; quality: string | null; target_moisture: string;
  initial_kg: string; initial_moisture: string | null; initial_moisture_source: string | null; theoretical_final_kg: string | null;
  final_kg: string | null; final_moisture: string | null; finished_at: string | null; destination_depot_id: string | null;
  notes: string | null; final_notes: string | null; status_reason: string | null; created_at: string;
  sync_state: 'local' | 'synced';
  /** Opérations de ce lot pas encore confirmées par le serveur. */
  pending_ops: number;
  /** Dernier refus du serveur concernant ce lot (le cas échéant). */
  rejected_message: string | null;
}

export interface AllocationRow {
  id: string; lot_id: string; purchase_id: string; quantity_kg: string; purchase_number: string | null; purchased_at: string | null;
  supplier_name: string | null; supplier_code: string | null; purchase_net_kg: string | null; humidity_pct: string | null;
  unit_price: string | null; currency: CurrencyCode | null; status: 'active' | 'cancelled'; created_at: string;
  sync_state: 'local' | 'synced'; lot_number?: string | null; lot_status?: LotStatus;
}

export type EntryKind = 'measure' | 'operation' | 'loss' | 'cost';
export interface EntryRow {
  id: string; lot_id: string; entry: EntryKind; kind: string; at: string; purchase_id: string | null; stage: string | null;
  weight_kg: string | null; moisture_pct: string | null; quantity_kg: string | null; amount: string | null;
  currency: CurrencyCode | null; cause: string | null; text: string | null; justification: string | null;
  author_id: string | null; status: 'active' | 'cancelled'; cancel_reason: string | null; sync_state: 'local' | 'synced';
  op_status: string | null; server_message: string | null;
}

/** Achat disponible pour la mise en lot (copie locale de allocatable_purchases). */
export interface AllocatablePurchase {
  id: string; number: string | null; purchased_at: string; supplier_id: string; supplier_name: string; supplier_code: string | null;
  zone_id: string | null; depot_id: string | null; net_kg: string; allocated_kg: string; available_kg: string;
  humidity_pct: string | null; quality: string | null; unit_price: string | null; currency: CurrencyCode;
}

const LOT_SELECT = `SELECT t.*,
  (SELECT count(*) FROM outbox o WHERE o.status IN ('pending','sending') AND (o.id = t.id OR json_extract(o.payload, '$.lot_id') = t.id)) AS pending_ops,
  (SELECT o.server_message FROM outbox o WHERE o.status IN ('rejected','conflict') AND (o.id = t.id OR json_extract(o.payload, '$.lot_id') = t.id)
     ORDER BY o.updated_at DESC LIMIT 1) AS rejected_message
  FROM lots t`;

// ---------------------------------------------------------------------
// Lectures locales
// ---------------------------------------------------------------------
export function listLots(db: SQLiteDatabase, companyId: string) {
  return db.getAllAsync<LotRow>(`${LOT_SELECT} WHERE t.company_id = ? ORDER BY t.created_at DESC LIMIT 500`, [companyId]);
}
export function getLot(db: SQLiteDatabase, id: string) {
  return db.getFirstAsync<LotRow>(`${LOT_SELECT} WHERE t.id = ?`, [id]);
}
export function listAllocations(db: SQLiteDatabase, lotId: string) {
  return db.getAllAsync<AllocationRow>('SELECT * FROM lot_allocations WHERE lot_id = ? ORDER BY created_at', [lotId]);
}
/** Répartition d'un achat entre les lots (vue depuis l'achat). */
export function purchaseAllocations(db: SQLiteDatabase, purchaseId: string) {
  return db.getAllAsync<AllocationRow>(
    `SELECT a.*, l.number AS lot_number, l.status AS lot_status FROM lot_allocations a LEFT JOIN lots l ON l.id = a.lot_id
     WHERE a.purchase_id = ? ORDER BY a.created_at`, [purchaseId]);
}
export function listEntries(db: SQLiteDatabase, lotId: string, entry?: EntryKind) {
  return db.getAllAsync<EntryRow>(
    `SELECT t.*, o.status AS op_status, o.server_message FROM lot_entries t LEFT JOIN outbox o ON o.id = t.id
     WHERE t.lot_id = ? ${entry ? 'AND t.entry = ?' : ''} ORDER BY t.at`, entry ? [lotId, entry] : [lotId]);
}

/** Quantité encore disponible d'un achat, en tenant compte des affectations locales non envoyées. */
export async function availableForPurchase(db: SQLiteDatabase, p: AllocatablePurchase): Promise<string> {
  const row = await db.getFirstAsync<{ q: string | null }>(
    "SELECT group_concat(quantity_kg, '|') AS q FROM lot_allocations WHERE purchase_id = ? AND status = 'active' AND sync_state = 'local'", [p.id]);
  const pending = (row?.q ?? '').split('|').filter(Boolean).reduce((s, v) => s.plus(dec(v)), dec(0));
  return toFixedString(dec(p.available_kg).minus(pending), 3);
}

async function pendingOp(db: SQLiteDatabase, id: string): Promise<string[]> {
  const row = await db.getFirstAsync<{ id: string }>("SELECT id FROM outbox WHERE id = ? AND status <> 'synced'", [id]);
  return row ? [row.id] : [];
}

async function refreshLocalLot(db: SQLiteDatabase, lotId: string) {
  const rows = await db.getAllAsync<{ quantity_kg: string }>("SELECT quantity_kg FROM lot_allocations WHERE lot_id = ? AND status = 'active'", [lotId]);
  const total = rows.reduce((s, r) => s.plus(dec(r.quantity_kg)), dec(0));
  await db.runAsync('UPDATE lots SET initial_kg = ? WHERE id = ?', [toFixedString(total, 3), lotId]);
}

// ---------------------------------------------------------------------
// Écritures hors connexion
// ---------------------------------------------------------------------
export interface LotInput {
  depotId: string | null; zoneId: string | null; method: DryingMethod; quality: string | null; targetMoisture: string; notes?: string;
  allocations: { purchase: AllocatablePurchase; quantityKg: string }[];
}

async function insertAllocation(db: SQLiteDatabase, actor: Actor, id: string, lotId: string, p: AllocatablePurchase, qty: string, now: string) {
  await db.runAsync(
    `INSERT INTO lot_allocations (id, company_id, lot_id, purchase_id, quantity_kg, purchase_number, purchased_at, supplier_name,
       supplier_code, purchase_net_kg, humidity_pct, unit_price, currency, status, created_at, sync_state)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, 'local')`,
    [id, actor.companyId, lotId, p.id, qty, p.number, p.purchased_at, p.supplier_name, p.supplier_code, p.net_kg, p.humidity_pct,
     p.unit_price, p.currency, now]);
}

export async function createLot(db: SQLiteDatabase, actor: Actor, input: LotInput): Promise<string> {
  const id = newId();
  const now = new Date().toISOString();
  const allocs = input.allocations.map((a) => ({ id: newId(), purchase: a.purchase, qty: toFixedString(a.quantityKg, 3) }));
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO lots (id, company_id, number, depot_id, zone_id, responsible_id, status, method, quality, target_moisture, initial_kg,
         notes, created_at, sync_state) VALUES (?, ?, NULL, ?, ?, ?, 'preparation', ?, ?, ?, '0.000', ?, ?, 'local')`,
      [id, actor.companyId, input.depotId, input.zoneId, actor.userId, input.method, input.quality, input.targetMoisture,
       input.notes?.trim() || null, now]);
    for (const a of allocs) await insertAllocation(db, actor, a.id, id, a.purchase, a.qty, now);
    await refreshLocalLot(db, id);
    await enqueue(db, { id, companyId: actor.companyId, userId: actor.userId, deviceId: actor.deviceId, type: 'lot.create',
      payload: { id, depot_id: input.depotId, zone_id: input.zoneId, method: input.method, quality: input.quality,
        target_moisture: input.targetMoisture, notes: input.notes?.trim() || null, client_created_at: now,
        allocations: allocs.map((a) => ({ id: a.id, purchase_id: a.purchase.id, quantity_kg: a.qty })) } });
  });
  return id;
}

export async function allocatePurchase(db: SQLiteDatabase, actor: Actor, lot: LotRow, p: AllocatablePurchase, quantityKg: string) {
  const id = newId();
  const now = new Date().toISOString();
  const qty = toFixedString(quantityKg, 3);
  const deps = await pendingOp(db, lot.id);
  await db.withTransactionAsync(async () => {
    await insertAllocation(db, actor, id, lot.id, p, qty, now);
    await refreshLocalLot(db, lot.id);
    await enqueue(db, { id, companyId: actor.companyId, userId: actor.userId, deviceId: actor.deviceId, type: 'lot.allocate',
      dependsOn: deps, payload: { id, lot_id: lot.id, purchase_id: p.id, quantity_kg: qty } });
  });
}

interface EntryInput {
  kind: string; purchaseId?: string | null; stage?: string | null; weightKg?: string | null; moisturePct?: string | null;
  quantityKg?: string | null; amount?: string | null; currency?: CurrencyCode | null; cause?: string | null; text?: string | null;
  justification?: string | null; at?: string;
}

async function addEntry(db: SQLiteDatabase, actor: Actor, lot: LotRow, entry: EntryKind, e: EntryInput, opType: string,
  payload: Record<string, unknown>, after?: () => Promise<void>) {
  const id = newId();
  const at = e.at ?? new Date().toISOString();
  const deps = await pendingOp(db, lot.id);
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO lot_entries (id, company_id, lot_id, entry, kind, at, purchase_id, stage, weight_kg, moisture_pct, quantity_kg, amount,
         currency, cause, text, justification, author_id, status, sync_state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'local')`,
      [id, actor.companyId, lot.id, entry, e.kind, at, e.purchaseId ?? null, e.stage ?? null, e.weightKg ?? null, e.moisturePct ?? null,
       e.quantityKg ?? null, e.amount ?? null, e.currency ?? null, e.cause ?? null, e.text?.trim() || null, e.justification?.trim() || null,
       actor.userId]);
    if (after) await after();
    await enqueue(db, { id, companyId: actor.companyId, userId: actor.userId, deviceId: actor.deviceId, type: opType, dependsOn: deps,
      payload: { id, lot_id: lot.id, ...payload } });
  });
}

export function addMeasure(db: SQLiteDatabase, actor: Actor, lot: LotRow, m: {
  kind: 'individual' | 'collective'; stage: 'initial' | 'intermediate' | 'final'; purchaseId: string | null; weightKg: string | null;
  moisturePct: string; notes?: string;
}) {
  const at = new Date().toISOString();
  return addEntry(db, actor, lot, 'measure', { kind: m.kind, stage: m.stage, purchaseId: m.purchaseId, weightKg: m.weightKg,
    moisturePct: m.moisturePct, text: m.notes, at }, 'lot.measure',
  { kind: m.kind, stage: m.stage, purchase_id: m.purchaseId, weight_kg: m.weightKg, moisture_pct: m.moisturePct, measured_at: at,
    notes: m.notes?.trim() || null });
}

export function addOperation(db: SQLiteDatabase, actor: Actor, lot: LotRow, o: {
  kind: DryingOperation; weightKg: string | null; moisturePct: string | null; lossKg: string | null; notes?: string;
}) {
  const at = new Date().toISOString();
  return addEntry(db, actor, lot, 'operation', { kind: o.kind, weightKg: o.weightKg, moisturePct: o.moisturePct, quantityKg: o.lossKg,
    text: o.notes, at }, 'lot.operation',
  { kind: o.kind, occurred_at: at, weight_kg: o.weightKg, moisture_pct: o.moisturePct, loss_kg: o.lossKg, notes: o.notes?.trim() || null },
  o.kind === 'mise_au_sechage' && (lot.status === 'preparation' || lot.status === 'waiting')
    ? async () => { await db.runAsync("UPDATE lots SET status = 'drying' WHERE id = ?", [lot.id]); } : undefined);
}

export function addLoss(db: SQLiteDatabase, actor: Actor, lot: LotRow, l: {
  kind: LossKind; cause: LossCause; quantityKg: string; reason: string; justification?: string;
}) {
  const at = new Date().toISOString();
  return addEntry(db, actor, lot, 'loss', { kind: l.kind, cause: l.cause, quantityKg: l.quantityKg, text: l.reason,
    justification: l.justification, at }, 'lot.loss',
  { kind: l.kind, cause: l.cause, quantity_kg: l.quantityKg, occurred_at: at, reason: l.reason.trim(),
    justification: l.justification?.trim() || null });
}

export function addCost(db: SQLiteDatabase, actor: Actor, lot: LotRow, c: {
  category: LotCostCategory; amount: string; currency: CurrencyCode; description?: string; date: string;
}) {
  return addEntry(db, actor, lot, 'cost', { kind: c.category, amount: c.amount, currency: c.currency, text: c.description,
    at: `${c.date}T12:00:00.000Z` }, 'lot.cost',
  { category: c.category, amount: c.amount, currency: c.currency, incurred_at: c.date, description: c.description?.trim() || null });
}

/** Humidité initiale retenue localement (même règle que le serveur). */
export function localInitialMoisture(allocations: AllocationRow[], entries: EntryRow[]) {
  const measures = entries.filter((e) => e.entry === 'measure' && e.status === 'active' && e.stage === 'initial' && e.op_status !== 'rejected');
  return lotInitialMoisture({
    collective: measures.filter((m) => m.kind === 'collective').map((m) => ({ moisturePct: m.moisture_pct ?? '0', measuredAt: m.at })),
    individual: measures.filter((m) => m.kind === 'individual' && m.weight_kg)
      .map((m) => ({ weightKg: m.weight_kg ?? '0', moisturePct: m.moisture_pct ?? '0', measuredAt: m.at })),
    estimates: allocations.filter((a) => a.status === 'active').map((a) => ({ weightKg: a.quantity_kg, moisturePct: a.humidity_pct })),
  });
}

export async function finishLot(db: SQLiteDatabase, actor: Actor, lot: LotRow, f: {
  finalKg: string; finalMoisture: string | null; destinationDepotId: string | null; notes?: string;
}) {
  const id = newId();
  const now = new Date().toISOString();
  const deps = await pendingOp(db, lot.id);
  const m = localInitialMoisture(await listAllocations(db, lot.id), await listEntries(db, lot.id, 'measure'));
  let theoretical: string | null = null;
  try {
    theoretical = m ? theoreticalYield(lot.initial_kg, m.value, lot.target_moisture).finalKg : null;
  } catch {
    theoretical = null;
  }
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `UPDATE lots SET status = 'dried', final_kg = ?, final_moisture = ?, finished_at = ?, destination_depot_id = ?, final_notes = ?,
         initial_moisture = ?, initial_moisture_source = ?, theoretical_final_kg = ? WHERE id = ?`,
      [toFixedString(f.finalKg, 3), f.finalMoisture, now, f.destinationDepotId, f.notes?.trim() || null, m?.value ?? null,
       m?.source ?? null, theoretical, lot.id]);
    await enqueue(db, { id, companyId: actor.companyId, userId: actor.userId, deviceId: actor.deviceId, type: 'lot.finish',
      dependsOn: deps, payload: { lot_id: lot.id, final_kg: toFixedString(f.finalKg, 3), final_moisture: f.finalMoisture,
        finished_at: now, destination_depot_id: f.destinationDepotId, notes: f.notes?.trim() || null } });
  });
}

export async function setLotStatus(db: SQLiteDatabase, actor: Actor, lot: LotRow, status: LotStatus, reason?: string) {
  const id = newId();
  const deps = await pendingOp(db, lot.id);
  await db.withTransactionAsync(async () => {
    if (status === 'control' && lot.status === 'dried') {
      await db.runAsync("UPDATE lots SET status = 'control', final_kg = NULL, final_moisture = NULL, finished_at = NULL, theoretical_final_kg = NULL WHERE id = ?", [lot.id]);
    } else {
      await db.runAsync('UPDATE lots SET status = ?, status_reason = ? WHERE id = ?', [status, reason?.trim() || null, lot.id]);
    }
    if (status === 'cancelled') {
      await db.runAsync("UPDATE lot_allocations SET status = 'cancelled' WHERE lot_id = ?", [lot.id]);
      await refreshLocalLot(db, lot.id);
    }
    await enqueue(db, { id, companyId: actor.companyId, userId: actor.userId, deviceId: actor.deviceId, type: 'lot.status',
      dependsOn: deps, payload: { lot_id: lot.id, status, reason: reason?.trim() || null } });
  });
}

// ---------------------------------------------------------------------
// Récupération des données serveur
// ---------------------------------------------------------------------
const text = (v: unknown) => (v === null || v === undefined ? null : String(v));

export async function pullDryingData(db: SQLiteDatabase, companyId: string, canManage: boolean): Promise<void> {
  const since = new Date(Date.now() - 365 * 86400000).toISOString();
  const lots = await supabase.from('drying_lots')
    .select('id, company_id, number, depot_id, zone_id, responsible_id, status, method, quality, target_moisture:target_moisture::text, initial_kg:initial_kg::text, initial_moisture:initial_moisture::text, initial_moisture_source, theoretical_final_kg:theoretical_final_kg::text, final_kg:final_kg::text, final_moisture:final_moisture::text, finished_at, destination_depot_id, notes, final_notes, status_reason, created_at')
    .eq('company_id', companyId).or(`created_at.gte.${since},status.not.in.(closed,cancelled)`).order('created_at', { ascending: false }).limit(1000);
  if (lots.error) throw new Error(lots.error.message);
  const ids = (lots.data ?? []).map((l) => l.id as string);
  const [allocs, allocatable] = await Promise.all([
    supabase.rpc('lot_allocations_pull', { p_company: companyId, p_since: since }),
    canManage ? supabase.rpc('allocatable_purchases', { p_company: companyId }) : Promise.resolve({ data: [], error: null }),
  ]);
  if (allocs.error) throw new Error(allocs.error.message);
  const chunk = ids.slice(0, 200);
  const [measures, ops, losses, costs] = chunk.length ? await Promise.all([
    supabase.from('moisture_measures').select('id, company_id, lot_id, kind, stage, purchase_id, weight_kg:weight_kg::text, moisture_pct:moisture_pct::text, measured_at, measured_by, notes, status, cancel_reason').in('lot_id', chunk),
    supabase.from('drying_operations').select('id, company_id, lot_id, kind, occurred_at, responsible, weight_kg:weight_kg::text, moisture_pct:moisture_pct::text, loss_kg:loss_kg::text, notes, status, cancel_reason').in('lot_id', chunk),
    supabase.from('lot_losses').select('id, company_id, lot_id, kind, cause, quantity_kg:quantity_kg::text, occurred_at, reason, justification, created_by, status, cancel_reason').in('lot_id', chunk),
    supabase.from('lot_costs').select('id, company_id, lot_id, category, amount:amount::text, currency, incurred_at, description, created_by, status, cancel_reason').in('lot_id', chunk),
  ]) : [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }, { data: [], error: null }];
  for (const r of [measures, ops, losses, costs]) if (r.error) throw new Error(r.error.message);

  const entries: unknown[][] = [
    ...(measures.data ?? []).map((x) => [x.id, x.company_id, x.lot_id, 'measure', x.kind, x.measured_at, x.purchase_id, x.stage,
      text(x.weight_kg), text(x.moisture_pct), null, null, null, null, x.notes, null, x.measured_by, x.status, x.cancel_reason]),
    ...(ops.data ?? []).map((x) => [x.id, x.company_id, x.lot_id, 'operation', x.kind, x.occurred_at, null, null, text(x.weight_kg),
      text(x.moisture_pct), text(x.loss_kg), null, null, null, x.notes, null, x.responsible, x.status, x.cancel_reason]),
    ...(losses.data ?? []).map((x) => [x.id, x.company_id, x.lot_id, 'loss', x.kind, x.occurred_at, null, null, null, null,
      text(x.quantity_kg), null, null, x.cause, x.reason, x.justification, x.created_by, x.status, x.cancel_reason]),
    ...(costs.data ?? []).map((x) => [x.id, x.company_id, x.lot_id, 'cost', x.category, `${String(x.incurred_at)}T12:00:00.000Z`, null,
      null, null, null, null, text(x.amount), x.currency, null, x.description, null, x.created_by, x.status, x.cancel_reason]),
  ];

  await db.withTransactionAsync(async () => {
    for (const l of lots.data ?? []) {
      await db.runAsync(
        `INSERT INTO lots (id, company_id, number, depot_id, zone_id, responsible_id, status, method, quality, target_moisture, initial_kg,
           initial_moisture, initial_moisture_source, theoretical_final_kg, final_kg, final_moisture, finished_at, destination_depot_id,
           notes, final_notes, status_reason, created_at, sync_state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced')
         ON CONFLICT(id) DO UPDATE SET number = excluded.number, depot_id = excluded.depot_id, zone_id = excluded.zone_id,
           responsible_id = excluded.responsible_id, status = excluded.status, method = excluded.method, quality = excluded.quality,
           target_moisture = excluded.target_moisture, initial_kg = excluded.initial_kg, initial_moisture = excluded.initial_moisture,
           initial_moisture_source = excluded.initial_moisture_source, theoretical_final_kg = excluded.theoretical_final_kg,
           final_kg = excluded.final_kg, final_moisture = excluded.final_moisture, finished_at = excluded.finished_at,
           destination_depot_id = excluded.destination_depot_id, notes = excluded.notes, final_notes = excluded.final_notes,
           status_reason = excluded.status_reason, sync_state = 'synced'`,
        [l.id, l.company_id, l.number, l.depot_id, l.zone_id, l.responsible_id, l.status, l.method, l.quality, text(l.target_moisture),
         text(l.initial_kg), text(l.initial_moisture), l.initial_moisture_source, text(l.theoretical_final_kg), text(l.final_kg),
         text(l.final_moisture), l.finished_at, l.destination_depot_id, l.notes, l.final_notes, l.status_reason, l.created_at]);
    }
    for (const a of (allocs.data ?? []) as Record<string, unknown>[]) {
      await db.runAsync(
        `INSERT INTO lot_allocations (id, company_id, lot_id, purchase_id, quantity_kg, purchase_number, purchased_at, supplier_name,
           supplier_code, purchase_net_kg, humidity_pct, unit_price, currency, status, created_at, sync_state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced')
         ON CONFLICT(id) DO UPDATE SET quantity_kg = excluded.quantity_kg, purchase_number = excluded.purchase_number,
           supplier_name = excluded.supplier_name, supplier_code = excluded.supplier_code, purchase_net_kg = excluded.purchase_net_kg,
           humidity_pct = excluded.humidity_pct, unit_price = excluded.unit_price, status = excluded.status, sync_state = 'synced'`,
        [a.id, companyId, a.lot_id, a.purchase_id, text(a.quantity_kg), a.purchase_number, a.purchased_at, a.supplier_name, a.supplier_code,
         text(a.purchase_net_kg), text(a.humidity_pct), text(a.unit_price), a.currency, a.status, a.created_at] as (string | null)[]);
    }
    for (const e of entries) {
      await db.runAsync(
        `INSERT INTO lot_entries (id, company_id, lot_id, entry, kind, at, purchase_id, stage, weight_kg, moisture_pct, quantity_kg, amount,
           currency, cause, text, justification, author_id, status, cancel_reason, sync_state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced')
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, cancel_reason = excluded.cancel_reason, sync_state = 'synced'`,
        e as (string | null)[]);
    }
  });
  await cacheSet(db, cacheKey(companyId, 'allocatable'), allocatable.error ? [] : (allocatable.data ?? []));
}
