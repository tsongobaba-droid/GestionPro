import { describe, expect, it } from 'vitest';
import {
  addMoney,
  convert,
  dec,
  money,
  multiplyMoney,
  subtractMoney,
  sumMoney,
  type ExchangeRate,
} from '../src';

describe('Montants exacts (aucun flottant)', () => {
  it("0,1 + 0,2 = 0,30 exactement (piège classique des flottants)", () => {
    expect(addMoney(money('0.1', 'USD'), money('0.2', 'USD')).amount).toBe('0.30');
  });

  it('refuse un nombre à virgule JavaScript', () => {
    expect(() => dec(0.1)).toThrow(/chaîne/);
  });

  it('Montant total = Poids net × Prix unitaire (cahier, Partie IV)', () => {
    // 1 234,567 kg × 1,57 USD/kg = 1 938,27 USD (arrondi au centime)
    expect(multiplyMoney(money('1.57', 'USD'), '1234.567').amount).toBe('1938.27');
  });

  it("avance : livraison 350 − avance 100 = 250, puis 250 − 200 = 50 (exemple du cahier)", () => {
    const solde = subtractMoney(money(350, 'USD'), money(100, 'USD'));
    expect(solde.amount).toBe('250.00');
    expect(subtractMoney(solde, money(200, 'USD')).amount).toBe('50.00');
  });

  it("interdit d'additionner FC et USD sans conversion explicite", () => {
    expect(() => addMoney(money(1, 'USD'), money(1, 'CDF'))).toThrow(/convertir/);
    expect(() => sumMoney([money(1, 'USD'), money(1, 'CDF')], 'USD')).toThrow();
  });

  it('arrondit au demi supérieur', () => {
    expect(money('2.005', 'USD').amount).toBe('2.01');
    expect(money('-2.005', 'USD').amount).toBe('-2.01');
  });
});

describe('Conversion de devises', () => {
  const rate: ExchangeRate = { id: 'r1', from: 'USD', to: 'CDF', rate: '2850', rateDate: '2026-12-17' };

  it('conserve devise, montant, taux, montant converti et date du taux', () => {
    const c = convert(money('125.40', 'USD'), 'CDF', rate);
    expect(c).toEqual({
      original: { amount: '125.40', currency: 'USD' },
      converted: { amount: '357390.00', currency: 'CDF' },
      rateId: 'r1',
      rate: '2850.00000000',
      rateDate: '2026-12-17',
    });
  });

  it('convertit dans le sens inverse avec le même taux', () => {
    expect(convert(money('285000', 'CDF'), 'USD', rate).converted.amount).toBe('100.00');
  });

  it("un nouveau taux ne change pas une conversion déjà enregistrée", () => {
    const before = convert(money(100, 'USD'), 'CDF', rate);
    const newRate: ExchangeRate = { ...rate, id: 'r2', rate: '2900', rateDate: '2026-12-18' };
    convert(money(100, 'USD'), 'CDF', newRate);
    expect(before.converted.amount).toBe('285000.00');
  });

  it('refuse un taux nul ou incompatible', () => {
    expect(() => convert(money(1, 'USD'), 'CDF', { ...rate, rate: '0' })).toThrow();
    expect(() => convert(money(1, 'USD'), 'USD', rate)).toThrow();
  });
});
