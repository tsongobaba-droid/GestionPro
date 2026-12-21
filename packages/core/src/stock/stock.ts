import type { CurrencyCode } from '../money/currency';
import { dec, toFixedString, type DecimalInput } from '../money/decimal';

/**
 * Dépôts, stocks, transferts et transport (Prompt 6).
 *
 * Principe : le JOURNAL DES MOUVEMENTS est la seule source de vérité. Chaque kilogramme se trouve
 * à tout instant dans UN seul « emplacement » (dépôt + état). Un changement d'état produit deux
 * mouvements de même quantité (sortie de l'ancien état, entrée dans le nouveau), ce qui rend le
 * double comptage impossible : stock physique = somme des mouvements validés.
 */

const WEIGHT_DECIMALS = 3;

// ---------------------------------------------------------------------
// États du cacao (identiques au type PostgreSQL stock_state)
// ---------------------------------------------------------------------
export const STOCK_STATES = [
  { value: 'wet', label: 'Cacao humide' },
  { value: 'drying', label: 'En cours de séchage' },
  { value: 'dry', label: 'Cacao sec' },
  { value: 'transit', label: 'En transit' },
] as const;
export type StockState = (typeof STOCK_STATES)[number]['value'];
/** États qu'un utilisateur peut sortir, transférer ou inventorier (le séchage et le transit sont pilotés par leurs modules). */
export const MOVABLE_STATES = ['wet', 'dry'] as const satisfies readonly StockState[];
export type MovableState = (typeof MOVABLE_STATES)[number];

export const MOVEMENT_KINDS = [
  { value: 'purchase_in', label: 'Entrée après achat', manual: false },
  { value: 'to_drying', label: 'Sortie vers un lot de séchage', manual: false },
  { value: 'drying_return', label: 'Retour d’un lot de séchage', manual: false },
  { value: 'drying_out', label: 'Fin de séchage (consommation)', manual: false },
  { value: 'drying_loss', label: 'Perte au séchage', manual: false },
  { value: 'drying_in', label: 'Entrée après séchage', manual: false },
  { value: 'sale_out', label: 'Sortie pour vente', manual: true },
  { value: 'transport_out', label: 'Sortie pour transport', manual: true },
  { value: 'transfer_out', label: 'Départ de transfert', manual: false },
  { value: 'transfer_in', label: 'Réception de transfert', manual: false },
  { value: 'transfer_gap', label: 'Écart de transfert', manual: false },
  { value: 'transfer_return', label: 'Retour d’écart au dépôt expéditeur', manual: false },
  { value: 'loss', label: 'Perte ou détérioration', manual: true },
  { value: 'adjustment', label: 'Ajustement de stock', manual: true },
  { value: 'inventory_adjustment', label: 'Ajustement après inventaire', manual: false },
  { value: 'return_in', label: 'Retour de cacao', manual: true },
  { value: 'correction', label: 'Correction autorisée (régularisation)', manual: false },
] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number]['value'];
/** Sorties saisissables à la main (toujours négatives). */
export const EXIT_KINDS = ['sale_out', 'transport_out', 'loss'] as const satisfies readonly MovementKind[];
export type ExitKind = (typeof EXIT_KINDS)[number];

export const DEPOT_TYPES = [
  { value: 'magasin', label: 'Magasin' },
  { value: 'entrepot', label: 'Entrepôt' },
  { value: 'sechoir', label: 'Aire ou station de séchage' },
  { value: 'collecte', label: 'Point de collecte' },
  { value: 'port', label: 'Point d’expédition' },
  { value: 'autre', label: 'Autre' },
] as const;
export type DepotType = (typeof DEPOT_TYPES)[number]['value'];

// ---------------------------------------------------------------------
// Niveaux de stock calculés à partir des mouvements
// ---------------------------------------------------------------------
export interface MovementLike {
  depotId: string;
  state: StockState;
  quantityKg: DecimalInput; // signée : + entrée, − sortie
}
export type StateLevels = Record<StockState, string>;

function emptyLevels(): StateLevels {
  return { wet: '0.000', drying: '0.000', dry: '0.000', transit: '0.000' };
}

/** Stock par dépôt et par état = somme des mouvements validés (jamais une valeur saisie). */
export function stockLevels(movements: readonly MovementLike[]): Map<string, StateLevels> {
  const out = new Map<string, StateLevels>();
  for (const m of movements) {
    const lv = out.get(m.depotId) ?? emptyLevels();
    lv[m.state] = toFixedString(dec(lv[m.state]).plus(dec(m.quantityKg)), WEIGHT_DECIMALS);
    out.set(m.depotId, lv);
  }
  return out;
}

