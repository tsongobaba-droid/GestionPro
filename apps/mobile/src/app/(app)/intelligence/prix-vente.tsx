import { salePriceSimulation, type SalePriceResult } from '@cacao/core';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { amount, Availability, Chips, CURRENCIES, Explain, NumField, pcts, Row, toNum, unitPrice, useForm, useIntelContext, type Cur } from '../../../intelligence/components';
import { Banner, Card, Screen, Subtitle } from '../../../ui/components';
import { BarChart } from '../../../analytics/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Simulateur de prix de vente (Prompt 11 §9) — hors connexion. */
export default function SalePriceScreen() {
  const { active } = useActiveCompany();
  const [currency, setCurrency] = useState<Cur>(active.default_currency === 'CDF' ? 'CDF' : 'USD');
  const { ctx } = useIntelContext(currency);
  const { f, set } = useForm({ dry: '', cost: '', fees: '', transport: '', target: '', prices: '' });
  const dry = toNum(f.dry), cost = toNum(f.cost);
  const prices = f.prices.split(/[;\s]+/).map((p) => toNum(p)).filter((p): p is string => p !== null).slice(0, 6);
  let r: SalePriceResult | null = null;
  let error: string | null = null;
  if (dry && cost) {
    try { r = salePriceSimulation({ dryKg: dry, costPerKg: cost, saleFees: toNum(f.fees), transportToClient: toNum(f.transport), prices, targetProfit: toNum(f.target) }); }
    catch (e) { error = e instanceof Error ? e.message : String(e); }
  }
  return (
    <Screen>
      <Card>
        <Availability offline />
        <Chips options={CURRENCIES} value={currency} onChange={setCurrency} />
        <NumField label="Quantité sèche à vendre (kg)" value={f.dry} onChange={set('dry')} />
        <NumField label="Coût de revient du kg sec" value={f.cost} onChange={set('cost')} />
        <NumField label="Frais de vente" value={f.fees} onChange={set('fees')} />
        <NumField label="Transport jusqu’au client" value={f.transport} onChange={set('transport')} />
        <NumField label="Bénéfice visé (facultatif)" value={f.target} onChange={set('target')} />
        <NumField label="Prix à comparer (séparés par un espace)" value={f.prices} onChange={set('prices')} hint={ctx?.avg_sale_price_90d ? `ex. ${ctx.avg_sale_price_90d}` : 'ex. 4,5 5 5,5'} />
      </Card>
      {error ? <Banner kind="error">{error}</Banner> : null}
      {r ? (
        <>
          <Card>
            <Subtitle>Prix minimum et prix pour votre objectif</Subtitle>
            <Row label="Coût total à couvrir" value={amount(r.totalCost, currency)} />
            <Row label="Prix minimum (sans perte)" value={unitPrice(r.minPrice, currency)} strong />
            {r.priceForTarget ? <Row label="Prix pour le bénéfice visé" value={unitPrice(r.priceForTarget, currency)} strong /> : null}
            <Explain>Prix minimum = coût total ÷ kg secs. Prix pour l’objectif = (coût total + bénéfice visé) ÷ kg secs.</Explain>
          </Card>
          {r.rows.length ? (
            <Card>
              <Subtitle>Comparaison des prix</Subtitle>
              <BarChart bars={r.rows.map((x) => ({ label: unitPrice(x.price, currency), value: Number(x.profit), display: amount(x.profit, currency) }))} />
              {r.rows.map((x) => (
                <Row key={x.price} label={`${unitPrice(x.price, currency)} → CA ${amount(x.revenue, currency)}`} value={`${amount(x.profit, currency)} (${pcts(x.profitPct)})`} />
              ))}
              <Explain>Bénéfice = CA − coût total. Une vente sous le prix minimum fait perdre de l’argent.</Explain>
            </Card>
          ) : <Banner kind="info">Ajoutez un ou plusieurs prix à comparer.</Banner>}
        </>
      ) : null}
    </Screen>
  );
}
