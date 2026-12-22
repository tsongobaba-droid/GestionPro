import { newId, type CurrencyCode } from '@cacao/core';
import type { SQLiteDatabase } from 'expo-sqlite';
import { cacheKey, cacheSet } from '../db/cache';
import { enqueue } from '../db/outbox-store';
import { supabase } from '../lib/supabase';
import type { Actor } from '../purchases/store';

/**
 * Personnel et acheteurs (Prompt 9). Les soldes (fonds reçus, justifiés, à justifier, budget) sont calculés
 * par le serveur et copiés sur le téléphone pour l'espace acheteur hors connexion. Les remises de fonds,
 * dépenses et rapports d'activité se saisissent hors connexion (identifiant unique : jamais de doublon).
 */
export interface Employee {
  id: string; number: string; user_id: string | null; full_name: string; photo_path: string | null; phone: string | null; address: string | null;
  category: string; job_title: string | null; hired_on: string | null; contract_type: string; salary: string | null; salary_currency: CurrencyCode | null;
  pay_period: string; depot_id: string | null; zone_id: string | null; manager_id: string | null; work_currency: CurrencyCode | null;
  assigned_on: string | null; status: 'active' | 'suspended' | 'inactive'; status_reason: string | null; notes: string | null;
}
export interface BuyerCash {
  currency: CurrencyCode; received: string; returned: string; purchases_paid: string; advances: string; expenses_validated: string;
  expenses_pending: string; justified: string; to_justify: string; allocated: string; budget_used: string; budget_available: string; overrun: string;
}
export interface BuyerFund { id: string; number: string; direction: 'remit' | 'return'; amount: string; currency: CurrencyCode; moved_at: string; reason: string }
export interface Objective { metric: string; period: string; currency: CurrencyCode | null; target: string; actual: string; pct: string; gap: string }
export interface BuyerPerf {
  buyer_id: string; name: string; rank: number; score: string;
  stats: {
    purchases: number; kg: string; above_max: number; suppliers: number; new_suppliers: number; delivered_kg: string; undelivered: number; gap_kg: string;
    advances: number; by_currency: { currency: CurrencyCode; amount: string; kg: string; avg_price: string | null }[];
    by_zone: { zone: string; kg: string; purchases: number }[]; last_purchase: string | null;
  };
  objectives: Objective[];
  components: Record<'volume' | 'price' | 'quality' | 'delivery' | 'expenses' | 'justification', number>;
}
export interface StaffAlert { kind: string; level: 'warning' | 'info'; buyer_id: string; text: string }
export interface BuyerSummary {
  buyer_id: string;
  employee: { id: string; number: string; full_name: string; zone_id: string | null; depot_id: string | null; work_currency: CurrencyCode | null; status: string } | null;
  cash: BuyerCash[]; funds: BuyerFund[]; month: BuyerPerf | null;
  zones: { zone_id: string; zone: string; primary: boolean; kind: 'permanent' | 'temporary'; planned_end: string | null }[];
  alerts: StaffAlert[];
}
export interface PendingStaffOp { id: string; type: string; payload: Record<string, unknown>; status: string; server_message: string | null; created_at: string }

export const STAFF_OP_TYPES = ['buyer.funds.create', 'buyer.expense.create', 'buyer.report.create'] as const;
export type StaffOpType = (typeof STAFF_OP_TYPES)[number];
export const STAFF_CACHE = { summary: 'buyer_summary', employees: 'employees', settings: 'staff_settings' } as const;
export const STAFF_PERMISSIONS = ['staff.read', 'staff.create', 'staff.update', 'staff.assign', 'staff.funds', 'staff.expenses', 'budgets.override',
  'staff.commissions', 'staff.payroll', 'staff.performance'];

export const EMPLOYEE_COLUMNS = 'id, number, user_id, full_name, photo_path, phone, address, category, job_title, hired_on, contract_type, salary:salary::text, salary_currency, pay_period, depot_id, zone_id, manager_id, work_currency, assigned_on, status, status_reason, notes';

export async function staffOp(db: SQLiteDatabase, actor: Actor, type: StaffOpType, payload: Record<string, unknown>): Promise<string> {
  const id = (payload.id as string | undefined) ?? newId();
  await enqueue(db, { id, companyId: actor.companyId, userId: actor.userId, deviceId: actor.deviceId, type, dependsOn: [],
    payload: { ...payload, id, client_created_at: new Date().toISOString() } });
  return id;
}

export async function listPendingStaffOps(db: SQLiteDatabase, companyId: string, userId?: string): Promise<PendingStaffOp[]> {
  const rows = await db.getAllAsync<{ id: string; type: string; payload: string; status: string; server_message: string | null; created_at: string }>(
    `SELECT id, type, payload, status, server_message, created_at FROM outbox
     WHERE company_id = ? AND type IN (${STAFF_OP_TYPES.map(() => '?').join(',')}) AND status IN ('pending','sending','rejected','conflict')
     ${userId ? 'AND user_id = ?' : ''} ORDER BY created_at DESC LIMIT 200`, [companyId, ...STAFF_OP_TYPES, ...(userId ? [userId] : [])]);
  return rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) as Record<string, unknown> }));
}

/** Copie l'espace acheteur (toujours, pour soi-même) et la liste du personnel (si autorisé). */
export async function pullStaffData(db: SQLiteDatabase, companyId: string, permissions: string[]): Promise<void> {
  const put = (name: string, value: unknown) => cacheSet(db, cacheKey(companyId, name), value);
  const summary = await supabase.rpc('buyer_summary', { p_company: companyId });
  if (!summary.error) await put(STAFF_CACHE.summary, summary.data);
  if (permissions.includes('staff.read') || permissions.includes('staff.payroll')) {
    const emp = await supabase.from('employees').select(EMPLOYEE_COLUMNS).eq('company_id', companyId).order('full_name').limit(2000);
    if (!emp.error) await put(STAFF_CACHE.employees, emp.data ?? []);
  }
}