/** Total entreprise par état (somme des dépôts). Le stock physique total compte chaque kg une seule fois. */
export function companyTotals(levels: Map<string, StateLevels>): StateLevels & { physical: string } {
  const t = emptyLevels();
  for (const lv of levels.values()) {
    for (const s of STOCK_STATES) t[s.value] = toFixedString(dec(t[s.value]).plus(dec(lv[s.value])), WEIGHT_DECIMALS);
  }
  const physical = toFixedString(dec(t.wet).plus(dec(t.drying)).plus(dec(t.dry)).plus(dec(t.transit)), WEIGHT_DECIMALS);
  return { ...t, physical };
}

/**
 * Stock disponible : physique − réservé. Une réservation n'est PAS une sortie physique.
 */
export function availableStock(physicalKg: DecimalInput, reservedKg: DecimalInput = 0): string {
  return toFixedString(dec(physicalKg).minus(dec(reservedKg)), WEIGHT_DECIMALS);
}

function assertWeight(value: DecimalInput, label: string): void {
  const d = dec(value);
  if (!d.isFinite() || d.lte(0) || d.decimalPlaces() > WEIGHT_DECIMALS) {
    throw new Error(`${label} invalide (nombre positif, 3 décimales au plus).`);
  }
}

/** Bloque toute sortie, transfert ou réservation supérieure à la quantité réellement disponible. */
export function checkExit(availableKg: DecimalInput, quantityKg: DecimalInput): { remainingKg: string } {
  assertWeight(quantityKg, 'Quantité');
  if (dec(quantityKg).gt(dec(availableKg))) {
    throw new Error(`Stock insuffisant : ${toFixedString(dec(availableKg).lt(0) ? 0 : availableKg, WEIGHT_DECIMALS)} kg disponibles, ${toFixedString(quantityKg, WEIGHT_DECIMALS)} kg demandés.`);
  }
  return { remainingKg: toFixedString(dec(availableKg).minus(dec(quantityKg)), WEIGHT_DECIMALS) };
}

// ---------------------------------------------------------------------
// Séchage : seul le poids RÉEL détermine le stock sec
// ---------------------------------------------------------------------
export interface DryingStockResult {
  dryingOutKg: string; // sortie du stock en séchage (part devenue cacao sec)
  lossKg: string; // perte constatée
  dryInKg: string; // entrée en stock sec
}

/**
 * Exemple du cahier : 1 000 kg humides → 940 kg secs ⇒ sortie 1 000, entrée 940, perte 60.
 * Le rendement théorique n'est jamais utilisé comme stock.
 */
export function dryingStockMovements(trackedKg: DecimalInput, finalKg: DecimalInput, lotInitialKg: DecimalInput = trackedKg): DryingStockResult {
  assertWeight(trackedKg, 'Quantité en séchage');
  assertWeight(finalKg, 'Poids final réel');
  if (dec(finalKg).gt(dec(lotInitialKg))) throw new Error('Le poids final ne peut pas dépasser le poids mis au séchage.');
  // Si une partie du lot n'était pas suivie en stock (aucun dépôt), on ne retient que la part suivie.
  const dry = dec(finalKg).times(dec(trackedKg)).div(dec(lotInitialKg)).toDecimalPlaces(WEIGHT_DECIMALS);
  return {
    dryingOutKg: toFixedString(dry, WEIGHT_DECIMALS),
    lossKg: toFixedString(dec(trackedKg).minus(dry), WEIGHT_DECIMALS),
    dryInKg: toFixedString(dry, WEIGHT_DECIMALS),
  };
}

// ---------------------------------------------------------------------
// Transferts entre dépôts
// ---------------------------------------------------------------------
export const TRANSFER_STATUSES = [
  { value: 'draft', label: 'Brouillon' },
  { value: 'pending', label: 'En attente de validation' },
  { value: 'validated', label: 'Validé' },
  { value: 'preparing', label: 'En préparation' },
  { value: 'in_transit', label: 'En transit' },
  { value: 'partially_received', label: 'Partiellement reçu' },
  { value: 'received', label: 'Reçu' },
  { value: 'closed', label: 'Clôturé' },
  { value: 'cancelled', label: 'Annulé' },
] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number]['value'];

/** Étapes manuelles (le départ, la réception et la clôture ont leurs propres opérations). */
export const TRANSFER_TRANSITIONS: Readonly<Record<TransferStatus, readonly TransferStatus[]>> = {
  draft: ['pending', 'cancelled'],
  pending: ['validated', 'draft', 'cancelled'],
  validated: ['preparing', 'cancelled'],
  preparing: ['validated', 'cancelled'],
  in_transit: [],
  partially_received: [],
  received: [],
  closed: [],
  cancelled: [],
};
export function canTransferTransition(from: TransferStatus, to: TransferStatus): boolean {
  return TRANSFER_TRANSITIONS[from].includes(to);
}
export function transferCanDepart(status: TransferStatus): boolean {
  return status === 'validated' || status === 'preparing';
}
export function transferCanReceive(status: TransferStatus): boolean {
  return status === 'in_transit' || status === 'partially_received';
}

