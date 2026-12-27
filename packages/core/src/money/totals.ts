import { dec, toFixedString, type DecimalInput } from './decimal';

/** Somme exacte de montants ou de poids reçus en texte (jamais de nombre approximatif). Vide = 0. */
export function sumDecimals(values: Iterable<DecimalInput | null | undefined>, decimals = 2): string {
  let total = dec(0);
  for (const v of values) if (v !== null && v !== undefined && v !== '') total = total.plus(dec(v));
  return toFixedString(total, decimals);
}

/** Totaux séparés par devise : USD et FC ne sont jamais additionnés. L'ordre d'apparition est gardé. */
export function totalsByCurrency<T extends { currency: string }>(items: Iterable<T>, pick: (item: T) => DecimalInput | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const item of items) out.set(item.currency, sumDecimals([out.get(item.currency), pick(item)]));
  return out;
}

/** Montant net d'un document : brut moins ce qui a été crédité (retour). */
export const minusDecimals = (a: DecimalInput, b: DecimalInput, decimals = 2): string => toFixedString(dec(a).minus(dec(b)), decimals);
/** Prix × quantité, arrondi au centième (règle commune : demi supérieur). */
export const timesDecimals = (a: DecimalInput, b: DecimalInput, decimals = 2): string => toFixedString(dec(a).times(dec(b)), decimals);

/** Conversion d'affichage USD ↔ FC avec le taux « 1 USD = x FC ». Jamais enregistrée. */
export function convertForDisplay(amount: DecimalInput, from: string, to: string, usdCdf: DecimalInput): string | null {
  if (from === to) return toFixedString(amount, 2);
  if (dec(usdCdf).lte(0)) return null;
  if (from === 'CDF' && to === 'USD') return toFixedString(dec(amount).div(dec(usdCdf)), 2);
  if (from === 'USD' && to === 'CDF') return timesDecimals(amount, usdCdf);
  return null;
}
