import { theoreticalDrying } from '../drying/drying';
import { dec, toFixedString, type Dec, type DecimalInput } from '../money/decimal';

/**
 * CACAO PROFIT INTELLIGENCE (Prompt 11) : simulations d'achat, prix maximum, rendement corrigé,
 * seuil de rentabilité, prix de vente, risques, capacité d'achat, classement d'opportunités et recommandations.
 *
 * Calculs déterministes et vérifiables, utilisables HORS CONNEXION. Aucune valeur inventée :
 * une donnée absente donne null et la limite est expliquée. Une estimation n'est jamais une garantie.
 * Tous les montants d'une même simulation sont dans UNE devise (pas d'addition FC + USD).
 */

const money = (v: Dec) => toFixedString(v, 2);
const price = (v: Dec) => toFixedString(v, 4);
const kg = (v: Dec) => toFixedString(v, 3);
const pctOf = (part: Dec, whole: Dec) => (whole.isZero() ? null : toFixedString(part.div(whole).times(100), 2));
const opt = (v: DecimalInput | null | undefined) => (v === null || v === undefined || v === '' ? null : dec(v));

export const CONFIDENCE_LABELS = { none: 'Aucune (théorique seulement)', low: 'Faible', medium: 'Moyenne', high: 'Élevée' } as const;
export type Confidence = keyof typeof CONFIDENCE_LABELS;

// ---------------------------------------------------------------------
// 7–8. Rendement : théorique, corrigé par l'historique, réel
// ---------------------------------------------------------------------
export interface YieldHistoryLot { initialKg: DecimalInput; theoreticalFinalKg: DecimalInput | null; finalKg: DecimalInput | null }
export interface YieldCorrection {
  /** Facteur = Σ poids sec réel ÷ Σ poids sec théorique (lots terminés avec un poids théorique). */
  factor: string | null; lots: number; confidence: Confidence; dispersionPct: string | null; explanation: string;
}
export const MIN_LOTS_FOR_CORRECTION = 3;

/** Correction issue des lots réels de l'entreprise ; moins de 3 lots → théorique seulement (limite affichée). */
export function yieldCorrection(history: readonly YieldHistoryLot[]): YieldCorrection {
  const usable = history.filter((l) => l.theoreticalFinalKg !== null && l.finalKg !== null && dec(l.theoreticalFinalKg as DecimalInput).gt(0));
  if (usable.length < MIN_LOTS_FOR_CORRECTION) {
    return { factor: null, lots: usable.length, confidence: 'none', dispersionPct: null,
      explanation: `Seulement ${usable.length} lot(s) terminé(s) avec un poids théorique : l’estimation utilise la formule théorique uniquement.` };
  }
  let th = dec(0);
  let real = dec(0);
  for (const l of usable) {
    th = th.plus(l.theoreticalFinalKg as DecimalInput);
    real = real.plus(l.finalKg as DecimalInput);
  }
  const factor = real.div(th);
  // Dispersion : écart-type des ratios par lot, pondéré par le poids théorique, en % du facteur.
  let v = dec(0);
  for (const l of usable) {
    const r = dec(l.finalKg as DecimalInput).div(l.theoreticalFinalKg as DecimalInput);
    v = v.plus(r.minus(factor).pow(2).times(l.theoreticalFinalKg as DecimalInput));
  }
  const disp = v.div(th).sqrt().div(factor).times(100);
  const confidence: Confidence = usable.length >= 10 && disp.lte(5) ? 'high' : usable.length >= 5 && disp.lte(10) ? 'medium' : 'low';
  return {
    factor: toFixedString(factor, 4), lots: usable.length, confidence, dispersionPct: toFixedString(disp, 2),
    explanation: `Sur ${usable.length} lot(s), le poids sec réel a représenté ${toFixedString(factor.times(100), 2)} % du poids théorique (dispersion ${toFixedString(disp, 2)} %).`,
  };
}

