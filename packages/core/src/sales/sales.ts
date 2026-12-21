import type { CurrencyCode } from '../money/currency';
import { dec, toFixedString, type DecimalInput } from '../money/decimal';
import type { CocoaQuality } from '../purchases/purchase';

/**
 * Ventes, clients, commandes, livraisons, paiements, créances et retours (Prompt 7).
 *
 * Règles de fond :
 * - Une commande n'est PAS une vente ; une réservation n'est PAS une sortie ; seule une vente
 *   validée fait sortir le cacao du stock.
 * - Le prix appliqué est enregistré sur la vente : changer un prix de référence ne modifie jamais
 *   les ventes passées.
 * - Une vente à crédit n'est pas une entrée de trésorerie : seuls les paiements reçus le sont.
 * - Le montant d'une vente n'est jamais un bénéfice : marge = chiffre d'affaires net − coût de revient.
 */

const KG_DECIMALS = 3;
const PRICE_DECIMALS = 4;
const AMOUNT_DECIMALS = 2;

// ---------------------------------------------------------------------
// Listes (identiques aux types PostgreSQL)
// ---------------------------------------------------------------------
export const CUSTOMER_KINDS = [
  { value: 'particulier', label: 'Particulier' },
  { value: 'commercant', label: 'Commerçant' },
  { value: 'exportateur', label: 'Exportateur' },
  { value: 'entreprise', label: 'Entreprise' },
  { value: 'autre', label: 'Autre' },
] as const;
export type CustomerKind = (typeof CUSTOMER_KINDS)[number]['value'];

export const SALE_PRICE_KINDS = [
  { value: 'indicative', label: 'Prix indicatif' },
  { value: 'usual', label: 'Prix habituel' },
  { value: 'exceptional', label: 'Prix exceptionnel' },
  { value: 'negotiated', label: 'Prix négocié avec un client' },
] as const;
export type SalePriceKind = (typeof SALE_PRICE_KINDS)[number]['value'];

export const SALE_STATUSES = [
  { value: 'draft', label: 'Brouillon' },
  { value: 'validated', label: 'Validée' },
  { value: 'cancelled', label: 'Annulée' },
] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number]['value'];

export const ORDER_STATUSES = [
  { value: 'draft', label: 'Brouillon' },
  { value: 'pending', label: 'En attente de confirmation' },
  { value: 'confirmed', label: 'Confirmée' },
  { value: 'partially_prepared', label: 'Partiellement préparée' },
  { value: 'ready', label: 'Prête à livrer' },
  { value: 'partially_delivered', label: 'Partiellement livrée' },
  { value: 'delivered', label: 'Livrée' },
  { value: 'cancelled', label: 'Annulée' },
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number]['value'];

/** Étapes manuelles d'une commande ; « partiellement livrée » et « livrée » viennent des livraisons. */
export const ORDER_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  draft: ['pending', 'confirmed', 'cancelled'],
  pending: ['confirmed', 'draft', 'cancelled'],
  confirmed: ['partially_prepared', 'ready', 'cancelled'],
  partially_prepared: ['ready', 'cancelled'],
  ready: ['partially_prepared', 'cancelled'],
  partially_delivered: [],
  delivered: [],
  cancelled: [],
};
export function canOrderTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

export const DELIVERY_STATUSES = [
  { value: 'preparing', label: 'En préparation' },
  { value: 'ready', label: 'Prête' },
  { value: 'shipped', label: 'Expédiée' },
  { value: 'in_transit', label: 'En transit' },
  { value: 'partially_delivered', label: 'Partiellement livrée' },
  { value: 'delivered', label: 'Livrée' },
  { value: 'dispute', label: 'Litige' },
  { value: 'cancelled', label: 'Annulée' },
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number]['value'];
export const DELIVERY_TRANSITIONS: Readonly<Record<DeliveryStatus, readonly DeliveryStatus[]>> = {
  preparing: ['ready', 'shipped', 'cancelled'],
  ready: ['preparing', 'shipped', 'cancelled'],
  shipped: ['in_transit', 'delivered', 'partially_delivered', 'dispute'],
  in_transit: ['delivered', 'partially_delivered', 'dispute'],
  partially_delivered: [],
  delivered: [],
  dispute: ['delivered', 'partially_delivered'],
  cancelled: [],
};
export function canDeliveryTransition(from: DeliveryStatus, to: DeliveryStatus): boolean {
  return DELIVERY_TRANSITIONS[from].includes(to);
}

