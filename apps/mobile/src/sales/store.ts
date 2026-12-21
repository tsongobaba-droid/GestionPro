import {
  newId, type CocoaQuality, type CurrencyCode, type CustomerKind, type DeliveryStatus, type OrderStatus, type PaymentMethod,
  type ReturnDecision, type ReturnReason, type SalePriceKind, type SaleStatus,
} from '@cacao/core';
import type { SQLiteDatabase } from 'expo-sqlite';
import { cacheKey, cacheSet } from '../db/cache';
import { enqueue } from '../db/outbox-store';
import { supabase } from '../lib/supabase';
import type { Actor } from '../purchases/store';

/**
 * Ventes sur le téléphone (Prompt 7 §13). Les données du serveur sont copiées en cache à chaque
 * synchronisation ; clients, commandes, ventes en brouillon, livraisons, retours et reçus provisoires
 * se préparent hors connexion et partent par la file d'envoi (identifiant unique : jamais de doublon).
 * La validation définitive (stock, prix, crédit) est TOUJOURS faite par le serveur : une vente qui
 * dépasse le stock reste en brouillon avec le motif, jamais confirmée en silence.
 */
export interface Customer {
  id: string; code: string; name: string; kind: CustomerKind; phone: string | null; address: string | null; country: string | null;
  city: string | null; email: string | null; contact_person: string | null; currency: CurrencyCode; payment_terms: string | null;
  payment_days: number; credit_limit: string | null; status: 'active' | 'suspended' | 'archived'; status_reason: string | null;
  notes: string | null; created_at: string;
}
export interface SalePrice {
  id: string; kind: SalePriceKind; price: string; currency: CurrencyCode; quality: CocoaQuality | null; state: 'wet' | 'dry' | null;
  max_humidity: string | null; zone_id: string | null; customer_id: string | null; min_kg: string | null; valid_from: string;
  valid_to: string | null; notes: string | null; cancelled_at: string | null;
}
export interface Order {
  id: string; number: string; customer_id: string; ordered_at: string; depot_id: string | null; state: 'wet' | 'dry';
  quality: CocoaQuality | null; quantity_kg: string; negotiated_price: string | null; currency: CurrencyCode;
  expected_delivery: string | null; payment_terms: string | null; notes: string | null; status: OrderStatus;
  status_reason: string | null; reservation_id: string | null; created_at: string;
}
export interface SalePayment {
  id: string; receipt_number: string; paid_at: string; amount: string; currency: CurrencyCode; amount_applied: string;
  exchange_rate: string | null; method: PaymentMethod; method_label: string | null; account_id: string | null; received_by: string;
  reference: string | null; notes: string | null; status: 'active' | 'cancelled'; cancel_reason: string | null;
}
export interface Delivery {
  id: string; number: string; sale_id: string; depot_id: string; status: DeliveryStatus; departed_at: string | null;
  expected_at: string | null; delivered_at: string | null; carrier: string | null; vehicle: string | null; driver: string | null;
  shipped_kg: string; received_kg: string | null; gap_kg: string | null; gap_reason: string | null; transport_cost: string;
  currency: CurrencyCode | null; documents: string[]; receiver_name: string | null; receipt_confirmation: string | null;
  notes: string | null; status_reason: string | null; created_at: string;
}
export interface SaleReturn {
  id: string; number: string; sale_id: string; depot_id: string; quantity_kg: string; reason: ReturnReason; reason_text: string | null;
  returned_at: string; condition: string | null; decision: ReturnDecision; decision_notes: string | null; amount: string | null;
  credit_number: string | null; decided_at: string | null; status: 'active' | 'cancelled';
}
export interface Sale {
  id: string; number: string; sold_at: string; customer_id: string; depot_id: string; seller_id: string; order_id: string | null;
  state: 'wet' | 'dry'; quality: CocoaQuality | null; humidity_pct: string | null; quantity_kg: string; unit_price: string;
  currency: CurrencyCode; gross_amount: string; discount: string; extra_fees: string; transport_cost: string; net_amount: string;
  paid_amount: string; credited_amount: string; balance: string; payment_status: 'unpaid' | 'partial' | 'paid'; due_date: string | null;
  reference_price: string | null; reference_kind: SalePriceKind | null; status: SaleStatus; blocked_reason: string | null;
  notes: string | null; validated_at: string | null; cancel_reason: string | null; created_at: string;
  lots: { lot_id: string; quantity_kg: string }[];
  payments: SalePayment[]; deliveries: Delivery[]; returns: SaleReturn[];
}
export interface Receivable {
  sale_id: string; customer_id: string; initial_amount: string; paid_amount: string; credited_amount: string; balance: string;
  currency: CurrencyCode; due_date: string | null; disputed: boolean; dispute_reason: string | null; settled_at: string | null;
  reminders: { id: string; reminded_at: string; channel: string; notes: string | null }[];
}
export interface PendingSalesOp { id: string; type: string; payload: Record<string, unknown>; status: string; server_message: string | null; created_at: string }