export interface YieldForecast {
  theoreticalKg: string; theoreticalLossKg: string; correctedKg: string | null; realKg: string | null;
  theoreticalVsCorrectedKg: string | null; theoreticalVsRealKg: string | null; correction: YieldCorrection; note: string;
}
/** Trois niveaux distincts : théorique (formule), estimation corrigée (historique), réel (après pesée). */
export function yieldForecast(wetKg: DecimalInput, moisturePct: DecimalInput, targetPct: DecimalInput, history: readonly YieldHistoryLot[] = [], realKg?: DecimalInput | null): YieldForecast {
  const t = theoreticalDrying(wetKg, moisturePct, targetPct);
  const correction = yieldCorrection(history);
  const corrected = correction.factor ? dec(t.finalWeightKg).times(correction.factor) : null;
  const real = opt(realKg);
  return {
    theoreticalKg: t.finalWeightKg, theoreticalLossKg: t.lossKg, correctedKg: corrected ? kg(corrected) : null, realKg: real ? kg(real) : null,
    theoreticalVsCorrectedKg: corrected ? kg(corrected.minus(t.finalWeightKg)) : null, theoreticalVsRealKg: real ? kg(real.minus(t.finalWeightKg)) : null,
    correction,
    note: 'Calcul théorique (conservation de la matière sèche). Les pertes réelles peuvent différer : impuretés, fèves défectueuses, manutention et conditions de séchage. Une estimation n’est pas une certitude.',
  };
}

// ---------------------------------------------------------------------
// 1. Rentabilité avant achat
// ---------------------------------------------------------------------
export interface PurchaseCosts { transport?: DecimalInput | null; drying?: DecimalInput | null; handling?: DecimalInput | null; storage?: DecimalInput | null; other?: DecimalInput | null }
export interface PurchaseSimulationInput {
  wetKg: DecimalInput; moisturePct: DecimalInput; targetMoisturePct: DecimalInput; unitPrice: DecimalInput;
  costs?: PurchaseCosts; salePrice?: DecimalInput | null; minProfit?: DecimalInput | null;
  /** Facteur de correction du rendement (historique) ; absent = rendement théorique. */
  yieldFactor?: DecimalInput | null;
}
export interface PurchaseSimulation {
  purchaseAmount: string; theoreticalDryKg: string; theoreticalLossKg: string; dryKgUsed: string; yieldSource: 'theoretical' | 'corrected';
  yieldPct: string; otherCosts: string; totalCost: string; costPerDryKg: string | null; revenue: string | null; margin: string | null;
  profit: string | null; profitPct: string | null; maxPrice: string | null; missing: string[];
}
export function sumCosts(c: PurchaseCosts = {}): Dec {
  return [c.transport, c.drying, c.handling, c.storage, c.other].reduce<Dec>((s, v) => s.plus(opt(v) ?? 0), dec(0));
}

/**
 * Montant d'achat = kg humides × prix ; coût total = achat + frais ; coût du kg sec = coût total ÷ kg secs ;
 * chiffre d'affaires = kg secs × prix de vente ; marge = CA − achat ; bénéfice = CA − coût total ;
 * prix maximal conseillé = (CA − frais − bénéfice minimum) ÷ kg humides.
 */
export function simulatePurchase(i: PurchaseSimulationInput): PurchaseSimulation {
  const wet = dec(i.wetKg);
  if (wet.lte(0)) throw new RangeError('La quantité humide doit être positive.');
  if (dec(i.unitPrice).lt(0)) throw new RangeError('Le prix d’achat ne peut pas être négatif.');
  const t = theoreticalDrying(wet, i.moisturePct, i.targetMoisturePct);
  const factor = opt(i.yieldFactor);
  const dry = factor ? dec(t.finalWeightKg).times(factor) : dec(t.finalWeightKg);
  const purchase = wet.times(i.unitPrice);
  const other = sumCosts(i.costs);
  const total = purchase.plus(other);
  const sale = opt(i.salePrice);
  const revenue = sale ? dry.times(sale) : null;
  const profit = revenue ? revenue.minus(total) : null;
  const minProfit = opt(i.minProfit) ?? dec(0);
  const missing: string[] = [];
  if (!sale) missing.push('Prix de vente du cacao sec non renseigné : chiffre d’affaires, bénéfice et prix maximum non calculés.');
  return {
    purchaseAmount: money(purchase), theoreticalDryKg: t.finalWeightKg, theoreticalLossKg: t.lossKg, dryKgUsed: kg(dry),
    yieldSource: factor ? 'corrected' : 'theoretical', yieldPct: toFixedString(dry.div(wet).times(100), 2),
    otherCosts: money(other), totalCost: money(total), costPerDryKg: dry.gt(0) ? price(total.div(dry)) : null,
    revenue: revenue ? money(revenue) : null, margin: revenue ? money(revenue.minus(purchase)) : null,
    profit: profit ? money(profit) : null, profitPct: revenue && profit ? pctOf(profit, revenue) : null,
    maxPrice: revenue ? price(revenue.minus(other).minus(minProfit).div(wet)) : null, missing,
  };
}

