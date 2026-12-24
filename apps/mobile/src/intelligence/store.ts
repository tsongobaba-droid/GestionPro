import { newId, type YieldCorrection } from '@cacao/core';
import type { SQLiteDatabase } from 'expo-sqlite';
import { cacheKey, cacheSet } from '../db/cache';
import { enqueue } from '../db/outbox-store';
import { supabase } from '../lib/supabase';
import type { Actor } from '../purchases/store';

/**
 * CACAO PROFIT INTELLIGENCE (Prompt 11) : enregistrement HORS CONNEXION des simulations (file d'envoi,
 * identifiant unique : jamais de doublon) et copie locale du contexte historique (rendement corrigé,
 * prix de vente moyen, prix par zone) pour que les calculateurs fonctionnent sans Internet.
 */
export const INTEL_OP_TYPES = ['simulation.save', 'simulation.decision'] as const;
export type IntelOpType = (typeof INTEL_OP_TYPES)[number];
export const INTEL_CACHE = { context: 'intelligence_context' } as const;
export const INTEL_PERMISSIONS = ['intelligence.simulate', 'intelligence.analyses', 'intelligence.recommendations'];

export type SimulationKind = 'purchase' | 'max_price' | 'scenarios' | 'sale_price' | 'break_even' | 'opportunities' | 'yield';
export type SimulationDecision = 'pending' | 'bought' | 'negotiated' | 'refused' | 'waiting';
export const DECISIONS: { value: SimulationDecision; label: string }[] = [
  { value: 'pending', label: 'En attente' }, { value: 'bought', label: 'Acheté' }, { value: 'negotiated', label: 'Négocié' },
  { value: 'refused', label: 'Refusé' }, { value: 'waiting', label: 'Reporté' },
];
export const KIND_LABELS: Record<SimulationKind, string> = {
  purchase: 'Rentabilité d’achat', max_price: 'Prix maximum', scenarios: 'Scénarios', sale_price: 'Prix de vente',
  break_even: 'Seuil de rentabilité', opportunities: 'Opportunités', yield: 'Rendement',
};

export interface CapacityData {
  currency: string; cash: string; bank: string; mobile_money: string; available: string; debts_due: string; budgets_remaining: string;
  planned_expenses: string; commitments: string; committed: string; mobilizable: string; max_for_purchase: string; safety_pct: string;
  receivables_not_counted: string; advances_open: string; risk: 'low' | 'moderate' | 'high' | 'very_high'; note: string;
}
export interface IntelContext {
  currency: string;
  correction: Omit<YieldCorrection, 'dispersionPct'> & { dispersion_pct?: string; scope: string };
  zone: { id: string; name: string; avg_price_90d: string | null; avg_humidity_90d: string | null; transport_per_kg: string | null } | null;
  avg_sale_price_90d: string | null;
  supplier: Record<string, unknown> | null;
  capacity: CapacityData | null;
  generated_at: string; note: string;
}
export interface Simulation {
  id: string; number: string; created_by: string; kind: SimulationKind; title: string | null; zone_id: string | null; supplier_id: string | null;
  quantity_kg: string | null; moisture_pct: string | null; target_moisture: string | null; unit_price: string | null; currency: string | null;
  costs_total: string | null; sale_price: string | null; yield_pct: string | null; yield_source: string | null; predicted_dry_kg: string | null;
  predicted_cost_per_kg: string | null; predicted_profit: string | null; risk_level: string | null; decision: SimulationDecision;
  purchase_id: string | null; shared: boolean; notes: string | null; created_at: string; results: Record<string, unknown>;
}
export const SIMULATION_COLUMNS = 'id, number, created_by, kind, title, zone_id, supplier_id, quantity_kg:quantity_kg::text, moisture_pct:moisture_pct::text, target_moisture:target_moisture::text, unit_price:unit_price::text, currency, costs_total:costs_total::text, sale_price:sale_price::text, yield_pct:yield_pct::text, yield_source, predicted_dry_kg:predicted_dry_kg::text, predicted_cost_per_kg:predicted_cost_per_kg::text, predicted_profit:predicted_profit::text, risk_level, decision, purchase_id, shared, notes, created_at, results';

export async function intelOp(db: SQLiteDatabase, actor: Actor, type: IntelOpType, payload: Record<string, unknown>): Promise<string> {
  const id = (payload.id as string | undefined) ?? newId();
  await enqueue(db, { id, companyId: actor.companyId, userId: actor.userId, deviceId: actor.deviceId, type, dependsOn: [],
    payload: { ...payload, id, client_created_at: new Date().toISOString() } });
  return id;
}

export interface PendingIntelOp { id: string; type: string; payload: Record<string, unknown>; status: string; server_message: string | null; created_at: string }
/** Simulations enregistrées sur ce téléphone et pas encore envoyées (ou refusées par le serveur). */
export async function listPendingIntelOps(db: SQLiteDatabase, companyId: string, userId: string): Promise<PendingIntelOp[]> {
  const rows = await db.getAllAsync<{ id: string; type: string; payload: string; status: string; server_message: string | null; created_at: string }>(
    `SELECT id, type, payload, status, server_message, created_at FROM outbox
     WHERE company_id = ? AND user_id = ? AND type IN (${INTEL_OP_TYPES.map(() => '?').join(',')}) AND status IN ('pending','sending','rejected','conflict')
     ORDER BY created_at DESC LIMIT 200`, [companyId, userId, ...INTEL_OP_TYPES]);
  return rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) as Record<string, unknown> }));
}

/** Copie le contexte historique de l'entreprise (USD et FC) pour les calculs hors connexion. */
export async function pullIntelligenceData(db: SQLiteDatabase, companyId: string, permissions: string[]): Promise<void> {
  if (!INTEL_PERMISSIONS.some((p) => permissions.includes(p))) return;
  const out: Record<string, IntelContext> = {};
  for (const currency of ['USD', 'CDF']) {
    const r = await supabase.rpc('intelligence_context', { p_company: companyId, p_filters: { currency } });
    if (!r.error) out[currency] = r.data as IntelContext;
  }
  if (Object.keys(out).length) await cacheSet(db, cacheKey(companyId, INTEL_CACHE.context), out);
}