export const SALES_OP_TYPES = ['customer.create', 'order.create', 'order.status', 'sale.create', 'sale.validate', 'sale.payment',
  'delivery.create', 'delivery.update', 'return.create'] as const;
export type SalesOpType = (typeof SALES_OP_TYPES)[number];

export const SALES_CACHE = {
  customers: 'customers', prices: 'sale_prices', orders: 'sales_orders', sales: 'sales', receivables: 'receivables',
  lots: 'sellable_lots',
} as const;

export async function listPendingSalesOps(db: SQLiteDatabase, companyId: string): Promise<PendingSalesOp[]> {
  const rows = await db.getAllAsync<{ id: string; type: string; payload: string; status: string; server_message: string | null; created_at: string }>(
    `SELECT id, type, payload, status, server_message, created_at FROM outbox
     WHERE company_id = ? AND type IN (${SALES_OP_TYPES.map(() => '?').join(',')}) AND status IN ('pending','sending','rejected','conflict')
     ORDER BY created_at DESC LIMIT 200`, [companyId, ...SALES_OP_TYPES]);
  return rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) as Record<string, unknown> }));
}

/** Opérations encore à envoyer qui concernent le même client, la même commande, vente ou livraison (ordre garanti). */
async function pendingFor(db: SQLiteDatabase, keys: (string | undefined)[]): Promise<string[]> {
  const ids = keys.filter((k): k is string => !!k);
  if (ids.length === 0) return [];
  const marks = ids.map(() => '?').join(',');
  const rows = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM outbox WHERE status IN ('pending','sending')
       AND (id IN (${marks}) OR json_extract(payload, '$.sale_id') IN (${marks}) OR json_extract(payload, '$.order_id') IN (${marks})
            OR json_extract(payload, '$.delivery_id') IN (${marks}))
     ORDER BY created_at`, [...ids, ...ids, ...ids, ...ids]);
  return rows.map((r) => r.id);
}

/** Envoie une opération commerciale par la file (hors connexion possible). */
export async function salesOp(db: SQLiteDatabase, actor: Actor, type: SalesOpType, payload: Record<string, unknown>): Promise<string> {
  const id = (payload.id as string | undefined) ?? newId();
  const deps = await pendingFor(db, [payload.customer_id, payload.order_id, payload.sale_id, payload.delivery_id] as (string | undefined)[]);
  await enqueue(db, { id, companyId: actor.companyId, userId: actor.userId, deviceId: actor.deviceId, type, dependsOn: deps.filter((d) => d !== id),
    payload: { ...payload, id, client_created_at: new Date().toISOString() } });
  return id;
}

// ---------------------------------------------------------------------
// Téléchargement (synchronisation)
// ---------------------------------------------------------------------
const PAY = 'id, receipt_number, paid_at, amount:amount::text, currency, amount_applied:amount_applied::text, exchange_rate:exchange_rate::text, method, method_label, account_id, received_by, reference, notes, status, cancel_reason';
const DEL = 'id, number, sale_id, depot_id, status, departed_at, expected_at, delivered_at, carrier, vehicle, driver, shipped_kg:shipped_kg::text, received_kg:received_kg::text, gap_kg:gap_kg::text, gap_reason, transport_cost:transport_cost::text, currency, documents, receiver_name, receipt_confirmation, notes, status_reason, created_at';
const RET = 'id, number, sale_id, depot_id, quantity_kg:quantity_kg::text, reason, reason_text, returned_at, condition, decision, decision_notes, amount:amount::text, credit_number, decided_at, status';
const SALE = `id, number, sold_at, customer_id, depot_id, seller_id, order_id, state, quality, humidity_pct:humidity_pct::text, quantity_kg:quantity_kg::text, unit_price:unit_price::text, currency, gross_amount:gross_amount::text, discount:discount::text, extra_fees:extra_fees::text, transport_cost:transport_cost::text, net_amount:net_amount::text, paid_amount:paid_amount::text, credited_amount:credited_amount::text, balance:balance::text, payment_status, due_date, reference_price:reference_price::text, reference_kind, status, blocked_reason, notes, validated_at, cancel_reason, created_at, lots:sale_lots(lot_id, quantity_kg:quantity_kg::text), payments:sale_payments(${PAY}), deliveries(${DEL}), returns:sale_returns(${RET})`;

export async function pullSalesData(db: SQLiteDatabase, companyId: string, permissions: string[]): Promise<void> {
  const access = ['sales.read', 'sales.create', 'sales.validate', 'customers.manage', 'sales.deliveries', 'sales.payments'].some((p) => permissions.includes(p));
  if (!access) return;
  const since = new Date(Date.now() - 365 * 86400000).toISOString();
  const [customers, prices, orders, sales, receivables, lots] = await Promise.all([
    supabase.from('customers').select('id, code, name, kind, phone, address, country, city, email, contact_person, currency, payment_terms, payment_days, credit_limit:credit_limit::text, status, status_reason, notes, created_at')
      .eq('company_id', companyId).order('name').limit(2000),
    supabase.from('sale_prices').select('id, kind, price:price::text, currency, quality, state, max_humidity:max_humidity::text, zone_id, customer_id, min_kg:min_kg::text, valid_from, valid_to, notes, cancelled_at')
      .eq('company_id', companyId).is('cancelled_at', null).limit(500),
    supabase.from('sales_orders').select('id, number, customer_id, ordered_at, depot_id, state, quality, quantity_kg:quantity_kg::text, negotiated_price:negotiated_price::text, currency, expected_delivery, payment_terms, notes, status, status_reason, reservation_id, created_at')
      .eq('company_id', companyId).or(`created_at.gte.${since},status.not.in.(delivered,cancelled)`).order('ordered_at', { ascending: false }).limit(500),
    supabase.from('sales').select(SALE).eq('company_id', companyId).or(`sold_at.gte.${since},balance.gt.0,status.eq.draft`)
      .order('sold_at', { ascending: false }).limit(1000),
    supabase.from('customer_receivables').select('sale_id, customer_id, initial_amount:initial_amount::text, paid_amount:paid_amount::text, credited_amount:credited_amount::text, balance:balance::text, currency, due_date, disputed, dispute_reason, settled_at, reminders:receivable_reminders(id, reminded_at, channel, notes)')
      .eq('company_id', companyId).gt('balance', 0).limit(1000),
    supabase.from('drying_lots').select('id, number, depot_id, final_kg:final_kg::text, status, quality')
      .eq('company_id', companyId).not('final_kg', 'is', null).neq('status', 'cancelled').order('created_at', { ascending: false }).limit(300),
  ]);
  for (const r of [customers, prices, orders, sales, receivables]) if (r.error) throw new Error(r.error.message);
  const put = (name: string, value: unknown) => cacheSet(db, cacheKey(companyId, name), value);
  await put(SALES_CACHE.customers, customers.data ?? []);
  await put(SALES_CACHE.prices, prices.data ?? []);
  await put(SALES_CACHE.orders, orders.data ?? []);
  await put(SALES_CACHE.sales, sales.data ?? []);
  await put(SALES_CACHE.receivables, receivables.data ?? []);
  await put(SALES_CACHE.lots, lots.error ? [] : lots.data ?? []);
}
