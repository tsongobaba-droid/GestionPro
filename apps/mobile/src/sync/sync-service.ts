import { processQueue, type OutboxOp, type PushResult, type SyncLogEntry, type SyncTransport } from '@cacao/core';
import type { SQLiteDatabase } from 'expo-sqlite';
import { cacheKey, cacheSet } from '../db/cache';
import { SqliteOutboxStore } from '../db/outbox-store';
import { supabase } from '../lib/supabase';
import { pullPurchaseData } from '../purchases/store';
import { pullDryingData } from '../drying/store';
import { pullStockData } from '../stock/store';
import { pullSalesData } from '../sales/store';
import { pullFinanceData } from '../finance/store';
import { pullIntelligenceData } from '../intelligence/store';
import { pullNotifications } from '../notifications/store';
import { pullHome } from '../home/store';
import { pullStaffData } from '../staff/store';

/** Transport réel : fonction PostgreSQL `sync_push` (idempotente, validée côté serveur). */
export function supabaseTransport(deviceId: string): SyncTransport {
  return {
    async push(ops: readonly OutboxOp[]): Promise<PushResult[]> {
      const { data, error } = await supabase.rpc('sync_push', {
        p_ops: ops.map((o) => ({
          id: o.id,
          company_id: o.companyId,
          type: o.type,
          payload: o.payload,
          depends_on: o.dependsOn,
          created_at: o.createdAt,
        })),
        p_device_id: deviceId,
      });
      if (error) throw new Error(error.message);
      return (data ?? []) as PushResult[];
    },
  };
}

interface RemoteRate {
  id: string;
  company_id: string;
  from_currency: string;
  to_currency: string;
  rate: string | number;
  rate_date: string;
  cancelled_at: string | null;
  created_at: string;
}

/** Récupère les données serveur visibles par l'utilisateur (RLS) et met à jour la copie locale. */
export async function pullCompanyData(db: SQLiteDatabase, companyId: string): Promise<void> {
  const { data, error } = await supabase
    .from('exchange_rates')
    // rate::text : le montant exact est transmis en chaîne (aucun passage par un flottant JSON).
    .select('id, company_id, from_currency, to_currency, rate:rate::text, rate_date, cancelled_at, created_at')
    .eq('company_id', companyId)
    .order('rate_date', { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as RemoteRate[];
  await db.withTransactionAsync(async () => {
    for (const r of rows) {
      await db.runAsync(
        `INSERT INTO exchange_rates (id, company_id, from_currency, to_currency, rate, rate_date, cancelled_at, created_at, sync_state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'synced')
         ON CONFLICT(id) DO UPDATE SET rate = excluded.rate, rate_date = excluded.rate_date,
           cancelled_at = excluded.cancelled_at, sync_state = 'synced'`,
        [r.id, r.company_id, r.from_currency, r.to_currency, String(r.rate), r.rate_date, r.cancelled_at, r.created_at],
      );
    }
  });
}

/**
 * Copies locales pour le travail hors connexion (Prompt 3) : prix autorisés,
 * politique de prix, budgets, zones et demandes d'approbation visibles par l'utilisateur.
 * Montants transmis en texte (::text) : aucun passage par un nombre flottant.
 */
export async function pullTeamData(db: SQLiteDatabase, companyId: string): Promise<void> {
  const [rules, settings, budgets, zones, approvals, depots, accounts] = await Promise.all([
    supabase.from('price_rules')
      .select('id, currency, indicativePrice:indicative_price::text, maxPrice:max_price::text, zoneId:zone_id, userId:user_id, roleId:role_id, validFrom:valid_from, validTo:valid_to, createdAt:created_at, cancelledAt:cancelled_at')
      .eq('company_id', companyId).is('cancelled_at', null),
    supabase.from('company_settings').select('max_price_policy').eq('company_id', companyId).maybeSingle(),
    supabase.rpc('buyer_budget_summary', { p_company: companyId })
      .select('buyer_id, buyer_name, currency, allocated:allocated::text, used:used::text, remaining:remaining::text, alert'),
    supabase.from('zones').select('id, name, code, territory, status, default_depot_id, transport_cost_per_kg:transport_cost_per_kg::text, transport_currency').eq('company_id', companyId).order('name'),
    supabase.from('price_approvals')
      .select('id, requested_by, currency, requested_price:requested_price::text, max_price:max_price::text, justification, status, decision_reason, created_at, decided_at, context, zone_id')
      .eq('company_id', companyId).order('created_at', { ascending: false }).limit(100),
    supabase.from('depots').select('id, name, zone_id, status').eq('company_id', companyId).order('name'),
    supabase.from('cash_accounts').select('id, name, kind, currency, status').eq('company_id', companyId).order('name'),
  ]);
  for (const r of [rules, settings, budgets, zones, approvals, depots, accounts]) if (r.error) throw new Error(r.error.message);
  await cacheSet(db, cacheKey(companyId, 'price_rules'), rules.data ?? []);
  await cacheSet(db, cacheKey(companyId, 'price_policy'), settings.data?.max_price_policy ?? 'approval');
  await cacheSet(db, cacheKey(companyId, 'budgets'), budgets.data ?? []);
  await cacheSet(db, cacheKey(companyId, 'zones'), zones.data ?? []);
  await cacheSet(db, cacheKey(companyId, 'approvals'), approvals.data ?? []);
  await cacheSet(db, cacheKey(companyId, 'depots'), depots.data ?? []);
  await cacheSet(db, cacheKey(companyId, 'cash_accounts'), accounts.data ?? []);
}

/** Une synchronisation complète : envoi de la file puis récupération des données. */
export async function runSync(
  db: SQLiteDatabase,
  params: { deviceId: string; userId: string; companyId: string | null; permissions?: string[]; trigger: 'auto' | 'manual'; onPart?: () => void },
): Promise<SyncLogEntry> {
  const log = await processQueue(new SqliteOutboxStore(db, params.userId), supabaseTransport(params.deviceId), {
    trigger: params.trigger,
  });
  if (!log.error && params.companyId) {
    // L'accueil d'abord : il s'affiche sans attendre la copie complète (connexion lente).
    await pullHome(db, params.companyId);
    params.onPart?.();
    await pullCompanyData(db, params.companyId);
    await pullTeamData(db, params.companyId);
    await pullPurchaseData(db, params.companyId);
    await pullDryingData(db, params.companyId, params.permissions?.includes('drying.manage') ?? false);
    await pullStockData(db, params.companyId, params.permissions ?? []);
    await pullSalesData(db, params.companyId, params.permissions ?? []);
    await pullFinanceData(db, params.companyId, params.permissions ?? []);
    await pullStaffData(db, params.companyId, params.permissions ?? []);
    await pullIntelligenceData(db, params.companyId, params.permissions ?? []);
    await pullNotifications(db, params.companyId);
  }
  return log;
}