// ---------------------------------------------------------------------
// 2. Prix maximum d'achat
// ---------------------------------------------------------------------
export interface MaxPriceInput {
  wetKg: DecimalInput; salePrice: DecimalInput; otherCosts?: DecimalInput | null; minProfit?: DecimalInput | null;
  /** Poids sec prévu (kg) OU rendement prévu (%). */
  dryKg?: DecimalInput | null; yieldPct?: DecimalInput | null; proposedPrice?: DecimalInput | null;
}
export type Decision = 'buy' | 'negotiate' | 'refuse';
export const DECISION_LABELS: Record<Decision, string> = { buy: 'Acheter à ce prix', negotiate: 'Négocier le prix', refuse: 'Refuser ou renégocier fortement' };
export interface MaxPriceResult {
  dryKg: string; revenue: string; maxPrice: string; proposedPrice: string | null; gap: string | null; profitAtProposed: string | null;
  decision: Decision | null; explanation: string;
}
/** Prix maximum par kg humide = (chiffre d'affaires prévisionnel − autres coûts − bénéfice minimum) ÷ quantité humide. */
export function maxPurchasePrice(i: MaxPriceInput): MaxPriceResult {
  const wet = dec(i.wetKg);
  if (wet.lte(0)) throw new RangeError('La quantité humide doit être positive.');
  const dry = opt(i.dryKg) ?? (opt(i.yieldPct) ? wet.times(dec(i.yieldPct as DecimalInput)).div(100) : null);
  if (!dry) throw new RangeError('Indiquez le poids sec prévu ou le rendement prévu.');
  const revenue = dry.times(i.salePrice);
  const other = opt(i.otherCosts) ?? dec(0);
  const minProfit = opt(i.minProfit) ?? dec(0);
  const max = revenue.minus(other).minus(minProfit).div(wet);
  const proposed = opt(i.proposedPrice);
  let decision: Decision | null = null;
  if (proposed) decision = proposed.lte(max) ? 'buy' : proposed.lte(max.times('1.05')) ? 'negotiate' : 'refuse';
  return {
    dryKg: kg(dry), revenue: money(revenue), maxPrice: price(max), proposedPrice: proposed ? price(proposed) : null,
    gap: proposed ? price(proposed.minus(max)) : null,
    profitAtProposed: proposed ? money(revenue.minus(other).minus(proposed.times(wet))) : null,
    decision,
    explanation: `(${money(revenue)} de chiffre d’affaires − ${money(other)} de frais − ${money(minProfit)} de bénéfice minimum) ÷ ${kg(wet)} kg humides. Décision indicative : la décision finale vous appartient.`,
  };
}

// ---------------------------------------------------------------------
// 3. Scénarios
// ---------------------------------------------------------------------
export interface ScenarioResult extends PurchaseSimulation { name: string; rank: number | null }
export function compareScenarios(scenarios: readonly (PurchaseSimulationInput & { name: string })[]): ScenarioResult[] {
  const res = scenarios.map((s) => ({ ...simulatePurchase(s), name: s.name, rank: null as number | null }));
  const ranked = res.filter((r) => r.profit !== null).sort((a, b) => dec(b.profit as string).comparedTo(dec(a.profit as string)));
  ranked.forEach((r, n) => { r.rank = n + 1; });
  return res;
}

