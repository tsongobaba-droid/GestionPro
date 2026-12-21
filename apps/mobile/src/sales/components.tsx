import {
  COCOA_QUALITIES, CUSTOMER_KINDS, DELIVERY_STATUSES, ORDER_STATUSES, PAYMENT_METHODS, RECEIVABLE_STATUSES, RETURN_DECISIONS,
  RETURN_REASONS, SALE_PRICE_KINDS, SALE_STATUSES, remainingToDeliver, type CurrencyCode,
} from '@cacao/core';
import { View } from 'react-native';
import { cacheKey } from '../db/cache';
import { useCached } from '../db/use-cached';
import { useLocal } from '../purchases/refs';
import { Muted, Tag } from '../ui/components';
import { formatAmount, formatDateTime, formatKg } from '../ui/format';
import {
  listPendingSalesOps, SALES_CACHE, type Customer, type Order, type PendingSalesOp, type Receivable, type Sale, type SalePrice,
} from './store';

const find = (list: readonly { value: string; label: string }[], v: string | null | undefined) => (v ? list.find((x) => x.value === v)?.label ?? v : '—');
export const salesLabel = {
  customerKind: (v: string | null | undefined) => find(CUSTOMER_KINDS, v),
  priceKind: (v: string | null | undefined) => find(SALE_PRICE_KINDS, v),
  sale: (v: string | null | undefined) => find(SALE_STATUSES, v),
  order: (v: string | null | undefined) => find(ORDER_STATUSES, v),
  delivery: (v: string | null | undefined) => find(DELIVERY_STATUSES, v),
  receivable: (v: string | null | undefined) => find(RECEIVABLE_STATUSES, v),
  reason: (v: string | null | undefined) => find(RETURN_REASONS, v),
  decision: (v: string | null | undefined) => find(RETURN_DECISIONS, v),
  method: (v: string | null | undefined) => find(PAYMENT_METHODS, v),
  quality: (v: string | null | undefined) => (v ? find(COCOA_QUALITIES, v) : 'Non précisée'),
  state: (v: string | null | undefined) => (v === 'wet' ? 'Cacao humide' : 'Cacao sec'),
  payment: (v: string) => (v === 'paid' ? 'Payée' : v === 'partial' ? 'Partiellement payée' : 'Non payée'),
};

export const SALES_OP_LABELS: Record<string, string> = {
  'customer.create': 'Nouveau client', 'order.create': 'Nouvelle commande', 'order.status': 'Étape de commande',
  'sale.create': 'Vente', 'sale.validate': 'Validation de vente', 'sale.payment': 'Paiement (reçu provisoire)',
  'delivery.create': 'Livraison', 'delivery.update': 'Mise à jour de livraison', 'return.create': 'Retour',
};

export interface SellableLot { id: string; number: string | null; depot_id: string | null; final_kg: string; status: string; quality: string | null }

/** Données commerciales en cache + saisies en attente d'envoi. Les clients créés hors connexion sont utilisables tout de suite. */
export function useSalesData(companyId: string) {
  const customersCached = useCached<Customer[]>(cacheKey(companyId, SALES_CACHE.customers));
  const prices = useCached<SalePrice[]>(cacheKey(companyId, SALES_CACHE.prices))?.value ?? [];
  const orders = useCached<Order[]>(cacheKey(companyId, SALES_CACHE.orders))?.value ?? [];
  const sales = useCached<Sale[]>(cacheKey(companyId, SALES_CACHE.sales))?.value ?? [];
  const receivables = useCached<Receivable[]>(cacheKey(companyId, SALES_CACHE.receivables))?.value ?? [];
  const lots = useCached<SellableLot[]>(cacheKey(companyId, SALES_CACHE.lots))?.value ?? [];
  const pending = useLocal((db) => listPendingSalesOps(db, companyId), [] as PendingSalesOp[], [companyId]);
  const known = new Set((customersCached?.value ?? []).map((c) => c.id));
  const offlineCustomers: Customer[] = pending.filter((op) => op.type === 'customer.create' && !known.has(String(op.payload.id)) && op.status !== 'rejected')
    .map((op) => ({
      id: String(op.payload.id), code: 'à envoyer', name: String(op.payload.name), kind: (op.payload.kind as Customer['kind']) ?? 'commercant',
      phone: (op.payload.phone as string) ?? null, address: null, country: null, city: (op.payload.city as string) ?? null, email: null,
      contact_person: null, currency: (op.payload.currency as CurrencyCode) ?? 'USD', payment_terms: null,
      payment_days: Number(op.payload.payment_days ?? 0), credit_limit: (op.payload.credit_limit as string) ?? null, status: 'active',
      status_reason: null, notes: null, created_at: op.created_at,
    }));
  const customers = [...offlineCustomers, ...(customersCached?.value ?? [])];
  return {
    at: customersCached?.at ?? null, customers, prices, orders, sales, receivables, lots, pending,
    customer: (id: string | null | undefined) => customers.find((c) => c.id === id),
    customerName: (id: string | null | undefined) => customers.find((c) => c.id === id)?.name ?? '—',
  };
}

export function saleRemaining(s: Sale): string {
  return remainingToDeliver(s.quantity_kg, s.deliveries.map((d) => ({ status: d.status, shippedKg: d.shipped_kg, receivedKg: d.received_kg })));
}

export function SaleStatusTag({ s }: { s: Pick<Sale, 'status' | 'blocked_reason' | 'payment_status'> }) {
  if (s.status === 'cancelled') return <Tag label="Annulée" tone="danger" />;
  if (s.status === 'draft') return <Tag label={s.blocked_reason ? 'Bloquée' : 'Brouillon'} tone="warning" />;
  return <Tag label={salesLabel.payment(s.payment_status)} tone={s.payment_status === 'paid' ? 'success' : s.payment_status === 'partial' ? 'info' : 'warning'} />;
}

export function amountLine(amount: string, currency: string) {
  return formatAmount(amount, currency);
}

export function PendingSalesList({ ops, filter }: { ops: PendingSalesOp[]; filter?: (op: PendingSalesOp) => boolean }) {
  const shown = ops.filter(filter ?? (() => true));
  if (shown.length === 0) return null;
  return (
    <View style={{ gap: 4 }}>
      {shown.map((op) => (
        <View key={op.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Muted>
              {SALES_OP_LABELS[op.type] ?? op.type}
              {op.payload.name ? ` · ${String(op.payload.name)}` : ''}
              {op.payload.quantity_kg ? ` · ${formatKg(String(op.payload.quantity_kg))}` : ''}
              {op.payload.amount ? ` · ${formatAmount(String(op.payload.amount), String(op.payload.currency ?? ''))}` : ''}
              {` · ${formatDateTime(op.created_at)}`}
            </Muted>
            {op.server_message && op.status !== 'pending' ? <Muted>Motif du refus : {op.server_message}</Muted> : null}
          </View>
          <Tag label={op.status === 'rejected' || op.status === 'conflict' ? 'Refusé' : 'En attente d’envoi'} tone={op.status === 'rejected' || op.status === 'conflict' ? 'danger' : 'warning'} />
        </View>
      ))}
    </View>
  );
}