export const RECEIVABLE_STATUSES = [
  { value: 'not_due', label: 'Non échue' },
  { value: 'partial', label: 'Partiellement réglée' },
  { value: 'settled', label: 'Réglée' },
  { value: 'overdue', label: 'En retard' },
  { value: 'dispute', label: 'Litige' },
] as const;
export type ReceivableStatus = (typeof RECEIVABLE_STATUSES)[number]['value'];

export const RETURN_REASONS = [
  { value: 'quality', label: 'Mauvaise qualité' },
  { value: 'humidity', label: 'Humidité non conforme' },
  { value: 'quantity', label: 'Quantité incorrecte' },
  { value: 'damaged', label: 'Marchandise endommagée' },
  { value: 'commercial', label: 'Désaccord commercial' },
  { value: 'other', label: 'Autre motif' },
] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number]['value'];

export const RETURN_DECISIONS = [
  { value: 'pending', label: 'En attente de contrôle' },
  { value: 'reintegrate', label: 'Réintégration au stock' },
  { value: 'quarantine', label: 'Mise en quarantaine' },
  { value: 'recheck', label: 'Nouvelle vérification de qualité' },
  { value: 'loss', label: 'Perte' },
  { value: 'refund', label: 'Remboursement' },
  { value: 'credit_note', label: 'Avoir commercial' },
] as const;
export type ReturnDecision = (typeof RETURN_DECISIONS)[number]['value'];
/** Décisions provisoires : le cacao n'est ni en stock ni perdu, une décision finale reste à prendre. */
export const PROVISIONAL_RETURN_DECISIONS: readonly ReturnDecision[] = ['pending', 'quarantine', 'recheck'];

export const MARGIN_KINDS = [
  { value: 'forecast', label: 'Marge prévisionnelle' },
  { value: 'estimated', label: 'Marge estimée (coûts provisoires)' },
  { value: 'actual', label: 'Marge réelle' },
] as const;
export type MarginKind = (typeof MARGIN_KINDS)[number]['value'];

// ---------------------------------------------------------------------
// Montants d'une vente
// ---------------------------------------------------------------------
function assertKg(v: DecimalInput, label: string): void {
  const d = dec(v);
  if (!d.isFinite() || d.lte(0) || d.decimalPlaces() > KG_DECIMALS) throw new Error(`${label} invalide (positif, ${KG_DECIMALS} décimales au plus).`);
}
function assertAmount(v: DecimalInput, label: string, allowZero = true): void {
  const d = dec(v);
  if (!d.isFinite() || d.lt(0) || (!allowZero && d.eq(0)) || d.decimalPlaces() > AMOUNT_DECIMALS) {
    throw new Error(`${label} invalide (${allowZero ? '≥ 0' : 'positif'}, ${AMOUNT_DECIMALS} décimales au plus).`);
  }
}

export interface SaleAmounts { gross: string; net: string }

/**
 * Montant brut = Quantité × Prix unitaire ; Montant net = Brut − Remise + Frais supplémentaires.
 * Le coût de transport à la charge de l'entreprise n'est PAS facturé : il entre dans la marge.
 */
export function saleAmounts(quantityKg: DecimalInput, unitPrice: DecimalInput, discount: DecimalInput = '0', extraFees: DecimalInput = '0'): SaleAmounts {
  assertKg(quantityKg, 'Quantité vendue');
  const p = dec(unitPrice);
  if (!p.isFinite() || p.lte(0) || p.decimalPlaces() > PRICE_DECIMALS) throw new Error('Prix unitaire invalide (positif, 4 décimales au plus).');
  assertAmount(discount, 'Remise');
  assertAmount(extraFees, 'Frais supplémentaires');
  const gross = dec(quantityKg).times(p).toDecimalPlaces(AMOUNT_DECIMALS);
  if (dec(discount).gt(gross)) throw new Error('La remise ne peut pas dépasser le montant brut.');
  const net = gross.minus(dec(discount)).plus(dec(extraFees));
  if (net.lte(0)) throw new Error('Le montant net doit être positif.');
  return { gross: toFixedString(gross, AMOUNT_DECIMALS), net: toFixedString(net, AMOUNT_DECIMALS) };
}

export type SalePaymentStatus = 'unpaid' | 'partial' | 'paid';

