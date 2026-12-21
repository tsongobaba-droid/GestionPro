import { dec, toFixedString, type DecimalInput } from '../money/decimal';
import { MOISTURE_DECIMALS, PERCENT_DECIMALS, theoreticalDrying, WEIGHT_DECIMALS } from './drying';

/**
 * Lots de séchage (Prompt 5) : regroupement et division des achats, humidité,
 * rendement théorique et réel, pertes, coût du kilogramme sec.
 * Toutes les valeurs sont des chaînes décimales exactes (aucun nombre flottant).
 */

// ---------------------------------------------------------------------
// Listes de valeurs (identiques aux types PostgreSQL)
// ---------------------------------------------------------------------
export const LOT_STATUSES = [
  { value: 'preparation', label: 'En préparation' },
  { value: 'waiting', label: 'En attente de séchage' },
  { value: 'drying', label: 'En cours de séchage' },
  { value: 'control', label: 'En contrôle' },
  { value: 'dried', label: 'Séchage terminé' },
  { value: 'available', label: 'Disponible à la vente' },
  { value: 'closed', label: 'Clôturé' },
  { value: 'cancelled', label: 'Annulé' },
] as const;
export type LotStatus = (typeof LOT_STATUSES)[number]['value'];

/**
 * Transitions autorisées. « Séchage terminé » s'obtient uniquement en enregistrant
 * le poids final réel (jamais par un simple changement de statut).
 */
export const LOT_TRANSITIONS: Readonly<Record<LotStatus, readonly LotStatus[]>> = {
  preparation: ['waiting', 'drying', 'cancelled'],
  waiting: ['preparation', 'drying', 'cancelled'],
  drying: ['control'],
  control: ['drying'],
  dried: ['available', 'control'],
  available: ['closed'],
  closed: [],
  cancelled: [],
};

export function canTransition(from: LotStatus, to: LotStatus): boolean {
  return LOT_TRANSITIONS[from].includes(to);
}

/** Les achats peuvent être ajoutés ou retirés tant que le cacao n'est pas mélangé au séchage. */
export function lotAcceptsPurchases(status: LotStatus): boolean {
  return status === 'preparation' || status === 'waiting';
}

/** Mesures, journal, pertes et coûts : possibles tant que le lot n'est ni clôturé ni annulé. */
export function lotIsOpen(status: LotStatus): boolean {
  return status !== 'closed' && status !== 'cancelled';
}

export const DRYING_METHODS = [
  { value: 'soleil', label: 'Au soleil (aire, bâche)' },
  { value: 'claies', label: 'Sur claies' },
  { value: 'sechoir', label: 'Séchoir artificiel' },
  { value: 'mixte', label: 'Mixte' },
  { value: 'autre', label: 'Autre' },
] as const;
export type DryingMethod = (typeof DRYING_METHODS)[number]['value'];

export const DRYING_OPERATIONS = [
  { value: 'mise_au_sechage', label: 'Mise au séchage' },
  { value: 'brassage', label: 'Retournement ou brassage' },
  { value: 'controle_humidite', label: 'Contrôle d’humidité' },
  { value: 'pesee', label: 'Pesée intermédiaire' },
  { value: 'transfert', label: 'Transfert vers un autre espace' },
  { value: 'fin_sechage', label: 'Fin de séchage' },
  { value: 'mise_en_stockage', label: 'Mise en stockage' },
] as const;
export type DryingOperation = (typeof DRYING_OPERATIONS)[number]['value'];

export const LOSS_CAUSES = [
  { value: 'impuretes', label: 'Élimination des impuretés' },
  { value: 'feves_defectueuses', label: 'Retrait des fèves défectueuses' },
  { value: 'manipulation', label: 'Manipulation' },
  { value: 'transport', label: 'Transport' },
  { value: 'erreur_pesee', label: 'Erreur de pesée' },
  { value: 'echantillonnage', label: 'Échantillonnage' },
  { value: 'anormale', label: 'Perte anormale' },
  { value: 'autre', label: 'Autre' },
] as const;
export type LossCause = (typeof LOSS_CAUSES)[number]['value'];

