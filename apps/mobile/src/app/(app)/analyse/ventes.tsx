import { router, type Href } from 'expo-router';
import { useState } from 'react';
import {
  BarChart, Chips, ColumnChart, FilterCard, Line, Note, Restricted, SectionHeader, currencies, money, num, perKg, shortDate, useFilters, useSection,
} from '../../../analytics/components';
import type { SalesData } from '../../../analytics/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, ListItem, Loading, Muted, OnlineOnly, Screen, Stat, StatRow, Subtitle } from '../../../ui/components';
import { formatAmount, formatKg } from '../../../ui/format';
import { colors } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const BY = [{ value: 'depot', label: 'Dépôt' }, { value: 'quality', label: 'Qualité' }, { value: 'seller', label: 'Vendeur' }] as const;

/** Analyse des ventes (Prompt 10 §6) : clients, dépôts, qualités, vendeurs ; prix d'achat vs prix de vente ; évolution du CA. */
export default function SalesAnalysisScreen() {
  const { isOnline } = useSync();
  const filters = useFilters();
  const d = useSection<SalesData>('sales', filters);
  const [by, setBy] = useState<(typeof BY)[number]['value']>('depot');
  const [cur, setCur] = useState('');

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const x = d.data;
  const curs = x && !x.restricted ? currencies(x.by_currency) : [];
  const c = cur && curs.includes(cur) ? cur : (curs[0] ?? 'USD');
  const groups = !x || x.restricted ? [] : by === 'depot' ? x.by_depot : by === 'quality' ? x.by_quality : (x.by_seller ?? []);
  return (
    <Screen>
      <FilterCard filters={filters} />
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      {d.loading && !x ? <Loading /> : null}
      <Restricted data={x} />
      {x && !x.restricted ? (
        <>
          <Card>
            <SectionHeader title="Ventes validées" status={x.status} />
            <StatRow>
              <Stat label="Kg vendus" value={formatKg(x.kg)} onPress={() => router.push('/ventes/liste')} />
              <Stat label="Ventes" value={String(x.count)} />
            </StatRow>
            {x.by_currency.map((r) => (
              <Card key={r.currency}>
                <Muted>{r.currency === 'CDF' ? 'Francs congolais' : 'Dollars'}</Muted>
                <Line label="Chiffre d’affaires" value={formatAmount(r.revenue, r.currency)} />
                <Line label="Prix moyen de vente" value={perKg(r.avg_price, r.currency)} />
                <Line label="Prix moyen d’achat (humide)" value={perKg(r.avg_purchase_price, r.currency)} />
                <Line label="Encaissé · reste à encaisser" value={`${formatAmount(r.collected, r.currency)} · ${formatAmount(r.outstanding, r.currency)}`} onPress={() => router.push('/ventes/creances')} />
                <Line label="Payées · partielles · à crédit" value={`${r.paid} · ${r.partial} · ${r.unpaid}`} />
                {x.margins_visible ? <Line label={`Marge brute (${r.margin_kg ? formatKg(r.margin_kg) : '—'})`} value={money(r.gross_margin, r.currency)} /> : null}
                {x.margins_visible && r.unknown_cost ? <Muted>{r.unknown_cost} vente(s) sans coût de revient connu : marge incomplète.</Muted> : null}
              </Card>
            ))}
            <Note>Le kg vendu est sec, le kg acheté est humide : comparez le prix de vente au coût de revient du kg sec (écran Rentabilité).</Note>
          </Card>
          {curs.length > 1 ? <Card><Chips value={c} onChange={setCur} options={curs.map((v) => ({ value: v, label: v === 'CDF' ? 'FC' : v }))} /></Card> : null}
          <Card>
            <Subtitle>Évolution du chiffre d’affaires ({c === 'CDF' ? 'FC' : c})</Subtitle>
            <ColumnChart points={(x.series ?? []).filter((p) => p.currency === c).map((p) => ({ label: shortDate(p.period), value: num(p.revenue) }))} />
            {(x.series ?? []).filter((p) => p.currency === c).length < 2 ? <Muted>Pas assez de points pour une courbe.</Muted> : null}
          </Card>
          <Card>
            <Subtitle>Meilleurs clients</Subtitle>
            {x.by_customer.length === 0 ? <Muted>Aucune vente sur la période.</Muted> : null}
            {x.by_customer.map((cu) => (
              <ListItem key={`${cu.id}-${cu.currency}`} title={cu.name} subtitle={`${cu.count} vente(s) · ${formatKg(cu.kg)}`}
                right={<Muted>{formatAmount(cu.revenue, cu.currency)}</Muted>} onPress={() => router.push(`/ventes/clients/${cu.id}` as Href)} />
            ))}
          </Card>
          <Card>
            <Subtitle>Ventes par</Subtitle>
            <Chips value={by} onChange={setBy} options={BY} />
            <BarChart color={colors.green} bars={groups.map((g) => ({ label: `${g.name} (${g.currency === 'CDF' ? 'FC' : g.currency})`, value: num(g.revenue), display: `${formatKg(g.kg)} · ${formatAmount(g.revenue, g.currency)}` }))} />
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
