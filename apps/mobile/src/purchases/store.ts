import {
  advanceRemaining, computePurchase, dec, newId, toFixedString, type CurrencyCode, type PaymentMethod,
  type PurchaseMode, type SupplierCategory,
} from '@cacao/core';
import type { SQLiteDatabase } from 'expo-sqlite';
import { enqueue } from '../db/outbox-store';
import { supabase } from '../lib/supabase';

/**
 * Données d'achat sur le téléphone (Prompt 4 §13).
 * Chaque enregistrement est d'abord écrit dans la base locale ET dans la file d'envoi,
 * dans la même transaction. L'identifiant de l'opération = celui de l'enregistrement :
 * le serveur ignore un second envoi (aucun doublon). Tant que le serveur n'a pas
 * confirmé, la ligne reste « local » et n'est jamais présentée comme validée.
 */
export type SyncState = 'local' | 'synced';
export type OpStatus = 'pending' | 'sending' | 'synced' | 'rejected' | 'conflict' | null;

export interface SupplierRow {
  id: string; company_id: string; code: string | null; name: string; phone: string | null; address: string | null;
  zone_id: string | null; category: SupplierCategory; notes: string | null; status: string; created_at: string;
  sync_state: SyncState; op_status: OpStatus; server_message: string | null;
}
export interface AdvanceRow {
  id: string; company_id: string; number: string | null; supplier_id: string; advance_date: string; amount: string;
  currency: CurrencyCode; method: PaymentMethod; given_by: string; reason: string; receipt_ref: string | null;
  settled_amount: string; remaining_amount: string; status: string; created_at: string; sync_state: SyncState;
  op_status: OpStatus; server_message: string | null; supplier_name?: string;
}
export interface PurchaseRow {
  id: string; company_id: string; number: string | null; purchased_at: string; supplier_id: string; zone_id: string | null;
  buyer_id: string; depot_id: string | null; mode: PurchaseMode; gross_kg: string; tare_kg: string; net_kg: string;
  humidity_pct: string | null; quality: string | null; impurities: number; quality_notes: string | null;
  unit_price: string; currency: CurrencyCode; total_amount: string; advance_applied: string; paid_amount: string;
  balance: string; status: 'validated' | 'pending_approval' | 'rejected' | 'cancelled'; price_level: string | null;
  indicative_price: string | null; max_price: string | null; approval_id: string | null; notes: string | null;
  attachments: string; cancel_reason: string | null; created_at: string; sync_state: SyncState; op_status: OpStatus;
  server_message: string | null; supplier_name?: string;
}
export interface PaymentRow {
  id: string; purchase_id: string; paid_at: string; amount: string; currency: CurrencyCode; amount_applied: string;
  exchange_rate: string | null; method: PaymentMethod; reference: string | null; paid_by: string; status: string;
  cancel_reason: string | null; sync_state: SyncState; op_status: OpStatus; server_message: string | null;
}
export interface RegularizationRow {
  id: string; advance_id: string; purchase_id: string; amount: string; status: string; created_at: string;
  sync_state: SyncState; op_status: OpStatus; advance_number: string | null;
}

export interface Actor { companyId: string; userId: string; deviceId: string }

const OP_JOIN = 'LEFT JOIN outbox o ON o.id = t.id';
const OP_COLS = 'o.status AS op_status, o.server_message AS server_message';

