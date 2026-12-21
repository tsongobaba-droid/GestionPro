import { describe, expect, it } from 'vitest';
import {
  actualYield, canTransition, checkAllocation, compareYields, convertCost, estimatedLossShares, isLargeLoss,
  lotCostPerDryKg, lotInitialMoisture, lotQuantity, theoreticalYield, weightedAverageMoisture,
} from '../src';

describe('Prompt 5 — séchage, lots, humidité, rendement', () => {
  it('Test A : rendement théorique 1 000 kg, 12 % → 8 %', () => {
    const r = theoreticalYield('1000', '12', '8');
    expect(r.finalKg).toBe('956.522');
    expect(r.lossKg).toBe('43.478');
    expect(r.lossPercent).toBe('4.35');
    expect(r.yieldPercent).toBe('95.65');
  });

  it('Test A bis : entrées invalides refusées', () => {
    expect(() => theoreticalYield('0', '12', '8')).toThrow(/strictement positif/);
    expect(() => theoreticalYield('1000', '100', '8')).toThrow(/moins de 100/);
    expect(() => theoreticalYield('1000', '12', '100')).toThrow(/moins de 100/);
    expect(() => theoreticalYield('1000', '-1', '8')).toThrow();
    expect(() => theoreticalYield('1000', '7', '8')).toThrow(/dépasser/);
  });

  it('Test B : humidité moyenne pondérée = 11,6 %', () => {
    expect(weightedAverageMoisture([
      { weightKg: '300', moisturePct: '12' }, { weightKg: '450', moisturePct: '10' }, { weightKg: '250', moisturePct: '14' },
    ])).toBe('11.60');
  });

  it('Test B bis : provenance de l’humidité indiquée, pas de mélange de jours', () => {
    const individual = [
      { weightKg: '300', moisturePct: '12', measuredAt: '2026-12-21T08:00:00Z' },
      { weightKg: '450', moisturePct: '10', measuredAt: '2026-12-21T09:00:00Z' },
      { weightKg: '250', moisturePct: '14', measuredAt: '2026-12-21T10:00:00Z' },
      { weightKg: '500', moisturePct: '20', measuredAt: '2026-12-18T10:00:00Z' },
    ];
    const w = lotInitialMoisture({ collective: [], individual, estimates: [] });
    expect(w).toMatchObject({ value: '11.60', source: 'weighted', samples: 3, ignored: 1, coveredKg: '1000.000' });
    const c = lotInitialMoisture({ collective: [{ moisturePct: '11.6', measuredAt: '2026-12-21T11:00:00Z' }], individual, estimates: [] });
    expect(c).toMatchObject({ value: '11.60', source: 'collective' });
    const e = lotInitialMoisture({ collective: [], individual: [], estimates: [{ weightKg: '600', moisturePct: '10' }, { weightKg: '400', moisturePct: null }] });
    expect(e).toMatchObject({ value: '10.00', source: 'estimate', coveredKg: '600.000' });
    expect(lotInitialMoisture({ collective: [], individual: [], estimates: [{ weightKg: '400', moisturePct: null }] })).toBeNull();
  });

  it('Test C : regroupement de trois achats = 1 000 kg', () => {
    expect(lotQuantity([{ quantityKg: '300' }, { quantityKg: '450' }, { quantityKg: '250' }])).toBe('1000.000');
  });

  it('Test D : division d’un achat de 500 kg en 300 + 200, sans reste ni duplication', () => {
    const a = checkAllocation('500', [], '300');
    expect(a).toEqual({ availableKg: '500.000', remainingKg: '200.000' });
    const b = checkAllocation('500', [{ quantityKg: '300' }], '200');
    expect(b.remainingKg).toBe('0.000');
    expect(() => checkAllocation('500', [{ quantityKg: '300' }, { quantityKg: '200' }], '0.001')).toThrow(/disponible/);
    expect(() => checkAllocation('500', [], '0')).toThrow(/positif/);
  });

  it('Test E : poids réel 1 000 → 940 kg', () => {
    const r = actualYield('1000', '940');
    expect(r).toMatchObject({ lossKg: '60.000', lossPercent: '6.00', yieldPercent: '94.00' });
    const cmp = compareYields(theoreticalYield('1000', '12', '8'), r);
    expect(cmp).toEqual({ gapKg: '16.522', gapPoints: '1.65', alert: false });
    expect(compareYields(theoreticalYield('1000', '12', '8'), actualYield('1000', '900')).alert).toBe(true);
    expect(() => actualYield('1000', '1001')).toThrow(/dépasser/);
    expect(() => actualYield('1000', '0')).toThrow(/positif/);
  });

  it('Test F : traçabilité — répartition des pertes seulement estimative', () => {
    const shares = estimatedLossShares([
      { purchase: 'ACH-1', supplier: 'A', quantityKg: '300' },
      { purchase: 'ACH-2', supplier: 'B', quantityKg: '450' },
      { purchase: 'ACH-3', supplier: 'C', quantityKg: '250' },
    ], '60');
    expect(shares.map((s) => [s.supplier, s.estimatedLossKg])).toEqual([['A', '18.000'], ['B', '27.000'], ['C', '15.000']]);
    expect(isLargeLoss('25', '1000')).toBe(true);
    expect(isLargeLoss('20', '1000')).toBe(false);
  });

  it('Test G : coût du kg sec sans double comptabilisation', () => {
    // Achat de 500 kg à 1,50 USD réparti 300 / 200 entre deux lots : 750 USD au total, jamais compté deux fois.
    const lotA = lotCostPerDryKg({
      allocations: [{ quantityKg: '300', unitPrice: '1.5', currency: 'USD' }, { quantityKg: '700', unitPrice: '1.4', currency: 'USD' }],
      costs: [{ amount: '50', currency: 'USD' }, { amount: '30', currency: 'USD' }, { amount: '20000', currency: 'CDF' }],
      dryKg: '940',
    });
    expect(lotA).toEqual([
      { currency: 'CDF', purchaseCost: '0.00', otherCosts: '20000.00', total: '20000.00', perDryKg: '21.2766' },
      { currency: 'USD', purchaseCost: '1430.00', otherCosts: '80.00', total: '1510.00', perDryKg: '1.6064' },
    ]);
    const lotB = lotCostPerDryKg({ allocations: [{ quantityKg: '200', unitPrice: '1.5', currency: 'USD' }], costs: [], dryKg: null });
    expect(lotB[0]).toMatchObject({ purchaseCost: '300.00', perDryKg: null });
    expect(convertCost('20000', 'CDF', 'USD', '2800')).toBe('7.14');
    expect(() => lotCostPerDryKg({ allocations: [], costs: [{ amount: '0', currency: 'USD' }], dryKg: '1' })).toThrow();
  });

  it('Statuts : transitions contrôlées', () => {
    expect(canTransition('preparation', 'drying')).toBe(true);
    expect(canTransition('drying', 'dried')).toBe(false);
    expect(canTransition('closed', 'drying')).toBe(false);
    expect(canTransition('available', 'closed')).toBe(true);
  });
});
