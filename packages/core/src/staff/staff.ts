import { dec, toFixedString, type DecimalInput } from '../money/decimal';

/**
 * Personnel, acheteurs de terrain, fonds confiés, commissions, salaires et performances (Prompt 9).
 * Règles clés : budget attribué ≠ argent remis ≠ dépense effectuée ; dépense déclarée ≠ dépense validée ;
 * commission calculée ≠ commission payée. Une remise de fonds à un acheteur n'est pas une dépense de l'entreprise.
 * Les calculs de cette page sont identiques à ceux du serveur (fonctions SQL du Prompt 9).
 */
export const EMPLOYEE_CATEGORIES = [
  { value: 'acheteur', label: 'Acheteur de cacao' }, { value: 'responsable_depot', label: 'Responsable de dépôt' },
  { value: 'gestionnaire', label: 'Gestionnaire' }, { value: 'caissier', label: 'Caissier' },
  { value: 'responsable_financier', label: 'Responsable financier' }, { value: 'chauffeur', label: 'Chauffeur' },
  { value: 'transporteur', label: 'Transporteur' }, { value: 'superviseur', label: 'Superviseur' },
  { value: 'administrateur', label: 'Administrateur' }, { value: 'autre', label: 'Autre fonction' },
] as const;
export type EmployeeCategory = (typeof EMPLOYEE_CATEGORIES)[number]['value'];

export const CONTRACT_TYPES = [
  { value: 'cdi', label: 'Contrat à durée indéterminée' }, { value: 'cdd', label: 'Contrat à durée déterminée' },
  { value: 'journalier', label: 'Journalier' }, { value: 'saisonnier', label: 'Saisonnier (campagne)' },
  { value: 'prestataire', label: 'Prestataire / commission seule' }, { value: 'stage', label: 'Stage' }, { value: 'autre', label: 'Autre' },
] as const;
export const EMPLOYEE_STATUSES = [
  { value: 'active', label: 'Actif' }, { value: 'suspended', label: 'Suspendu' }, { value: 'inactive', label: 'Inactif' },
] as const;
export const PAY_PERIODS = [{ value: 'month', label: 'Par mois' }, { value: 'week', label: 'Par semaine' }, { value: 'day', label: 'Par jour' }] as const;

/** Catégories de dépenses qu'un acheteur peut déclarer (codes des catégories financières du Prompt 8). */
export const BUYER_EXPENSE_CATEGORIES = [
  { value: 'transport', label: 'Transport' }, { value: 'carburant', label: 'Carburant' }, { value: 'restauration', label: 'Restauration' },
  { value: 'hebergement', label: 'Hébergement' }, { value: 'communication', label: 'Communication' }, { value: 'chargement', label: 'Chargement' },
  { value: 'dechargement', label: 'Déchargement' }, { value: 'manutention', label: 'Manutention' }, { value: 'autre_depense', label: 'Autre dépense' },
] as const;

export const COMMISSION_KINDS = [
  { value: 'per_kg', label: 'Commission par kg acheté' }, { value: 'per_ton', label: 'Commission par tonne achetée' },
  { value: 'volume_bonus', label: 'Prime de volume (seuil de kg)' }, { value: 'price_respect', label: 'Prime de respect du prix maximum' },
  { value: 'quality_bonus', label: 'Prime de qualité (par kg de la qualité choisie)' }, { value: 'objective_bonus', label: 'Prime d’objectif atteint' },
] as const;
export type CommissionKind = (typeof COMMISSION_KINDS)[number]['value'];

export const OBJECTIVE_METRICS = [
  { value: 'kg', label: 'Quantité achetée (kg)', lowerIsBetter: false },
  { value: 'avg_price_max', label: 'Prix moyen maximum (par kg)', lowerIsBetter: true },
  { value: 'budget', label: 'Budget à respecter (montant maximum)', lowerIsBetter: true },
  { value: 'new_suppliers', label: 'Nouveaux fournisseurs', lowerIsBetter: false },
  { value: 'delivery_pct', label: 'Part livrée au dépôt (%)', lowerIsBetter: false },
  { value: 'quality_pct', label: 'Part de bonne qualité (%)', lowerIsBetter: false },
] as const;
export type ObjectiveMetric = (typeof OBJECTIVE_METRICS)[number]['value'];
export const OBJECTIVE_PERIODS = [{ value: 'day', label: 'Par jour' }, { value: 'week', label: 'Par semaine' }, { value: 'month', label: 'Par mois' }] as const;
export type ObjectivePeriod = (typeof OBJECTIVE_PERIODS)[number]['value'];

export type StaffAlertKind = 'budget_overrun' | 'price_above_max' | 'funds_unjustified' | 'advance_open' | 'unusual_expense'
  | 'undelivered' | 'quantity_gap' | 'report_late' | 'unusual_activity' | 'inactive_buyer';

const A = 2;

/** Montant reçu − dépenses justifiées − montant retourné = solde à justifier (négatif : l'acheteur a avancé de son argent). */
export function fundsToJustify(received: DecimalInput, justified: DecimalInput, returned: DecimalInput): string {
  return toFixedString(dec(received).minus(dec(justified)).minus(dec(returned)), A);
}