/** Pertes normales ESTIMÉES (prévision) ou pertes réelles CONSTATÉES (pesée). */
export const LOSS_KINDS = [
  { value: 'estimated', label: 'Perte normale estimée' },
  { value: 'actual', label: 'Perte réelle constatée' },
] as const;
export type LossKind = (typeof LOSS_KINDS)[number]['value'];

/**
 * Coûts affectés au lot. Le prix d'achat du cacao n'y figure PAS : il provient
 * des achats eux-mêmes (aucune double comptabilisation).
 */
export const LOT_COST_CATEGORIES = [
  { value: 'transport', label: 'Transport' },
  { value: 'chargement', label: 'Chargement' },
  { value: 'dechargement', label: 'Déchargement' },
  { value: 'sechage', label: 'Séchage' },
  { value: 'main_oeuvre', label: 'Main-d’œuvre' },
  { value: 'stockage', label: 'Stockage' },
  { value: 'autre', label: 'Autre dépense affectée au lot' },
] as const;
export type LotCostCategory = (typeof LOT_COST_CATEGORIES)[number]['value'];

/** Seuils d'alerte par défaut (points de pourcentage du poids initial). */
export const DEFAULT_TARGET_MOISTURE = '8';
export const LOSS_GAP_ALERT_POINTS = '2';
export const SINGLE_LOSS_ALERT_PERCENT = '2';

// ---------------------------------------------------------------------
// Validations
// ---------------------------------------------------------------------
function positive(name: string, v: DecimalInput): void {
  if (!dec(v).gt(0)) throw new RangeError(`${name} doit être strictement positif.`);
}
function moisture(name: string, v: DecimalInput): void {
  const d = dec(v);
  if (d.lt(0) || d.gte(100)) throw new RangeError(`${name} doit être comprise entre 0 et moins de 100 %.`);
}

// ---------------------------------------------------------------------
// Regroupement et division des achats
// ---------------------------------------------------------------------
export interface Allocation {
  readonly quantityKg: DecimalInput;
}

/** Quantité totale d'un lot = somme des quantités apportées par chaque achat. */
export function lotQuantity(allocations: readonly Allocation[]): string {
  return toFixedString(allocations.reduce((s, a) => s.plus(dec(a.quantityKg)), dec(0)), WEIGHT_DECIMALS);
}

export interface AllocationCheck {
  /** Quantité de l'achat encore non répartie AVANT la nouvelle affectation. */
  readonly availableKg: string;
  /** Quantité restante APRÈS la nouvelle affectation. */
  readonly remainingKg: string;
}

/**
 * Vérifie qu'une nouvelle affectation ne dépasse pas la quantité disponible de l'achat.
 * La somme des affectations ne peut jamais dépasser le poids net de l'achat.
 */
export function checkAllocation(purchaseNetKg: DecimalInput, existing: readonly Allocation[], quantityKg: DecimalInput): AllocationCheck {
  positive('La quantité affectée', quantityKg);
  const available = dec(purchaseNetKg).minus(dec(lotQuantity(existing)));
  if (dec(quantityKg).gt(available)) {
    throw new RangeError(`Quantité supérieure à la quantité disponible de l’achat (${toFixedString(available, WEIGHT_DECIMALS)} kg).`);
  }
  return {
    availableKg: toFixedString(available, WEIGHT_DECIMALS),
    remainingKg: toFixedString(available.minus(dec(quantityKg)), WEIGHT_DECIMALS),
  };
}

// ---------------------------------------------------------------------
// Humidité du lot (Prompt 5 §5-6)
// ---------------------------------------------------------------------
export type MoistureSource = 'collective' | 'weighted' | 'estimate';

