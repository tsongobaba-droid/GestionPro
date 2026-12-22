import { describe, expect, it } from 'vitest';
import { achievement, budgetPosition, commissionAmount, fundsToJustify, payslipNet, performanceScore, periodDays, scaledTarget } from '../src';

describe('Prompt 9 — personnel et acheteurs', () => {
  it('calcule le solde à justifier : reçu − justifié − retourné', () => {
    expect(fundsToJustify('5000', '4200', '300')).toBe('500.00');
    expect(fundsToJustify('1000', '1100', '0')).toBe('-100.00');
  });

  it('distingue budget utilisé, disponible et dépassement', () => {
    expect(budgetPosition({ allocated: '5000', purchases: '3000', advances: '500', expenses: '200' })).toEqual({ used: '3700.00', available: '1300.00', overrun: '0.00' });
    expect(budgetPosition({ allocated: '5000', purchases: '4800', advances: '300', expenses: '100' })).toEqual({ used: '5200.00', available: '0.00', overrun: '200.00' });
  });

  it('calcule les commissions selon la règle, avec seuil et plafond', () => {
    expect(commissionAmount({ kind: 'per_kg', rate: '0.02' }, { kg: '2500' })).toBe('50.00');
    expect(commissionAmount({ kind: 'per_ton', rate: '15' }, { kg: '2500' })).toBe('37.50');
    expect(commissionAmount({ kind: 'per_kg', rate: '0.02', cap: '40' }, { kg: '2500' })).toBe('40.00');
    expect(commissionAmount({ kind: 'volume_bonus', rate: '100', minKg: '3000' }, { kg: '2500' })).toBe('0.00');
    expect(commissionAmount({ kind: 'volume_bonus', rate: '100', minKg: '2000' }, { kg: '2500' })).toBe('100.00');
    expect(commissionAmount({ kind: 'price_respect', rate: '30' }, { kg: '100', aboveMaxCount: 1 })).toBe('0.00');
    expect(commissionAmount({ kind: 'price_respect', rate: '30' }, { kg: '100', aboveMaxCount: 0 })).toBe('30.00');
    expect(commissionAmount({ kind: 'quality_bonus', rate: '0.01' }, { kg: '1000', qualityKg: '600' })).toBe('6.00');
    expect(commissionAmount({ kind: 'objective_bonus', rate: '50', thresholdPct: '90' }, { kg: '1', objectivePct: '95' })).toBe('50.00');
  });

  it('calcule le net à payer et refuse un net négatif', () => {
    expect(payslipNet({ base: '200', bonuses: '20', commissions: '50', deductions: '10', advances: '60' })).toBe('200.00');
    expect(() => payslipNet({ base: '100', deductions: '150' })).toThrow();
  });

  it('ramène les objectifs à la période et mesure la réalisation', () => {
    expect(periodDays('2026-12-01', '2026-12-30')).toBe(30);
    expect(scaledTarget('100', 'kg', 'day', '2026-12-01', '2026-12-30')).toBe('3000.00');
    expect(scaledTarget('3000', 'kg', 'month', '2026-12-01', '2026-12-30')).toBe('3000.00');
    expect(scaledTarget('2.5', 'avg_price_max', 'month', '2026-12-01', '2026-12-30')).toBe('2.50');
    expect(achievement('3000', '2400', false)).toEqual({ pct: '80.00', gap: '-600.00' });
    expect(achievement('2.5', '2.4', true).pct).toBe('100.00');
    expect(achievement('2.5', '2.75', true).pct).toBe('90.00');
  });

  it('ne note jamais un acheteur sur la seule quantité', () => {
    expect(performanceScore({ volume: 150, price: 0, quality: 0, delivery: 0, expenses: 0, justification: 0 })).toBe('30.00');
    expect(performanceScore({ volume: 80, price: 100, quality: 100, delivery: 100, expenses: 100, justification: 100 })).toBe('94.00');
  });
});
