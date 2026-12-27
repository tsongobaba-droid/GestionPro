import type { BillingPaymentStatus, BillingPeriod, SubscriptionStatus } from '@cacao/core';
import type { Cur, Order, Payment, Plan } from './api';

/** Espace KING TECH SOLUTIONS : types des données commerciales (jamais de données opérationnelles des clients). */
export interface PlatformMe { permissions: string[]; mfa?: boolean; alerts?: number; tickets?: number }
export interface Settings {
  trial_days: number; trial_plan: string; grace_days: number; notice_days: number; seller_name: string; seller_address: string | null; seller_phone: string | null;
  seller_email: string | null; seller_tax_id: string | null; invoice_footer: string | null;
}
export interface AdminMethod { code: string; label: string; kind: 'manual' | 'provider'; instructions: string | null; provider: string | null; needs_reference: boolean; active: boolean; sort: number }
export interface AdminPromotion {
  id: string; code: string; description: string; kind: 'percent' | 'fixed'; value: string; currency: Cur | null; starts_at: string; ends_at: string | null; max_uses: number | null;
  per_company_uses: number; plans: string[] | null; periods: string[] | null; companies: string[] | null; first_subscription_only: boolean; status: 'active' | 'inactive'; uses: number;
}
export interface Config {
  settings: Settings; plans: Plan[]; methods: AdminMethod[]; features: { code: string; module: string; label: string }[]; promotions: AdminPromotion[];
  price_history: { id: number; plan_code: string; period: BillingPeriod; currency: Cur; old_amount: number | null; new_amount: number; old_active: boolean | null; new_active: boolean; changed_at: string; changed_by_name: string | null }[];
}
export interface Money { collected: string; pending: string; refunded: string; mrr: string; arr: string }
export interface Dashboard {
  from: string; to: string; customers: number; by_status: Partial<Record<SubscriptionStatus, number>>; money: Record<Cur, Money>; pending_payments: number;
  by_plan: { plan: string; name: string; subscribers: number; trials: number; revenue: Partial<Record<Cur, string>> }[];
  new_subscribers: number; renewals: number; periods_due: number; renewal_rate: number | null; churn_rate: number | null; trials_ended: number; trial_conversion_rate: number | null;
}
export interface CustomerRow {
  id: string; name: string; type: string; country: string; city: string | null; phone: string | null; email: string | null; manager_name: string | null; created_at: string;
  plan_code: string; plan_name: string; status: SubscriptionStatus; current_period_end: string | null; billing_period: BillingPeriod | null; currency: Cur | null;
  price_amount: string | null; status_reason: string | null; users: number; has_pending_order: boolean;
}
export interface AdminPayment {
  id: string; number: string; company_id: string; company_name: string; order_number: string; plan_name: string; period: BillingPeriod | null; amount: string; currency: Cur;
  method: string; reference: string | null; paid_on: string; proof_path: string | null; payer_note: string | null; status: BillingPaymentStatus; source: string;
  reject_reason: string | null; refund_reason: string | null; validated_at: string | null; validated_by_name: string | null; created_at: string;
}
export interface CustomerHistory { orders: Order[]; payments: Payment[]; log: LogRow[] }
export interface LogRow { id?: number; action: string; details: Record<string, unknown>; created_at: string; actor: string | null; company?: string | null; target_id?: string | null }
export const ACTION_LABELS: Record<string, string> = {
  'support.update': 'Demande d’assistance suivie', 'support.settings': 'Réglages de l’assistance modifiés',
  'admin.grant': 'Accès administrateur donné', 'incident.save': 'Incident mis à jour', 'sessions.close': 'Sessions fermées', 'support.request': 'Accès de support demandé',
  'support.diagnostics': 'Diagnostic de support consulté', 'data_request.in_review': 'Demande en examen', 'data_request.done': 'Demande terminée', 'data_request.refused': 'Demande refusée',
  'plan.save': 'Formule modifiée', 'price.save': 'Prix modifié', 'method.save': 'Moyen de paiement modifié', 'settings.save': 'Réglages modifiés', 'promotion.save': 'Promotion modifiée',
  'payment.confirm': 'Paiement confirmé', 'payment.reject': 'Paiement refusé', 'payment.refund': 'Remboursement', 'subscription.suspend': 'Abonnement suspendu',
  'subscription.cancel': 'Abonnement annulé', 'subscription.reactivate': 'Abonnement réactivé', 'subscription.extend': 'Abonnement prolongé', 'subscription.trial': 'Essai offert', 'subscription.set': 'Abonnement modifié',
};
export const SUB_STATUS: Record<SubscriptionStatus, string> = {
  trial: 'Essai', active: 'Actif', past_due: 'En tolérance', suspended: 'Suspendu', expired: 'Expiré', cancelled: 'Annulé',
};
export const SUB_TONE: Record<SubscriptionStatus, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  trial: 'info', active: 'success', past_due: 'warning', suspended: 'danger', expired: 'danger', cancelled: 'neutral',
};
/** Champ facultatif « nombre entier » : vide = illimité / non défini. */
export const optInt = (s: string): number | null => (s.trim() === '' ? null : Number.parseInt(s, 10));
export const isOptInt = (s: string) => /^\d*$/.test(s.trim());
