import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { useAnalyticsRpc } from '../../../analytics/components';
import { amount, Availability, Chips, CURRENCIES, Explain, kgs, pcts, Row, unitPrice, type Cur } from '../../../intelligence/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, Loading, OnlineOnly, Screen, Subtitle, Tag } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface SupplierStats {
  deliveries: number; kg: string; avg_price: string | null; avg_humidity: string | null; quality: { bonne: string; moyenne: string; mauvaise: string };
  active_weeks: number; period_weeks: number; advances_given: string; advances_settled: string; cancelled: number; delivery_gaps: number; gap_kg: string; last_delivery: string | null;
}
interface SupplierRow { id: string; code: string; name: string; stats: SupplierStats; incidents: number; score: string | null; note: string | null }
interface SuppliersResult { currency: string; company_avg_price: string | null; suppliers: SupplierRow[]; note: string }

/** Analyse des fournisseurs (Prompt 11 §6) : aucune note sur des données insuffisantes. */
export default function IntelSuppliersScreen() {
  const { companyId, active } = useActiveCompany();
  const { isOnline } = useSync();
  const [currency, setCurrency] = useState<Cur>(active.default_currency === 'CDF' ? 'CDF' : 'USD');
  const d = useAnalyticsRpc<SuppliersResult>('intelligence_suppliers', { p_company: companyId, p_currency: currency });
  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const x = d.data;
  return (
    <Screen>
      <Card>
        <Availability offline={false} />
        <Chips options={CURRENCIES} value={currency} onChange={setCurrency} />
        {x ? <Row label="Prix moyen de l’entreprise (12 mois)" value={unitPrice(x.company_avg_price, x.currency)} /> : null}
        {x ? <Explain>{x.note}</Explain> : null}
      </Card>
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      {d.loading && !x ? <Loading /> : null}
      {x && !x.suppliers.length ? <Banner kind="info">Aucune livraison validée sur les 12 derniers mois.</Banner> : null}
      {x?.suppliers.map((s) => {
        const sc = s.score === null ? null : Number(s.score);
        return (
          <Card key={s.id}>
            <Subtitle>{s.name} · {s.code}</Subtitle>
            {sc === null ? <Tag label="Pas de note : moins de 3 livraisons" /> : <Tag label={`Note ${s.score} / 100`} tone={sc >= 70 ? 'success' : sc >= 50 ? 'info' : 'warning'} />}
            <Row label="Livraisons · kg livrés" value={`${s.stats.deliveries} · ${kgs(s.stats.kg)}`} />
            <Row label="Prix moyen" value={unitPrice(s.stats.avg_price, x.currency)} />
            <Row label="Humidité moyenne" value={pcts(s.stats.avg_humidity)} />
            <Row label="Qualité bonne / moyenne / mauvaise (kg)" value={`${s.stats.quality.bonne} / ${s.stats.quality.moyenne} / ${s.stats.quality.mauvaise}`} />
            <Row label="Régularité (semaines avec livraison)" value={`${s.stats.active_weeks} / ${s.stats.period_weeks}`} />
            <Row label="Avances données · régularisées" value={`${amount(s.stats.advances_given, x.currency)} · ${amount(s.stats.advances_settled, x.currency)}`} />
            <Row label="Achats annulés · écarts de livraison" value={`${s.stats.cancelled} · ${s.stats.delivery_gaps} (${kgs(s.stats.gap_kg)})`} />
            {s.note ? <Explain>{s.note}</Explain> : null}
          </Card>
        );
      })}
    </Screen>
  );
}
