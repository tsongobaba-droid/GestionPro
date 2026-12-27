import { breakEven, type BreakEvenResult } from '@cacao/core';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { amount, Availability, Chips, CURRENCIES, Explain, kgs, NumField, Row, toNum, unitPrice, useForm, useSaveSimulation, type Cur } from '../../../intelligence/components';
import { Banner, Button, Card, Screen, Subtitle } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Seuil de rentabilité (Prompt 11 §10) — coûts fixes / variables, hypothèses expliquées, hors connexion. */
export default function BreakEvenScreen() {
  const { active } = useActiveCompany();
  const [currency, setCurrency] = useState<Cur>(active.default_currency === 'CDF' ? 'CDF' : 'USD');
  const { f, set } = useForm({ fixed: '', variable: '', qty: '', sale: '', target: '' });
  const [saved, setSaved] = useState(false);
  const save = useSaveSimulation();
  let r: BreakEvenResult | null = null;
  let error: string | null = null;
  const fixed = toNum(f.fixed), vc = toNum(f.variable), q = toNum(f.qty);
  if (fixed && vc && q) {
    try { r = breakEven({ fixedCosts: fixed, variableCostPerKg: vc, quantityKg: q, salePrice: toNum(f.sale), targetProfit: toNum(f.target) }); }
    catch (e) { error = e instanceof Error ? e.message : String(e); }
  }
  return (
    <Screen>
      <Card>
        <Availability offline />
        <Chips options={CURRENCIES} value={currency} onChange={setCurrency} />
        <NumField label="Coûts fixes (loyer, salaires, gardiennage…)" value={f.fixed} onChange={set('fixed')} />
        <NumField label="Coût variable par kg sec (achat, séchage, transport)" value={f.variable} onChange={set('variable')} />
        <NumField label="Quantité prévue (kg secs)" value={f.qty} onChange={set('qty')} />
        <NumField label="Prix de vente prévu (/kg)" value={f.sale} onChange={set('sale')} />
        <NumField label="Bénéfice visé (facultatif)" value={f.target} onChange={set('target')} />
      </Card>
      {error ? <Banner kind="error">{error}</Banner> : null}
      {r ? (
        <Card>
          <Subtitle>Seuil de rentabilité</Subtitle>
          <Row label="Prix minimum de vente" value={unitPrice(r.minPrice, currency)} strong />
          {r.priceForTarget && toNum(f.target) ? <Row label="Prix pour le bénéfice visé" value={unitPrice(r.priceForTarget, currency)} /> : null}
          <Row label="Marge par kg (prix − coût variable)" value={unitPrice(r.unitMargin, currency)} />
          <Row label="Quantité minimale à vendre" value={r.minQuantityKg ? kgs(r.minQuantityKg) : 'impossible à ce prix'} strong />
          <Row label="Chiffre d’affaires nécessaire" value={amount(r.revenueNeeded, currency)} />
          <Row label="Dépenses fixes supportables" value={amount(r.supportableFixedCosts, currency)} />
          <Row label="Bénéfice au-delà du seuil" value={amount(r.profit, currency)} strong />
          <Explain>{r.explanation}</Explain>
          <Explain>Hypothèses : prix et coûts variables constants sur toute la quantité, aucune perte supplémentaire.</Explain>
          <Button label="💾 Enregistrer" variant="secondary" onPress={() => void save({ kind: 'break_even', currency, quantity_kg: q, sale_price: toNum(f.sale),
            predicted_profit: r?.profit, inputs: { ...f, currency }, results: r }).then(() => setSaved(true))} />
          {saved ? <Banner kind="success">Enregistré (envoi à la prochaine synchronisation).</Banner> : null}
        </Card>
      ) : null}
    </Screen>
  );
}