// ---------------------------------------------------------------------
// 9. Prix de vente
// ---------------------------------------------------------------------
export interface SalePriceInput { dryKg: DecimalInput; costPerKg: DecimalInput; saleFees?: DecimalInput | null; transportToClient?: DecimalInput | null; prices: readonly DecimalInput[]; targetProfit?: DecimalInput | null }
export interface SalePriceResult {
  totalCost: string; minPrice: string | null; priceForTarget: string | null;
  rows: { price: string; revenue: string; margin: string; profit: string; profitPct: string | null }[];
}
/** Prix minimum = coût total ÷ kg ; prix pour l'objectif = (coût total + bénéfice visé) ÷ kg. */
export function salePriceSimulation(i: SalePriceInput): SalePriceResult {
  const dry = dec(i.dryKg);
  const cocoa = dry.times(i.costPerKg);
  const total = cocoa.plus(opt(i.saleFees) ?? 0).plus(opt(i.transportToClient) ?? 0);
  const target = opt(i.targetProfit);
  return {
    totalCost: money(total), minPrice: dry.gt(0) ? price(total.div(dry)) : null,
    priceForTarget: dry.gt(0) && target ? price(total.plus(target).div(dry)) : null,
    rows: i.prices.map((p) => {
      const rev = dry.times(p);
      const profit = rev.minus(total);
      return { price: price(dec(p)), revenue: money(rev), margin: money(rev.minus(cocoa)), profit: money(profit), profitPct: pctOf(profit, rev) };
    }),
  };
}

// ---------------------------------------------------------------------
// 10. Seuil de rentabilité (coûts fixes / coûts variables)
// ---------------------------------------------------------------------
export interface BreakEvenInput { fixedCosts: DecimalInput; variableCostPerKg: DecimalInput; quantityKg: DecimalInput; salePrice?: DecimalInput | null; targetProfit?: DecimalInput | null }
export interface BreakEvenResult {
  minPrice: string | null; priceForTarget: string | null; minQuantityKg: string | null; revenueNeeded: string | null;
  supportableFixedCosts: string | null; profit: string | null; unitMargin: string | null; explanation: string;
}
export function breakEven(i: BreakEvenInput): BreakEvenResult {
  const fixed = dec(i.fixedCosts);
  const vc = dec(i.variableCostPerKg);
  const q = dec(i.quantityKg);
  const sale = opt(i.salePrice);
  const target = opt(i.targetProfit) ?? dec(0);
  const unit = sale ? sale.minus(vc) : null;
  const minQty = unit && unit.gt(0) ? fixed.div(unit) : null;
  return {
    minPrice: q.gt(0) ? price(fixed.plus(vc.times(q)).div(q)) : null,
    priceForTarget: q.gt(0) ? price(fixed.plus(vc.times(q)).plus(target).div(q)) : null,
    minQuantityKg: minQty ? kg(minQty) : null, revenueNeeded: minQty && sale ? money(minQty.times(sale)) : null,
    supportableFixedCosts: unit ? money(unit.times(q)) : null, profit: unit ? money(unit.times(q).minus(fixed)) : null, unitMargin: unit ? price(unit) : null,
    explanation: unit && unit.lte(0)
      ? 'Le prix de vente ne couvre pas le coût variable du kg : aucune quantité ne permet d’atteindre le seuil.'
      : 'Coûts fixes : frais qui ne dépendent pas de la quantité (loyer, salaires). Coûts variables : achat, séchage, transport par kg. Seuil = coûts fixes ÷ (prix − coût variable).',
  };
}

// ---------------------------------------------------------------------
// 4. Analyse des risques (aucun risque inventé sans donnée)
// ---------------------------------------------------------------------
export const RISK_LEVELS = ['low', 'moderate', 'high', 'very_high'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];
export const RISK_LABELS: Record<RiskLevel, string> = { low: 'Faible', moderate: 'Modéré', high: 'Élevé', very_high: 'Très élevé' };
export interface RiskInput {
  moisturePct?: DecimalInput | null; proposedPrice?: DecimalInput | null; maxPrice?: DecimalInput | null; transportCost?: DecimalInput | null; totalCost?: DecimalInput | null;
  purchaseAmount?: DecimalInput | null; otherCosts?: DecimalInput | null; historicalYieldFactor?: DecimalInput | null; quality?: 'bonne' | 'moyenne' | 'mauvaise' | 'incertaine' | null;
  supplierIncidents?: number | null; supplierDeliveries?: number | null; salePriceKnown?: boolean | null; cashNeeded?: DecimalInput | null; cashAvailable?: DecimalInput | null;
}
export interface RiskFactor { code: string; label: string; level: RiskLevel; explanation: string }
export interface RiskAssessment { level: RiskLevel | null; factors: RiskFactor[]; notEvaluated: string[]; explanation: string }