// ---------------------------------------------------------------------
// Lectures locales
// ---------------------------------------------------------------------
export function listSuppliers(db: SQLiteDatabase, companyId: string) {
  return db.getAllAsync<SupplierRow>(
    `SELECT t.*, ${OP_COLS} FROM suppliers t ${OP_JOIN} WHERE t.company_id = ? ORDER BY t.name COLLATE NOCASE`, [companyId]);
}
export function getSupplier(db: SQLiteDatabase, id: string) {
  return db.getFirstAsync<SupplierRow>(`SELECT t.*, ${OP_COLS} FROM suppliers t ${OP_JOIN} WHERE t.id = ?`, [id]);
}
export function listAdvances(db: SQLiteDatabase, companyId: string, supplierId?: string) {
  return db.getAllAsync<AdvanceRow>(
    `SELECT t.*, ${OP_COLS}, s.name AS supplier_name FROM advances t ${OP_JOIN} LEFT JOIN suppliers s ON s.id = t.supplier_id
     WHERE t.company_id = ? ${supplierId ? 'AND t.supplier_id = ?' : ''} ORDER BY t.advance_date DESC, t.created_at DESC`,
    supplierId ? [companyId, supplierId] : [companyId]);
}
/** Avances encore à régulariser d'un fournisseur, dans une devise (les plus anciennes d'abord). */
export function outstandingAdvances(db: SQLiteDatabase, supplierId: string, currency: CurrencyCode) {
  return db.getAllAsync<AdvanceRow>(
    `SELECT t.*, ${OP_COLS} FROM advances t ${OP_JOIN}
     WHERE t.supplier_id = ? AND t.currency = ? AND t.status = 'active' AND CAST(t.remaining_amount AS REAL) > 0
       AND (o.status IS NULL OR o.status NOT IN ('rejected','conflict'))
     ORDER BY t.advance_date, t.created_at`, [supplierId, currency]);
}
export function listPurchases(db: SQLiteDatabase, companyId: string, supplierId?: string) {
  return db.getAllAsync<PurchaseRow>(
    `SELECT t.*, ${OP_COLS}, s.name AS supplier_name FROM purchases t ${OP_JOIN} LEFT JOIN suppliers s ON s.id = t.supplier_id
     WHERE t.company_id = ? ${supplierId ? 'AND t.supplier_id = ?' : ''} ORDER BY t.purchased_at DESC LIMIT 500`,
    supplierId ? [companyId, supplierId] : [companyId]);
}
export function getPurchase(db: SQLiteDatabase, id: string) {
  return db.getFirstAsync<PurchaseRow>(
    `SELECT t.*, ${OP_COLS}, s.name AS supplier_name FROM purchases t ${OP_JOIN} LEFT JOIN suppliers s ON s.id = t.supplier_id
     WHERE t.id = ?`, [id]);
}
export function listPayments(db: SQLiteDatabase, purchaseId: string) {
  return db.getAllAsync<PaymentRow>(
    `SELECT t.*, ${OP_COLS} FROM payments t ${OP_JOIN} WHERE t.purchase_id = ? ORDER BY t.paid_at`, [purchaseId]);
}
export function listRegularizations(db: SQLiteDatabase, by: { purchaseId?: string; advanceId?: string }) {
  return db.getAllAsync<RegularizationRow>(
    `SELECT t.*, o.status AS op_status, a.number AS advance_number FROM regularizations t ${OP_JOIN}
     LEFT JOIN advances a ON a.id = t.advance_id
     WHERE ${by.purchaseId ? 't.purchase_id = ?' : 't.advance_id = ?'} ORDER BY t.created_at`,
    [by.purchaseId ?? by.advanceId ?? '']);
}

/** Dépendance d'envoi : une opération attend celle qui a créé l'enregistrement qu'elle utilise. */
async function pendingOp(db: SQLiteDatabase, id: string): Promise<string[]> {
  const row = await db.getFirstAsync<{ id: string }>("SELECT id FROM outbox WHERE id = ? AND status <> 'synced'", [id]);
  return row ? [row.id] : [];
}

// ---------------------------------------------------------------------
// Écritures (hors connexion)
// ---------------------------------------------------------------------
export interface SupplierInput { name: string; phone?: string; address?: string; zoneId?: string | null; category: SupplierCategory; notes?: string }

export async function createSupplier(db: SQLiteDatabase, actor: Actor, input: SupplierInput): Promise<string> {
  const id = newId();
  const now = new Date().toISOString();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO suppliers (id, company_id, code, name, phone, address, zone_id, category, notes, status, created_at, sync_state)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 'active', ?, 'local')`,
      [id, actor.companyId, input.name.trim(), input.phone?.trim() || null, input.address?.trim() || null, input.zoneId ?? null,
       input.category, input.notes?.trim() || null, now]);
    await enqueue(db, { id, companyId: actor.companyId, userId: actor.userId, deviceId: actor.deviceId, type: 'supplier.create',
      payload: { id, name: input.name.trim(), phone: input.phone?.trim() || null, address: input.address?.trim() || null,
        zone_id: input.zoneId ?? null, category: input.category, notes: input.notes?.trim() || null, client_created_at: now } });
  });
  return id;
}

export interface AdvanceInput {
  supplierId: string; amount: string; currency: CurrencyCode; method: PaymentMethod; methodLabel?: string;
  date: string; reason: string; receiptRef?: string; notes?: string;
}

export async function createAdvance(db: SQLiteDatabase, actor: Actor, input: AdvanceInput): Promise<string> {
  const id = newId();
  const now = new Date().toISOString();
  const amount = toFixedString(input.amount, 2);
  const deps = await pendingOp(db, input.supplierId);
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO advances (id, company_id, number, supplier_id, advance_date, amount, currency, method, given_by, reason,
         receipt_ref, settled_amount, remaining_amount, status, created_at, sync_state)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, '0.00', ?, 'active', ?, 'local')`,
      [id, actor.companyId, input.supplierId, input.date, amount, input.currency, input.method, actor.userId, input.reason.trim(),
       input.receiptRef?.trim() || null, amount, now]);
    await enqueue(db, { id, companyId: actor.companyId, userId: actor.userId, deviceId: actor.deviceId, type: 'advance.create',
      dependsOn: deps,
      payload: { id, supplier_id: input.supplierId, amount, currency: input.currency, method: input.method,
        method_label: input.methodLabel?.trim() || null, advance_date: input.date, reason: input.reason.trim(),
        receipt_ref: input.receiptRef?.trim() || null, notes: input.notes?.trim() || null, client_created_at: now } });
  });
  return id;
}

