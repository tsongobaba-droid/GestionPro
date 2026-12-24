import { describe, expect, it } from 'vitest';
import {
  assessRisk, breakEven, buyingCapacity, compareScenarios, maxPurchasePrice, rankOpportunities, recommend, salePriceSimulation, simulatePurchase,
  yieldCorrection, yieldForecast,
} from '../src';

describe('Prompt 11 — rendement : théorique, corrigé, réel', () => {
  it('formule théorique (1 000 kg, 12 % → 8 % : 956,52 kg)', () => {
    const f = yieldForecast('1000', '12', '8');
    expect(f.theoreticalKg).toBe('956.522');
    expect(f.theoreticalLossKg).toBe('43.478');
    expect(f.correctedKg).toBeNull();
    expect(f.correction.confidence).toBe('none');
  });
  it('estimation corrigée par l’historique et niveau de confiance', () => {
    const h = [1, 2, 3].map(() => ({ initialKg: '1000', theoreticalFinalKg: '1000', finalKg: '950' }));
    const c = yieldCorrection(h);
    expect(c.factor).toBe('0.9500');
    expect(c.confidence).toBe('low');
    const f = yieldForecast('1000', '12', '8', h, '900');
    expect(f.correctedKg).toBe('908.696');
    expect(f.theoreticalVsRealKg).toBe('-56.522');
    const ten = Array.from({ length: 10 }, () => ({ initialKg: '500', theoreticalFinalKg: '400', finalKg: '388' }));
    expect(yieldCorrection(ten).confidence).toBe('high');
    expect(yieldCorrection(h.slice(0, 2)).factor).toBeNull();
  });
});

describe('Prompt 11 — simulations financières', () => {
  it('rentabilité avant achat et coût du kg sec', () => {
    const s = simulatePurchase({ wetKg: '1000', moisturePct: '12', targetMoisturePct: '8', unitPrice: '2.5', costs: { transport: '100', drying: '50' }, salePrice: '5' });
    expect(s).toMatchObject({ purchaseAmount: '2500.00', dryKgUsed: '956.522', totalCost: '2650.00', costPerDryKg: '2.7705', revenue: '4782.61',
      margin: '2282.61', profit: '2132.61', maxPrice: '4.6326' });
    const noSale = simulatePurchase({ wetKg: '1000', moisturePct: '12', targetMoisturePct: '8', unitPrice: '2.5' });
    expect(noSale.profit).toBeNull();
    expect(noSale.missing.length).toBe(1);
  });
  it('prix maximum d’achat (exemple du cahier : 3,95 USD/kg)', () => {
    const m = maxPurchasePrice({ wetKg: '1000', dryKg: '950', salePrice: '5', otherCosts: '300', minProfit: '500', proposedPrice: '3.80' });
    expect(m.maxPrice).toBe('3.9500');
    expect(m.gap).toBe('-0.1500');
    expect(m.profitAtProposed).toBe('650.00');
    expect(m.decision).toBe('buy');
    expect(maxPurchasePrice({ wetKg: '1000', yieldPct: '95', salePrice: '5', otherCosts: '300', minProfit: '500', proposedPrice: '4.10' }).decision).toBe('negotiate');
  });
  it('comparaison de scénarios', () => {
    const r = compareScenarios([
      { name: 'A', wetKg: '1000', moisturePct: '12', targetMoisturePct: '8', unitPrice: '2.5', costs: { transport: '100' }, salePrice: '5' },
      { name: 'B', wetKg: '1000', moisturePct: '13', targetMoisturePct: '8', unitPrice: '2.7', costs: { transport: '120' }, salePrice: '5' },
      { name: 'C', wetKg: '1000', moisturePct: '14', targetMoisturePct: '8', unitPrice: '2.9', costs: { transport: '150' }, salePrice: '5' },
    ]);
    expect(r.map((x) => x.rank)).toEqual([1, 2, 3]);
    expect(r[2]?.dryKgUsed).toBe('934.783');
  });
  it('prix de vente et seuil de rentabilité', () => {
    const s = salePriceSimulation({ dryKg: '950', costPerKg: '3.5', saleFees: '50', transportToClient: '100', prices: ['4', '5'], targetProfit: '500' });
    expect(s).toMatchObject({ totalCost: '3475.00', minPrice: '3.6579', priceForTarget: '4.1842' });
    expect(s.rows[1]).toMatchObject({ revenue: '4750.00', profit: '1275.00' });
    const b = breakEven({ fixedCosts: '500', variableCostPerKg: '3', quantityKg: '1000', salePrice: '5' });
    expect(b).toMatchObject({ minPrice: '3.5000', minQuantityKg: '250.000', revenueNeeded: '1250.00', profit: '1500.00' });
    expect(breakEven({ fixedCosts: '500', variableCostPerKg: '6', quantityKg: '1000', salePrice: '5' }).minQuantityKg).toBeNull();
  });
});

