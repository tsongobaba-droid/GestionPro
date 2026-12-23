import { describe, expect, it } from 'vitest';
import {
  averagePrice, compareValues, costPerDryKg, KPI_LIBRARY, kpiStatus, periodRange, previousRange, profitability, weightedAverage, weightedYield,
} from '../src';

describe('Prompt 10 — périodes', () => {
  it('calcule les périodes prédéfinies (semaine du lundi)', () => {
    const today = '2026-12-22'; // mardi
    expect(periodRange('today', today)).toEqual({ from: today, to: today });
    expect(periodRange('yesterday', today)).toEqual({ from: '2026-12-21', to: '2026-12-21' });
    expect(periodRange('this_week', today)).toEqual({ from: '2026-12-21', to: today });
    expect(periodRange('last_week', today)).toEqual({ from: '2026-12-14', to: '2026-12-20' });
    expect(periodRange('last_month', today)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(periodRange('this_quarter', today)).toEqual({ from: '2026-10-01', to: today });
    expect(periodRange('last_year', today)).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(previousRange({ from: '2026-12-01', to: '2026-12-10' })).toEqual({ from: '2026-11-21', to: '2026-11-30' });
  });
});

describe('Prompt 10 — comparaisons sans pourcentage trompeur', () => {
  it('gère les zéros et les valeurs absentes', () => {
    expect(compareValues('150', '100')).toMatchObject({ diff: '50.00', pct: '50.00' });
    expect(compareValues('80', '100').pct).toBe('-20.00');
    expect(compareValues('50', '0')).toMatchObject({ pct: null, diff: '50.00' });
    expect(compareValues('0', '0').pct).toBe('0.00');
    expect(compareValues(null, '10')).toMatchObject({ pct: null, diff: null });
  });
});

describe('Prompt 10 — moyennes pondérées et rentabilité', () => {
  it('prix moyen pondéré ≠ moyenne des prix', () => {
    // 1 000 kg à 1,30 et 100 kg à 1,50 → 1 450 / 1 100 = 1,3182 (et non 1,40).
    expect(averagePrice('1450', '1100')).toBe('1.3182');
    expect(weightedAverage([{ value: '1.30', weight: '1000' }, { value: '1.50', weight: '100' }])).toBe('1.3182');
    expect(averagePrice('10', '0')).toBeNull();
  });
  it('rendement pondéré par les volumes des lots', () => {
    // Lot A 1 000 → 600 (60 %), lot B 100 → 90 (90 %) : 690 / 1 100 = 62,73 % (et non 75 %).
    expect(weightedYield([{ initialKg: '1000', finalKg: '600' }, { initialKg: '100', finalKg: '90' }, { initialKg: '500', finalKg: null }])).toBe('62.73');
    expect(weightedYield([{ initialKg: '500', finalKg: null }])).toBeNull();
  });
  it('coût de revient, marges et résultat', () => {
    expect(costPerDryKg('1500', '600')).toBe('2.5000');
    expect(costPerDryKg('1500', null)).toBeNull();
    expect(profitability({ revenue: '1800', costOfSales: '1250', operating: '200', financial: '50' }))
      .toEqual({ grossMargin: '550.00', grossMarginPct: '30.56', operatingResult: '350.00', netResult: '300.00' });
    expect(profitability({ revenue: '0', costOfSales: '0' }).grossMarginPct).toBeNull();
  });
  it('bibliothèque d’indicateurs documentée et seuils', () => {
    expect(KPI_LIBRARY.length).toBe(12);
    for (const k of KPI_LIBRARY) expect(k.formula.length * k.source.length * k.definition.length).toBeGreaterThan(0);
    expect(kpiStatus('55', { alertMin: '60' })).toBe('alert');
    expect(kpiStatus('65', { alertMin: '60', alertMax: '80' })).toBe('ok');
    expect(kpiStatus(null, {})).toBe('unknown');
  });
});
