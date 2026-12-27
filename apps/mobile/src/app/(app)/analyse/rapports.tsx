import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { FilterCard, reportCsvRows, reportHtml, useFilters, type AnalyticsReport } from '../../../analytics/components';
import { errorText, rpc } from '../../../lib/api';
import { shareCsv, sharePdf } from '../../../sales/documents';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Muted, OnlineOnly, Screen, Subtitle } from '../../../ui/components';
import { formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const REPORTS = [
  { value: 'general', label: 'Rapport général de l’entreprise' }, { value: 'purchases_daily', label: 'Achats — journalier' },
  { value: 'purchases_weekly', label: 'Achats — hebdomadaire' }, { value: 'purchases_monthly', label: 'Achats — mensuel' },
  { value: 'drying', label: 'Séchage' }, { value: 'yield', label: 'Rendement' }, { value: 'stock', label: 'Stocks' }, { value: 'sales', label: 'Ventes' },
  { value: 'finance', label: 'Finance' }, { value: 'profitability', label: 'Rentabilité' }, { value: 'debts', label: 'Dettes et créances' },
  { value: 'buyers', label: 'Acheteurs' }, { value: 'zones', label: 'Zones' },
] as const;
type Kind = (typeof REPORTS)[number]['value'];

/** Les 13 rapports de gestion (Prompt 10 §12), en PDF et en Excel, avec indicateurs, tableau, observations et synthèse. */
export default function AnalyticsReportsScreen() {
  const { companyId, active, can } = useActiveCompany();
  const { isOnline } = useSync();
  const filters = useFilters();
  const [kind, setKind] = useState<Kind>('general');
  const [rep, setRep] = useState<AnalyticsReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setError(null);
    setBusy(true);
    try {
      setRep(await rpc<AnalyticsReport>('analytics_report', { p_company: companyId, p_kind: kind, p_from: filters.f.from, p_to: filters.f.to, p_filters: filters.params }));
    } catch (e) {
      setRep(null);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const canExport = can('reports.export') || can('reports.dashboard') || can('reports.financial') || can('reports.operational');
  return (
    <Screen>
      <FilterCard filters={filters} />
      <Card>
        <Title2>Choisir le rapport</Title2>
        <Choice value={kind} onChange={(v) => { setKind(v); setRep(null); }} options={REPORTS} />
        <Button label="Préparer le rapport" onPress={() => void load()} loading={busy} />
      </Card>
      {error ? <Banner kind="error">{error}</Banner> : null}
      {rep ? (
        <Card>
          <Subtitle>{rep.title}</Subtitle>
          <Muted>{rep.company} · du {formatDate(rep.from)} au {formatDate(rep.to)}</Muted>
          {rep.indicators.slice(0, 8).map((i, n) => <Muted key={n}>{i[0]} : {i[1] ?? 'non disponible'}</Muted>)}
          <Muted>{rep.rows.length} ligne(s) dans le tableau.</Muted>
          {rep.observations.slice(0, 4).map((o, n) => <Muted key={`o${n}`}>• {o}</Muted>)}
          <Banner kind="info">{rep.summary}</Banner>
          {canExport ? (
            <>
              <Button label="Exporter en PDF" variant="secondary" onPress={() => void sharePdf(reportHtml(rep, active?.logo_path ?? null), rep.title)} />
              <Button label="Exporter en Excel (CSV)" variant="secondary" onPress={() => { const c = reportCsvRows(rep); void shareCsv(`${rep.title}.csv`, c.headers, c.rows); }} />
            </>
          ) : <Muted>L’export demande la permission « Exporter les rapports ».</Muted>}
        </Card>
      ) : null}
    </Screen>
  );
}

function Title2({ children }: { children: string }) {
  return <Subtitle>{children}</Subtitle>;
}