export interface PaymentInput { amount: string; method: PaymentMethod; methodLabel?: string; reference?: string; accountId?: string | null }

export interface PurchaseInput {
  supplierId: string; zoneId: string | null; depotId: string | null; mode: PurchaseMode; purchasedAt: string;
  grossKg: string; tareKg: string; humidityPct: string | null; quality: string | null; impurities: boolean;
  qualityNotes?: string; unitPrice: string; currency: CurrencyCode; notes?: string;
  advances: { advanceId: string; amount: string; remaining: string }[];
  payment: PaymentInput | null;
  /** Prix au-dessus du maximum : justification transmise avec la demande d'approbation. */
  justification?: string;
  approvalId?: string | null;
  priceLevel: string; indicativePrice: string | null; maxPrice: string | null; requiresApproval: boolean;
}

export async function createPurchase(db: SQLiteDatabase, actor: Actor, input: PurchaseInput): Promise<string> {
  const calc = computePurchase({
    grossKg: input.grossKg, tareKg: input.tareKg, unitPrice: input.unitPrice, humidityPct: input.humidityPct,
    advances: input.advances, payments: input.payment ? [{ amount: input.payment.amount }] : [],
  });
  if (!calc.ok) throw new Error(Object.values(calc.errors)[0] ?? 'Achat invalide.');
  const c = calc.value;
  const id = newId();
  const now = new Date().toISOString();
  const deps = [...await pendingOp(db, input.supplierId)];
  for (const a of input.advances) deps.push(...await pendingOp(db, a.advanceId));
  const regs = input.advances.map((a) => ({ id: newId(), advance_id: a.advanceId, amount: toFixedString(a.amount, 2) }));
  const pay = input.payment ? { id: newId(), amount: toFixedString(input.payment.amount, 2), method: input.payment.method,
    method_label: input.payment.methodLabel?.trim() || null, reference: input.payment.reference?.trim() || null,
    account_id: input.payment.accountId ?? null, currency: input.currency } : null;

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO purchases (id, company_id, number, purchased_at, supplier_id, zone_id, buyer_id, depot_id, mode, gross_kg,
         tare_kg, net_kg, humidity_pct, quality, impurities, quality_notes, unit_price, currency, total_amount, advance_applied,
         paid_amount, balance, status, price_level, indicative_price, max_price, approval_id, notes, created_at, sync_state)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'local')`,
      [id, actor.companyId, input.purchasedAt, input.supplierId, input.zoneId, actor.userId, input.depotId, input.mode,
       toFixedString(input.grossKg, 3), toFixedString(input.tareKg || '0', 3), c.netKg, input.humidityPct || null, input.quality,
       input.impurities ? 1 : 0, input.qualityNotes?.trim() || null, input.unitPrice, input.currency, c.total, c.advanceApplied,
       c.paid, c.balance, input.requiresApproval && !input.approvalId ? 'pending_approval' : 'validated', input.priceLevel,
       input.indicativePrice, input.maxPrice, input.approvalId ?? null, input.notes?.trim() || null, now]);
    for (const r of regs) {
      await db.runAsync(
        `INSERT INTO regularizations (id, company_id, advance_id, purchase_id, amount, status, created_at, sync_state)
         VALUES (?, ?, ?, ?, ?, 'active', ?, 'local')`, [r.id, actor.companyId, r.advance_id, id, r.amount, now]);
      await applyLocalRegularization(db, r.advance_id, r.amount);
    }
    if (pay) {
      await db.runAsync(
        `INSERT INTO payments (id, company_id, purchase_id, paid_at, amount, currency, amount_applied, method, reference, paid_by,
           status, sync_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'local')`,
        [pay.id, actor.companyId, id, input.purchasedAt, pay.amount, input.currency, pay.amount, pay.method, pay.reference, actor.userId]);
    }
    await enqueue(db, { id, companyId: actor.companyId, userId: actor.userId, deviceId: actor.deviceId, type: 'purchase.create',
      dependsOn: deps,
      payload: {
        id, supplier_id: input.supplierId, zone_id: input.zoneId, depot_id: input.depotId, mode: input.mode,
        purchased_at: input.purchasedAt, gross_kg: toFixedString(input.grossKg, 3), tare_kg: toFixedString(input.tareKg || '0', 3),
        humidity_pct: input.humidityPct || null, quality: input.quality, impurities: input.impurities,
        quality_notes: input.qualityNotes?.trim() || null, unit_price: input.unitPrice, currency: input.currency,
        notes: input.notes?.trim() || null, justification: input.justification?.trim() || null,
        approval_id: input.approvalId ?? null, approval_request_id: input.requiresApproval && !input.approvalId ? newId() : null,
        advances: regs, payments: pay ? [{ ...pay, paid_at: input.purchasedAt }] : [], client_created_at: now,
      } });
  });
  return id;
}

async function applyLocalRegularization(db: SQLiteDatabase, advanceId: string, amount: string) {
  const a = await db.getFirstAsync<{ amount: string; settled_amount: string }>(
    'SELECT amount, settled_amount FROM advances WHERE id = ?', [advanceId]);
  if (!a) return;
  const settled = toFixedString(dec(a.settled_amount).plus(dec(amount)), 2);
  await db.runAsync('UPDATE advances SET settled_amount = ?, remaining_amount = ? WHERE id = ?',
    [settled, advanceRemaining(a.amount, settled), advanceId]);
}

async function refreshLocalPurchase(db: SQLiteDatabase, purchaseId: string) {
  const p = await db.getFirstAsync<{ total_amount: string }>('SELECT total_amount FROM purchases WHERE id = ?', [purchaseId]);
  if (!p) return;
  const regs = await db.getAllAsync<{ amount: string }>("SELECT amount FROM regularizations WHERE purchase_id = ? AND status = 'active'", [purchaseId]);
  const pays = await db.getAllAsync<{ amount_applied: string }>("SELECT amount_applied FROM payments WHERE purchase_id = ? AND status = 'active'", [purchaseId]);
  const adv = regs.reduce((s, r) => s.plus(dec(r.amount)), dec(0));
  const paid = pays.reduce((s, r) => s.plus(dec(r.amount_applied)), dec(0));
  await db.runAsync('UPDATE purchases SET advance_applied = ?, paid_amount = ?, balance = ? WHERE id = ?',
    [toFixedString(adv, 2), toFixedString(paid, 2), toFixedString(dec(p.total_amount).minus(adv).minus(paid), 2), purchaseId]);
}

/** Paiement supplémentaire (même devise que l'achat hors connexion ; conversion faite par le serveur en ligne). */
export async function addPayment(db: SQLiteDatabase, actor: Actor, purchase: PurchaseRow, input: PaymentInput & { currency: CurrencyCode }) {
  const amount = toFixedString(input.amount, 2);
  if (input.currency === purchase.currency && dec(amount).gt(dec(purchase.balance))) {
    throw new Error('Le paiement dépasse le solde restant.');
  }
  const id = newId();
  const now = new Date().toISOString();
  const deps = await pendingOp(db, purchase.id);
  await db.withTransactionAsync(async () => {
    // Paiement dans une autre devise : la conversion (taux du jour) est faite par le serveur ;
    // en attendant, le solde local n'est pas modifié.
    const sameCurrency = input.currency === purchase.currency;
    await db.runAsync(
      `INSERT INTO payments (id, company_id, purchase_id, paid_at, amount, currency, amount_applied, method, reference, paid_by,
         status, sync_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'local')`,
      [id, actor.companyId, purchase.id, now, amount, input.currency, sameCurrency ? amount : '0.00', input.method,
       input.reference?.trim() || null, actor.userId]);
    if (sameCurrency) await refreshLocalPurchase(db, purchase.id);
    await enqueue(db, { id, companyId: actor.companyId, userId: actor.userId, deviceId: actor.deviceId, type: 'payment.create',
      dependsOn: deps,
      payload: { id, purchase_id: purchase.id, amount, currency: input.currency, method: input.method,
        method_label: input.methodLabel?.trim() || null, reference: input.reference?.trim() || null,
        account_id: input.accountId ?? null, paid_at: now, client_created_at: now } });
  });
}

/** Régularisation d'une avance sur un achat existant. */
export async function regularizeAdvance(db: SQLiteDatabase, actor: Actor, purchase: PurchaseRow, advance: AdvanceRow, amount: string) {
  const amt = toFixedString(amount, 2);
  if (dec(amt).lte(0) || dec(amt).gt(dec(advance.remaining_amount)) || dec(amt).gt(dec(purchase.balance))) {
    throw new Error('Montant supérieur au reliquat de l’avance ou au solde de l’achat.');
  }
  const id = newId();
  const now = new Date().toISOString();
  const deps = [...await pendingOp(db, purchase.id), ...await pendingOp(db, advance.id)];
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO regularizations (id, company_id, advance_id, purchase_id, amount, status, created_at, sync_state)
       VALUES (?, ?, ?, ?, ?, 'active', ?, 'local')`, [id, actor.companyId, advance.id, purchase.id, amt, now]);
    await applyLocalRegularization(db, advance.id, amt);
    await refreshLocalPurchase(db, purchase.id);
    await enqueue(db, { id, companyId: actor.companyId, userId: actor.userId, deviceId: actor.deviceId, type: 'advance.regularize',
      dependsOn: deps, payload: { id, advance_id: advance.id, purchase_id: purchase.id, amount: amt } });
  });
}

