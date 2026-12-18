import { dec, toFixedString, type DecimalInput } from '../money/decimal';

/** Précisions de stockage (alignées sur les colonnes PostgreSQL). */
export const WEIGHT_DECIMALS = 3; // kg, au gramme près — numeric(14,3)
export const MOISTURE_DECIMALS = 2; // % d'humidité — numeric(5,2)
export const PERCENT_DECIMALS = 2;

function assertMoisture(name: string, value: DecimalInput): void {
  const v = dec(value);
  if (v.lt(0) || v.gte(100)) {
    throw new RangeError(`${name} doit être comprise entre 0 et 100 % (reçu : ${v.toString()}).`);
  }
}

function assertWeight(name: string, value: DecimalInput): void {
  if (dec(value).lt(0)) throw new RangeError(`${name} ne peut pas être négatif.`);
}

export interface TheoreticalDryingResult {
  /** Poids final théorique (kg), valeur CALCULÉE. */
  readonly finalWeightKg: string;
  /** Perte théorique (kg). */
  readonly lossKg: string;
  /** Perte théorique en % du poids initial. */
  readonly lossPercent: string;
}

/**
 * Rendement théorique au séchage (conservation de la matière sèche) :
 *   Poids final = Poids initial × (100 − Humidité initiale) / (100 − Humidité finale)
 *   Perte théorique = Poids initial − Poids final
 * Source : cahier des charges, Partie V.
 */
export function theoreticalDrying(
  initialWeightKg: DecimalInput,
  initialMoisturePct: DecimalInput,
  targetMoisturePct: DecimalInput,
): TheoreticalDryingResult {
  assertWeight('Le poids initial', initialWeightKg);
  assertMoisture("L'humidité initiale", initialMoisturePct);
  assertMoisture("L'humidité finale", targetMoisturePct);
  if (dec(targetMoisturePct).gt(initialMoisturePct)) {
    throw new RangeError("L'humidité finale visée ne peut pas dépasser l'humidité initiale.");
  }
  const initial = dec(initialWeightKg);
  const final = initial.times(dec(100).minus(initialMoisturePct)).div(dec(100).minus(targetMoisturePct));
  const loss = initial.minus(final);
  const lossPct = initial.isZero() ? dec(0) : loss.div(initial).times(100);
  return {
    finalWeightKg: toFixedString(final, WEIGHT_DECIMALS),
    lossKg: toFixedString(loss, WEIGHT_DECIMALS),
    lossPercent: toFixedString(lossPct, PERCENT_DECIMALS),
  };
}

export interface MoistureSample {
  readonly weightKg: DecimalInput;
  readonly moisturePct: DecimalInput;
}

/**
 * Humidité moyenne pondérée d'un lot collectif :
 *   Humidité moyenne = Σ(Poids × Humidité) / Poids total
 */
export function weightedMoisture(samples: readonly MoistureSample[]): string {
  if (samples.length === 0) throw new RangeError('Au moins une mesure est nécessaire.');
  let totalWeight = dec(0);
  let weighted = dec(0);
  for (const s of samples) {
    assertWeight('Le poids', s.weightKg);
    assertMoisture("L'humidité", s.moisturePct);
    totalWeight = totalWeight.plus(s.weightKg);
    weighted = weighted.plus(dec(s.weightKg).times(s.moisturePct));
  }
  if (totalWeight.isZero()) throw new RangeError('Le poids total ne peut pas être nul.');
  return toFixedString(weighted.div(totalWeight), MOISTURE_DECIMALS);
}

export interface ActualVsTheoretical {
  readonly actualLossKg: string;
  /** Écart = Perte réelle − Perte théorique (positif = plus de perte que prévu). */
  readonly gapKg: string;
}

export function compareActualLoss(
  initialWeightKg: DecimalInput,
  actualFinalWeightKg: DecimalInput,
  theoreticalLossKg: DecimalInput,
): ActualVsTheoretical {
  assertWeight('Le poids initial', initialWeightKg);
  assertWeight('Le poids final réel', actualFinalWeightKg);
  const actualLoss = dec(initialWeightKg).minus(actualFinalWeightKg);
  return {
    actualLossKg: toFixedString(actualLoss, WEIGHT_DECIMALS),
    gapKg: toFixedString(actualLoss.minus(theoreticalLossKg), WEIGHT_DECIMALS),
  };
}
