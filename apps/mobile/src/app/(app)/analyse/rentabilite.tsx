import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { BarChart, Chips, FilterCard, Line, Note, Restricted, SectionHeader, kg, money, num, pct, perKg, useFilters, useSection } from '../../../analytics/components';
import type { ProfitData } from '../../../analytics/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, ListItem, Loading, Muted, OnlineOnly, Screen, Subtitle, Tag } from '../../../ui/components';
import { formatAmount, formatKg } from '../../../ui/format';
import { colors } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const VIEW = [{ value: 'lot', label: 'Par lot' }, { value: 'zone', label: 'Par zone' }, { value: 'depot', label: 'Par dépôt' }, { value: 'purchase', label: 'Par achat' }] as const;
const KIND = { real: { label: 'Réelle', tone: 'success' }, estimated: { label: 'Estimée', tone: 'info' }, unavailable: { label: 'Non disponible', tone: 'neutral' } } as const;

/** Rentabilité (Prompt 10 §8) : coût du kg sec, marge brute, résultat ; prévisionnelle, estimée et réelle. */
export default function ProfitabilityScreen() {
  const { isOnline } = useSync();
  const filters = useFilters();
  const d = useSection<ProfitData>('profit', filters);
  const [view, setView] = useState<(typeof VIEW)[number]['value']>('lot');

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const x = d.data;
  const c = x?.currency ?? 'USD';
  return (
    <Screen>
      <FilterCard filters={filters} />
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      {d.loading && !x ? <Loading /> : null}
      <Restricted data={x} />
      {x && !x.restricted ? (
        <>
          <Card>
            <SectionHeader title="Compte de résultat de la période" status={x.status} />
            {x.income_statement.by_currency.length === 0 ? <Muted>Aucune vente ni charge sur la période.</Muted> : null}
            {x.income_statement.by_currency.map((r) => (
              <Card key={r.currency}>
                <Muted>{r.currency === 'CDF' ? 'Francs congolais' : 'Dollars'}</Muted>
                <Line label="Chiffre d’affaires net" value={money(r.revenue, r.currency)} />
                <Line label="− Coût des quantités vendues" value={money(r.cost_of_sales, r.currency)} />
                <Line label="= Marge brute" value={money(r.gross_margin, r.currency)} />
                <Line label="− Charges d’exploitation" value={money(r.operating, r.currency)} />
                {r.financial !== undefined ? <Line label="− Charges financières" value={money(r.financial, r.currency)} /> : null}
                <Line label="= Résultat estimé" value={money(r.net_result, r.currency)} />
                {r.realized_net !== undefined ? <Line label="Résultat réalisé (lots clôturés)" value={money(r.realized_net, r.currency)} /> : null}
                {r.forecast_net !== undefined ? <Line label="Résultat prévisionnel" value={money(r.forecast_net, r.currency)} /> : null}
                {r.unknown_cost_sales ? <Muted>{r.unknown_cost_sales} vente(s) sans coût connu : résultat incomplet.</Muted> : null}
              </Card>
            ))}
            <Line label={`Prix moyen de vente (${c === 'CDF' ? 'FC' : c})`} value={perKg(x.avg_sale_price, c)} />
          </Card>
          <Card>
            <Chips value={view} onChange={setView} options={VIEW} />
            {view === 'lot' ? (
              <>
                {x.by_lot.length === 0 ? <Muted>Aucun lot terminé ou vendu sur la période.</Muted> : null}
                {x.by_lot.map((l) => (
                  <ListItem key={l.id} title={`${l.number} · marge ${money(l.margin, c)}`} onPress={() => router.push(`/sechage/${l.id}` as Href)}
                    right={<Tag label={KIND[l.kind].label} tone={KIND[l.kind].tone} />}
                    subtitle={`${formatKg(l.final_kg)} secs · coût ${perKg(l.cost_per_kg, c)} · vendu ${formatKg(l.sold_kg)} pour ${money(l.revenue, c)}${l.margin_pct ? ` (${pct(l.margin_pct)})` : ''}${num(l.unsold_kg) > 0 ? ` · reste ${formatKg(l.unsold_kg)}, marge prévisionnelle ${money(l.forecast_margin, c)}` : ''}`} />
                ))}
              </>
            ) : null}
            {view === 'zone' || view === 'depot' ? (
              <>
                <BarChart color={colors.green} bars={(view === 'zone' ? x.by_zone : x.by_depot).map((g) => ({ label: g.name, value: num(g.margin), display: money(g.margin, c) }))} />
                {(view === 'zone' ? x.by_zone : x.by_depot).map((g, i) => (
                  <Muted key={i}>{g.name} : {g.lots} lot(s), {formatKg(g.final_kg)} secs, coût {perKg(g.cost_per_kg, c)}, vendu {formatKg(g.sold_kg)} pour {money(g.revenue, c)}</Muted>
                ))}
              </>
            ) : null}
            {view === 'purchase' ? (
              <>
                {x.by_purchase.map((p) => (
                  <ListItem key={p.id} title={`${p.number} · ${p.supplier}`} onPress={() => router.push(`/achats/${p.id}` as Href)}
                    right={p.mixed ? <Tag label="Lot mélangé" tone="warning" /> : null}
                    subtitle={`${formatKg(p.kg)} à ${formatAmount(p.unit_price, p.currency)}/kg · lot ${p.lot}${p.mixed ? '' : ` · coût du kg sec ${perKg(p.cost_per_dry_kg, c)}`}`} />
                ))}
                <Note>Quand un lot mélange plusieurs fournisseurs, la perte de chaque achat n’est pas mesurée : aucune marge ni perte n’est attribuée à un fournisseur.</Note>
              </>
            ) : null}
          </Card>
          <Card>
            <Subtitle>Comment c’est calculé</Subtitle>
            {x.notes.map((n, i) => <Note key={i}>{n}</Note>)}
            <Note>{`Poids sec utilisé : réel (fin du séchage). Valeurs « non disponibles » : ${kg(null)} = données manquantes, jamais inventées.`}</Note>
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