// ---------------------------------------------------------------------
// Récupération des données serveur (après chaque synchronisation)
// ---------------------------------------------------------------------
const text = (v: unknown) => (v === null || v === undefined ? null : String(v));

/** Met à jour les copies locales. Les montants arrivent en texte (::text) : aucun nombre flottant. */
export async function pullPurchaseData(db: SQLiteDatabase, companyId: string): Promise<void> {
  const since = new Date(Date.now() - 180 * 86400000).toISOString();
  const [suppliers, advances, purchases] = await Promise.all([
    supabase.from('suppliers').select('id, company_id, code, name, phone, address, zone_id, category, notes, status, created_at')
      .eq('company_id', companyId).order('name').limit(5000),
    supabase.from('supplier_advances')
      .select('id, company_id, number, supplier_id, advance_date, amount:amount::text, currency, method, given_by, reason, receipt_ref, settled_amount:settled_amount::text, remaining_amount:remaining_amount::text, status, created_at')
      .eq('company_id', companyId).order('advance_date', { ascending: false }).limit(2000),
    supabase.from('purchases')
      .select('id, company_id, number, purchased_at, supplier_id, zone_id, buyer_id, depot_id, mode, gross_kg:gross_kg::text, tare_kg:tare_kg::text, net_kg:net_kg::text, humidity_pct:humidity_pct::text, quality, impurities, quality_notes, unit_price:unit_price::text, currency, total_amount:total_amount::text, advance_applied:advance_applied::text, paid_amount:paid_amount::text, balance:balance::text, status, price_level, indicative_price:indicative_price::text, max_price:max_price::text, approval_id, notes, attachments, cancel_reason, created_at')
      .eq('company_id', companyId).gte('purchased_at', since).order('purchased_at', { ascending: false }).limit(1000),
  ]);
  // Une table invisible pour ce profil (RLS) renvoie simplement une liste vide.
  for (const r of [suppliers, advances, purchases]) if (r.error) throw new Error(r.error.message);
  const ids = (purchases.data ?? []).map((p) => p.id as string);
  const [payments, regs] = ids.length
    ? await Promise.all([
        supabase.from('purchase_payments')
          .select('id, company_id, purchase_id, paid_at, amount:amount::text, currency, amount_applied:amount_applied::text, exchange_rate:exchange_rate::text, method, reference, paid_by, status, cancel_reason')
          .in('purchase_id', ids.slice(0, 300)),
        supabase.from('advance_regularizations').select('id, company_id, advance_id, purchase_id, amount:amount::text, status, created_at')
          .in('purchase_id', ids.slice(0, 300)),
      ])
    : [{ data: [], error: null }, { data: [], error: null }];
  for (const r of [payments, regs]) if (r.error) throw new Error(r.error.message);

  await db.withTransactionAsync(async () => {
    for (const s of suppliers.data ?? []) {
      await db.runAsync(
        `INSERT INTO suppliers (id, company_id, code, name, phone, address, zone_id, category, notes, status, created_at, sync_state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced')
         ON CONFLICT(id) DO UPDATE SET code = excluded.code, name = excluded.name, phone = excluded.phone, address = excluded.address,
           zone_id = excluded.zone_id, category = excluded.category, notes = excluded.notes, status = excluded.status, sync_state = 'synced'`,
        [s.id, s.company_id, s.code, s.name, s.phone, s.address, s.zone_id, s.category, s.notes, s.status, s.created_at]);
    }
    for (const a of advances.data ?? []) {
      await db.runAsync(
        `INSERT INTO advances (id, company_id, number, supplier_id, advance_date, amount, currency, method, given_by, reason, receipt_ref,
           settled_amount, remaining_amount, status, created_at, sync_state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced')
         ON CONFLICT(id) DO UPDATE SET number = excluded.number, settled_amount = excluded.settled_amount,
           remaining_amount = excluded.remaining_amount, status = excluded.status, sync_state = 'synced'`,
        [a.id, a.company_id, a.number, a.supplier_id, a.advance_date, text(a.amount), a.currency, a.method, a.given_by, a.reason,
         a.receipt_ref, text(a.settled_amount), text(a.remaining_amount), a.status, a.created_at]);
    }
    for (const p of purchases.data ?? []) {
      await db.runAsync(
        `INSERT INTO purchases (id, company_id, number, purchased_at, supplier_id, zone_id, buyer_id, depot_id, mode, gross_kg, tare_kg,
           net_kg, humidity_pct, quality, impurities, quality_notes, unit_price, currency, total_amount, advance_applied, paid_amount,
           balance, status, price_level, indicative_price, max_price, approval_id, notes, attachments, cancel_reason, created_at, sync_state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced')
         ON CONFLICT(id) DO UPDATE SET number = excluded.number, gross_kg = excluded.gross_kg, tare_kg = excluded.tare_kg,
           net_kg = excluded.net_kg, humidity_pct = excluded.humidity_pct, quality = excluded.quality, impurities = excluded.impurities,
           quality_notes = excluded.quality_notes, unit_price = excluded.unit_price, total_amount = excluded.total_amount,
           advance_applied = excluded.advance_applied, paid_amount = excluded.paid_amount, balance = excluded.balance,
           status = excluded.status, price_level = excluded.price_level, indicative_price = excluded.indicative_price,
           max_price = excluded.max_price, approval_id = excluded.approval_id, notes = excluded.notes,
           attachments = excluded.attachments, cancel_reason = excluded.cancel_reason, sync_state = 'synced'`,
        [p.id, p.company_id, p.number, p.purchased_at, p.supplier_id, p.zone_id, p.buyer_id, p.depot_id, p.mode, text(p.gross_kg),
         text(p.tare_kg), text(p.net_kg), text(p.humidity_pct), p.quality, p.impurities ? 1 : 0, p.quality_notes, text(p.unit_price),
         p.currency, text(p.total_amount), text(p.advance_applied), text(p.paid_amount), text(p.balance), p.status, p.price_level,
         text(p.indicative_price), text(p.max_price), p.approval_id, p.notes, JSON.stringify(p.attachments ?? []), p.cancel_reason,
         p.created_at]);
    }
    for (const x of payments.data ?? []) {
      await db.runAsync(
        `INSERT INTO payments (id, company_id, purchase_id, paid_at, amount, currency, amount_applied, exchange_rate, method, reference,
           paid_by, status, cancel_reason, sync_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced')
         ON CONFLICT(id) DO UPDATE SET amount_applied = excluded.amount_applied, exchange_rate = excluded.exchange_rate,
           status = excluded.status, cancel_reason = excluded.cancel_reason, sync_state = 'synced'`,
        [x.id, x.company_id, x.purchase_id, x.paid_at, text(x.amount), x.currency, text(x.amount_applied), text(x.exchange_rate),
         x.method, x.reference, x.paid_by, x.status, x.cancel_reason]);
    }
    for (const r of regs.data ?? []) {
      await db.runAsync(
        `INSERT INTO regularizations (id, company_id, advance_id, purchase_id, amount, status, created_at, sync_state)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'synced')
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, sync_state = 'synced'`,
        [r.id, r.company_id, r.advance_id, r.purchase_id, text(r.amount), r.status, r.created_at]);
    }
  });
}
