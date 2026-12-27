import { COCOA_QUALITIES } from '@cacao/core';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { useRefs } from '../../../purchases/refs';
import { salesLabel, useSalesData } from '../../../sales/components';
import { shareCsv, sharePdf, tableHtml } from '../../../sales/documents';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, OnlineOnly, Screen, Stat, StatRow, Subtitle } from '../../../ui/components';
import { formatAmount, formatDate, formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Dash {
  by_currency: { currency: string; sales_count: number; kg: string; revenue: string; avg_price: string | null; collected: string; receivables: string;
    credit_sales: number; paid_sales: number; awaiting_delivery: number; returned_kg: string; margin_estimated: string | null; margin_actual: string | null; margin_unknown: number | null }[];
  cash_in_period: { currency: string; amount: string }[]; margins_visible: boolean; note: string;
}
interface Report {
  periods: { period: string; currency: string; count: number; kg: string; revenue: string; avg_price: string | null; margin: string | null }[];
  top_customers: { name: string; code: string; currency: string; count: number; kg: string; revenue: string; balance: string }[];
  by_quality: { quality: string; currency: string; kg: string; revenue: string; avg_price: string | null }[];
  by_depot: { depot: string; currency: string; kg: string; revenue: string }[];
  by_seller: { name: string; currency: string; count: number; kg: string; revenue: string }[];
  debtors: { name: string; phone: string | null; currency: string; balance: string; oldest_due: string | null; overdue: string | null; disputed: boolean }[];
  late_deliveries: { number: string; sale_number: string; customer: string; expected_at: string; status: string; shipped_kg: string }[];
  margins: ({ number: string; sold_at: string; currency: string; customer: string; revenue: string; cocoa_cost: string | null; margin: string | null; kind: string })[] | null;
  margins_visible: boolean;
}
type Section = { key: string; title: string; headers: string[]; rows: string[][] };

const startOf = (p: string) => {
  const d = new Date();
  if (p === 'day') return d.toISOString().slice(0, 10);
  if (p === 'week') { d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toISOString().slice(0, 10); }
  if (p === 'month') return d.toISOString().slice(0, 8) + '01';
  if (p === 'year') return d.toISOString().slice(0, 4) + '-01-01';
  return null;
};

/** Tableau de bord commercial et rapports (Prompt 7 §11–§12), export PDF et Excel (CSV). */
export default function SalesDashboardScreen() {
  const { companyId, active } = useActiveCompany();
  const { isOnline } = useSync();
  const d = useSalesData(companyId);
  const refs = useRefs(companyId);
  const [period, setPeriod] = useState('month');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [filters, setFilters] = useState({ depot_id: '', customer_id: '', quality: '', currency: '' });
  const [dash, setDash] = useState<Dash | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const range = period === 'custom' ? { from: from || null, to: to || null } : { from: startOf(period), to: null };
  const company = { name: active?.company_name ?? '', logoPath: active?.logo_path ?? null };

  async function load() {
    setError(null);
    setBusy(true);
    try {
      const p = { p_company: companyId, p_from: range.from, p_to: range.to, p_filters: filters };
      const [a, b] = await Promise.all([rpc<Dash>('sales_dashboard', p), rpc<Report>('sales_report', { ...p, p_group: period === 'year' || period === 'all' || period === 'custom' ? 'month' : 'day' })]);
      setDash(a);
      setReport(b);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const sections: Section[] = report ? [
    { key: 'periods', title: 'Ventes par période', headers: ['Période', 'Devise', 'Ventes', 'Kg', 'Chiffre d’affaires', 'Prix moyen/kg', ...(report.margins_visible ? ['Marge'] : [])],
      rows: report.periods.map((r) => [r.period, r.currency, String(r.count), r.kg, r.revenue, r.avg_price ?? '', ...(report.margins_visible ? [r.margin ?? ''] : [])]) },
    { key: 'customers', title: 'Meilleurs clients', headers: ['Client', 'Code', 'Devise', 'Ventes', 'Kg', 'Chiffre d’affaires', 'Solde dû'],
      rows: report.top_customers.map((r) => [r.name, r.code, r.currency, String(r.count), r.kg, r.revenue, r.balance]) },
    { key: 'quality', title: 'Ventes par qualité', headers: ['Qualité', 'Devise', 'Kg', 'Chiffre d’affaires', 'Prix moyen/kg'],
      rows: report.by_quality.map((r) => [salesLabel.quality(r.quality === 'non précisée' ? null : r.quality), r.currency, r.kg, r.revenue, r.avg_price ?? '']) },
    { key: 'depot', title: 'Ventes par dépôt', headers: ['Dépôt', 'Devise', 'Kg', 'Chiffre d’affaires'], rows: report.by_depot.map((r) => [r.depot, r.currency, r.kg, r.revenue]) },
    { key: 'seller', title: 'Ventes par vendeur', headers: ['Vendeur', 'Devise', 'Ventes', 'Kg', 'Chiffre d’affaires'], rows: report.by_seller.map((r) => [r.name, r.currency, String(r.count), r.kg, r.revenue]) },
    { key: 'debtors', title: 'Clients débiteurs', headers: ['Client', 'Téléphone', 'Devise', 'Solde', 'En retard', 'Plus ancienne échéance', 'Litige'],
      rows: report.debtors.map((r) => [r.name, r.phone ?? '', r.currency, r.balance, r.overdue ?? '0', r.oldest_due ?? '', r.disputed ? 'oui' : '']) },
    { key: 'late', title: 'Livraisons en retard', headers: ['Livraison', 'Vente', 'Client', 'Prévue', 'Statut', 'Kg'],
      rows: report.late_deliveries.map((r) => [r.number, r.sale_number, r.customer, formatDate(r.expected_at), salesLabel.delivery(r.status), r.shipped_kg]) },
    ...(report.margins ? [{ key: 'margins', title: 'Marges par vente', headers: ['Vente', 'Date', 'Client', 'Devise', 'CA net', 'Coût du cacao', 'Marge', 'Type'],
      rows: report.margins.map((r) => [r.number, formatDate(r.sold_at), r.customer, r.currency, r.revenue, r.cocoa_cost ?? 'inconnu', r.margin ?? '—', r.kind === 'actual' ? 'réelle' : 'estimée']) }] : []),
  ] : [];
  const subtitle = `${range.from ? `du ${formatDate(range.from)}` : 'depuis le début'}${range.to ? ` au ${formatDate(range.to)}` : ''}`;

  return (
    <Screen>
      <OnlineOnly />
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Subtitle>Période et filtres</Subtitle>
        <Choice value={period} onChange={setPeriod} options={[{ value: 'day', label: 'Aujourd’hui' }, { value: 'week', label: 'Semaine' }, { value: 'month', label: 'Mois' },
          { value: 'year', label: 'Année' }, { value: 'all', label: 'Tout' }, { value: 'custom', label: 'Dates' }]} />
        {period === 'custom' ? (
          <>
            <Field label="Du (AAAA-MM-JJ)" value={from} onChangeText={setFrom} />
            <Field label="Au (AAAA-MM-JJ)" value={to} onChangeText={setTo} />
          </>
        ) : null}
        <Choice value={filters.depot_id} onChange={(v) => setFilters({ ...filters, depot_id: v })} options={[{ value: '', label: 'Tous dépôts' }, ...refs.depots.map((x) => ({ value: x.id, label: x.name }))]} />
        <Choice value={filters.customer_id} onChange={(v) => setFilters({ ...filters, customer_id: v })} options={[{ value: '', label: 'Tous clients' }, ...d.customers.filter((c) => c.code !== 'à envoyer').map((c) => ({ value: c.id, label: c.name }))]} />
        <Choice value={filters.quality} onChange={(v) => setFilters({ ...filters, quality: v })} options={[{ value: '', label: 'Toute qualité' }, ...COCOA_QUALITIES.map((q) => ({ value: q.value, label: q.label }))]} />
        <Choice value={filters.currency} onChange={(v) => setFilters({ ...filters, currency: v })} options={[{ value: '', label: 'Toutes devises' }, { value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
        <Button label={busy ? 'Calcul…' : 'Afficher'} disabled={!isOnline || busy} onPress={() => void load()} />
      </Card>

      {dash ? (
        <Card>
          <Subtitle>Résumé {subtitle}</Subtitle>
          {dash.by_currency.map((c) => (
            <StatRow key={c.currency}>
              <Stat label={`Ventes (${c.sales_count})`} value={formatKg(c.kg)} />
              <Stat label="Chiffre d’affaires" value={formatAmount(c.revenue, c.currency)} tone="info" />
              <Stat label="Prix moyen" value={c.avg_price ? `${formatAmount(c.avg_price, c.currency)}/kg` : '—'} />
              <Stat label="Encaissé sur ces ventes" value={formatAmount(c.collected, c.currency)} tone="success" />
              <Stat label="Créances" value={formatAmount(c.receivables, c.currency)} tone="warning" />
              <Stat label="À livrer" value={String(c.awaiting_delivery)} />
              <Stat label="Retours" value={formatKg(c.returned_kg)} />
              {dash.margins_visible ? <Stat label="Marge estimée" value={formatAmount(c.margin_estimated ?? '0', c.currency)} /> : null}
              {dash.margins_visible ? <Stat label="Marge réelle" value={formatAmount(c.margin_actual ?? '0', c.currency)} tone="success" /> : null}
            </StatRow>
          ))}
          {dash.by_currency.length === 0 ? <Muted>Aucune vente validée sur cette période.</Muted> : null}
          {dash.cash_in_period.map((c) => <Muted key={c.currency}>Argent reçu des clients sur la période : {formatAmount(c.amount, c.currency)}</Muted>)}
          <Muted>{dash.note}</Muted>
        </Card>
      ) : null}

      {sections.map((s) => (
        <Card key={s.key}>
          <Subtitle>{s.title} ({s.rows.length})</Subtitle>
          {s.rows.slice(0, 10).map((r, i) => <Muted key={i}>{r.filter(Boolean).join(' · ')}</Muted>)}
          {s.rows.length === 0 ? <Muted>Rien à afficher.</Muted> : null}
          {s.rows.length > 0 ? (
            <StatRow>
              <Button label="PDF" variant="secondary" onPress={() => void sharePdf(tableHtml(company, s.title, subtitle, s.headers, s.rows), s.title).catch((e: unknown) => setError(errorText(e)))} />
              <Button label="Excel (CSV)" variant="secondary" onPress={() => void shareCsv(`${s.key}.csv`, s.headers, s.rows).catch((e: unknown) => setError(errorText(e)))} />
            </StatRow>
          ) : null}
        </Card>
      ))}
    </Screen>
  );
}