/** Solde = net − payé − avoirs ; jamais négatif (un trop-perçu est refusé à la saisie). */
export function saleBalance(net: DecimalInput, paid: DecimalInput, credited: DecimalInput = '0'): string {
  const b = dec(net).minus(dec(paid)).minus(dec(credited));
  return toFixedString(b.lt(0) ? dec(0) : b, AMOUNT_DECIMALS);
}
export function salePaymentStatus(net: DecimalInput, paid: DecimalInput, credited: DecimalInput = '0'): SalePaymentStatus {
  if (dec(saleBalance(net, paid, credited)).eq(0)) return 'paid';
  return dec(paid).gt(0) ? 'partial' : 'unpaid';
}

/** Vérifie un versement : positif et jamais supérieur au solde (pas de double encaissement). */
export function checkSalePayment(balance: DecimalInput, amount: DecimalInput): { balanceAfter: string } {
  assertAmount(amount, 'Montant payé', false);
  if (dec(amount).gt(dec(balance))) throw new Error(`Le paiement dépasse le solde restant (${toFixedString(balance, AMOUNT_DECIMALS)}).`);
  return { balanceAfter: toFixedString(dec(balance).minus(dec(amount)), AMOUNT_DECIMALS) };
}

// ---------------------------------------------------------------------
// Prix de vente de référence
// ---------------------------------------------------------------------
export interface SalePriceRule {
  id: string; kind: SalePriceKind; price: string; currency: CurrencyCode;
  quality: CocoaQuality | null; state: 'wet' | 'dry' | null; maxHumidity: string | null; zoneId: string | null;
  customerId: string | null; minKg: string | null; validFrom: string; validTo: string | null;
}
export interface SalePriceContext {
  currency: CurrencyCode; date: string; quality: CocoaQuality | null; state: 'wet' | 'dry'; humidity: string | null;
  zoneId: string | null; customerId: string | null; quantityKg: string;
}

/**
 * Prix de référence applicable : la règle la plus précise gagne
 * (client > période exceptionnelle > zone/qualité/quantité > prix habituel ; le prix indicatif n'est qu'une information).
 */
export function selectSalePrice(rules: readonly SalePriceRule[], ctx: SalePriceContext): SalePriceRule | null {
  const day = ctx.date.slice(0, 10);
  const ok = rules.filter((r) => r.kind !== 'indicative' && r.currency === ctx.currency
    && r.validFrom <= day && (!r.validTo || r.validTo >= day)
    && (!r.customerId || r.customerId === ctx.customerId)
    && (!r.quality || r.quality === ctx.quality)
    && (!r.state || r.state === ctx.state)
    && (!r.zoneId || r.zoneId === ctx.zoneId)
    && (!r.minKg || dec(ctx.quantityKg).gte(dec(r.minKg)))
    && (!r.maxHumidity || (ctx.humidity !== null && dec(ctx.humidity).lte(dec(r.maxHumidity)))));
  const score = (r: SalePriceRule) => (r.customerId ? 1000 : 0) + (r.kind === 'negotiated' ? 500 : r.kind === 'exceptional' ? 300 : 0)
    + (r.quality ? 50 : 0) + (r.state ? 40 : 0) + (r.zoneId ? 30 : 0) + (r.maxHumidity ? 20 : 0) + (r.minKg ? 10 : 0);
  return ok.sort((a, b) => score(b) - score(a) || b.validFrom.localeCompare(a.validFrom))[0] ?? null;
}
export function indicativeSalePrice(rules: readonly SalePriceRule[], ctx: Pick<SalePriceContext, 'currency' | 'date'>): SalePriceRule | null {
  const day = ctx.date.slice(0, 10);
  return rules.filter((r) => r.kind === 'indicative' && r.currency === ctx.currency && r.validFrom <= day && (!r.validTo || r.validTo >= day))
    .sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0] ?? null;
}

/** Un prix sous la référence exige une validation par un responsable (sales.validate). */
export function salePriceNeedsApproval(applied: DecimalInput, reference: DecimalInput | null): boolean {
  return reference !== null && dec(applied).lt(dec(reference));
}

// ---------------------------------------------------------------------
// Crédit client
// ---------------------------------------------------------------------
/** Encours après la vente ; dépasse-t-il la limite autorisée ? (limite absente = pas de contrôle) */
export function creditCheck(limit: DecimalInput | null, outstanding: DecimalInput, newBalance: DecimalInput): { exposure: string; exceeded: boolean } {
  const exposure = dec(outstanding).plus(dec(newBalance));
  return { exposure: toFixedString(exposure, AMOUNT_DECIMALS), exceeded: limit !== null && exposure.gt(dec(limit)) };
}

