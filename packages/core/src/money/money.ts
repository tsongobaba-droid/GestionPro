import { CURRENCIES, type CurrencyCode } from './currency';
import { dec, toFixedString, type DecimalInput } from './decimal';

/**
 * Montant monétaire immuable. `amount` est TOUJOURS une chaîne décimale exacte
 * (ex. "1250.50"), arrondie au nombre de décimales de la devise.
 */
export interface Money {
  readonly amount: string;
  readonly currency: CurrencyCode;
}

export function money(amount: DecimalInput, currency: CurrencyCode): Money {
  return { amount: toFixedString(amount, CURRENCIES[currency].decimals), currency };
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new Error(
      `Opération impossible entre ${a.currency} et ${b.currency} : convertir explicitement avec un taux enregistré.`,
    );
  }
}

export function addMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(dec(a.amount).plus(b.amount), a.currency);
}

export function subtractMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(dec(a.amount).minus(b.amount), a.currency);
}

export function sumMoney(items: readonly Money[], currency: CurrencyCode): Money {
  let total = dec(0);
  for (const m of items) {
    if (m.currency !== currency) {
      throw new Error(`Montant en ${m.currency} dans une somme en ${currency}.`);
    }
    total = total.plus(m.amount);
  }
  return money(total, currency);
}

/** Montant = quantité × prix unitaire (ex. poids net kg × prix/kg). */
export function multiplyMoney(unitPrice: Money, quantity: DecimalInput): Money {
  return money(dec(unitPrice.amount).times(dec(quantity)), unitPrice.currency);
}

export function isNegative(m: Money): boolean {
  return dec(m.amount).isNegative() && !dec(m.amount).isZero();
}

export function compareMoney(a: Money, b: Money): -1 | 0 | 1 {
  assertSameCurrency(a, b);
  return dec(a.amount).comparedTo(b.amount) as -1 | 0 | 1;
}
