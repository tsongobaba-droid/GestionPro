import Decimal from 'decimal.js';

/**
 * Instance Decimal isolée pour tous les calculs métier :
 * 40 chiffres significatifs, arrondi « commercial » (demi supérieur, ROUND_HALF_UP).
 * Aucun calcul monétaire ou de poids ne doit utiliser les nombres flottants JavaScript.
 */
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;

/** Valeur décimale acceptée en entrée : chaîne ("1250.50"), entier, ou Decimal. */
export type DecimalInput = string | number | Dec;

export function dec(value: DecimalInput): Dec {
  if (typeof value === 'number' && !Number.isInteger(value)) {
    // Les flottants sont refusés : ils introduisent des erreurs d'arrondi invisibles.
    throw new TypeError(
      `Nombre à virgule refusé (${value}). Transmettre la valeur sous forme de chaîne, ex. "${value}".`,
    );
  }
  const d = new D(value);
  if (!d.isFinite()) throw new RangeError(`Valeur décimale invalide : ${String(value)}`);
  return d;
}

/** Arrondit et renvoie une chaîne à nombre de décimales fixe (format de stockage / transport). */
export function toFixedString(value: DecimalInput, decimals: number): string {
  return dec(value).toDecimalPlaces(decimals).toFixed(decimals);
}