export const MOISTURE_SOURCE_LABELS: Readonly<Record<MoistureSource, string>> = {
  collective: 'Mesure collective',
  weighted: 'Moyenne pondérée des mesures individuelles',
  estimate: 'Estimation (humidité notée à l’achat)',
};

export interface CollectiveMeasure { readonly moisturePct: DecimalInput; readonly measuredAt: string }
export interface IndividualMeasure { readonly weightKg: DecimalInput; readonly moisturePct: DecimalInput; readonly measuredAt: string }
export interface MoistureEstimate { readonly weightKg: DecimalInput; readonly moisturePct: DecimalInput | null }

export interface LotMoisture {
  readonly value: string;
  readonly source: MoistureSource;
  /** Poids couvert par les mesures utilisées. */
  readonly coveredKg: string;
  /** Nombre de mesures utilisées. */
  readonly samples: number;
  /** Mesures individuelles d'autres jours écartées (non mélangées automatiquement). */
  readonly ignored: number;
}

const day = (iso: string) => iso.slice(0, 10);

/**
 * Humidité moyenne pondérée : Σ(Poids × Humidité) / Poids total.
 * Exemple du cahier : (300 × 12 + 450 × 10 + 250 × 14) / 1 000 = 11,6 %.
 */
export function weightedAverageMoisture(samples: readonly { weightKg: DecimalInput; moisturePct: DecimalInput }[]): string {
  if (samples.length === 0) throw new RangeError('Au moins une mesure est nécessaire.');
  let total = dec(0);
  let weighted = dec(0);
  for (const s of samples) {
    positive('Le poids mesuré', s.weightKg);
    moisture('L’humidité', s.moisturePct);
    total = total.plus(dec(s.weightKg));
    weighted = weighted.plus(dec(s.weightKg).times(dec(s.moisturePct)));
  }
  return toFixedString(weighted.div(total), MOISTURE_DECIMALS);
}

/**
 * Humidité initiale retenue pour le lot, avec sa provenance clairement indiquée :
 *  1. la mesure collective la plus récente ;
 *  2. sinon la moyenne pondérée des mesures individuelles du jour le plus récent
 *     (des mesures prises d'autres jours ne sont pas mélangées automatiquement) ;
 *  3. sinon une estimation à partir de l'humidité notée lors des achats.
 * Renvoie null si aucune donnée n'existe (rien n'est inventé).
 */
export function lotInitialMoisture(input: {
  collective: readonly CollectiveMeasure[];
  individual: readonly IndividualMeasure[];
  estimates: readonly MoistureEstimate[];
}): LotMoisture | null {
  if (input.collective.length > 0) {
    const latest = [...input.collective].sort((a, b) => b.measuredAt.localeCompare(a.measuredAt))[0]!;
    moisture('L’humidité', latest.moisturePct);
    return { value: toFixedString(latest.moisturePct, MOISTURE_DECIMALS), source: 'collective', coveredKg: '0.000', samples: 1, ignored: 0 };
  }
  if (input.individual.length > 0) {
    const lastDay = input.individual.map((m) => day(m.measuredAt)).sort().at(-1)!;
    const used = input.individual.filter((m) => day(m.measuredAt) === lastDay);
    return {
      value: weightedAverageMoisture(used), source: 'weighted', coveredKg: lotQuantity(used.map((m) => ({ quantityKg: m.weightKg }))),
      samples: used.length, ignored: input.individual.length - used.length,
    };
  }
  const known = input.estimates.filter((e): e is { weightKg: DecimalInput; moisturePct: DecimalInput } => e.moisturePct !== null && e.moisturePct !== '');
  if (known.length === 0) return null;
  return {
    value: weightedAverageMoisture(known), source: 'estimate', coveredKg: lotQuantity(known.map((m) => ({ quantityKg: m.weightKg }))),
    samples: known.length, ignored: 0,
  };
}

