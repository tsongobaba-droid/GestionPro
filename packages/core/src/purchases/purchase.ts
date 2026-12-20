import { WEIGHT_DECIMALS } from '../drying/drying';
import { dec, toFixedString, type DecimalInput } from '../money/decimal';

/**
 * Achats de cacao, avances fournisseurs et paiements (Prompt 4).
 * Mêmes formules que les fonctions SQL (app.purchase_totals) : le téléphone calcule
 * pour afficher, hors connexion compris ; le serveur recalcule TOUJOURS et fait foi.
 *
 *   Poids net     = Poids brut − Tare                         (3 décimales, kg)
 *   Montant total = Poids net × Prix unitaire                 (2 décimales)
 *   Solde à payer = Montant total − Avance imputée − Paiements (jamais négatif)
 */
export const UNIT_PRICE_DECIMALS = 4;
export const AMOUNT_DECIMALS = 2;

export type SupplierCategory = 'producteur' | 'collecteur' | 'intermediaire' | 'commercant' | 'autre';
export const SUPPLIER_CATEGORIES: readonly { value: SupplierCategory; label: string }[] = [
  { value: 'producteur', label: 'Producteur' },
  { value: 'collecteur', label: 'Collecteur' },
  { value: 'intermediaire', label: 'Intermédiaire' },
  { value: 'commercant', label: 'Commerçant' },
  { value: 'autre', label: 'Autre' },
];

export type PaymentMethod = 'especes' | 'banque' | 'mobile_money' | 'autre';
export const PAYMENT_METHODS: readonly { value: PaymentMethod; label: string }[] = [
  { value: 'especes', label: 'Espèces' },
  { value: 'banque', label: 'Banque' },
  { value: 'mobile_money', label: 'Mobile Money' },
  { value: 'autre', label: 'Autre' },
];

export type PurchaseMode = 'terrain' | 'depot' | 'livraison' | 'autre';
export const PURCHASE_MODES: readonly { value: PurchaseMode; label: string }[] = [
  { value: 'terrain', label: 'Achat sur le terrain' },
  { value: 'depot', label: 'Livraison au dépôt' },
  { value: 'livraison', label: 'Collecte chez le fournisseur' },
  { value: 'autre', label: 'Autre' },
];

export type CocoaQuality = 'bonne' | 'moyenne' | 'mauvaise';
export const COCOA_QUALITIES: readonly { value: CocoaQuality; label: string }[] = [
  { value: 'bonne', label: 'Bonne' },
  { value: 'moyenne', label: 'Moyenne' },
  { value: 'mauvaise', label: 'Mauvaise' },
];

export type PaymentStatus = 'unpaid' | 'partial' | 'paid';

const decimalsOf = (v: DecimalInput) => dec(v).decimalPlaces();

/** Poids net = brut − tare. Lève une erreur si le résultat n'est pas strictement positif. */
export function netWeight(gross: DecimalInput, tare: DecimalInput = '0'): string {
  const g = dec(gross);
  const t = dec(tare);
  if (g.lte(0)) throw new RangeError('Le poids brut doit être positif.');
  if (t.isNegative()) throw new RangeError('La tare ne peut pas être négative.');
  const n = g.minus(t);
  if (n.lte(0)) throw new RangeError('Le poids net doit être positif (tare supérieure ou égale au poids brut).');
  return toFixedString(n, WEIGHT_DECIMALS);
}

/** Montant total = poids net × prix unitaire, arrondi au centime. */
export function purchaseTotal(net: DecimalInput, unitPrice: DecimalInput): string {
  if (dec(unitPrice).lte(0)) throw new RangeError('Le prix unitaire doit être positif.');
  return toFixedString(dec(net).times(dec(unitPrice)), AMOUNT_DECIMALS);
}

/** Solde = total − avance imputée − paiements. Lève une erreur en cas d'incohérence (solde négatif). */
export function purchaseBalance(total: DecimalInput, advanceApplied: DecimalInput, paid: DecimalInput): string {
  if (dec(advanceApplied).isNegative() || dec(paid).isNegative()) throw new RangeError('Montants négatifs refusés.');
  const b = dec(total).minus(dec(advanceApplied)).minus(dec(paid));
  if (b.isNegative()) {
    throw new RangeError(
      `Incohérence : l'avance imputée et les paiements (${toFixedString(dec(advanceApplied).plus(dec(paid)), 2)}) dépassent le montant de l'achat (${toFixedString(total, 2)}).`,
    );
  }
  return toFixedString(b, AMOUNT_DECIMALS);
}

export function paymentStatus(total: DecimalInput, advanceApplied: DecimalInput, paid: DecimalInput): PaymentStatus {
  const covered = dec(advanceApplied).plus(dec(paid));
  if (covered.isZero()) return 'unpaid';
  return covered.gte(dec(total)) ? 'paid' : 'partial';
}

/** Reliquat d'une avance = montant − régularisations déjà enregistrées. */
export function advanceRemaining(amount: DecimalInput, settled: DecimalInput): string {
  const r = dec(amount).minus(dec(settled));
  if (r.isNegative()) throw new RangeError('Avance déduite plus d’une fois : régularisations supérieures au montant.');
  return toFixedString(r, AMOUNT_DECIMALS);
}

export interface OutstandingAdvance {
  id: string;
  remaining: string;
  /** Date de l'avance (AAAA-MM-JJ) : les plus anciennes sont régularisées en premier. */
  date: string;
}

export interface AdvanceAllocation {
  advanceId: string;
  amount: string;
}