export const GAP_DECISIONS = [
  { value: 'loss', label: 'Perte acceptée' },
  { value: 'claim', label: 'Réclamation au transporteur (perte en attendant)' },
  { value: 'return', label: 'Retour au dépôt expéditeur' },
] as const;
export type GapDecision = (typeof GAP_DECISIONS)[number]['value'];

export interface TransferBalance {
  shippedKg: string;
  receivedKg: string;
  inTransitKg: string;
  gapKg: string;
  gapPercent: string;
}

/** Poids expédié / reçu / écart. 500 expédiés, 495 reçus ⇒ écart 5 kg (1 %). */
export function transferBalance(shippedKg: DecimalInput, receipts: readonly DecimalInput[]): TransferBalance {
  assertWeight(shippedKg, 'Poids expédié');
  const received = receipts.reduce<ReturnType<typeof dec>>((s, r) => s.plus(dec(r)), dec(0));
  if (received.gt(dec(shippedKg))) throw new Error('La quantité reçue ne peut pas dépasser la quantité expédiée.');
  const gap = dec(shippedKg).minus(received);
  return {
    shippedKg: toFixedString(shippedKg, WEIGHT_DECIMALS),
    receivedKg: toFixedString(received, WEIGHT_DECIMALS),
    inTransitKg: toFixedString(gap, WEIGHT_DECIMALS),
    gapKg: toFixedString(gap, WEIGHT_DECIMALS),
    gapPercent: toFixedString(gap.div(dec(shippedKg)).times(100), 2),
  };
}

/** Une réception ne peut porter que sur la quantité encore en transit. */
export function checkReceipt(shippedKg: DecimalInput, alreadyReceived: readonly DecimalInput[], receivedKg: DecimalInput): TransferBalance {
  assertWeight(receivedKg, 'Poids reçu');
  return transferBalance(shippedKg, [...alreadyReceived, receivedKg]);
}

// ---------------------------------------------------------------------
// Inventaire physique
// ---------------------------------------------------------------------
export interface InventoryGap {
  gapKg: string; // physique − théorique (négatif = manquant)
  direction: 'none' | 'positive' | 'negative';
  needsJustification: boolean;
}
/** Théorique 1 000 kg, physique 985 kg ⇒ écart −15 kg, justification obligatoire. */
export function inventoryGap(theoreticalKg: DecimalInput, countedKg: DecimalInput): InventoryGap {
  const c = dec(countedKg);
  if (!c.isFinite() || c.lt(0) || c.decimalPlaces() > WEIGHT_DECIMALS) throw new Error('Quantité comptée invalide (≥ 0, 3 décimales au plus).');
  const gap = c.minus(dec(theoreticalKg));
  return {
    gapKg: toFixedString(gap, WEIGHT_DECIMALS),
    direction: gap.isZero() ? 'none' : gap.gt(0) ? 'positive' : 'negative',
    needsJustification: !gap.isZero(),
  };
}

// ---------------------------------------------------------------------
// Transport et répartition des coûts (jamais comptés deux fois)
// ---------------------------------------------------------------------
export const TRANSPORT_KINDS = [
  { value: 'internal', label: 'Transport interne' },
  { value: 'external', label: 'Prestataire externe' },
] as const;
export type TransportKind = (typeof TRANSPORT_KINDS)[number]['value'];

export const TRANSPORT_STATUSES = [
  { value: 'planned', label: 'Prévu' },
  { value: 'in_transit', label: 'En route' },
  { value: 'arrived', label: 'Arrivé' },
  { value: 'cancelled', label: 'Annulé' },
] as const;
export type TransportStatus = (typeof TRANSPORT_STATUSES)[number]['value'];

export const COST_TARGETS = [
  { value: 'purchase', label: 'Transport d’un achat' },
  { value: 'lot', label: 'Lot de séchage' },
  { value: 'transfer', label: 'Transfert entre dépôts' },
  { value: 'customer', label: 'Transport vers le client' },
] as const;
export type CostTarget = (typeof COST_TARGETS)[number]['value'];

export const LOGISTIC_COST_KINDS = [
  { value: 'transport', label: 'Transport' },
  { value: 'chargement', label: 'Chargement' },
  { value: 'dechargement', label: 'Déchargement' },
  { value: 'autre', label: 'Autres frais logistiques' },
] as const;

export interface TransportCostShare { targetType: CostTarget; targetId: string; amount: DecimalInput }

/**
 * Vérifie une nouvelle affectation du coût d'un transport :
 * - une même cible ne reçoit le coût d'un transport qu'une seule fois ;
 * - la somme affectée ne dépasse jamais le coût total du transport.
 */
