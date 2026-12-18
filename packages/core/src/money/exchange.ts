import type { CurrencyCode } from './currency';
import { dec, toFixedString } from './decimal';
import { money, type Money } from './money';

/**
 * Taux de change enregistré par l'entreprise.
 * `rate` = nombre d'unités de `to` pour 1 unité de `from` (ex. 1 USD = 2850 CDF).
 */
export interface ExchangeRate {
  readonly id: string;
  readonly from: CurrencyCode;
  readonly to: CurrencyCode;
  readonly rate: string;
  /** Date de validité du taux (AAAA-MM-JJ). */
  readonly rateDate: string;
}

/**
 * Trace complète d'une conversion, à stocker avec l'opération financière.
 * Exigence (Prompt 2 §8) : devise d'origine, montant d'origine, taux appliqué,
 * montant converti et date du taux. Un changement de taux ultérieur ne modifie
 * jamais cet enregistrement.
 */
export interface ConversionRecord {
  readonly original: Money;
  readonly converted: Money;
  readonly rateId: string;
  readonly rate: string;
  readonly rateDate: string;
}

export const RATE_DECIMALS = 8;

export function convert(amount: Money, target: CurrencyCode, rate: ExchangeRate): ConversionRecord {
  if (dec(rate.rate).lte(0)) throw new RangeError('Le taux de change doit être strictement positif.');
  let factor;
  if (rate.from === amount.currency && rate.to === target) {
    factor = dec(rate.rate);
  } else if (rate.to === amount.currency && rate.from === target) {
    factor = dec(1).div(rate.rate);
  } else {
    throw new Error(
      `Le taux ${rate.from}→${rate.to} ne permet pas de convertir ${amount.currency}→${target}.`,
    );
  }
  return {
    original: amount,
    converted: money(dec(amount.amount).times(factor), target),
    rateId: rate.id,
    rate: toFixedString(rate.rate, RATE_DECIMALS),
    rateDate: rate.rateDate,
  };
}