/** Position d'un budget : utilisé = achats payés + avances + dépenses validées ; dépassement si négatif. */
export function budgetPosition(p: { allocated: DecimalInput; purchases: DecimalInput; advances: DecimalInput; expenses: DecimalInput }) {
  const used = dec(p.purchases).plus(dec(p.advances)).plus(dec(p.expenses));
  const available = dec(p.allocated).minus(used);
  return { used: toFixedString(used, A), available: toFixedString(available.gt(0) ? available : 0, A), overrun: toFixedString(available.lt(0) ? available.neg() : 0, A) };
}

export interface CommissionRule { kind: CommissionKind; rate: DecimalInput; minKg?: DecimalInput | null; thresholdPct?: DecimalInput | null; cap?: DecimalInput | null }
export interface CommissionStats { kg: DecimalInput; qualityKg?: DecimalInput; aboveMaxCount?: number; objectivePct?: DecimalInput | null }

/** Commission ou prime d'une période (montant prévisionnel tant qu'elle n'est pas validée). */
export function commissionAmount(rule: CommissionRule, s: CommissionStats): string {
  const kg = dec(s.kg);
  if (rule.minKg != null && kg.lt(dec(rule.minKg))) return '0.00';
  let v = dec(0);
  switch (rule.kind) {
    case 'per_kg': v = kg.times(dec(rule.rate)); break;
    case 'per_ton': v = kg.div(1000).times(dec(rule.rate)); break;
    case 'volume_bonus': v = kg.gt(0) ? dec(rule.rate) : dec(0); break;
    case 'price_respect': v = kg.gt(0) && (s.aboveMaxCount ?? 0) === 0 ? dec(rule.rate) : dec(0); break;
    case 'quality_bonus': v = dec(s.qualityKg ?? 0).times(dec(rule.rate)); break;
    case 'objective_bonus': v = s.objectivePct != null && dec(s.objectivePct).gte(dec(rule.thresholdPct ?? 100)) ? dec(rule.rate) : dec(0); break;
  }
  if (rule.cap != null && v.gt(dec(rule.cap))) v = dec(rule.cap);
  return toFixedString(v, A);
}

/** Net à payer = base + primes + commissions − retenues − avances sur salaire (jamais négatif). */
export function payslipNet(p: { base: DecimalInput; bonuses?: DecimalInput; commissions?: DecimalInput; deductions?: DecimalInput; advances?: DecimalInput }): string {
  const n = dec(p.base).plus(dec(p.bonuses ?? 0)).plus(dec(p.commissions ?? 0)).minus(dec(p.deductions ?? 0)).minus(dec(p.advances ?? 0));
  if (n.lt(0)) throw new Error('Les retenues dépassent la rémunération : net négatif.');
  return toFixedString(n, A);
}

const DAY = 86400000;
/** Nombre de jours (inclus) d'une période. */
export function periodDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;
}

/**
 * Objectif ramené à la période consultée : un objectif « par jour » de 100 kg sur 30 jours = 3 000 kg.
 * Les pourcentages, prix et budgets ne se multiplient pas (sauf un budget périodique).
 */
export function scaledTarget(target: DecimalInput, metric: ObjectiveMetric, period: ObjectivePeriod, from: string, to: string): string {
  if (metric === 'avg_price_max' || metric === 'delivery_pct' || metric === 'quality_pct') return toFixedString(dec(target), A);
  const days = periodDays(from, to);
  const factor = period === 'day' ? days : period === 'week' ? days / 7 : days / 30;
  return toFixedString(dec(target).times(factor), A);
}

/** Réalisation en % et écart ; pour un plafond (prix, budget), rester en dessous = 100 %. */
export function achievement(target: DecimalInput, actual: DecimalInput, lowerIsBetter: boolean): { pct: string; gap: string } {
  const t = dec(target);
  const a = dec(actual);
  const gap = toFixedString(a.minus(t), A);
  if (t.lte(0)) return { pct: '0.00', gap };
  if (lowerIsBetter) {
    if (a.lte(t)) return { pct: '100.00', gap };
    return { pct: toFixedString(dec(100).minus(a.minus(t).div(t).times(100)).gt(0) ? dec(100).minus(a.minus(t).div(t).times(100)) : 0, A), gap };
  }
  return { pct: toFixedString(a.div(t).times(100), A), gap };
}

/**
 * Score global d'un acheteur (0–100) : jamais la quantité seule. Chaque critère est noté de 0 à 100 :
 * volume (objectif kg) 30 %, prix 20 %, qualité 15 %, livraisons 15 %, dépenses 10 %, justification des fonds 10 %.
 */
export const PERFORMANCE_WEIGHTS = { volume: 30, price: 20, quality: 15, delivery: 15, expenses: 10, justification: 10 } as const;
export function performanceScore(c: Record<keyof typeof PERFORMANCE_WEIGHTS, DecimalInput>): string {
  let total = dec(0);
  for (const [k, w] of Object.entries(PERFORMANCE_WEIGHTS) as [keyof typeof PERFORMANCE_WEIGHTS, number][]) {
    const v = dec(c[k]);
    total = total.plus((v.gt(100) ? dec(100) : v.lt(0) ? dec(0) : v).times(w).div(100));
  }
  return toFixedString(total, A);
}
