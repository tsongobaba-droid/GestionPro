import { newId, type CurrencyCode } from '@cacao/core';
import type { SQLiteDatabase } from 'expo-sqlite';
import { cacheKey, cacheSet } from '../db/cache';
import { enqueue } from '../db/outbox-store';
import { supabase } from '../lib/supabase';
import type { Actor } from '../purchases/store';

/**
 * Finance sur le téléphone (Prompt 8). Les soldes viennent TOUJOURS du serveur (grand livre unique :
 * achats, avances, ventes et mouvements financiers). Les recettes, dépenses, paiements, transferts et
 * clôtures se saisissent hors connexion et partent par la file d'envoi (identifiant unique : pas de doublon).
 * Tant qu'une saisie attend, le solde affiché est marqué « provisoire ».
 */
export interface FinanceAccount {
  id: string; name: string; code: string | null; kind: 'caisse' | 'banque' | 'mobile_money'; currency: CurrencyCode; status: string;
  manager_id: string | null; location: string | null; opening_balance: string; opening_date: string; bank_name: string | null;
  holder_name: string | null; account_ref: string | null; operator: string | null; low_balance: string | null; notes: string | null;
  balance: string | null; last_closing: string | null; conflicts: number;
}
export interface FinanceEntry {
  id: string; number: string; kind: 'income' | 'expense'; category_id: string; entry_date: string; due_date: string | null; amount: string;
  currency: CurrencyCode; paid_amount: string; balance: string; depot_id: string | null; counterparty: string | null; origin_type: string | null;
  origin_id: string | null; responsible_id: string | null; notes: string | null; status: 'pending' | 'validated' | 'rejected' | 'cancelled';
  cancel_reason: string | null; created_at: string;
}
export interface FinanceCategoryRow { id: string; company_id: string | null; kind: 'income' | 'expense'; code: string; label: string; grp: string; pl_line: string; managed_by: string | null; status: string }
export interface Obligation {
  id: string; number: string; direction: 'payable' | 'receivable'; kind: string; counterparty: string; origin: string | null; initial_amount: string;
  currency: CurrencyCode; opened_at: string; due_date: string | null; settled_amount: string; balance: string; terms: string | null; status: string;
}
export interface Loan {
  id: string; number: string; source_kind: string; lender: string; principal: string; currency: CurrencyCode; received_at: string; account_id: string | null;
  interest_rate: string | null; duration_months: number | null; principal_repaid: string; interest_paid: string; fees_paid: string; balance: string; status: string;
  installments: { id: string; due_date: string; principal: string; interest: string }[];
}
export interface Transfer {
  id: string; number: string; from_account_id: string; to_account_id: string; amount: string; currency: CurrencyCode; to_amount: string;
  to_currency: CurrencyCode; exchange_rate: string | null; fee: string; transferred_at: string; reference: string | null; status: string;
}
export interface Closing {
  id: string; number: string; account_id: string; period_start: string; closing_date: string; opening_balance: string; total_in: string;
  total_out: string; theoretical: string; declared: string; gap: string; justification: string | null; status: 'submitted' | 'validated' | 'rejected';
  closed_by: string; validated_at: string | null; review_notes: string | null;
}
export interface FinanceSettings { approval_usd: string | null; approval_cdf: string | null; large_expense_usd: string | null; large_expense_cdf: string | null; due_soon_days: number; advance_age_days: number }
export interface PendingFinanceOp { id: string; type: string; payload: Record<string, unknown>; status: string; server_message: string | null; created_at: string }

export const FINANCE_OP_TYPES = ['finance.entry.create', 'finance.entry.pay', 'finance.transfer.create', 'finance.obligation.create',
  'finance.obligation.pay', 'finance.loan.repay', 'finance.closing.submit'] as const;
export type FinanceOpType = (typeof FINANCE_OP_TYPES)[number];

export const FINANCE_CACHE = {
  accounts: 'finance_accounts', entries: 'finance_entries', categories: 'finance_categories', obligations: 'finance_obligations',
  loans: 'loans', transfers: 'finance_transfers', closings: 'cash_closings', settings: 'finance_settings',
} as const;

export const FINANCE_PERMISSIONS = ['finance.read', 'finance.balances', 'finance.payments', 'finance.expenses', 'finance.receipts', 'finance.update',
  'finance.validate', 'finance.cash', 'finance.banks', 'finance.mobile_money', 'finance.debts', 'finance.receivables', 'finance.close'];

export async function listPendingFinanceOps(db: SQLiteDatabase, companyId: string): Promise<PendingFinanceOp[]> {
  const rows = await db.getAllAsync<{ id: string; type: string; payload: string; status: string; server_message: string | null; created_at: string }>(
    `SELECT id, type, payload, status, server_message, created_at FROM outbox
     WHERE company_id = ? AND type IN (${FINANCE_OP_TYPES.map(() => '?').join(',')}) AND status IN ('pending','sending','rejected','conflict')
     ORDER BY created_at DESC LIMIT 200`, [companyId, ...FINANCE_OP_TYPES]);
  return rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) as Record<string, unknown> }));
}

/** Nombre de saisies (toutes sortes) qui attendent encore l'envoi : tant qu'il y en a, les soldes sont provisoires. */
export async function countUnsentOps(db: SQLiteDatabase, companyId: string): Promise<number> {
  const r = await db.getFirstAsync<{ n: number }>(`SELECT count(*) AS n FROM outbox WHERE company_id = ? AND status IN ('pending','sending')`, [companyId]);
  return r?.n ?? 0;
}

