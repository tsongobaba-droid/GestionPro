import { router } from 'expo-router';
import { useState } from 'react';
import {
  BarChart, Chips, ColumnChart, FilterCard, Line, Note, Restricted, SectionHeader, currencies, num, perKg, shortDate, useFilters, useSection,
} from '../../../analytics/components';
import type { PurchasesData } from '../../../analytics/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, Loading, Muted, OnlineOnly, Screen, Stat, StatRow, Subtitle } from '../../../ui/components';
import { formatAmount, formatKg } from '../../../ui/format';
import { colors } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const BUCKETS = [{ value: '', label: 'Auto' }, { value: 'day', label: 'Par jour' }, { value: 'week', label: 'Par semaine' }, { value: 'month', label: 'Par mois' }] as const;

/** Analyse des achats (Prompt 10 §3) : quantités, prix moyen pondéré, min/max, par zone, fournisseur et acheteur. */
export default function PurchasesAnalysisScreen() {
  const { isOnline } = useSync();
  const filters = useFilters();
  const [bucket, setBucket] = useState<string>('');
  const withBucket = { ...filters, params: { ...filters.params, bucket: bucket || null } };
  const d = useSection<PurchasesData>('purchases', withBucket as typeof filters);
  const [cur, setCur] = useState('');

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const x = d.data;
  const curs = x && !x.restricted ? currencies(x.by_currency) : [];
  const c = cur && curs.includes(cur) ? cur : (curs[0] ?? 'USD');
  const series = (x?.series ?? []).filter((p) => p.currency === c);
  return (
    <Screen>
      <FilterCard filters={filters} extra={<><Muted>Regroupement</Muted><Chips value={bucket} onChange={setBucket} options={BUCKETS} /></>} />
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      {d.loading && !x ? <Loading /> : null}
      <Restricted data={x} />
      {x && !x.restricted ? (
        <>
          <Card>
            <SectionHeader title="Achats de la période" status={x.status} />
            <StatRow>
              <Stat label="Kg achetés" value={formatKg(x.kg)} onPress={() => router.push('/achats')} />
              <Stat label="Achats validés" value={String(x.count)} />
            </StatRow>
            {x.by_currency.map((r) => (
              <View2 key={r.currency} title={r.currency === 'CDF' ? 'Francs congolais' : 'Dollars'}>
                <Line label="Montant investi" value={formatAmount(r.amount, r.currency)} />
                <Line label="Prix moyen pondéré" value={perKg(r.avg_price, r.currency)} />
                <Line label="Prix minimum · maximum" value={`${perKg(r.min_price ?? null, r.currency)} · ${perKg(r.max_price ?? null, r.currency)}`} />
                <Line label="Kg" value={formatKg(r.kg)} />
              </View2>
            ))}
            <Note>Prix moyen = montant total ÷ kg (moyenne pondérée), jamais la moyenne des prix.</Note>
          </Card>
          {curs.length > 1 ? <Card><Chips value={c} onChange={setCur} options={curs.map((v) => ({ value: v, label: v === 'CDF' ? 'FC' : v }))} /></Card> : null}
          <Card>
            <Subtitle>Évolution des quantités</Subtitle>
            <ColumnChart points={series.map((p) => ({ label: shortDate(p.period), value: num(p.kg) }))} />
            <Subtitle>Évolution du prix moyen ({c === 'CDF' ? 'FC' : c}/kg)</Subtitle>
            <ColumnChart color={colors.gold} points={series.map((p) => ({ label: shortDate(p.period), value: num(p.avg_price) }))} />
            {series.length < 2 ? <Muted>Pas assez de points pour une courbe sur cette période.</Muted> : null}
          </Card>
          <Card>
            <Subtitle>Comparaison des zones</Subtitle>
            <BarChart bars={x.by_zone.map((z) => ({ label: `${z.name} (${z.currency === 'CDF' ? 'FC' : z.currency})`, value: num(z.kg), display: `${formatKg(z.kg)} · ${perKg(z.avg_price, z.currency)}` }))} />
          </Card>
          <Card>
            <Subtitle>Comparaison des acheteurs</Subtitle>
            <BarChart color={colors.green} bars={x.by_buyer.map((b) => ({ label: `${b.name} (${b.count ?? 0})`, value: num(b.kg), display: `${formatKg(b.kg)} · ${perKg(b.avg_price, b.currency)}` }))} />
          </Card>
          <Card>
            <Subtitle>Répartition par fournisseur (20 premiers)</Subtitle>
            <BarChart color={colors.cacaoLight} bars={(x.by_supplier ?? []).map((s) => ({ label: s.name, value: num(s.kg), display: `${formatKg(s.kg)} · ${formatAmount(s.amount, s.currency)}` }))} />
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

function View2({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <Muted>{title}</Muted>
      {children}
    </>
  );
}
