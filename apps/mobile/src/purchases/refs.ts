import {
  COCOA_QUALITIES, PAYMENT_METHODS, PURCHASE_MODES, SUPPLIER_CATEGORIES, type CurrencyCode,
} from '@cacao/core';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { cacheKey } from '../db/cache';
import { useCached } from '../db/use-cached';
import { useSync } from '../sync/sync-context';
import type { OpStatus, PurchaseRow, SyncState } from './store';

/** Listes de référence disponibles hors connexion (copiées à chaque synchronisation). */
export interface ZoneRef {
  id: string; name: string; code: string | null; territory: string | null; status: string;
  default_depot_id: string | null; transport_cost_per_kg: string | null; transport_currency: CurrencyCode | null;
}
export interface DepotRef { id: string; name: string; zone_id: string | null; status: string }
export interface AccountRef { id: string; name: string; kind: string; currency: CurrencyCode; status: string }

export function useRefs(companyId: string) {
  const zones = useCached<ZoneRef[]>(cacheKey(companyId, 'zones'))?.value ?? [];
  const depots = useCached<DepotRef[]>(cacheKey(companyId, 'depots'))?.value ?? [];
  const accounts = useCached<AccountRef[]>(cacheKey(companyId, 'cash_accounts'))?.value ?? [];
  return {
    zones, depots, accounts,
    activeZones: zones.filter((z) => z.status === 'active'),
    activeDepots: depots.filter((d) => d.status === 'active'),
    zoneName: (id: string | null) => (id ? zones.find((z) => z.id === id)?.name ?? '—' : 'Sans zone'),
    depotName: (id: string | null) => (id ? depots.find((d) => d.id === id)?.name ?? '—' : '—'),
  };
}

/** Relance une requête locale à chaque changement (saisie, synchronisation). */
export function useLocal<T>(fn: (db: ReturnType<typeof useSQLiteContext>) => Promise<T>, initial: T, deps: unknown[]): T {
  const db = useSQLiteContext();
  const { version } = useSync();
  const [value, setValue] = useState<T>(initial);
  const key = JSON.stringify(deps);
  useEffect(() => {
    let alive = true;
    fn(db).then((v) => { if (alive) setValue(v); }, (e: unknown) => console.warn('[base locale]', e));
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, version, key]);
  return value;
}

export const label = {
  category: (v: string) => SUPPLIER_CATEGORIES.find((c) => c.value === v)?.label ?? v,
  method: (v: string) => PAYMENT_METHODS.find((c) => c.value === v)?.label ?? v,
  mode: (v: string) => PURCHASE_MODES.find((c) => c.value === v)?.label ?? v,
  quality: (v: string | null) => (v ? COCOA_QUALITIES.find((c) => c.value === v)?.label ?? v : '—'),
};

export const PURCHASE_STATUS: Record<PurchaseRow['status'], { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  validated: { label: 'Validé', tone: 'success' },
  pending_approval: { label: 'En attente d’approbation', tone: 'warning' },
  rejected: { label: 'Prix refusé', tone: 'danger' },
  cancelled: { label: 'Annulé', tone: 'neutral' },
};

/** État de synchronisation d'une ligne locale : jamais « validé » tant que le serveur n'a pas confirmé. */
export function syncTag(row: { sync_state: SyncState; op_status: OpStatus; server_message?: string | null }):
  { label: string; tone: 'warning' | 'danger' } | null {
  if (row.sync_state === 'synced' || row.op_status === 'synced') return null;
  if (row.op_status === 'rejected') return { label: `Refusé par le serveur${row.server_message ? ` : ${row.server_message}` : ''}`, tone: 'danger' };
  if (row.op_status === 'conflict') return { label: `En conflit${row.server_message ? ` : ${row.server_message}` : ''}`, tone: 'danger' };
  return { label: 'Pas encore envoyé', tone: 'warning' };
}

export const today = () => new Date().toISOString().slice(0, 10);
