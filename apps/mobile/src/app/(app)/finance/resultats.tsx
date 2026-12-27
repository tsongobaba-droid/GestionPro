import { FINANCE_EXPLANATIONS, RESULT_KINDS } from '@cacao/core';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { useRefs } from '../../../purchases/refs';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, OnlineOnly, Screen, Stat, StatRow, Subtitle, Title } from '../../../ui/components';
import { formatAmount, formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Line {
  currency: string; revenue: string; cocoa_acquisition: string; drying: string; transport: string; other_attributable: string; cost_of_sales: string;
  gross_margin: string; operating: string; operating_result: string; financial: string; net_result: string; realized_net: string; realized_revenue: string;
  forecast_net: string; forecast_orders_margin: string; unknown_cost_sales: number; unknown_cost_revenue: string;
}
interface Statement { from: string; to: string; by_currency: Line[]; rate: { usd_cdf: string; date: string } | null; notes: string[] }

const startOf = (p: string) => {
  const d = new Date();
  if (p === 'month') return d.toISOString().slice(0, 8) + '01';
  if (p === 'quarter') { d.setMonth(Math.floor(d.getMonth() / 3) * 3, 1); return d.toISOString().slice(0, 10); }
  if (p === 'year') return d.toISOString().slice(0, 4) + '-01-01';
  return null;
};

/**
 * Résultats financiers (Prompt 8 §14–§16) : du chiffre d'affaires au résultat net, par devise.
 * Prévisionnel, provisoire ou réalisé ; conversion vers une seule devise seulement au taux affiché.
 */
export default function ResultsScreen() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const refs = useRefs(companyId);
  const [period, setPeriod] = useState('month');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [depot, setDepot] = useState('');
  const [kind, setKind] = useState('provisional');
  const [convert, setConvert] = useState('none');
  const [st, setSt] = useState<Statement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setError(null);
    setBusy(true);
    try {
      setSt(await rpc<Statement>('income_statement', { p_company: companyId, p_from: period === 'custom' ? from || null : startOf(period),
        p_to: period === 'custom' ? to || null : null, p_filters: { depot_id: depot || null } }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const rate = st?.rate ? Number(st.rate.usd_cdf) : null;
  /** Conversion explicite au taux de fin de période (affichée, jamais enregistrée). */
  const conv = (v: string, cur: string) => {
    if (convert === 'none' || convert === cur || !rate) return null;
    return convert === 'USD' ? (Number(v) / rate).toFixed(2) : (Number(v) * rate).toFixed(2);
  };
  const net = (l: Line) => (kind === 'realized' ? l.realized_net : kind === 'forecast' ? l.forecast_net : l.net_result);
  const rows = (l: Line): [string, string, 'neutral' | 'success' | 'danger' | 'info' | 'warning'][] => [
    ['Chiffre d’affaires', l.revenue, 'info'], ['Coût d’achat du cacao vendu', l.cocoa_acquisition, 'neutral'], ['Séchage', l.drying, 'neutral'],
    ['Transport', l.transport, 'neutral'], ['Autres coûts directs', l.other_attributable, 'neutral'],
    ['Marge brute', l.gross_margin, Number(l.gross_margin) >= 0 ? 'success' : 'danger'], ['Charges de fonctionnement', l.operating, 'neutral'],
    ['Résultat d’exploitation', l.operating_result, Number(l.operating_result) >= 0 ? 'success' : 'danger'], ['Charges financières', l.financial, 'neutral'],
    [RESULT_KINDS.find((k) => k.value === kind)?.label ?? 'Résultat net', net(l), Number(net(l)) >= 0 ? 'success' : 'danger'],
  ];
  const sum = (pick: (l: Line) => string) => st?.by_currency.reduce((n, l) => n + Number(conv(pick(l), l.currency) ?? (l.currency === convert ? pick(l) : 'NaN')), 0);

  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>Résultats</Title>
        <Choice value={period} onChange={setPeriod} options={[{ value: 'month', label: 'Ce mois' }, { value: 'quarter', label: 'Ce trimestre' },
          { value: 'year', label: 'Cette année' }, { value: 'all', label: 'Depuis le début' }, { value: 'custom', label: 'Choisir les dates' }]} />
        {period === 'custom' ? (
          <>
            <Field label="Du (AAAA-MM-JJ)" value={from} onChangeText={setFrom} />
            <Field label="Au (AAAA-MM-JJ)" value={to} onChangeText={setTo} />
          </>
        ) : null}
        <Muted>Dépôt</Muted>
        <Choice value={depot} onChange={setDepot} options={[{ value: '', label: 'Tous' }, ...refs.activeDepots.map((x) => ({ value: x.id, label: x.name }))]} />
        <Muted>Type de résultat</Muted>
        <Choice value={kind} onChange={setKind} options={RESULT_KINDS.map((k) => ({ value: k.value, label: k.label }))} />
        <Button label="Calculer" onPress={() => void load()} loading={busy} />
      </Card>

      {st ? (
        <>
          {st.by_currency.map((l) => (
            <Card key={l.currency}>
              <Subtitle>En {l.currency} · {st.from > '1901' ? `du ${formatDate(st.from)} ` : ''}au {formatDate(st.to)}</Subtitle>
              {rows(l).map(([label, v, tone]) => (
                <StatRow key={label}><Stat label={label} value={formatAmount(v, l.currency)} tone={tone} /></StatRow>
              ))}
              {kind === 'forecast' ? <Muted>Dont marge attendue des commandes non livrées : {formatAmount(l.forecast_orders_margin, l.currency)}</Muted> : null}
              {kind === 'realized' ? <Muted>Chiffre d’affaires réalisé (ventes aux coûts définitifs) : {formatAmount(l.realized_revenue, l.currency)}</Muted> : null}
              {l.unknown_cost_sales > 0 ? <Banner kind="warning">{l.unknown_cost_sales} vente(s) ({formatAmount(l.unknown_cost_revenue, l.currency)}) sans coût du cacao connu : non comptées dans ce résultat.</Banner> : null}
            </Card>
          ))}
          {st.by_currency.length === 0 ? <Card><Muted>Aucune vente ni charge sur la période.</Muted></Card> : null}
          {st.by_currency.length > 1 ? (
            <Card>
              <Subtitle>Tout dans une seule devise</Subtitle>
              {st.rate ? <Muted>Taux USD → FC du {formatDate(st.rate.date)} : {st.rate.usd_cdf} (affichage seulement, rien n’est recalculé).</Muted> : <Muted>Aucun taux enregistré : conversion impossible.</Muted>}
              <Choice value={convert} onChange={setConvert} options={[{ value: 'none', label: 'Ne pas convertir' }, { value: 'USD', label: 'Tout en USD' }, { value: 'CDF', label: 'Tout en FC' }]} />
              {convert !== 'none' && rate ? (
                <StatRow>
                  <Stat label="Chiffre d’affaires" value={formatAmount(String(sum((l) => l.revenue)?.toFixed(2)), convert)} tone="info" />
                  <Stat label="Résultat" value={formatAmount(String(sum(net)?.toFixed(2)), convert)} />
                </StatRow>
              ) : null}
            </Card>
          ) : null}
          <Card>
            <Subtitle>Comprendre</Subtitle>
            {st.notes.map((n) => <Muted key={n}>• {n}</Muted>)}
            {Object.values(FINANCE_EXPLANATIONS).map((t) => <Muted key={t}>• {t}</Muted>)}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
