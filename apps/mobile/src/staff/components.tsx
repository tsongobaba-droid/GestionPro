import {
  BUYER_EXPENSE_CATEGORIES, COMMISSION_KINDS, CONTRACT_TYPES, EMPLOYEE_CATEGORIES, EMPLOYEE_STATUSES, OBJECTIVE_METRICS, OBJECTIVE_PERIODS,
} from '@cacao/core';
import { View } from 'react-native';
import { useActiveCompany } from '../auth/session-context';
import { cacheKey } from '../db/cache';
import { useCached } from '../db/use-cached';
import { useLocal } from '../purchases/refs';
import { ListItem, Muted, Stat, StatRow, Subtitle, Tag } from '../ui/components';
import { formatAmount, formatDateTime } from '../ui/format';
import { listPendingStaffOps, STAFF_CACHE, type BuyerCash, type BuyerSummary, type Employee, type PendingStaffOp } from './store';

const find = (list: readonly { value: string; label: string }[], v: string | null | undefined) => (v ? list.find((x) => x.value === v)?.label ?? v : '—');
export const staffLabel = {
  category: (v: string | null) => find(EMPLOYEE_CATEGORIES, v),
  contract: (v: string | null) => find(CONTRACT_TYPES, v),
  status: (v: string | null) => find(EMPLOYEE_STATUSES, v),
  expense: (v: string | null) => find(BUYER_EXPENSE_CATEGORIES, v),
  commission: (v: string | null) => find(COMMISSION_KINDS, v),
  metric: (v: string | null) => find(OBJECTIVE_METRICS, v),
  period: (v: string | null) => find(OBJECTIVE_PERIODS, v),
};
export const STATUS_TONE = { active: 'success', suspended: 'warning', inactive: 'neutral' } as const;
export const OP_LABEL: Record<string, string> = {
  'buyer.funds.create': 'Fonds remis / rendus', 'buyer.expense.create': 'Dépense déclarée', 'buyer.report.create': 'Rapport d’activité',
};
export const CURRENCIES = [{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }] as const;

export function useStaffActor() {
  const { companyId, userId, deviceId } = useActiveCompany();
  return deviceId ? { companyId, userId, deviceId } : null;
}

/** Espace acheteur gardé sur le téléphone + saisies pas encore confirmées par le serveur. */
export function useBuyerSpace() {
  const { companyId, userId } = useActiveCompany();
  const cached = useCached<BuyerSummary>(cacheKey(companyId, STAFF_CACHE.summary));
  const pending = useLocal((db) => listPendingStaffOps(db, companyId, userId), [] as PendingStaffOp[], [companyId, userId]);
  return { summary: cached?.value ?? null, at: cached?.at ?? null, pending };
}

export function useEmployees() {
  const { companyId } = useActiveCompany();
  const list = useCached<Employee[]>(cacheKey(companyId, STAFF_CACHE.employees))?.value ?? [];
  return {
    list,
    byUser: (userId: string | null | undefined) => list.find((e) => e.user_id === userId),
    name: (userId: string | null | undefined) => list.find((e) => e.user_id === userId)?.full_name ?? '—',
    buyers: list.filter((e) => e.category === 'acheteur' && e.status === 'active' && e.user_id),
  };
}

/** Argent confié à l'acheteur, par devise : reçu, justifié, rendu, à justifier, budget. */
export function CashBlock({ cash }: { cash: BuyerCash[] }) {
  if (!cash.length) return <Muted>Aucun budget ni fonds pour l’instant.</Muted>;
  return (
    <View>
      {cash.map((c) => (
        <View key={c.currency}>
          <Subtitle>{c.currency === 'CDF' ? 'Francs congolais (FC)' : 'Dollars (USD)'}</Subtitle>
          <StatRow>
            <Stat label="Budget attribué" value={formatAmount(c.allocated, c.currency)} />
            <Stat label="Budget restant" value={formatAmount(c.budget_available, c.currency)} tone={Number(c.overrun) > 0 ? 'danger' : 'success'} />
          </StatRow>
          <StatRow>
            <Stat label="Fonds reçus" value={formatAmount(c.received, c.currency)} />
            <Stat label="Justifié" value={formatAmount(c.justified, c.currency)} tone="success" />
          </StatRow>
          <StatRow>
            <Stat label="Rendu" value={formatAmount(c.returned, c.currency)} />
            <Stat label="Reste à justifier" value={formatAmount(c.to_justify, c.currency)} tone={Number(c.to_justify) > 0 ? 'warning' : 'neutral'} />
          </StatRow>
          <Muted>Justifié = achats payés {formatAmount(c.purchases_paid, c.currency)} + avances {formatAmount(c.advances, c.currency)} + dépenses validées {formatAmount(c.expenses_validated, c.currency)}.{Number(c.expenses_pending) > 0 ? ` Dépenses en attente de validation : ${formatAmount(c.expenses_pending, c.currency)}.` : ''}</Muted>
          {Number(c.overrun) > 0 ? <Tag label={`Budget dépassé de ${formatAmount(c.overrun, c.currency)}`} tone="danger" /> : null}
          {Number(c.to_justify) < 0 ? <Muted>Montant négatif : l’acheteur a dépensé plus que reçu (l’entreprise lui doit la différence).</Muted> : null}
        </View>
      ))}
    </View>
  );
}

export function PendingStaffList({ ops }: { ops: PendingStaffOp[] }) {
  if (!ops.length) return null;
  return (
    <View>
      {ops.map((op) => (
        <ListItem key={op.id} title={OP_LABEL[op.type] ?? op.type}
                  subtitle={`${formatDateTime(op.created_at)}${op.payload.amount ? ` · ${String(op.payload.amount)} ${String(op.payload.currency ?? '')}` : ''}${op.server_message ? ` · ${op.server_message}` : ''}`}
                  right={<Tag label={op.status === 'rejected' ? 'Refusée' : op.status === 'conflict' ? 'Conflit' : 'Sur le téléphone'}
                              tone={op.status === 'rejected' || op.status === 'conflict' ? 'danger' : 'warning'} />} />
      ))}
    </View>
  );
}

export const monthStart = () => new Date().toISOString().slice(0, 8) + '01';
export const todayIso = () => new Date().toISOString().slice(0, 10);
