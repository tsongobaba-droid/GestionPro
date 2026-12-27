import { dec, DECISION_LABELS, maxPurchasePrice, theoreticalDrying, type MaxPriceResult } from '@cacao/core';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import {
  amount, Availability, Chips, ContextInfo, CURRENCIES, Explain, kgs, NumField, Row, toNum, unitPrice, useForm, useIntelContext, useSaveSimulation, type Cur,
} from '../../../intelligence/components';
import { Banner, Button, Card, Screen, Subtitle, Tag } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Prix maximum d'achat (Prompt 11 §2) — hors connexion. */
export default function MaxPriceScreen() {
  const { active } = useActiveCompany();
  const [currency, setCurrency] = useState<Cur>(active.default_currency === 'CDF' ? 'CDF' : 'USD');
  const { ctx, at } = useIntelContext(currency);
  const { f, set } = useForm({ wet: '', mode: 'moisture', moisture: '', target: '8', dry: '', sale: '', costs: '', minProfit: '', proposed: '' });
  const [saved, setSaved] = useState(false);
  const save = useSaveSimulation();
  let r: MaxPriceResult | null = null;
  let error: string | null = null;
  const wet = toNum(f.wet), sale = toNum(f.sale);
  try {
    let dry = toNum(f.dry);
    if (f.mode === 'moisture' && wet && toNum(f.moisture) && toNum(f.target)) {
      dry = theoreticalDrying(wet, toNum(f.moisture) as string, toNum(f.target) as string).finalWeightKg;
      if (ctx?.correction.factor) dry = dec(dry).times(ctx.correction.factor).toFixed(3);
    }
    if (wet && sale && dry) r = maxPurchasePrice({ wetKg: wet, dryKg: dry, salePrice: sale, otherCosts: toNum(f.costs), minProfit: toNum(f.minProfit), proposedPrice: toNum(f.proposed) });
  } catch (e) { error = e instanceof Error ? e.message : String(e); }
  const tone = r?.decision === 'buy' ? 'success' : r?.decision === 'negotiate' ? 'warning' : 'danger';
  return (
    <Screen>
      <Card>
        <Availability offline />
        <Chips options={CURRENCIES} value={currency} onChange={setCurrency} />
        <NumField label="Quantité humide (kg)" value={f.wet} onChange={set('wet')} />
        <Chips options={[{ value: 'moisture', label: 'Avec l’humidité' }, { value: 'dry', label: 'Poids sec connu' }]} value={f.mode} onChange={set('mode')} />
        {f.mode === 'moisture' ? (
          <>
            <NumField label="Humidité mesurée (%)" value={f.moisture} onChange={set('moisture')} />
            <NumField label="Humidité cible (%)" value={f.target} onChange={set('target')} />
            {ctx?.correction.factor ? <Explain>Poids sec corrigé par votre historique (× {ctx.correction.factor}).</Explain> : null}
          </>
        ) : <NumField label="Poids sec prévu (kg)" value={f.dry} onChange={set('dry')} />}
        <NumField label="Prix de vente prévu du kg sec" value={f.sale} onChange={set('sale')} hint={ctx?.avg_sale_price_90d ? `Moyenne 90 j : ${ctx.avg_sale_price_90d}` : undefined} />
        <NumField label="Autres coûts (transport, séchage…)" value={f.costs} onChange={set('costs')} />
        <NumField label="Bénéfice minimum souhaité" value={f.minProfit} onChange={set('minProfit')} />
        <NumField label="Prix proposé par le vendeur (facultatif)" value={f.proposed} onChange={set('proposed')} />
        <ContextInfo at={at} />
      </Card>
      {error ? <Banner kind="error">{error}</Banner> : null}
      {r ? (
        <Card>
          <Subtitle>Prix maximum</Subtitle>
          <Row label="Poids sec prévu" value={kgs(r.dryKg)} />
          <Row label="Chiffre d’affaires prévisionnel" value={amount(r.revenue, currency)} />
          <Row label="Prix maximum d’achat" value={unitPrice(r.maxPrice, currency)} strong />
          {r.proposedPrice ? (
            <>
              <Row label="Prix proposé" value={unitPrice(r.proposedPrice, currency)} />
              <Row label="Écart (proposé − maximum)" value={unitPrice(r.gap, currency)} />
              <Row label="Bénéfice au prix proposé" value={amount(r.profitAtProposed, currency)} strong />
              {r.decision ? <Tag label={`Décision indicative : ${DECISION_LABELS[r.decision]}`} tone={tone} /> : null}
            </>
          ) : null}
          <Explain>Formule : {r.explanation}</Explain>
          <Explain>Exemple : 950 kg secs × 5 = 4 750 ; − 300 de frais − 500 de bénéfice = 3 950 ; ÷ 1 000 kg humides = 3,95 par kg.</Explain>
          <Button label="💾 Enregistrer" variant="secondary" onPress={() => void save({ kind: 'max_price', quantity_kg: wet, currency, sale_price: sale, unit_price: toNum(f.proposed),
            costs_total: toNum(f.costs), predicted_dry_kg: r?.dryKg, predicted_profit: r?.profitAtProposed, inputs: { ...f, currency }, results: r }).then(() => setSaved(true))} />
          {saved ? <Banner kind="success">Enregistré (envoi à la prochaine synchronisation).</Banner> : null}
        </Card>
      ) : null}
    </Screen>
  );
}