const band = (v: Dec, limits: [DecimalInput, DecimalInput, DecimalInput]): RiskLevel =>
  v.lte(limits[0]) ? 'low' : v.lte(limits[1]) ? 'moderate' : v.lte(limits[2]) ? 'high' : 'very_high';

export function assessRisk(i: RiskInput): RiskAssessment {
  const f: RiskFactor[] = [];
  const no: string[] = [];
  const m = opt(i.moisturePct);
  if (m) f.push({ code: 'moisture', label: 'Humidité', level: band(m, [10, 14, 18]), explanation: `Humidité mesurée ${toFixedString(m, 2)} % : plus elle est haute, plus le poids perdu au séchage est grand.` });
  else no.push('Humidité non mesurée');
  const p = opt(i.proposedPrice);
  const mx = opt(i.maxPrice);
  if (p && mx && mx.gt(0)) {
    const r = p.div(mx).times(100);
    f.push({ code: 'price', label: 'Prix d’achat', level: band(r, [90, 100, 105]), explanation: `Le prix proposé représente ${toFixedString(r, 1)} % du prix maximum calculé.` });
  } else no.push('Prix maximum non calculable (prix de vente inconnu)');
  const tr = opt(i.transportCost);
  const tot = opt(i.totalCost);
  if (tr && tot && tot.gt(0)) {
    const r = tr.div(tot).times(100);
    f.push({ code: 'transport', label: 'Transport', level: band(r, [5, 10, 20]), explanation: `Le transport pèse ${toFixedString(r, 1)} % du coût total.` });
  }
  const pa = opt(i.purchaseAmount);
  const oc = opt(i.otherCosts);
  if (pa && oc && pa.gt(0)) {
    const r = oc.div(pa).times(100);
    f.push({ code: 'extra_costs', label: 'Frais supplémentaires', level: band(r, [10, 20, 35]), explanation: `Les frais représentent ${toFixedString(r, 1)} % du montant d’achat.` });
  }
  const y = opt(i.historicalYieldFactor);
  if (y) {
    const lvl: RiskLevel = y.gte('0.98') ? 'low' : y.gte('0.95') ? 'moderate' : y.gte('0.90') ? 'high' : 'very_high';
    f.push({ code: 'yield', label: 'Rendement historique', level: lvl, explanation: `Vos lots ont donné ${toFixedString(y.times(100), 1)} % du poids sec théorique.` });
  } else no.push('Historique de rendement insuffisant (moins de 3 lots)');
  if (i.quality) {
    const lvl: RiskLevel = i.quality === 'bonne' ? 'low' : i.quality === 'moyenne' || i.quality === 'incertaine' ? 'moderate' : 'high';
    f.push({ code: 'quality', label: 'Qualité', level: lvl, explanation: i.quality === 'incertaine' ? 'Qualité non vérifiée : à contrôler avant l’achat.' : `Qualité déclarée : ${i.quality}.` });
  } else no.push('Qualité non renseignée');
  if (i.supplierIncidents !== null && i.supplierIncidents !== undefined && (i.supplierDeliveries ?? 0) >= 3) {
    const n = i.supplierIncidents;
    f.push({ code: 'supplier', label: 'Antécédents du fournisseur', level: n === 0 ? 'low' : n === 1 ? 'moderate' : n === 2 ? 'high' : 'very_high',
      explanation: `${n} incident(s) (achat annulé ou écart de livraison) sur ${i.supplierDeliveries} livraison(s).` });
  } else no.push('Historique du fournisseur insuffisant (moins de 3 livraisons) : aucune note attribuée');
  if (i.salePriceKnown === false) f.push({ code: 'sale_price', label: 'Prix de vente', level: 'high', explanation: 'Prix de vente non connu : le bénéfice ne peut pas être vérifié.' });
  const need = opt(i.cashNeeded);
  const avail = opt(i.cashAvailable);
  if (need && avail !== null) {
    const r = avail.lte(0) ? dec(1000) : need.div(avail).times(100);
    f.push({ code: 'liquidity', label: 'Trésorerie', level: band(r, [50, 80, 100]), explanation: avail.lte(0) ? 'Aucune trésorerie mobilisable.' : `L’achat mobiliserait ${toFixedString(r, 1)} % de la trésorerie disponible.` });
  } else no.push('Trésorerie non connue (connexion nécessaire)');
  const idx = f.length ? Math.max(...f.map((x) => RISK_LEVELS.indexOf(x.level))) : -1;
  const highs = f.filter((x) => x.level === 'high' || x.level === 'very_high').length;
  const level = idx < 0 ? null : RISK_LEVELS[Math.min(3, highs >= 3 ? Math.max(idx, 3) : idx)] ?? null;
  return { level, factors: f, notEvaluated: no,
    explanation: level ? `Niveau ${RISK_LABELS[level].toLowerCase()} : le facteur le plus défavorable détermine le niveau${highs >= 3 ? ' (3 facteurs élevés ou plus)' : ''}.` : 'Données insuffisantes pour évaluer le risque.' };
}

