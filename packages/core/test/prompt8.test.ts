import { describe, expect, it } from 'vitest';
import {
  accountBalance, assertManualCategory, balancesByCurrency, checkLoanRepayment, checkSettlement, closingSummary, convertAmount,
  entryPaymentStatus, findCategory, incomeStatement, loanSchedule, needsApproval, obligationStatus, rateOn, SYSTEM_CATEGORIES, transferPlan,
} from '../src';

describe('Prompt 8 — finance', () => {
  it('calcule le solde à partir des mouvements, jamais d’une saisie', () => {
    expect(accountBalance('100', [{ direction: 'in', amount: '50' }, { direction: 'out', amount: '30' }, { direction: 'out', amount: '999', status: 'cancelled' }])).toBe('120.00');
    expect(balancesByCurrency([{ currency: 'USD', balance: '10' }, { currency: 'CDF', balance: '5000' }, { currency: 'USD', balance: '2.5' }]))
      .toEqual({ USD: '12.50', CDF: '5000.00' });
  });

  it('distingue dépense payée, partielle et non payée', () => {
    expect(entryPaymentStatus('100', '0')).toBe('unpaid');
    expect(entryPaymentStatus('100', '40')).toBe('partial');
    expect(entryPaymentStatus('100', '100')).toBe('paid');
    expect(checkSettlement('60', '60').remainingAfter).toBe('0.00');
    expect(() => checkSettlement('60', '60.01')).toThrow(/reste dû/);
    expect(needsApproval('500', '500')).toBe(true);
    expect(needsApproval('499.99', '500')).toBe(false);
    expect(needsApproval('10000', null)).toBe(false);
  });

  it('refuse de saisir à la main ce qui appartient aux achats, ventes ou emprunts (pas de double comptage)', () => {
    expect(() => assertManualCategory(findCategory('achat_cacao'), 'expense')).toThrow(/achats/);
    expect(() => assertManualCategory(findCategory('vente'), 'income')).toThrow(/vente/);
    expect(() => assertManualCategory(findCategory('emprunt_recu'), 'income')).toThrow(/emprunts/);
    expect(() => assertManualCategory(findCategory('carburant'), 'income')).toThrow(/dépense/);
    expect(assertManualCategory(findCategory('carburant'), 'expense').line).toBe('logistics');
    expect(new Set(SYSTEM_CATEGORIES.map((x) => x.code)).size).toBe(SYSTEM_CATEGORIES.length);
  });

  it('suit dettes, créances et remboursements d’emprunt (capital ≠ intérêts)', () => {
    expect(obligationStatus({ initial: '100', settled: '0', dueDate: '2027-01-10' }, '2027-01-01')).toBe('open');
    expect(obligationStatus({ initial: '100', settled: '30', dueDate: '2027-01-10' }, '2027-01-01')).toBe('partial');
    expect(obligationStatus({ initial: '100', settled: '30', dueDate: '2026-12-01' }, '2027-01-01')).toBe('overdue');
    expect(obligationStatus({ initial: '100', settled: '100', dueDate: '2026-12-01' }, '2027-01-01')).toBe('settled');
    expect(checkLoanRepayment('1000', '200', '15')).toEqual({ total: '215.00', remainingAfter: '800.00' });
    expect(() => checkLoanRepayment('100', '150', '0')).toThrow(/capital restant/);
    const s = loanSchedule('1000', '12', 3, '2027-01-31');
    expect(s.map((r) => r.principal)).toEqual(['333.33', '333.33', '333.34']);
    expect(s[0]?.interest).toBe('10.00');
  });

  it('garde les taux historiques : un nouveau taux ne change pas une ancienne opération', () => {
    const rates = [
      { id: 'a', from: 'USD' as const, to: 'CDF' as const, rate: '2800', rateDate: '2026-12-01' },
      { id: 'b', from: 'USD' as const, to: 'CDF' as const, rate: '2900', rateDate: '2026-12-20' },
    ];
    expect(rateOn(rates, 'USD', 'CDF', '2026-12-10')?.rate).toBe('2800');
    expect(rateOn(rates, 'USD', 'CDF', '2026-12-21')?.rate).toBe('2900');
    expect(rateOn(rates, 'USD', 'CDF', '2026-11-30')).toBeNull();
    expect(convertAmount('10', 'USD', 'CDF', '2800')).toBe('28000.00');
    expect(convertAmount('29000', 'CDF', 'USD', '2900')).toBe('10.00');
    expect(convertAmount('10', 'USD', 'CDF', null)).toBeNull();
  });

  it('prépare un transfert interne avec frais séparés', () => {
    expect(transferPlan({ fromAccount: 'a', toAccount: 'b', fromCurrency: 'USD', toCurrency: 'USD', amount: '100', fee: '1.5' }))
      .toEqual({ outAmount: '100.00', inAmount: '100.00', fee: '1.50', totalOut: '101.50', rate: null });
    expect(transferPlan({ fromAccount: 'a', toAccount: 'b', fromCurrency: 'USD', toCurrency: 'CDF', amount: '10', usdToCdf: '2850' }).inAmount).toBe('28500.00');
    expect(() => transferPlan({ fromAccount: 'a', toAccount: 'a', fromCurrency: 'USD', toCurrency: 'USD', amount: '1' })).toThrow(/différents/);
    expect(() => transferPlan({ fromAccount: 'a', toAccount: 'b', fromCurrency: 'USD', toCurrency: 'CDF', amount: '1' })).toThrow(/Taux/);
  });

  it('clôture une caisse et mesure l’écart', () => {
    expect(closingSummary('100', '400', '250', '245')).toEqual({ theoretical: '250.00', gap: '-5.00', needsJustification: true });
    expect(closingSummary('0', '10', '0', '10').needsJustification).toBe(false);
  });

  it('ne confond pas chiffre d’affaires et bénéfice', () => {
    const r = incomeStatement({ revenue: '5000', cocoaAcquisition: '2400', drying: '30', transport: '50', otherAttributable: '20', operating: '300', financial: '15' });
    expect(r).toEqual({ revenue: '5000.00', costOfSales: '2500.00', grossMargin: '2500.00', operating: '300.00', operatingResult: '2200.00', financial: '15.00', netResult: '2185.00' });
  });
});
