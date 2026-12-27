import { assessRisk } from '@cacao/core';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { Availability, Chips, CURRENCIES, Explain, NumField, RiskCard, toNum, useForm, useIntelContext, type Cur } from '../../../intelligence/components';
import { Card, Choice, Screen, Toggle } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Analyse des risques avant achat (Prompt 11 §4) — hors connexion ; un facteur sans donnée n'est pas évalué. */
export default function RiskScreen() {
  const { active } = useActiveCompany();
  const [currency, setCurrency] = useState<Cur>(active.default_currency === 'CDF' ? 'CDF' : 'USD');
  const { ctx } = useIntelContext(currency);
  const { f, set } = useForm({ moisture: '', price: '', max: '', transport: '', total: '', purchase: '', other: '', quality: '', incidents: '', deliveries: '', cash: '' });
  const [saleKnown, setSaleKnown] = useState(true);
  const risk = assessRisk({
    moisturePct: toNum(f.moisture), proposedPrice: toNum(f.price), maxPrice: toNum(f.max), transportCost: toNum(f.transport), totalCost: toNum(f.total),
    purchaseAmount: toNum(f.purchase), otherCosts: toNum(f.other), historicalYieldFactor: ctx?.correction.factor ?? null,
    quality: (f.quality || null) as 'bonne' | 'moyenne' | 'mauvaise' | 'incertaine' | null,
    supplierIncidents: toNum(f.incidents) ? Number(toNum(f.incidents)) : null, supplierDeliveries: toNum(f.deliveries) ? Number(toNum(f.deliveries)) : null,
    salePriceKnown: saleKnown, cashNeeded: toNum(f.cash), cashAvailable: ctx?.capacity?.max_for_purchase ?? null,
  });
  return (
    <Screen>
      <Card>
        <Availability offline />
        <Chips options={CURRENCIES} value={currency} onChange={setCurrency} />
        <NumField label="Humidité mesurée (%)" value={f.moisture} onChange={set('moisture')} />
        <NumField label="Prix proposé (/kg)" value={f.price} onChange={set('price')} />
        <NumField label="Prix maximum calculé (/kg)" value={f.max} onChange={set('max')} />
        <NumField label="Coût du transport" value={f.transport} onChange={set('transport')} />
        <NumField label="Coût total prévu" value={f.total} onChange={set('total')} />
        <NumField label="Montant d’achat" value={f.purchase} onChange={set('purchase')} />
        <NumField label="Frais supplémentaires" value={f.other} onChange={set('other')} />
        <Choice options={[{ value: '', label: 'Qualité : non renseignée' }, { value: 'bonne', label: 'Bonne' }, { value: 'moyenne', label: 'Moyenne' },
          { value: 'mauvaise', label: 'Mauvaise' }, { value: 'incertaine', label: 'Incertaine' }]} value={f.quality} onChange={set('quality')} />
        <NumField label="Incidents du fournisseur (litiges, annulations)" value={f.incidents} onChange={set('incidents')} />
        <NumField label="Livraisons passées du fournisseur" value={f.deliveries} onChange={set('deliveries')} />
        <Toggle label="Le prix de vente est connu" value={saleKnown} onChange={setSaleKnown} />
        <NumField label="Argent nécessaire pour cet achat" value={f.cash} onChange={set('cash')} />
        <Explain>{ctx?.capacity ? `Trésorerie mobilisable copiée : ${ctx.capacity.max_for_purchase} ${currency}.` : 'Trésorerie non copiée sur ce téléphone (connexion ou droit financier nécessaire).'}</Explain>
      </Card>
      <RiskCard risk={risk} />
    </Screen>
  );
}