/** Envoie une opération financière par la file. Les paiements attendent la recette/dépense/dette qu'ils règlent. */
export async function financeOp(db: SQLiteDatabase, actor: Actor, type: FinanceOpType, payload: Record<string, unknown>): Promise<string> {
  const id = (payload.id as string | undefined) ?? newId();
  const parents = [payload.entry_id, payload.obligation_id, payload.loan_id].filter((x): x is string => typeof x === 'string');
  let deps: string[] = [];
  if (parents.length) {
    const marks = parents.map(() => '?').join(',');
    deps = (await db.getAllAsync<{ id: string }>(`SELECT id FROM outbox WHERE status IN ('pending','sending') AND id IN (${marks})`, parents)).map((r) => r.id);
  }
  await enqueue(db, { id, companyId: actor.companyId, userId: actor.userId, deviceId: actor.deviceId, type, dependsOn: deps,
    payload: { ...payload, id, client_created_at: new Date().toISOString() } });
  return id;
}

// ---------------------------------------------------------------------
// Téléchargement (synchronisation)
// ---------------------------------------------------------------------
const ENTRY = 'id, number, kind, category_id, entry_date, due_date, amount:amount::text, currency, paid_amount:paid_amount::text, balance:balance::text, depot_id, counterparty, origin_type, origin_id, responsible_id, notes, status, cancel_reason, created_at';
const OBL = 'id, number, direction, kind, counterparty, origin, initial_amount:initial_amount::text, currency, opened_at, due_date, settled_amount:settled_amount::text, balance:balance::text, terms, status';
const LOAN = 'id, number, source_kind, lender, principal:principal::text, currency, received_at, account_id, interest_rate:interest_rate::text, duration_months, principal_repaid:principal_repaid::text, interest_paid:interest_paid::text, fees_paid:fees_paid::text, balance:balance::text, status, installments:finance_installments(id, due_date, principal:principal::text, interest:interest::text)';
const TRF = 'id, number, from_account_id, to_account_id, amount:amount::text, currency, to_amount:to_amount::text, to_currency, exchange_rate:exchange_rate::text, fee:fee::text, transferred_at, reference, status';
const CLO = 'id, number, account_id, period_start, closing_date, opening_balance:opening_balance::text, total_in:total_in::text, total_out:total_out::text, theoretical:theoretical::text, declared:declared::text, gap:gap::text, justification, status, closed_by, validated_at, review_notes';

export async function pullFinanceData(db: SQLiteDatabase, companyId: string, permissions: string[]): Promise<void> {
  if (!FINANCE_PERMISSIONS.some((p) => permissions.includes(p))) return;
  const since = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
  const [accounts, entries, categories, obligations, loans, transfers, closings, settings] = await Promise.all([
    supabase.rpc('finance_accounts', { p_company: companyId }),
    supabase.from('finance_entries').select(ENTRY).eq('company_id', companyId).or(`entry_date.gte.${since},balance.gt.0,status.eq.pending`)
      .order('entry_date', { ascending: false }).limit(1500),
    supabase.from('finance_categories').select('id, company_id, kind, code, label, grp, pl_line, managed_by, status')
      .or(`company_id.is.null,company_id.eq.${companyId}`).eq('status', 'active').order('label'),
    supabase.from('finance_obligations').select(OBL).eq('company_id', companyId).neq('status', 'cancelled').order('opened_at', { ascending: false }).limit(800),
    supabase.from('loans').select(LOAN).eq('company_id', companyId).neq('status', 'cancelled').order('received_at', { ascending: false }).limit(200),
    supabase.from('finance_transfers').select(TRF).eq('company_id', companyId).gte('transferred_at', since).order('transferred_at', { ascending: false }).limit(500),
    supabase.from('cash_closings').select(CLO).eq('company_id', companyId).order('closing_date', { ascending: false }).limit(300),
    supabase.from('finance_settings').select('approval_usd:approval_usd::text, approval_cdf:approval_cdf::text, large_expense_usd:large_expense_usd::text, large_expense_cdf:large_expense_cdf::text, due_soon_days, advance_age_days')
      .eq('company_id', companyId).maybeSingle(),
  ]);
  if (accounts.error) throw new Error(accounts.error.message);
  const put = (name: string, value: unknown) => cacheSet(db, cacheKey(companyId, name), value);
  await put(FINANCE_CACHE.accounts, accounts.data ?? []);
  // Les tables détaillées ne sont lisibles qu'avec les droits finance : un caissier voit au moins sa caisse.
  await put(FINANCE_CACHE.entries, entries.error ? [] : entries.data ?? []);
  await put(FINANCE_CACHE.categories, categories.error ? [] : categories.data ?? []);
  await put(FINANCE_CACHE.obligations, obligations.error ? [] : obligations.data ?? []);
  await put(FINANCE_CACHE.loans, loans.error ? [] : loans.data ?? []);
  await put(FINANCE_CACHE.transfers, transfers.error ? [] : transfers.data ?? []);
  await put(FINANCE_CACHE.closings, closings.error ? [] : closings.data ?? []);
  await put(FINANCE_CACHE.settings, settings.error ? null : settings.data ?? null);
}
