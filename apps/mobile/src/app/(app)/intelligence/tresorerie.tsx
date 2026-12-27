import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { useAnalyticsRpc } from '../../../analytics/components';
import { amount, Availability, Chips, Explain, RiskTag, Row } from '../../../intelligence/components';
import type { CapacityData } from '../../../intelligence/store';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, Loading, OnlineOnly, Screen, Stat, StatRow, Subtitle } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const SAFETY = [{ value: '0', label: 'Aucune réserve' }, { value: '10', label: 'Réserve 10 %' }, { value: '20', label: 'Réserve 20 %' }] as const;

/** Trésorerie et capacité d'achat (Prompt 11 §11) : les créances ne sont jamais comptées comme de l'argent disponible. */
export default function CapacityScreen() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const [safety, setSafety] = useState<(typeof SAFETY)[number]['value']>('10');
  const d = useAnalyticsRpc<{ by_currency: CapacityData[] }>('intelligence_capacity', { p_company: companyId, p_safety: Number(safety) });
  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  return (
    <Screen>
      <Card>
        <Availability offline={false} />
        <Chips options={SAFETY} value={safety} onChange={setSafety} />
      </Card>
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      {d.loading && !d.data ? <Loading /> : null}
      {d.data?.by_currency.map((c) => (
        <Card key={c.currency}>
          <Subtitle>{c.currency === 'CDF' ? 'Francs congolais (FC)' : 'Dollars (USD)'}</Subtitle>
          <StatRow>
            <Stat label="Disponible" value={amount(c.available, c.currency)} />
            <Stat label="Maximum pour un achat" value={amount(c.max_for_purchase, c.currency)} tone="success" />
          </StatRow>
          <RiskTag level={c.risk} />
          <Row label="Caisse" value={amount(c.cash, c.currency)} />
          <Row label="Banque" value={amount(c.bank, c.currency)} />
          <Row label="Mobile Money" value={amount(c.mobile_money, c.currency)} />
          <Row label="Dettes exigibles (≤ 30 jours)" value={amount(c.debts_due, c.currency)} />
          <Row label="Budgets des acheteurs non utilisés" value={amount(c.budgets_remaining, c.currency)} />
          <Row label="Dépenses prévues (en attente)" value={amount(c.planned_expenses, c.currency)} />
          <Row label="Autres engagements" value={amount(c.commitments, c.currency)} />
          <Row label="Total engagé" value={amount(c.committed, c.currency)} strong />
          <Row label="Mobilisable (disponible − engagé)" value={amount(c.mobilizable, c.currency)} strong />
          <Row label="Créances clients (non comptées)" value={amount(c.receivables_not_counted, c.currency)} />
          <Row label="Avances fournisseurs en cours" value={amount(c.advances_open, c.currency)} />
          <Explain>{c.note}</Explain>
        </Card>
      ))}
    </Screen>
  );
}
