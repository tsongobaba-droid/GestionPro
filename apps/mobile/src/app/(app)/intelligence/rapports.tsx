import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { reportCsvRows, reportHtml, todayIso, type AnalyticsReport } from '../../../analytics/components';
import { Availability, Chips, CURRENCIES, Explain, type Cur } from '../../../intelligence/components';
import { errorText, rpc } from '../../../lib/api';
import { shareCsv, sharePdf } from '../../../sales/documents';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Muted, OnlineOnly, Screen, Subtitle } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const REPORTS = [
  { value: 'forecast_profitability', label: 'Rentabilité prévisionnelle' }, { value: 'zones', label: 'Analyse des zones' },
  { value: 'suppliers', label: 'Analyse des fournisseurs' }, { value: 'yield_history', label: 'Historique des rendements' },
  { value: 'price_analysis', label: 'Analyse des prix d’achat' }, { value: 'capacity', label: 'Capacité d’achat' },
  { value: 'opportunities', label: 'Opportunités d’achat' }, { value: 'profit_forecasts', label: 'Bénéfices prévisionnels' },
  { value: 'forecast_vs_real', label: 'Écarts entre prévisions et réalité' },
] as const;
type Kind = (typeof REPORTS)[number]['value'];
const PERIODS = [{ value: '30', label: '30 jours' }, { value: '90', label: '3 mois' }, { value: '180', label: '6 mois' }, { value: '365', label: '1 an' }] as const;
interface IntelReport { kind: string; title: string; from: string; to: string; currency: string; headers: string[]; rows: (string | number | null)[][]; note: string }

/** Les 9 rapports intelligents (Prompt 11 §16), en PDF et en Excel. */
export default function IntelReportsScreen() {
  const { companyId, active, can } = useActiveCompany();
  const { isOnline } = useSync();
  const [kind, setKind] = useState<Kind>('forecast_profitability');
  const [days, setDays] = useState<(typeof PERIODS)[number]['value']>('90');
  const [currency, setCurrency] = useState<Cur>(active.default_currency === 'CDF' ? 'CDF' : 'USD');
  const [rep, setRep] = useState<AnalyticsReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!isOnline) return <Screen><OnlineOnly /></Screen>;

  async function load() {
    setBusy(true);
    setError(null);
    try {
      const from = new Date(Date.now() - Number(days) * 86400000).toISOString().slice(0, 10);
      const r = await rpc<IntelReport>('intelligence_report', { p_company: companyId, p_kind: kind, p_from: from, p_to: todayIso(), p_currency: currency });
      setRep({ title: r.title, company: active.company_name, from: r.from, to: r.to, generated_at: new Date().toISOString(), columns: r.headers,
        rows: r.rows.map((row) => row.map((v) => (v === null ? null : String(v)))), indicators: [['Devise', r.currency === 'CDF' ? 'FC' : r.currency]],
        observations: [r.note], summary: 'Rapport d’aide à la décision : les prévisions ne sont pas des garanties.' });
    } catch (e) { setRep(null); setError(errorText(e)); } finally { setBusy(false); }
  }
  const canExport = can('reports.export') || can('reports.dashboard') || can('reports.financial') || can('reports.operational') || can('intelligence.analyses');
  return (
    <Screen>
      <Card>
        <Availability offline={false} />
        <Chips options={PERIODS} value={days} onChange={setDays} />
        <Chips options={CURRENCIES} value={currency} onChange={setCurrency} />
        <Subtitle>Choisir le rapport</Subtitle>
        <Choice options={REPORTS} value={kind} onChange={(v) => { setKind(v); setRep(null); }} />
        <Button label="Préparer le rapport" onPress={() => void load()} loading={busy} />
      </Card>
      {error ? <Banner kind="error">{error}</Banner> : null}
      {rep ? (
        <Card>
          <Subtitle>{rep.title}</Subtitle>
          <Muted>{rep.rows.length} ligne(s).</Muted>
          {rep.observations.map((o) => <Explain key={o}>{o}</Explain>)}
          {canExport ? (
            <>
              <Button label="Exporter en PDF" variant="secondary" onPress={() => void sharePdf(reportHtml(rep, active.logo_path ?? null), rep.title)} />
              <Button label="Exporter en Excel (CSV)" variant="secondary" onPress={() => { const c = reportCsvRows(rep); void shareCsv(`${rep.title}.csv`, c.headers, c.rows); }} />
            </>
          ) : <Muted>L’export demande la permission « Exporter les rapports ».</Muted>}
        </Card>
      ) : null}
    </Screen>
  );
}
