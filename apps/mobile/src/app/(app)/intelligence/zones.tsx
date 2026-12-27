import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { BarChart, todayIso, useAnalyticsRpc } from '../../../analytics/components';
import { Availability, Chips, CURRENCIES, Explain, kgs, pcts, Row, unitPrice, type Cur } from '../../../intelligence/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, Loading, OnlineOnly, Screen, Subtitle, Tag } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface ZoneRow {
  id: string; name: string; kg: string; purchases: number; avg_price: string | null; kg_30d: string; suppliers: number; suppliers_active: number;
  avg_humidity: string | null; yield_pct: string | null; lots: number; transport_per_kg: string | null; cost_per_dry_kg: string | null; sale_price: string | null;
  margin_per_dry_kg: string | null; data: 'confirmed' | 'incomplete' | 'unavailable';
}
interface ZonesResult { currency: string; zones: ZoneRow[]; best: string | null; note: string }
const PERIODS = [{ value: '90', label: '3 mois' }, { value: '180', label: '6 mois' }, { value: '365', label: '1 an' }] as const;
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const DATA = { confirmed: ['Données confirmées', 'success'], incomplete: ['Données incomplètes', 'warning'], unavailable: ['Pas de données', 'neutral'] } as const;

/** Comparaison des zones (Prompt 11 §5) : jamais sur le seul prix d'achat. */
export default function IntelZonesScreen() {
  const { companyId, active } = useActiveCompany();
  const { isOnline } = useSync();
  const [currency, setCurrency] = useState<Cur>(active.default_currency === 'CDF' ? 'CDF' : 'USD');
  const [days, setDays] = useState<(typeof PERIODS)[number]['value']>('180');
  const from = daysAgo(Number(days));
  const d = useAnalyticsRpc<ZonesResult>('intelligence_zones', { p_company: companyId, p_from: from, p_to: todayIso(), p_currency: currency });
  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const x = d.data;
  return (
    <Screen>
      <Card>
        <Availability offline={false} />
        <Chips options={CURRENCIES} value={currency} onChange={setCurrency} />
        <Chips options={PERIODS} value={days} onChange={setDays} />
      </Card>
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      {d.loading && !x ? <Loading /> : null}
      {x ? (
        <>
          <Card>
            <Subtitle>Marge estimée par kg sec</Subtitle>
            <BarChart bars={x.zones.filter((z) => z.margin_per_dry_kg !== null).map((z) => ({ label: z.name, value: Number(z.margin_per_dry_kg), display: unitPrice(z.margin_per_dry_kg, x.currency) }))}
              empty="Pas encore assez de lots terminés pour estimer la marge par zone." />
            {x.best ? <Banner kind="success">Zone la plus intéressante : {x.best}</Banner> : null}
            <Explain>{x.note}</Explain>
          </Card>
          {x.zones.map((z) => (
            <Card key={z.id}>
              <Subtitle>{z.name}</Subtitle>
              <Tag label={DATA[z.data][0]} tone={DATA[z.data][1]} />
              <Row label="Kg achetés (achats)" value={`${kgs(z.kg)} (${z.purchases})`} />
              <Row label="Quantité récente (30 jours)" value={kgs(z.kg_30d)} />
              <Row label="Prix moyen d’achat" value={unitPrice(z.avg_price, x.currency)} />
              <Row label="Humidité moyenne" value={pcts(z.avg_humidity)} />
              <Row label="Rendement moyen (lots)" value={`${pcts(z.yield_pct)} (${z.lots} lot(s))`} />
              <Row label="Transport réglé" value={unitPrice(z.transport_per_kg, x.currency)} />
              <Row label="Coût de revient du kg sec" value={unitPrice(z.cost_per_dry_kg, x.currency)} />
              <Row label="Prix de vente possible (moyenne 90 j)" value={unitPrice(z.sale_price, x.currency)} />
              <Row label="Marge estimée par kg sec" value={unitPrice(z.margin_per_dry_kg, x.currency)} strong />
              <Row label="Fournisseurs (actifs sur la période)" value={`${z.suppliers} (${z.suppliers_active})`} />
            </Card>
          ))}
        </>
      ) : null}
    </Screen>
  );
}
