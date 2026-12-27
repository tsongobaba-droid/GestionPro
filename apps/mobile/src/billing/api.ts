import { PERIOD_LABELS, type BillingPaymentStatus, type BillingPeriod, type SubscriptionStatus } from '@cacao/core';
import * as ImagePicker from 'expo-image-picker';
import { friendlyError } from '../lib/api';
import { supabase } from '../lib/supabase';
import { formatAmount, formatDate } from '../ui/format';

/**
 * Abonnement et administration commerciale (Prompt 13). Tout se fait en ligne : le serveur fixe les prix,
 * vérifie les droits et confirme les paiements. L'application ne fait qu'afficher et transmettre les demandes.
 */
export type Cur = 'USD' | 'CDF';
export const curLabel = (c: string) => (c === 'CDF' ? 'FC' : c);
export interface PlanPrice { period: BillingPeriod; currency: Cur; amount: string; active: boolean }
export interface Plan {
  code: string; name: string; description: string | null; sort: number; active: boolean; is_public: boolean; audience: 'all' | 'individual' | 'company';
  max_users: number | null; max_depots: number | null; max_zones: number | null; max_purchases_month: number | null;
  features: string[] | null; excluded_features: string[]; conditions: string | null; support_level: 'standard' | 'priority'; prices: PlanPrice[];
}
export interface Order {
  id: string; number: string; plan_name: string; plan_code: string; period: BillingPeriod | null; currency: Cur | null; list_price: string; discount: string;
  amount_due: string; promo_code: string | null; kind: 'trial' | 'new' | 'renewal' | 'change'; status: 'trial' | 'pending_payment' | 'paid' | 'cancelled';
  period_start: string | null; period_end: string | null; created_at: string;
}
export interface Payment {
  id: string; number: string; subscription_id: string; amount: string; currency: Cur; method: string; reference: string | null; paid_on: string;
  status: BillingPaymentStatus; reject_reason: string | null; refund_reason: string | null; created_at: string;
}
export interface Invoice {
  id: string; number: string; receipt_number: string; plan_name: string; period: BillingPeriod | null; period_start: string; period_end: string; list_price: string;
  discount: string; amount: string; currency: Cur | null; method_label: string | null; payment_reference: string | null; paid_at: string; issued_at: string;
  payment_status: 'confirmed' | 'refunded'; status: 'issued' | 'cancelled'; status_reason: string | null;
  seller: Record<'name' | 'address' | 'phone' | 'email' | 'tax_id' | 'footer', string | null>;
  customer: Record<'name' | 'manager' | 'phone' | 'email' | 'address' | 'city' | 'country', string | null>;
}
export interface PayMethod { code: string; label: string; kind: 'manual' | 'provider'; instructions: string | null; needs_reference: boolean }
type Counts = Record<'users' | 'depots' | 'zones' | 'purchases_month', number>;
export interface Overview {
  can_manage: boolean; writable: boolean; auto_renew_available: boolean; usage: Counts; limits: Record<keyof Counts, number | null>;
  subscription: { plan_code: string; plan_name: string; status: SubscriptionStatus; current_period_end: string | null; billing_period: BillingPeriod | null;
    currency: Cur | null; price_amount: string | null; auto_renew: boolean; status_reason: string | null; has_pending_order: boolean };
  settings: { grace_days: number; notice_days: number; seller_name: string; seller_phone: string | null; seller_email: string | null };
  plans: Plan[]; methods: PayMethod[]; orders: Order[]; payments: Payment[]; invoices: Invoice[];
}
export const KIND_LABELS: Record<Order['kind'], string> = { trial: 'Essai', new: 'Souscription', renewal: 'Renouvellement', change: 'Changement de formule' };
export const ORDER_STATUS: Record<Order['status'], string> = { trial: 'Essai gratuit', pending_payment: 'En attente de paiement', paid: 'Payée', cancelled: 'Annulée' };
export const PAY_TONE: Record<BillingPaymentStatus, 'success' | 'warning' | 'danger' | 'neutral' | 'info'> = {
  pending: 'warning', confirmed: 'success', rejected: 'danger', failed: 'danger', refunded: 'info', cancelled: 'neutral',
};
export const periodLabel = (p: string | null) => (p ? PERIOD_LABELS[p as BillingPeriod] : '—');