// ---------------------------------------------------------------------
// Rendement théorique et réel (Prompt 5 §7-10)
// ---------------------------------------------------------------------
export interface TheoreticalYield {
  readonly initialKg: string;
  readonly finalKg: string;
  readonly lossKg: string;
  readonly lossPercent: string;
  readonly yieldPercent: string;
}

/**
 * Poids final théorique = Poids initial × (100 − Humidité initiale) / (100 − Humidité cible).
 * Hypothèse : la matière sèche est conservée ; ce n'est PAS la perte réelle du séchage.
 * Exemple : 1 000 kg à 12 % séchés à 8 % → 956,522 kg, perte 43,478 kg (4,35 %).
 */
export function theoreticalYield(initialKg: DecimalInput, initialMoisturePct: DecimalInput, targetMoisturePct: DecimalInput): TheoreticalYield {
  positive('Le poids initial', initialKg);
  moisture('L’humidité initiale', initialMoisturePct);
  moisture('L’humidité cible', targetMoisturePct);
  const r = theoreticalDrying(initialKg, initialMoisturePct, targetMoisturePct);
  return {
    initialKg: toFixedString(initialKg, WEIGHT_DECIMALS), finalKg: r.finalWeightKg, lossKg: r.lossKg, lossPercent: r.lossPercent,
    yieldPercent: toFixedString(dec(r.finalWeightKg).div(dec(initialKg)).times(100), PERCENT_DECIMALS),
  };
}

export interface ActualYield {
  readonly initialKg: string;
  readonly finalKg: string;
  readonly lossKg: string;
  readonly lossPercent: string;
  readonly yieldPercent: string;
}

/**
 * Perte réelle = Poids initial − Poids final réel ; Taux de perte = Perte / Poids initial × 100 ;
 * Rendement réel = Poids final réel / Poids initial × 100. Exemple : 1 000 → 940 kg : 60 kg, 6 %, 94 %.
 */
export function actualYield(initialKg: DecimalInput, finalKg: DecimalInput): ActualYield {
  positive('Le poids initial', initialKg);
  positive('Le poids final réel', finalKg);
  if (dec(finalKg).gt(dec(initialKg))) {
    throw new RangeError('Le poids final réel ne peut pas dépasser le poids initial : vérifiez les pesées.');
  }
  const loss = dec(initialKg).minus(dec(finalKg));
  return {
    initialKg: toFixedString(initialKg, WEIGHT_DECIMALS), finalKg: toFixedString(finalKg, WEIGHT_DECIMALS),
    lossKg: toFixedString(loss, WEIGHT_DECIMALS),
    lossPercent: toFixedString(loss.div(dec(initialKg)).times(100), PERCENT_DECIMALS),
    yieldPercent: toFixedString(dec(finalKg).div(dec(initialKg)).times(100), PERCENT_DECIMALS),
  };
}

export interface YieldComparison {
  /** Perte réelle − perte théorique (kg). Positif = plus de perte que prévu. */
  readonly gapKg: string;
  /** Écart en points de pourcentage. */
  readonly gapPoints: string;
  /** Pertes réelles anormalement élevées par rapport à la théorie. */
  readonly alert: boolean;
}

export function compareYields(theoretical: TheoreticalYield, actual: ActualYield, alertPoints: DecimalInput = LOSS_GAP_ALERT_POINTS): YieldComparison {
  const gapPoints = dec(actual.lossPercent).minus(dec(theoretical.lossPercent));
  return {
    gapKg: toFixedString(dec(actual.lossKg).minus(dec(theoretical.lossKg)), WEIGHT_DECIMALS),
    gapPoints: toFixedString(gapPoints, PERCENT_DECIMALS),
    alert: gapPoints.gt(dec(alertPoints)),
  };
}

