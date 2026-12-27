import { router, type Href } from 'expo-router';
import { useState } from 'react';
import {
  ACCOUNT_KIND, BarChart, Chips, ColumnChart, FilterCard, Line, Note, Restricted, SectionHeader, currencies, num, shortDate, useFilters, useSection,
} from '../../../analytics/components';
import type { FinanceData } from '../../../analytics/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, Loading, Muted, OnlineOnly, Screen, Subtitle } from '../../../ui/components';
import { formatAmount } from '../../../ui/format';
import { colors } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Analyse financière (Prompt 10 §7) : soldes, recettes par origine, dépenses par catégorie, évolution de la trésorerie. */
export default function FinanceAnalysisScreen() {
  const { isOnline } = useSync();
  const filters = useFilters();
  const d = useSection<FinanceData>('finance', filters);
  const [cur, setCur] = useState('');

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const x = d.data;
  const all = x && !x.restricted ? [...x.treasury_series, ...x.expenses_by_category, ...x.receipts_by_origin, ...(x.dashboard?.balances ?? [])] : [];
  const curs = currencies(all);
  const c = cur && curs.includes(cur) ? cur : (curs[0] ?? 'USD');
  const series = (x?.treasury_series ?? []).filter((p) => p.currency === c);
  return (
    <Screen>
      <FilterCard filters={filters} zone={false} />
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      {d.loading && !x ? <Loading /> : null}
      <Restricted data={x} />
      {x && !x.restricted ? (
        <>
          {curs.length > 1 ? <Card><Chips value={c} onChange={setCur} options={curs.map((v) => ({ value: v, label: v === 'CDF' ? 'FC' : v }))} /></Card> : null}
          <Card>
            <SectionHeader title="Soldes aujourd’hui" status={x.status} />
            {(x.dashboard?.balances ?? []).filter((b) => b.currency === c).map((b, i) => (
              <Line key={i} label={`${ACCOUNT_KIND[b.kind] ?? b.kind} (${b.count} compte(s))`} value={formatAmount(b.balance, b.currency)} onPress={() => router.push('/finance/comptes' as Href)} />
            ))}
            {!x.dashboard ? <Muted>Les soldes demandent l’accès aux finances.</Muted> : null}
          </Card>
          <Card>
            <Subtitle>Évolution de la trésorerie ({c === 'CDF' ? 'FC' : c})</Subtitle>
            <ColumnChart points={series.map((p) => ({ label: shortDate(p.period), value: num(p.in) }))} />
            {series.map((p) => <Line key={p.period} label={shortDate(p.period)} value={`+${formatAmount(p.in, c)} / −${formatAmount(p.out, c)} = ${formatAmount(p.net, c)}`} />)}
            {series.length === 0 ? <Muted>Aucun mouvement d’argent sur la période.</Muted> : null}
          </Card>
          <Card>
            <Subtitle>Recettes par origine</Subtitle>
            <BarChart color={colors.green} bars={x.receipts_by_origin.filter((r) => r.currency === c).map((r) => ({ label: r.origin, value: num(r.amount), display: formatAmount(r.amount, r.currency) }))} />
            <Note>Encaissements clients et autres recettes. Un apport ou un emprunt est une entrée d’argent, pas un bénéfice.</Note>
          </Card>
          <Card>
            <Subtitle>Dépenses par catégorie (engagées)</Subtitle>
            <BarChart color={colors.danger} bars={x.expenses_by_category.filter((e) => e.currency === c).map((e) => ({ label: e.category, value: num(e.committed), display: formatAmount(e.committed, e.currency) }))} />
            {x.expenses_by_category.filter((e) => e.currency === c).map((e, i) => (
              <Muted key={i}>{e.category} : payé {formatAmount(e.paid, e.currency)} · reste {formatAmount(e.unpaid, e.currency)}</Muted>
            ))}
            <Note>Engagée = dépense validée ; payée = argent réellement sorti.</Note>
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