/** Photo ou capture d'écran de la preuve de paiement, stockée dans un espace privé. */
export async function pickProof(companyId: string): Promise<string | null> {
  const res = await ImagePicker.launchImageLibraryAsync({ quality: 0.6 });
  const asset = res.assets?.[0];
  if (res.canceled || !asset) return null;
  const type = asset.mimeType ?? 'image/jpeg';
  const path = `${companyId}/${Date.now()}.${type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg'}`;
  const body = await (await fetch(asset.uri)).arrayBuffer();
  const up = await supabase.storage.from('payment-proofs').upload(path, body, { contentType: type });
  if (up.error) throw new Error(friendlyError(up.error.message));
  return path;
}

const esc = (s: string | null | undefined) =>
  (s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
const lines = (...v: (string | null | undefined)[]) => v.filter(Boolean).map(esc).join('<br/>');

/** Facture ou reçu PDF : reprend exactement les informations figées par le serveur à l'émission. */
export function billingDocumentHtml(i: Invoice, kind: 'invoice' | 'receipt'): string {
  const title = kind === 'invoice' ? 'Facture' : 'Reçu de paiement';
  const state = i.status === 'cancelled' ? `ANNULÉE — ${i.status_reason ?? ''}` : i.payment_status === 'refunded' ? 'PAIEMENT REMBOURSÉ' : 'PAIEMENT CONFIRMÉ';
  const row = (k: string, v: string) => `<tr><td>${esc(k)}</td><td class="v">${esc(v)}</td></tr>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    body{font-family:Helvetica,Arial,sans-serif;color:#222;padding:24px;max-width:720px;margin:auto;font-size:13px}
    h1{font-size:20px;margin:0;color:#4E342E} h2{font-size:16px} .cols{display:flex;gap:24px;margin:12px 0} .cols div{flex:1}
    table{width:100%;border-collapse:collapse} td{padding:6px 4px;border-bottom:1px solid #eee} td.v{text-align:right}
    .tot td{font-weight:700;border-top:2px solid #222} .st{font-weight:700;color:${i.payment_status === 'confirmed' && i.status === 'issued' ? '#2E7D32' : '#C62828'}}
  </style></head><body><h1>${esc(i.seller.name)}</h1><div>${lines(i.seller.address, i.seller.phone, i.seller.email, i.seller.tax_id)}</div>
    <h2>${title} N° ${esc(kind === 'invoice' ? i.number : i.receipt_number)}</h2><div class="st">${esc(state)}</div>
    <div class="cols"><div><b>Client</b><br/>${lines(i.customer.name, i.customer.manager, i.customer.address, i.customer.city, i.customer.phone, i.customer.email)}</div>
    <div><b>Émise le</b> ${esc(formatDate(i.issued_at))}<br/><b>Payée le</b> ${esc(formatDate(i.paid_at))}</div></div>
    <table>${row('Formule CACAO PROFIT', `${i.plan_name} (${periodLabel(i.period)})`)}
    ${row('Période couverte', `du ${formatDate(i.period_start)} au ${formatDate(i.period_end)}`)}
    ${row('Prix', formatAmount(i.list_price, i.currency))}${Number(i.discount) > 0 ? row('Réduction', `− ${formatAmount(i.discount, i.currency)}`) : ''}
    <tr class="tot"><td>${kind === 'invoice' ? 'Total' : 'Montant reçu'}</td><td class="v">${esc(formatAmount(i.amount, i.currency))}</td></tr>
    ${i.method_label ? row('Moyen de paiement', i.method_label) : ''}${i.payment_reference ? row('Référence', i.payment_reference) : ''}
    ${row(kind === 'invoice' ? 'Reçu associé' : 'Facture associée', kind === 'invoice' ? i.receipt_number : i.number)}</table>
    <p style="font-size:11px;color:#777;margin-top:24px">${esc(i.seller.footer ?? 'CACAO PROFIT — KING TECH SOLUTIONS')}</p></body></html>`;
}
