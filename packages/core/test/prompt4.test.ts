import { describe, expect, it } from 'vitest';
import {
  advanceRemaining, allocateAdvances, buyerSituation, computePurchase, evaluatePurchasePrice, netWeight,
  paymentStatus, purchaseBalance, purchaseTotal, selectPriceRule, type PriceRule,
} from '../src';

describe('Prompt 4 — achats de cacao', () => {
  it('Scénario A : 500 kg à 1,50 USD/kg = 750 USD', () => {
    expect(purchaseTotal(netWeight('500'), '1.50')).toBe('750.00');
  });

  it('Scénario B : achat de 750, paiement de 500 → solde 250', () => {
    expect(purchaseBalance('750.00', '0', '500.00')).toBe('250.00');
    expect(paymentStatus('750.00', '0', '500.00')).toBe('partial');
  });

  it('Scénario C : avance 200, livraison 500 → solde 300', () => {
    const [alloc] = allocateAdvances([{ id: 'a1', remaining: '200.00', date: '2026-12-01' }], '500.00');
    expect(alloc).toEqual({ advanceId: 'a1', amount: '200.00' });
    expect(purchaseBalance('500.00', alloc!.amount, '0')).toBe('300.00');
  });

  it('Scénario D : avance de 300 régularisée sur deux livraisons, reliquat visible', () => {
    const first = allocateAdvances([{ id: 'a1', remaining: '300.00', date: '2026-12-01' }], '180.00');
    expect(first).toEqual([{ advanceId: 'a1', amount: '180.00' }]);
    const left = advanceRemaining('300.00', '180.00');
    expect(left).toBe('120.00');
    const second = allocateAdvances([{ id: 'a1', remaining: left, date: '2026-12-01' }], '500.00');
    expect(second).toEqual([{ advanceId: 'a1', amount: '120.00' }]);
    expect(advanceRemaining('300.00', '300.00')).toBe('0.00');
    // Une avance ne peut jamais être déduite deux fois.
    expect(() => advanceRemaining('300.00', '300.01')).toThrow();
  });

  it('impute les avances les plus anciennes en premier', () => {
    expect(allocateAdvances([
      { id: 'b', remaining: '100.00', date: '2026-12-10' },
      { id: 'a', remaining: '50.00', date: '2026-12-01' },
    ], '120.00')).toEqual([{ advanceId: 'a', amount: '50.00' }, { advanceId: 'b', amount: '70.00' }]);
  });

  it('Scénarios E et F : contrôle du prix et prix par zone', () => {
    const rule = (id: string, zoneId: string, max: string): PriceRule => ({
      id, currency: 'USD', indicativePrice: max, maxPrice: max, zoneId, userId: null, roleId: null,
      validFrom: '2026-01-01', validTo: null, createdAt: '2026-01-01T00:00:00Z', cancelledAt: null,
    });
    const rules = [rule('A', 'zA', '1.40'), rule('B', 'zB', '1.55')];
    const ctx = { currency: 'USD' as const, userId: 'u', roleId: null, date: '2026-12-20' };
    expect(selectPriceRule(rules, { ...ctx, zoneId: 'zA' })?.maxPrice).toBe('1.40');
    expect(selectPriceRule(rules, { ...ctx, zoneId: 'zB' })?.maxPrice).toBe('1.55');
    const e = evaluatePurchasePrice('1.60', { ...rule('E', 'zA', '1.50') }, 'approval');
    expect(e.level).toBe('above_max');
    expect(e.requiresApproval).toBe(true);
    expect(evaluatePurchasePrice('1.50', rule('E', 'zA', '1.50'), 'approval').requiresApproval).toBe(false);
  });

  it('poids net = brut − tare, toujours positif', () => {
    expect(netWeight('520.5', '20.25')).toBe('500.250');
    expect(() => netWeight('20', '20')).toThrow();
    expect(() => netWeight('0')).toThrow();
  });

  it('calcul complet d’un achat avec erreurs par champ', () => {
    const r = computePurchase({ grossKg: '520', tareKg: '20', unitPrice: '1.5', humidityPct: '7.5',
      advances: [{ amount: '200', remaining: '200' }], payments: [{ amount: '100' }] });
    expect(r).toEqual({ ok: true, value: { netKg: '500.000', total: '750.00', advanceApplied: '200.00', paid: '100.00', balance: '450.00', status: 'partial' } });
    const bad = computePurchase({ grossKg: '10', tareKg: '12', unitPrice: '0', humidityPct: '120' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(['humidityPct', 'tareKg', 'unitPrice']);
    const over = computePurchase({ grossKg: '100', tareKg: '0', unitPrice: '1', payments: [{ amount: '100.01' }] });
    expect(over.ok).toBe(false);
    const overAdvance = computePurchase({ grossKg: '100', tareKg: '0', unitPrice: '1', advances: [{ amount: '50', remaining: '40' }] });
    expect(overAdvance.ok).toBe(false);
  });

  it('situation d’un acheteur : 2000 confiés, 1400 payés, 100 de dépenses → 500 disponibles', () => {
    expect(buyerSituation({ entrusted: '2000', paidPurchases: '1400', fieldExpenses: '100' }))
      .toEqual({ spent: '1500.00', available: '500.00', overrun: '0.00' });
    expect(buyerSituation({ entrusted: '100', paidPurchases: '150' }).overrun).toBe('50.00');
  });
});