// ---------------------------------------------------------------------
// 11. Capacité d'achat (une devise à la fois ; créances non comptées)
// ---------------------------------------------------------------------
export interface CapacityInput {
  cash: DecimalInput; bank: DecimalInput; mobileMoney: DecimalInput; debtsDue: DecimalInput; budgetsRemaining: DecimalInput;
  plannedExpenses: DecimalInput; commitments: DecimalInput; receivables?: DecimalInput | null; safetyPct?: DecimalInput | null;
}
export interface CapacityResult { available: string; committed: string; mobilizable: string; maxForPurchase: string; receivablesNotCounted: string; risk: RiskLevel }
export function buyingCapacity(i: CapacityInput): CapacityResult {
  const available = dec(i.cash).plus(i.bank).plus(i.mobileMoney);
  const committed = dec(i.debtsDue).plus(i.budgetsRemaining).plus(i.plannedExpenses).plus(i.commitments);
  const mob = available.minus(committed);
  const safety = opt(i.safetyPct) ?? dec(10);
  const max = mob.gt(0) ? mob.times(dec(100).minus(safety)).div(100) : dec(0);
  const ratio = available.gt(0) ? committed.div(available).times(100) : dec(1000);
  return { available: money(available), committed: money(committed), mobilizable: money(mob), maxForPurchase: money(max),
    receivablesNotCounted: money(opt(i.receivables) ?? dec(0)), risk: band(ratio, [50, 80, 100]) };
}

// ---------------------------------------------------------------------
// 12. Classement d'opportunités (pondérations choisies par l'utilisateur)
// ---------------------------------------------------------------------
export interface Opportunity { id: string; profit: DecimalInput | null; risk: RiskLevel | null; cashNeed: DecimalInput; quality: 'bonne' | 'moyenne' | 'mauvaise' | null }
export interface OpportunityWeights { profit: number; risk: number; cash: number; quality: number }
export function rankOpportunities(items: readonly Opportunity[], w: OpportunityWeights): { id: string; score: string | null; rank: number | null; missing: string[] }[] {
  const prof = items.filter((o) => o.profit !== null).map((o) => dec(o.profit as DecimalInput));
  const cash = items.map((o) => dec(o.cashNeed));
  const norm = (v: Dec, arr: Dec[], higherBetter: boolean) => {
    const lo = arr.reduce((a, b) => (b.lt(a) ? b : a), arr[0] ?? dec(0));
    const hi = arr.reduce((a, b) => (b.gt(a) ? b : a), arr[0] ?? dec(0));
    if (hi.eq(lo)) return dec(1);
    const x = v.minus(lo).div(hi.minus(lo));
    return higherBetter ? x : dec(1).minus(x);
  };
  const riskScore: Record<RiskLevel, string> = { low: '1', moderate: '0.67', high: '0.33', very_high: '0' };
  const qScore = { bonne: '1', moyenne: '0.5', mauvaise: '0' } as const;
  const out = items.map((o) => {
    const missing: string[] = [];
    let s = dec(0);
    let wt = 0;
    // Donnée manquante : bénéfice compté 0 (non vérifiable), risque et qualité neutres (0,5) ; signalée dans « missing ».
    if (w.profit > 0) { s = s.plus((o.profit !== null ? norm(dec(o.profit), prof, true) : dec(0)).times(w.profit)); wt += w.profit; }
    if (o.profit === null) missing.push('bénéfice');
    if (w.risk > 0) { s = s.plus(dec(o.risk ? riskScore[o.risk] : '0.5').times(w.risk)); wt += w.risk; }
    if (!o.risk) missing.push('risque');
    if (w.cash > 0) { s = s.plus(norm(dec(o.cashNeed), cash, false).times(w.cash)); wt += w.cash; }
    if (w.quality > 0) { s = s.plus(dec(o.quality ? qScore[o.quality] : '0.5').times(w.quality)); wt += w.quality; }
    if (!o.quality) missing.push('qualité');
    return { id: o.id, score: wt > 0 ? toFixedString(s.div(wt).times(100), 1) : null, rank: null as number | null, missing };
  });
  [...out].filter((o) => o.score !== null).sort((a, b) => Number(b.score) - Number(a.score)).forEach((o, n) => { o.rank = n + 1; });
  return out;
}