/**
 * Proposition d'imputation des avances sur un achat : les plus anciennes d'abord,
 * sans jamais dépasser le reliquat de chaque avance ni le montant restant de l'achat.
 * Une avance non entièrement utilisée garde son reliquat pour les livraisons suivantes.
 */
export function allocateAdvances(advances: readonly OutstandingAdvance[], amountDue: DecimalInput): AdvanceAllocation[] {
  let due = dec(amountDue);
  const result: AdvanceAllocation[] = [];
  const sorted = [...advances].sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? -1 : 1));
  for (const a of sorted) {
    if (due.lte(0)) break;
    const take = D_min(dec(a.remaining), due);
    if (take.lte(0)) continue;
    result.push({ advanceId: a.id, amount: toFixedString(take, AMOUNT_DECIMALS) });
    due = due.minus(take);
  }
  return result;
}

function D_min(a: ReturnType<typeof dec>, b: ReturnType<typeof dec>) {
  return a.lte(b) ? a : b;
}

export interface PurchaseDraft {
  grossKg: string;
  tareKg: string;
  unitPrice: string;
  humidityPct?: string | null;
  advances?: readonly { amount: string; remaining: string }[];
  payments?: readonly { amount: string }[];
}

export interface PurchaseComputation {
  netKg: string;
  total: string;
  advanceApplied: string;
  paid: string;
  balance: string;
  status: PaymentStatus;
}

/**
 * Vérifie et calcule un achat complet. Renvoie les erreurs par champ (affichées
 * sous les champs du formulaire) ou le détail des montants.
 */
export function computePurchase(d: PurchaseDraft):
  | { ok: true; value: PurchaseComputation }
  | { ok: false; errors: Partial<Record<'grossKg' | 'tareKg' | 'unitPrice' | 'humidityPct' | 'advances' | 'payments', string>> } {
  const errors: Partial<Record<'grossKg' | 'tareKg' | 'unitPrice' | 'humidityPct' | 'advances' | 'payments', string>> = {};
  const parse = (v: string | null | undefined) => {
    try {
      return v == null || v === '' ? null : dec(v);
    } catch {
      return undefined;
    }
  };
  const gross = parse(d.grossKg);
  const tare = parse(d.tareKg || '0');
  const price = parse(d.unitPrice);
  const humidity = parse(d.humidityPct ?? null);
  if (!gross || gross.lte(0) || decimalsOf(gross) > WEIGHT_DECIMALS) errors.grossKg = 'Poids brut positif requis (3 décimales max.).';
  if (tare === undefined || tare === null || tare.isNegative() || decimalsOf(tare) > WEIGHT_DECIMALS) errors.tareKg = 'Tare invalide.';
  if (gross && tare && !errors.grossKg && !errors.tareKg && gross.minus(tare).lte(0)) errors.tareKg = 'La tare doit être inférieure au poids brut.';
  if (!price || price.lte(0) || decimalsOf(price) > UNIT_PRICE_DECIMALS) errors.unitPrice = 'Prix par kg positif requis.';
  if (humidity === undefined || (humidity && (humidity.isNegative() || humidity.gt(100) || decimalsOf(humidity) > 2))) {
    errors.humidityPct = 'Humidité entre 0 et 100 % (2 décimales max.).';
  }
  if (Object.keys(errors).length > 0 || !gross || !tare || !price) return { ok: false, errors };

  const netKg = netWeight(gross, tare);
  const total = purchaseTotal(netKg, price);
  let advanceApplied = dec(0);
  for (const a of d.advances ?? []) {
    const amt = parse(a.amount);
    if (!amt || amt.lte(0) || decimalsOf(amt) > 2) return { ok: false, errors: { advances: 'Montant d’avance invalide.' } };
    if (amt.gt(dec(a.remaining))) return { ok: false, errors: { advances: 'Le montant imputé dépasse le reliquat de l’avance.' } };
    advanceApplied = advanceApplied.plus(amt);
  }
  let paid = dec(0);
  for (const p of d.payments ?? []) {
    const amt = parse(p.amount);
    if (!amt || amt.lte(0) || decimalsOf(amt) > 2) return { ok: false, errors: { payments: 'Montant payé invalide.' } };
    paid = paid.plus(amt);
  }
  if (advanceApplied.gt(dec(total))) return { ok: false, errors: { advances: 'L’avance imputée dépasse le montant de l’achat.' } };
  if (advanceApplied.plus(paid).gt(dec(total))) return { ok: false, errors: { payments: 'Le paiement dépasse le solde à payer.' } };
  const a = toFixedString(advanceApplied, 2);
  const p = toFixedString(paid, 2);
  return {
    ok: true,
    value: { netKg, total, advanceApplied: a, paid: p, balance: purchaseBalance(total, a, p), status: paymentStatus(total, a, p) },
  };
}

/**
 * Situation d'un acheteur (Prompt 4 §7) : on distingue l'argent confié, la valeur du
 * cacao acheté, ce qui a été réellement payé, les dépenses de terrain et le disponible.
 * Exemple : 2 000 confiés − 1 400 payés − 100 de dépenses = 500 disponibles.
 */
export function buyerSituation(s: {
  entrusted: DecimalInput;
  paidPurchases: DecimalInput;
  advancesGiven?: DecimalInput;
  fieldExpenses?: DecimalInput;
}) {
  const spent = dec(s.paidPurchases).plus(dec(s.advancesGiven ?? 0)).plus(dec(s.fieldExpenses ?? 0));
  const available = dec(s.entrusted).minus(spent);
  return {
    spent: toFixedString(spent, 2),
    available: toFixedString(available.isNegative() ? 0 : available, 2),
    overrun: toFixedString(available.isNegative() ? available.negated() : 0, 2),
  };
}