// ---------------------------------------------------------------------
// Créances
// ---------------------------------------------------------------------
export function receivableStatus(r: { balance: DecimalInput; paid: DecimalInput; dueDate: string | null; disputed: boolean }, today: string): ReceivableStatus {
  if (dec(r.balance).eq(0)) return 'settled';
  if (r.disputed) return 'dispute';
  if (r.dueDate && r.dueDate < today.slice(0, 10)) return 'overdue';
  return dec(r.paid).gt(0) ? 'partial' : 'not_due';
}
/** Ancienneté d'une créance (jours depuis l'échéance, 0 si non échue). */
export function daysOverdue(dueDate: string | null, today: string): number {
  if (!dueDate) return 0;
  const d = Math.floor((Date.parse(`${today.slice(0, 10)}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86400000);
  return d > 0 ? d : 0;
}
export function agingBucket(days: number): '0' | '1-30' | '31-60' | '61-90' | '90+' {
  if (days <= 0) return '0';
  if (days <= 30) return '1-30';
  if (days <= 60) return '31-60';
  if (days <= 90) return '61-90';
  return '90+';
}

// ---------------------------------------------------------------------
// Livraisons
// ---------------------------------------------------------------------
export interface DeliveryLine { status: DeliveryStatus; shippedKg: string; receivedKg: string | null }

/**
 * Quantité « engagée » par une livraison : annulée → 0 ; partiellement livrée → reçu (le reste
 * redevient à livrer) ; sinon → expédié. Reste à livrer = vendu − Σ engagé.
 */
export function deliveryCommitted(d: DeliveryLine): string {
  if (d.status === 'cancelled') return '0.000';
  if (d.status === 'partially_delivered') return toFixedString(dec(d.receivedKg ?? '0'), KG_DECIMALS);
  return toFixedString(dec(d.shippedKg), KG_DECIMALS);
}
export function remainingToDeliver(soldKg: DecimalInput, deliveries: readonly DeliveryLine[]): string {
  const used = deliveries.reduce((s, d) => s.plus(dec(deliveryCommitted(d))), dec(0));
  const r = dec(soldKg).minus(used);
  return toFixedString(r.lt(0) ? dec(0) : r, KG_DECIMALS);
}
export function checkDeliveryQuantity(soldKg: DecimalInput, deliveries: readonly DeliveryLine[], shippedKg: DecimalInput): void {
  assertKg(shippedKg, 'Quantité expédiée');
  const left = remainingToDeliver(soldKg, deliveries);
  if (dec(shippedKg).gt(dec(left))) throw new Error(`Quantité supérieure au reste à livrer (${left} kg).`);
}
/** Réception : reçu ≤ expédié ; écart > 0 → motif obligatoire ; statut résultant. */
export function deliveryReceipt(shippedKg: DecimalInput, receivedKg: DecimalInput, outcome: 'remainder_later' | 'dispute'): { gapKg: string; status: DeliveryStatus } {
  const r = dec(receivedKg);
  if (!r.isFinite() || r.lt(0) || r.decimalPlaces() > KG_DECIMALS) throw new Error('Quantité reçue invalide.');
  if (r.gt(dec(shippedKg))) throw new Error('La quantité reçue ne peut pas dépasser la quantité expédiée.');
  const gap = dec(shippedKg).minus(r);
  if (gap.eq(0)) return { gapKg: '0.000', status: 'delivered' };
  return { gapKg: toFixedString(gap, KG_DECIMALS), status: outcome === 'dispute' ? 'dispute' : 'partially_delivered' };
}

// ---------------------------------------------------------------------
// Retours
// ---------------------------------------------------------------------
export function checkReturnQuantity(soldKg: DecimalInput, alreadyReturnedKg: DecimalInput, returnedKg: DecimalInput): void {
  assertKg(returnedKg, 'Quantité retournée');
  const left = dec(soldKg).minus(dec(alreadyReturnedKg));
  if (dec(returnedKg).gt(left)) throw new Error(`Quantité supérieure à ce qui reste vendu (${toFixedString(left, KG_DECIMALS)} kg).`);
}
/** Seule la réintégration remet du cacao en stock, après contrôle. Remboursement et avoir exigent un montant. */
export function returnDecisionEffects(decision: ReturnDecision): { stockBack: boolean; needsAmount: boolean; final: boolean } {
  return {
    stockBack: decision === 'reintegrate',
    needsAmount: decision === 'refund' || decision === 'credit_note',
    final: !PROVISIONAL_RETURN_DECISIONS.includes(decision),
  };
}

// ---------------------------------------------------------------------
// Rentabilité
// ---------------------------------------------------------------------
export interface SaleCostInput {
  /** Coût de revient du kg vendu dans la devise de la vente (null = inconnu). */
  costPerKg: string | null;
  /** Coûts unitaires déjà intégrés au coût de revient (séchage, transports affectés aux lots) : information seulement. */
  breakdownPerKg?: { acquisition: string; drying: string; transport: string; other: string } | null;
  /** Le coût vient de lots terminés (définitif) ou d'une moyenne / de lots en cours (provisoire). */
  costFinal: boolean;
}
export interface SaleMarginInput extends SaleCostInput {
  netAmount: string; creditedAmount: string; extraFees: string;
  soldKg: string; reintegratedKg: string;
  /** Coûts propres à la vente, NON compris dans le coût du cacao : transport de la vente, livraisons. */
  saleTransportCost: string; otherDirectCosts: string;
  fullyDelivered: boolean;
}
export interface SaleMargin {
  revenue: string; cocoaCost: string | null; directCosts: string; margin: string | null; marginPct: string | null;
  kind: MarginKind; complete: boolean; note: string;
}

/**
 * Marge = Chiffre d'affaires net − Coût de revient des quantités vendues.
 * - CA net = montant net − avoirs/remboursements.
 * - Coût du cacao = (vendu − réintégré) × coût de revient du kg (achat + séchage + transports DÉJÀ
 *   inclus dans le coût des lots : jamais rajoutés une seconde fois).
 * - Coûts directs = transport et frais propres à la vente seulement.
 * Marge réelle seulement si le coût est définitif ET la vente entièrement livrée ; sinon estimée.
 */
export function saleMargin(i: SaleMarginInput): SaleMargin {
  const revenue = dec(i.netAmount).minus(dec(i.creditedAmount));
  const direct = dec(i.saleTransportCost).plus(dec(i.otherDirectCosts));
  const keptKg = dec(i.soldKg).minus(dec(i.reintegratedKg));
  if (i.costPerKg === null) {
    return { revenue: toFixedString(revenue, 2), cocoaCost: null, directCosts: toFixedString(direct, 2), margin: null, marginPct: null,
      kind: 'estimated', complete: false, note: 'Coût de revient inconnu : la marge ne peut pas encore être calculée.' };
  }
  const cocoa = keptKg.times(dec(i.costPerKg)).toDecimalPlaces(2);
  const margin = revenue.minus(cocoa).minus(direct);
  const actual = i.costFinal && i.fullyDelivered;
  return {
    revenue: toFixedString(revenue, 2), cocoaCost: toFixedString(cocoa, 2), directCosts: toFixedString(direct, 2),
    margin: toFixedString(margin, 2), marginPct: revenue.gt(0) ? toFixedString(margin.div(revenue).times(100), 2) : null,
    kind: actual ? 'actual' : 'estimated', complete: actual,
    note: actual ? 'Marge réelle : coûts définitifs et vente livrée.'
      : !i.costFinal ? 'Marge estimée : coût de revient provisoire (moyenne du stock ou lots pas encore terminés).'
        : 'Marge estimée : la livraison n’est pas terminée.',
  };
}

/** Marge prévisionnelle d'une commande : (prix négocié − coût moyen actuel) × quantité. */
export function forecastMargin(quantityKg: DecimalInput, price: DecimalInput, costPerKg: DecimalInput | null): string | null {
  if (costPerKg === null) return null;
  return toFixedString(dec(quantityKg).times(dec(price).minus(dec(costPerKg))), 2);
}

/** Coût de revient d'un ensemble de lots, pondéré par les kg vendus de chaque lot (même devise). */
export function lotsCostPerKg(lots: readonly { kg: DecimalInput; costPerKg: DecimalInput }[]): string | null {
  const kg = lots.reduce((s, l) => s.plus(dec(l.kg)), dec(0));
  if (kg.lte(0)) return null;
  const cost = lots.reduce((s, l) => s.plus(dec(l.kg).times(dec(l.costPerKg))), dec(0));
  return toFixedString(cost.div(kg), 4);
}

// ---------------------------------------------------------------------
// Tableau de bord
// ---------------------------------------------------------------------
export function averagePricePerKg(revenue: DecimalInput, kg: DecimalInput): string | null {
  return dec(kg).gt(0) ? toFixedString(dec(revenue).div(dec(kg)), 4) : null;
}
