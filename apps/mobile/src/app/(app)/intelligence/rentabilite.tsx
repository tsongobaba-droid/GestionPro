import { assessRisk, dec, recommend, simulatePurchase, type PurchaseSimulation } from '@cacao/core';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import {
  amount, Availability, Chips, ContextInfo, CURRENCIES, Explain, kgs, NumField, pcts, RecommendationsCard, ResultBlock, RiskCard, Row, THEORETICAL_NOTE, toNum,
  unitPrice, useForm, useIntelContext, useSaveSimulation, Verdict, type Cur,
} from '../../../intelligence/components';
import { useLocal, useRefs } from '../../../purchases/refs';
import { listSuppliers } from '../../../purchases/store';
import { Banner, Button, Card, Choice, Field, Screen, Subtitle, Toggle } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Calculateur de rentabilité avant achat (Prompt 11 §1, §4, §14) — fonctionne hors connexion. */
export default function ProfitabilityCalculator() {
  const { companyId, active } = useActiveCompany();
  const { activeZones } = useRefs(companyId);
  const suppliers = useLocal((d) => listSuppliers(d, companyId), [], [companyId]).filter((s) => s.status === 'active');
  const [currency, setCurrency] = useState<Cur>(active.default_currency === 'CDF' ? 'CDF' : 'USD');
  const { ctx, at } = useIntelContext(currency);
  const { f, set } = useForm({ zone: '', supplier: '', wet: '', moisture: '', target: '8', price: '', transport: '', drying: '', handling: '', storage: '', other: '',
    sale: '', minProfit: '', quality: 'bonne', title: '' });
  const [useHistory, setUseHistory] = useState(true);
  const [saved, setSaved] = useState<string | null>(null);
  const save = useSaveSimulation();

  const zone = activeZones.find((z) => z.id === f.zone);
  const transportHint = zone?.transport_cost_per_kg && zone.transport_currency === currency && toNum(f.wet)
    ? dec(zone.transport_cost_per_kg).times(toNum(f.wet) as string).toFixed(2) : null;
  const factor = useHistory ? ctx?.correction.factor ?? null : null;
  const saleInput = toNum(f.sale);
  let sim: PurchaseSimulation | null = null;
  let error: string | null = null;
  const wet = toNum(f.wet), m = toNum(f.moisture), target = toNum(f.target), price = toNum(f.price);
  if (wet && m && target && price) {
    try {
      sim = simulatePurchase({ wetKg: wet, moisturePct: m, targetMoisturePct: target, unitPrice: price, yieldFactor: factor, salePrice: saleInput, minProfit: toNum(f.minProfit),
        costs: { transport: toNum(f.transport) ?? transportHint, drying: toNum(f.drying), handling: toNum(f.handling), storage: toNum(f.storage), other: toNum(f.other) } });
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
  }
  const risk = sim ? assessRisk({ moisturePct: m, proposedPrice: price, maxPrice: sim.maxPrice, transportCost: toNum(f.transport) ?? transportHint, totalCost: sim.totalCost,
    purchaseAmount: sim.purchaseAmount, otherCosts: sim.otherCosts, historicalYieldFactor: ctx?.correction.factor ?? null,
    quality: f.quality as 'bonne' | 'moyenne' | 'mauvaise' | 'incertaine', salePriceKnown: !!saleInput,
    cashNeeded: sim.totalCost, cashAvailable: ctx?.capacity?.max_for_purchase ?? null }) : null;
  const recs = sim && risk && price ? recommend(sim, risk, { proposedPrice: price, correction: ctx?.correction.factor ? { ...ctx.correction, dispersionPct: ctx.correction.dispersion_pct ?? null } : null,
    zoneAvgPrice: null }) : [];

  async function onSave() {
    if (!sim || !risk) return;
    await save({ kind: 'purchase', title: f.title || null, zone_id: f.zone || null, supplier_id: f.supplier || null, quantity_kg: wet, moisture_pct: m, target_moisture: target,
      unit_price: price, currency, costs_total: sim.otherCosts, sale_price: saleInput, yield_pct: sim.yieldPct, yield_source: sim.yieldSource,
      predicted_dry_kg: sim.dryKgUsed, predicted_cost_per_kg: sim.costPerDryKg, predicted_profit: sim.profit, risk_level: risk.level,
      inputs: { ...f, currency, useHistory }, results: { ...sim, recommendation: recs[0]?.code ?? null } });
    setSaved('Simulation enregistrée sur ce téléphone. Elle sera envoyée à la prochaine synchronisation (privée : vous seul la voyez).');
  }

  return (
    <Screen>
      <Card>
        <Availability offline />
        <Subtitle>Le lot proposé</Subtitle>
        <Chips options={CURRENCIES} value={currency} onChange={setCurrency} />
        {activeZones.length ? <Choice options={[{ value: '', label: 'Zone : non précisée' }, ...activeZones.map((z) => ({ value: z.id, label: z.name }))]} value={f.zone} onChange={set('zone')} /> : null}
        {suppliers.length ? <Choice options={[{ value: '', label: 'Fournisseur : non précisé' }, ...suppliers.slice(0, 30).map((s) => ({ value: s.id, label: s.name }))]} value={f.supplier} onChange={set('supplier')} /> : null}
        <NumField label="Quantité humide (kg)" value={f.wet} onChange={set('wet')} />
        <NumField label="Humidité mesurée (%)" value={f.moisture} onChange={set('moisture')} />
        <NumField label="Humidité cible (%)" value={f.target} onChange={set('target')} />
        <NumField label={`Prix d’achat proposé (${currency === 'CDF' ? 'FC' : currency}/kg)`} value={f.price} onChange={set('price')} />
        <Choice options={[{ value: 'bonne', label: 'Qualité bonne' }, { value: 'moyenne', label: 'Qualité moyenne' }, { value: 'mauvaise', label: 'Qualité mauvaise' },
          { value: 'incertaine', label: 'Qualité incertaine (non vérifiée)' }]} value={f.quality} onChange={set('quality')} />
      </Card>
      <Card>
        <Subtitle>Frais prévus</Subtitle>
        <NumField label="Transport" value={f.transport} onChange={set('transport')} hint={transportHint ? `Zone : ${transportHint}` : undefined} />
        <NumField label="Séchage" value={f.drying} onChange={set('drying')} />
        <NumField label="Chargement / déchargement" value={f.handling} onChange={set('handling')} />
        <NumField label="Stockage" value={f.storage} onChange={set('storage')} />
        <NumField label="Autres frais" value={f.other} onChange={set('other')} />
        <NumField label="Prix de vente estimé du kg sec" value={f.sale} onChange={set('sale')} hint={ctx?.avg_sale_price_90d ? `Moyenne 90 j : ${ctx.avg_sale_price_90d}` : undefined} />
        <NumField label="Bénéfice minimum souhaité" value={f.minProfit} onChange={set('minProfit')} />
        <Toggle label="Corriger avec mon historique de séchage" value={useHistory} onChange={setUseHistory}
          hint={ctx?.correction.factor ? `${ctx.correction.explanation}` : ctx?.correction.explanation ?? 'Historique non disponible sur ce téléphone.'} />
        <ContextInfo at={at} />
      </Card>
      {error ? <Banner kind="error">{error}</Banner> : null}
      {!sim && !error ? <Banner kind="info">Saisissez la quantité, l’humidité, l’humidité cible et le prix pour voir le résultat.</Banner> : null}
      {sim ? (
        <>
          <Verdict label={sim.profit === null ? 'Coût de revient estimé du kg sec' : dec(sim.profit).lt(0) ? 'Perte estimée' : 'Bénéfice estimé'}
                   value={sim.profit === null ? unitPrice(sim.costPerDryKg, currency) : amount(sim.profit, currency)} good={sim.profit === null ? null : dec(sim.profit).gte(0)}
                   detail={sim.profit === null ? 'Indiquez le prix de vente prévu pour connaître le bénéfice.' : sim.maxPrice ? `Prix d’achat maximum conseillé : ${unitPrice(sim.maxPrice, currency)}` : null} />
          <ResultBlock nature="theoretical">
            <Row label="Poids sec" value={kgs(sim.theoreticalDryKg)} strong />
            <Row label="Perte de poids" value={kgs(sim.theoreticalLossKg)} />
            <Explain>Poids sec = poids humide × (100 − humidité mesurée) ÷ (100 − humidité cible).</Explain>
          </ResultBlock>
          <ResultBlock nature="estimated">
            <Row label={sim.yieldSource === 'corrected' ? 'Poids sec, corrigé par vos séchages' : 'Poids sec utilisé (théorique)'} value={kgs(sim.dryKgUsed)} strong />
            <Row label="Rendement" value={pcts(sim.yieldPct)} />
            <Row label="Achat du cacao" value={amount(sim.purchaseAmount, currency)} />
            <Row label="Transport, séchage et autres frais" value={amount(sim.otherCosts, currency)} />
            <Row label="Coût total" value={amount(sim.totalCost, currency)} strong />
            <Row label="Coût de revient du kg sec" value={unitPrice(sim.costPerDryKg, currency)} strong />
            <Row label="Recette prévue" value={amount(sim.revenue, currency)} />
            <Row label="Bénéfice prévu" value={`${amount(sim.profit, currency)}${sim.profitPct ? ` (${pcts(sim.profitPct)})` : ''}`} strong />
            <Row label="Prix d’achat maximum conseillé" value={unitPrice(sim.maxPrice, currency)} strong />
            {sim.missing.map((x) => <Banner key={x} kind="warning">{x}</Banner>)}
            <Explain>{THEORETICAL_NOTE}</Explain>
          </ResultBlock>
          <Explain>Résultat réel : il apparaîtra dans l’historique des simulations, une fois le lot séché, pesé et vendu.</Explain>
          {risk ? <RiskCard risk={risk} /> : null}
          <RecommendationsCard recs={recs} />
          <Card>
            <Field label="Nom de la simulation (facultatif)" value={f.title} onChangeText={set('title')} />
            <Button label="💾 Enregistrer la simulation" onPress={() => void onSave()} />
            {saved ? <Banner kind="success">{saved}</Banner> : null}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
