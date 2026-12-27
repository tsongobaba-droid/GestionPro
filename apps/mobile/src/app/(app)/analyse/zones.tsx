import { useState } from 'react';
import { BarChart, Chips, FilterCard, Line, Note, Restricted, SectionHeader, money, num, pct, perKg, useFilters, useSection } from '../../../analytics/components';
import type { ZonesData } from '../../../analytics/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, Loading, OnlineOnly, Screen, Subtitle } from '../../../ui/components';
import { formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const CRIT = [{ value: 'kg', label: 'Kg' }, { value: 'avg_price', label: 'Prix d’achat' }, { value: 'yield_pct', label: 'Rendement' },
  { value: 'cost_per_dry_kg', label: 'Coût kg sec' }, { value: 'margin_per_kg', label: 'Marge / kg' }] as const;
type Crit = (typeof CRIT)[number]['value'];

/** Comparaison des zones d'approvisionnement (Prompt 10 §10). */
export default function ZonesAnalysisScreen() {
  const { isOnline } = useSync();
  const filters = useFilters();
  const d = useSection<ZonesData>('zones', filters);
  const [crit, setCrit] = useState<Crit>('kg');

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const x = d.data;
  const c = x?.currency ?? 'USD';
  const show = (k: Crit, v: string | null) => (k === 'kg' ? formatKg(v ?? '0') : k === 'yield_pct' ? pct(v) : perKg(v, c));
  return (
    <Screen>
      <FilterCard filters={filters} zone={false} />
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      {d.loading && !x ? <Loading /> : null}
      <Restricted data={x} />
      {x && !x.restricted ? (
        <>
          <Card>
            <SectionHeader title="Comparer les zones" status={x.status} />
            <Chips value={crit} onChange={setCrit} options={CRIT} />
            <BarChart bars={x.zones.filter((z) => z[crit] !== null).map((z) => ({ label: z.name, value: num(z[crit]), display: show(crit, z[crit]) }))} empty="Données non disponibles pour ce critère." />
            <Note>Une zone au prix d’achat bas n’est pas forcément la plus rentable : regardez aussi le transport, l’humidité, le rendement et le coût du kg sec.</Note>
          </Card>
          {x.zones.map((z) => (
            <Card key={z.id}>
              <Subtitle>{z.name}</Subtitle>
              <Line label="Kg achetés (achats)" value={`${formatKg(z.kg)} (${z.purchases})`} />
              <Line label="Prix moyen d’achat" value={perKg(z.avg_price, c)} />
              <Line label="Humidité moyenne" value={pct(z.avg_humidity)} />
              <Line label="Transport (réglage · réel par kg sec)" value={`${perKg(z.transport_per_kg_config, c)} · ${perKg(z.transport_per_dry_kg, c)}`} />
              <Line label="Rendement au séchage" value={pct(z.yield_pct)} />
              <Line label="Coût de revient du kg sec" value={perKg(z.cost_per_dry_kg, c)} />
              <Line label="Prix moyen de vente" value={perKg(z.avg_sale_price, c)} />
              <Line label="Marge (par kg)" value={`${money(z.margin, c)} (${perKg(z.margin_per_kg, c)})`} />
            </Card>
          ))}
        </>
      ) : null}
    </Screen>
  );
}