/** Une perte enregistrée est « importante » au-delà de 2 % du poids initial du lot. */
export function isLargeLoss(lossKg: DecimalInput, initialKg: DecimalInput, thresholdPercent: DecimalInput = SINGLE_LOSS_ALERT_PERCENT): boolean {
  if (!dec(initialKg).gt(0)) return false;
  return dec(lossKg).div(dec(initialKg)).times(100).gt(dec(thresholdPercent));
}

/**
 * Répartition ESTIMATIVE de la perte collective entre les achats, au prorata du poids apporté.
 * Ce n'est jamais une mesure réelle par fournisseur : à afficher comme estimation.
 */
export function estimatedLossShares<T extends { quantityKg: DecimalInput }>(allocations: readonly T[], lotLossKg: DecimalInput):
  (T & { estimatedLossKg: string })[] {
  const total = dec(lotQuantity(allocations));
  return allocations.map((a) => ({
    ...a,
    estimatedLossKg: total.isZero() ? '0.000' : toFixedString(dec(a.quantityKg).div(total).times(dec(lotLossKg)), WEIGHT_DECIMALS),
  }));
}

// ---------------------------------------------------------------------
// Coût du kilogramme sec (Prompt 5 §12)
// ---------------------------------------------------------------------
export interface CostAllocation { readonly quantityKg: DecimalInput; readonly unitPrice: DecimalInput; readonly currency: string }
export interface LotCost { readonly amount: DecimalInput; readonly currency: string }

export interface LotCostLine {
  readonly currency: string;
  /** Part du prix d'achat affectée au lot = Σ(quantité affectée × prix unitaire de l'achat). */
  readonly purchaseCost: string;
  /** Autres coûts enregistrés au niveau du lot (transport, séchage, main-d'œuvre…). */
  readonly otherCosts: string;
  readonly total: string;
  /** Coût par kg sec (null tant que le poids sec n'est pas connu). */
  readonly perDryKg: string | null;
}

/**
 * Coût du kilogramme sec = Coût total attribuable au lot / Poids sec obtenu.
 * Méthode d'affectation documentée : la part d'un achat dans un lot est proportionnelle
 * au poids apporté (quantité × prix unitaire). Un achat réparti sur deux lots est donc
 * compté une seule fois au total. Les coûts sont présentés par devise (pas de conversion implicite).
 */
export function lotCostPerDryKg(input: {
  allocations: readonly CostAllocation[];
  costs: readonly LotCost[];
  dryKg: DecimalInput | null;
}): LotCostLine[] {
  const currencies = [...new Set([...input.allocations.map((a) => a.currency), ...input.costs.map((c) => c.currency)])].sort();
  if (input.dryKg !== null) positive('Le poids sec', input.dryKg);
  return currencies.map((cur) => {
    const purchase = input.allocations.filter((a) => a.currency === cur)
      .reduce((s, a) => s.plus(dec(toFixedString(dec(a.quantityKg).times(dec(a.unitPrice)), 2))), dec(0));
    const other = input.costs.filter((c) => c.currency === cur).reduce((s, c) => {
      if (!dec(c.amount).gt(0)) throw new RangeError('Un coût doit être strictement positif.');
      return s.plus(dec(c.amount));
    }, dec(0));
    const total = purchase.plus(other);
    return {
      currency: cur, purchaseCost: toFixedString(purchase, 2), otherCosts: toFixedString(other, 2), total: toFixedString(total, 2),
      perDryKg: input.dryKg === null ? null : toFixedString(total.div(dec(input.dryKg)), 4),
    };
  });
}

/** Convertit une ligne de coût vers une autre devise avec un taux USD → CDF fourni explicitement. */
export function convertCost(amount: DecimalInput, from: string, to: string, usdToCdf: DecimalInput): string {
  if (from === to) return toFixedString(amount, 2);
  positive('Le taux de change', usdToCdf);
  return toFixedString(from === 'USD' ? dec(amount).times(dec(usdToCdf)) : dec(amount).div(dec(usdToCdf)), 2);
}
