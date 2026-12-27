import { dec, toFixedString, type DecimalInput } from '../money/decimal';

/**
 * Abonnements, tarifs et paiements de CACAO PROFIT (Prompt 13).
 *
 * Les formules, prix, limites et promotions sont définis en base par KING TECH SOLUTIONS (aucun prix dans le code).
 * Ce module partage les règles de calcul avec le serveur (migration 20261230000001) : durée des périodes,
 * réduction d'un code promotionnel, début d'un renouvellement, statut affiché, revenu mensuel récurrent.
 * Le contrôle réel des droits et des limites est fait côté serveur.
 */
export const BILLING_PERIODS = ['month', 'quarter', 'semester', 'year'] as const;
export type BillingPeriod = (typeof BILLING_PERIODS)[number];
export const PERIOD_MONTHS: Record<BillingPeriod, number> = { month: 1, quarter: 3, semester: 6, year: 12 };
export const PERIOD_LABELS: Record<BillingPeriod, string> = { month: 'Mensuel', quarter: 'Trimestriel', semester: 'Semestriel', year: 'Annuel' };

export const BILLING_PAYMENT_STATUSES = ['pending', 'confirmed', 'rejected', 'failed', 'refunded', 'cancelled'] as const;
export type BillingPaymentStatus = (typeof BILLING_PAYMENT_STATUSES)[number];
export const BILLING_PAYMENT_LABELS: Record<BillingPaymentStatus, string> = {
  pending: 'En attente de vérification', confirmed: 'Confirmé', rejected: 'Refusé', failed: 'Échoué', refunded: 'Remboursé', cancelled: 'Annulé',
};

export type SubscriptionStatus = 'trial' | 'active' | 'past_due' | 'suspended' | 'expired' | 'cancelled';
export type DisplayStatus = 'trial' | 'pending_payment' | 'active' | 'expiring_soon' | 'grace' | 'expired' | 'suspended' | 'cancelled';
export const DISPLAY_STATUS_LABELS: Record<DisplayStatus, string> = {
  trial: 'Essai gratuit', pending_payment: 'En attente de paiement', active: 'Actif', expiring_soon: 'Bientôt expiré',
  grace: 'Expiré — période de tolérance', expired: 'Expiré (consultation seulement)', suspended: 'Suspendu', cancelled: 'Annulé',
};

/** Ajoute des mois en gardant la fin de mois cohérente (31 janvier + 1 mois → 28/29 février). */
export function addMonths(d: Date, months: number): Date {
  const r = new Date(d.getTime());
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + months);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
}
export const periodEnd = (start: Date, period: BillingPeriod) => addMonths(start, PERIOD_MONTHS[period]);

/**
 * Début de la nouvelle période après un paiement confirmé : un renouvellement payé à l'avance prolonge
 * l'échéance actuelle (aucun jour perdu) ; un abonnement expiré ou une nouvelle formule commence au paiement.
 */
export function renewalStart(currentEnd: Date | null, now: Date, samePlan: boolean): Date {
  return samePlan && currentEnd && currentEnd > now ? currentEnd : now;
}

export interface Promotion {
  kind: 'percent' | 'fixed'; value: DecimalInput; currency?: string | null;
  starts_at: string; ends_at: string | null; max_uses: number | null; uses: number; status: 'active' | 'inactive';
  plans?: string[] | null; periods?: string[] | null; companies?: string[] | null; per_company_uses?: number; first_subscription_only?: boolean;
}
export type PromoRefusal = 'inactive' | 'not_started' | 'ended' | 'exhausted' | 'plan' | 'period' | 'customer' | 'already_used' | 'currency' | 'first_only';
export const PROMO_REFUSAL_LABELS: Record<PromoRefusal, string> = {
  inactive: 'Ce code n’est pas actif.', not_started: 'Ce code n’est pas encore valable.', ended: 'Ce code a expiré.',
  exhausted: 'Ce code a atteint son nombre maximum d’utilisations.', plan: 'Ce code ne s’applique pas à cette formule.',
  period: 'Ce code ne s’applique pas à cette durée.', customer: 'Ce code est réservé à d’autres clients.',
  already_used: 'Vous avez déjà utilisé ce code.', currency: 'Ce code ne s’applique pas à cette devise.',
  first_only: 'Ce code est réservé au premier abonnement.',
};
export interface PromoContext { plan: string; period: BillingPeriod; currency: string; company: string; now: Date; companyUses: number; hasPaidBefore: boolean }
/** Vérifie qu'un code peut s'appliquer (le serveur refait exactement ces contrôles, verrou compris). */
export function promoRefusal(p: Promotion, c: PromoContext): PromoRefusal | null {
  if (p.status !== 'active') return 'inactive';
  if (new Date(p.starts_at) > c.now) return 'not_started';
  if (p.ends_at && new Date(p.ends_at) < c.now) return 'ended';
  if (p.max_uses != null && p.uses >= p.max_uses) return 'exhausted';
  if (p.plans?.length && !p.plans.includes(c.plan)) return 'plan';
  if (p.periods?.length && !p.periods.includes(c.period)) return 'period';
  if (p.companies?.length && !p.companies.includes(c.company)) return 'customer';
  if (c.companyUses >= (p.per_company_uses ?? 1)) return 'already_used';
  if (p.kind === 'fixed' && p.currency && p.currency !== c.currency) return 'currency';
  if (p.first_subscription_only && c.hasPaidBefore) return 'first_only';
  return null;
}
/** Réduction appliquée : pourcentage arrondi au centime, jamais plus que le prix. */
export function discountAmount(price: DecimalInput, p: Pick<Promotion, 'kind' | 'value'>): string {
  const base = dec(price);
  const d = p.kind === 'percent' ? base.mul(dec(p.value)).div(100) : dec(p.value);
  return toFixedString(d.gt(base) ? base : d.lt(0) ? dec(0) : d, 2);
}
export const amountDue = (price: DecimalInput, discount: DecimalInput) => toFixedString(dec(price).minus(dec(discount)), 2);

/** Équivalent mensuel d'un abonnement (pour le revenu mensuel récurrent, MRR). */
export const monthlyEquivalent = (amount: DecimalInput, period: BillingPeriod) => toFixedString(dec(amount).div(PERIOD_MONTHS[period]), 2);

export interface SubscriptionState { status: SubscriptionStatus; current_period_end: string | null; has_pending_order?: boolean }
/** Statut affiché au client, à partir de l'état réel (les transitions sont faites par le serveur). */
export function displayStatus(s: SubscriptionState, now: Date, noticeDays = 7): DisplayStatus {
  if (s.status === 'suspended' || s.status === 'cancelled' || s.status === 'expired') return s.status;
  if (s.status === 'past_due') return 'grace';
  if (s.has_pending_order && s.status !== 'trial') return 'pending_payment';
  if (s.status === 'trial') return 'trial';
  if (s.current_period_end && new Date(s.current_period_end).getTime() - now.getTime() <= noticeDays * 86_400_000) return 'expiring_soon';
  return 'active';
}
/** Jours restants avant l'échéance (négatif si dépassée). */
export function daysLeft(end: string | null, now: Date): number | null {
  if (!end) return null;
  return Math.ceil((new Date(end).getTime() - now.getTime()) / 86_400_000);
}

/** Usage par rapport à une limite de la formule (null = illimité). */
export function limitUsage(used: number, max: number | null): { left: number | null; reached: boolean; pct: number | null } {
  if (max == null) return { left: null, reached: false, pct: null };
  return { left: Math.max(0, max - used), reached: used >= max, pct: max === 0 ? 100 : Math.round((used * 100) / max) };
}
