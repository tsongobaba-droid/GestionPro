import {
  COST_TARGETS, dec, DEPOT_TYPES, GAP_DECISIONS, MOVEMENT_KINDS, STOCK_STATES, toFixedString, TRANSFER_STATUSES, TRANSPORT_KINDS,
  TRANSPORT_STATUSES, type TransferStatus,
} from '@cacao/core';
import { View } from 'react-native';
import { cacheKey } from '../db/cache';
import { useCached } from '../db/use-cached';
import { useLocal } from '../purchases/refs';
import { Muted, Stat, StatRow, Tag } from '../ui/components';
import { formatDateTime, formatKg } from '../ui/format';
import {
  listPendingStockOps, STOCK_CACHE, type AwaitingPurchase, type CostAllocationRow, type DepotLevel, type InventoryRow,
  type MovementRow, type PendingOp, type ReservationRow, type StockOverview, type TransferRow, type TransportRow,
} from './store';

const find = (list: readonly { value: string; label: string }[], v: string | null | undefined) => (v ? list.find((x) => x.value === v)?.label ?? v : '—');
export const stockLabel = {
  state: (v: string | null | undefined) => find(STOCK_STATES, v),
  kind: (v: string | null | undefined) => find(MOVEMENT_KINDS, v),
  transfer: (v: string | null | undefined) => find(TRANSFER_STATUSES, v),
  transport: (v: string | null | undefined) => find(TRANSPORT_STATUSES, v),
  transportKind: (v: string | null | undefined) => find(TRANSPORT_KINDS, v),
  depotType: (v: string | null | undefined) => find(DEPOT_TYPES, v),
  decision: (v: string | null | undefined) => find(GAP_DECISIONS, v),
  target: (v: string | null | undefined) => find(COST_TARGETS, v),
};

export const OP_LABELS: Record<string, string> = {
  'stock.purchase_entry': 'Entrée d’un achat', 'stock.exit': 'Sortie de stock', 'stock.return': 'Retour de cacao',
  'stock.adjust': 'Ajustement', 'reservation.create': 'Réservation', 'transfer.create': 'Demande de transfert',
  'transfer.status': 'Étape de transfert', 'transfer.depart': 'Départ de transfert', 'transfer.receive': 'Réception',
  'transfer.close': 'Clôture de transfert', 'transport.create': 'Transport', 'transport.update': 'Mise à jour du transport',
  'transport.allocate': 'Affectation de coût', 'inventory.create': 'Inventaire',
};

export const TRANSFER_TONE: Record<TransferStatus, 'neutral' | 'info' | 'warning' | 'success' | 'danger'> = {
  draft: 'neutral', pending: 'warning', validated: 'info', preparing: 'info', in_transit: 'warning',
  partially_received: 'warning', received: 'success', closed: 'success', cancelled: 'danger',
};

/** Toutes les données de stock en cache + les saisies en attente d'envoi. */
export function useStockData(companyId: string) {
  const overview = useCached<StockOverview | null>(cacheKey(companyId, STOCK_CACHE.overview));
  const movements = useCached<MovementRow[]>(cacheKey(companyId, STOCK_CACHE.movements))?.value ?? [];
  const transfers = useCached<TransferRow[]>(cacheKey(companyId, STOCK_CACHE.transfers))?.value ?? [];
  const transports = useCached<TransportRow[]>(cacheKey(companyId, STOCK_CACHE.transports))?.value ?? [];
  const allocations = useCached<CostAllocationRow[]>(cacheKey(companyId, STOCK_CACHE.allocations))?.value ?? [];
  const inventories = useCached<InventoryRow[]>(cacheKey(companyId, STOCK_CACHE.inventories))?.value ?? [];
  const reservations = useCached<ReservationRow[]>(cacheKey(companyId, STOCK_CACHE.reservations))?.value ?? [];
  const awaiting = useCached<AwaitingPurchase[]>(cacheKey(companyId, STOCK_CACHE.awaiting))?.value ?? [];
  const pending = useLocal((db) => listPendingStockOps(db, companyId), [] as PendingOp[], [companyId]);
  const depots = overview?.value?.depots ?? [];
  return {
    at: overview?.at ?? null, overview: overview?.value ?? null, depots, movements, transfers, transports, allocations,
    inventories, reservations, awaiting, pending,
    level: (id: string | null | undefined) => depots.find((d) => d.depot_id === id),
  };
}

export function physical(d: DepotLevel): string {
  return toFixedString(dec(d.wet).plus(dec(d.drying)).plus(dec(d.dry)).plus(dec(d.transit)), 3);
}

/** Niveaux d'un dépôt (ou du total) : humide, séchage, sec, transit, réservé, disponible. */
export function Levels({ d }: { d: Pick<DepotLevel, 'wet' | 'drying' | 'dry' | 'transit' | 'reserved_wet' | 'reserved_dry'> }) {
  const reserved = dec(d.reserved_dry).plus(dec(d.reserved_wet));
  const available = dec(d.dry).minus(dec(d.reserved_dry));
  return (
    <View>
      <StatRow>
        <Stat label="Cacao humide" value={formatKg(d.wet)} tone="info" />
        <Stat label="En séchage" value={formatKg(d.drying)} />
        <Stat label="Cacao sec" value={formatKg(d.dry)} tone="success" />
      </StatRow>
      <StatRow>
        <Stat label="En transit" value={formatKg(d.transit)} tone={dec(d.transit).gt(0) ? 'warning' : 'neutral'} />
        <Stat label="Réservé" value={formatKg(reserved.toFixed(3))} />
        <Stat label="Sec disponible à la vente" value={formatKg(available.toFixed(3))} tone={available.lt(0) ? 'danger' : 'success'} />
      </StatRow>
    </View>
  );
}

export function sumLevels(depots: DepotLevel[]) {
  const s = (k: keyof DepotLevel) => toFixedString(depots.reduce((acc, d) => acc.plus(dec(String(d[k] ?? '0'))), dec(0)), 3);
  return { wet: s('wet'), drying: s('drying'), dry: s('dry'), transit: s('transit'), reserved_wet: s('reserved_wet'), reserved_dry: s('reserved_dry') };
}

export function CacheAge({ at }: { at: string | null }) {
  return <Muted>{at ? `Données du serveur : ${formatDateTime(at)}. Synchronisez pour actualiser.` : 'Synchronisez une première fois pour voir le stock.'}</Muted>;
}

/** Tag d'une saisie en attente ou refusée. */
export function PendingTag({ op }: { op: PendingOp }) {
  if (op.status === 'rejected' || op.status === 'conflict') return <Tag label="Refusé" tone="danger" />;
  return <Tag label="En attente d’envoi" tone="warning" />;
}

export function PendingList({ ops, filter }: { ops: PendingOp[]; filter?: (op: PendingOp) => boolean }) {
  const shown = ops.filter(filter ?? (() => true));
  if (shown.length === 0) return null;
  return (
    <View style={{ gap: 4 }}>
      {shown.map((op) => (
        <View key={op.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Muted>{OP_LABELS[op.type] ?? op.type}{op.payload.quantity_kg ? ` · ${formatKg(String(op.payload.quantity_kg))}` : ''}{op.payload.received_kg ? ` · ${formatKg(String(op.payload.received_kg))}` : ''} · {formatDateTime(op.created_at)}</Muted>
            {op.server_message && op.status !== 'pending' ? <Muted>Motif du refus : {op.server_message}</Muted> : null}
          </View>
          <PendingTag op={op} />
        </View>
      ))}
    </View>
  );
}