export function checkCostAllocation(totalCost: DecimalInput, existing: readonly TransportCostShare[], next: TransportCostShare): { remaining: string } {
  const amount = dec(next.amount);
  if (!amount.isFinite() || amount.lte(0) || amount.decimalPlaces() > 2) throw new Error('Montant invalide (positif, 2 décimales au plus).');
  if (existing.some((a) => a.targetType === next.targetType && a.targetId === next.targetId)) {
    throw new Error('Ce coût de transport est déjà affecté à cette opération : il ne peut pas être compté deux fois.');
  }
  const used = existing.reduce<ReturnType<typeof dec>>((s, a) => s.plus(dec(a.amount)), dec(0));
  if (used.plus(amount).gt(dec(totalCost))) {
    throw new Error(`Répartition impossible : il reste ${toFixedString(dec(totalCost).minus(used), 2)} à répartir sur ce transport.`);
  }
  return { remaining: toFixedString(dec(totalCost).minus(used).minus(amount), 2) };
}

/** Répartition documentée d'un coût entre plusieurs cibles, au prorata des quantités (centimes exacts). */
export function splitCostByWeight<T extends { quantityKg: DecimalInput }>(totalCost: DecimalInput, targets: readonly T[]): (T & { amount: string })[] {
  const total = targets.reduce<ReturnType<typeof dec>>((s, t) => s.plus(dec(t.quantityKg)), dec(0));
  if (total.lte(0)) throw new Error('Quantités nulles : répartition impossible.');
  let given = dec(0);
  return targets.map((t, i) => {
    const amount = i === targets.length - 1
      ? dec(totalCost).minus(given)
      : dec(totalCost).times(dec(t.quantityKg)).div(total).toDecimalPlaces(2);
    given = given.plus(amount);
    return { ...t, amount: toFixedString(amount, 2) };
  });
}

// ---------------------------------------------------------------------
// Valorisation : coût moyen pondéré PAR DEVISE D'ORIGINE (aucune conversion implicite)
// ---------------------------------------------------------------------
export interface CostLayer { quantityKg: DecimalInput; cost: DecimalInput; currency: CurrencyCode }
export type PerKgCost = Partial<Record<CurrencyCode, string>>;

/**
 * Coût moyen pondéré d'un kilogramme, exprimé dans chaque devise d'origine.
 * Ex. 600 kg à 2 USD + 400 kg à 5 000 FC ⇒ 1,2 USD + 2 000 FC par kg.
 * Les couches (achats, lots) restent consultables : la traçabilité n'est pas détruite.
 */
export function weightedCostPerKg(layers: readonly CostLayer[]): PerKgCost {
  const kg = layers.reduce<ReturnType<typeof dec>>((s, l) => s.plus(dec(l.quantityKg)), dec(0));
  if (kg.lte(0)) return {};
  const byCur = new Map<CurrencyCode, ReturnType<typeof dec>>();
  for (const l of layers) byCur.set(l.currency, (byCur.get(l.currency) ?? dec(0)).plus(dec(l.cost)));
  const out: PerKgCost = {};
  for (const [c, total] of byCur) out[c] = toFixedString(total.div(kg), 4);
  return out;
}

/** Valeur d'une quantité au coût moyen, par devise. */
export function stockValue(quantityKg: DecimalInput, perKg: PerKgCost): PerKgCost {
  const out: PerKgCost = {};
  for (const [c, v] of Object.entries(perKg) as [CurrencyCode, string][]) out[c] = toFixedString(dec(quantityKg).times(dec(v)), 2);
  return out;
}

// ---------------------------------------------------------------------
// Alertes (seuils configurables par entreprise)
// ---------------------------------------------------------------------
export interface StockThresholds {
  lowStockKg: string | null;
  transferOverdueHours: number;
  weightGapPercent: string;
  oldStockDays: number;
}
export const DEFAULT_THRESHOLDS: StockThresholds = { lowStockKg: null, transferOverdueHours: 48, weightGapPercent: '2', oldStockDays: 60 };

export function isLowStock(physicalKg: DecimalInput, t: StockThresholds): boolean {
  return t.lowStockKg !== null && dec(physicalKg).lt(dec(t.lowStockKg));
}
export function isTransferOverdue(departedAt: string, now: Date, t: StockThresholds): boolean {
  return now.getTime() - new Date(departedAt).getTime() > t.transferOverdueHours * 3_600_000;
}
export function isWeightGapLarge(shippedKg: DecimalInput, gapKg: DecimalInput, t: StockThresholds): boolean {
  return dec(shippedKg).gt(0) && dec(gapKg).abs().div(dec(shippedKg)).times(100).gt(dec(t.weightGapPercent));
}