describe('Prompt 11 — risques, trésorerie, opportunités, recommandations', () => {
  it('risque : seulement sur les données disponibles', () => {
    const empty = assessRisk({});
    expect(empty.level).toBeNull();
    expect(empty.notEvaluated.length).toBeGreaterThan(3);
    const r = assessRisk({ moisturePct: '16', proposedPrice: '4', maxPrice: '3.95', supplierIncidents: 3, supplierDeliveries: 1 });
    expect(r.factors.find((f) => f.code === 'moisture')?.level).toBe('high');
    expect(r.factors.find((f) => f.code === 'price')?.level).toBe('high');
    expect(r.factors.find((f) => f.code === 'supplier')).toBeUndefined();
    expect(r.level).toBe('high');
  });
  it('capacité d’achat : créances jamais comptées comme argent disponible', () => {
    expect(buyingCapacity({ cash: '1000', bank: '2000', mobileMoney: '500', debtsDue: '500', budgetsRemaining: '300', plannedExpenses: '200', commitments: '0', receivables: '800' }))
      .toEqual({ available: '3500.00', committed: '1000.00', mobilizable: '2500.00', maxForPurchase: '2250.00', receivablesNotCounted: '800.00', risk: 'low' });
  });
  it('classement des opportunités selon les pondérations', () => {
    const r = rankOpportunities([
      { id: 'A', profit: '1000', risk: 'low', cashNeed: '2500', quality: 'bonne' },
      { id: 'B', profit: '1500', risk: 'high', cashNeed: '4000', quality: 'moyenne' },
      { id: 'C', profit: null, risk: 'moderate', cashNeed: '2000', quality: null },
    ], { profit: 1, risk: 1, cash: 1, quality: 1 });
    expect(r.find((x) => x.id === 'A')?.rank).toBe(1);
    expect(r.find((x) => x.id === 'C')?.missing).toEqual(['bénéfice', 'qualité']);
    expect(rankOpportunities([{ id: 'A', profit: '1000', risk: 'low', cashNeed: '1', quality: null }, { id: 'B', profit: '1500', risk: 'high', cashNeed: '1', quality: null }],
      { profit: 1, risk: 0, cash: 0, quality: 0 }).find((x) => x.id === 'B')?.rank).toBe(1);
  });
  it('recommandations motivées, sans décision automatique', () => {
    const sim = simulatePurchase({ wetKg: '1000', moisturePct: '12', targetMoisturePct: '8', unitPrice: '2.5', salePrice: '5' });
    const recs = recommend(sim, assessRisk({ moisturePct: '12', proposedPrice: '2.5', maxPrice: sim.maxPrice }), { proposedPrice: '2.5' });
    expect(recs[0]?.code).toBe('buy');
    for (const r of recs) expect(r.reason.length * r.assumptions.length).toBeGreaterThan(0);
    const bad = recommend(sim, assessRisk({}), { proposedPrice: '6' });
    expect(bad[0]?.code).toBe('refuse');
  });
});