// ---------------------------------------------------------------------
// 14. Recommandations (jamais d'achat ni de paiement automatique)
// ---------------------------------------------------------------------
export interface Recommendation { code: string; label: string; reason: string; data: string[]; assumptions: string[]; confidence: Confidence; risks: string[] }
export function recommend(sim: PurchaseSimulation, risk: RiskAssessment, opts: { proposedPrice: DecimalInput; correction?: YieldCorrection | null; zoneAvgPrice?: DecimalInput | null }): Recommendation[] {
  const conf: Confidence = opts.correction?.confidence && opts.correction.confidence !== 'none' ? opts.correction.confidence : 'low';
  const base = { assumptions: [`Rendement ${sim.yieldSource === 'corrected' ? 'corrigé par votre historique' : 'théorique'} : ${sim.yieldPct} %`], confidence: conf,
    risks: risk.factors.filter((f) => f.level === 'high' || f.level === 'very_high').map((f) => f.label) };
  const out: Recommendation[] = [];
  const p = dec(opts.proposedPrice);
  if (sim.maxPrice) {
    const mx = dec(sim.maxPrice);
    const data = [`Prix proposé ${price(p)}`, `Prix maximum ${sim.maxPrice}`, `Bénéfice prévu ${sim.profit}`];
    if (p.lte(mx) && (risk.level === 'low' || risk.level === 'moderate')) out.push({ code: 'buy', label: 'Acheter à ce prix', reason: 'Le prix proposé reste sous le prix maximum et le risque est maîtrisé.', data, ...base });
    else if (p.lte(mx.times('1.05'))) out.push({ code: 'negotiate', label: 'Négocier le prix', reason: `Visez au plus ${sim.maxPrice} par kg pour garder le bénéfice souhaité.`, data, ...base });
    else out.push({ code: 'refuse', label: 'Refuser l’offre', reason: 'Le prix proposé dépasse nettement le prix maximum : l’opération serait déficitaire ou sous l’objectif.', data, ...base });
  } else out.push({ code: 'wait', label: 'Attendre une meilleure information', reason: 'Sans prix de vente, le bénéfice ne peut pas être vérifié.', data: [], ...base, confidence: 'none' });
  for (const f of risk.factors) {
    if (f.level !== 'high' && f.level !== 'very_high') continue;
    if (f.code === 'moisture') out.push({ code: 'check_moisture', label: 'Vérifier l’humidité', reason: f.explanation, data: [f.explanation], ...base });
    if (f.code === 'quality') out.push({ code: 'check_quality', label: 'Vérifier la qualité du cacao', reason: f.explanation, data: [f.explanation], ...base });
    if (f.code === 'transport') out.push({ code: 'reduce_transport', label: 'Réduire les frais de transport', reason: f.explanation, data: [f.explanation], ...base });
    if (f.code === 'supplier') out.push({ code: 'reweigh', label: 'Demander une nouvelle pesée', reason: f.explanation, data: [f.explanation], ...base });
    if (f.code === 'liquidity') out.push({ code: 'wait', label: 'Attendre une meilleure opportunité', reason: f.explanation, data: [f.explanation], ...base });
  }
  const za = opt(opts.zoneAvgPrice);
  if (za && p.gt(za.times('1.05'))) out.push({ code: 'compare_zone', label: 'Comparer avec une autre zone', reason: `Le prix proposé dépasse de plus de 5 % le prix moyen payé dans cette zone (${price(za)}).`, data: [`Prix moyen de la zone ${price(za)}`], ...base });
  return out;
}

export const RECOMMENDATION_NOTE = 'Recommandation indicative : elle ne déclenche aucun achat ni paiement. La décision finale vous appartient.';
