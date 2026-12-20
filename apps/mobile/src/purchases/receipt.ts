import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { supabase } from '../lib/supabase';
import { formatAmount, formatDateTime } from '../ui/format';
import { label } from './refs';
import type { PaymentRow, PurchaseRow } from './store';

/** Reçu d'achat (Prompt 4 §10) : consultation, PDF, impression, partage. */
export interface ReceiptData {
  purchase: PurchaseRow;
  payments: PaymentRow[];
  companyName: string;
  logoPath: string | null;
  supplierName: string;
  supplierCode: string | null;
  zoneName: string;
  buyerName: string;
}

const esc = (s: string | null | undefined) =>
  (s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

export function receiptHtml(d: ReceiptData): string {
  const p = d.purchase;
  const logo = d.logoPath ? supabase.storage.from('company-logos').getPublicUrl(d.logoPath).data.publicUrl : null;
  const provisional = p.sync_state === 'local' && p.op_status !== 'synced';
  const status = provisional ? 'PROVISOIRE — non encore confirmé par le serveur'
    : p.status === 'pending_approval' ? 'EN ATTENTE D’APPROBATION DU PRIX'
      : p.status === 'rejected' ? 'PRIX REFUSÉ' : p.status === 'cancelled' ? `ANNULÉ — ${esc(p.cancel_reason)}` : '';
  const row = (k: string, v: string) => `<tr><td>${esc(k)}</td><td class="v">${esc(v)}</td></tr>`;
  const pays = d.payments.filter((x) => x.status === 'active')
    .map((x) => row(`Paiement du ${formatDateTime(x.paid_at)} (${label.method(x.method)})`, formatAmount(x.amount, x.currency))).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    body{font-family:Helvetica,Arial,sans-serif;color:#222;padding:24px;max-width:560px;margin:auto}
    header{display:flex;align-items:center;gap:12px;border-bottom:2px solid #5a3a1b;padding-bottom:8px}
    header img{width:64px;height:64px;object-fit:cover;border-radius:6px} h1{font-size:20px;margin:0}
    h2{font-size:16px;margin:16px 0 4px} table{width:100%;border-collapse:collapse} td{padding:5px 0;border-bottom:1px solid #eee}
    td.v{text-align:right;font-weight:600} .tot td{font-size:16px;border-top:2px solid #222} .st{color:#b45309;font-weight:700;margin-top:8px}
    .sig{margin-top:40px;display:flex;justify-content:space-between} .sig div{border-top:1px solid #222;width:45%;text-align:center;padding-top:4px;font-size:12px}
  </style></head><body>
    <header>${logo ? `<img src="${esc(logo)}"/>` : ''}<div><h1>${esc(d.companyName)}</h1><div>Reçu d’achat de cacao</div></div></header>
    <h2>N° ${esc(p.number ?? 'provisoire')}</h2>
    ${status ? `<div class="st">${status}</div>` : ''}
    <table>
      ${row('Date', formatDateTime(p.purchased_at))}
      ${row('Fournisseur', `${d.supplierName}${d.supplierCode ? ` (${d.supplierCode})` : ''}`)}
      ${row('Zone', d.zoneName)}
      ${row('Acheteur', d.buyerName)}
      ${row('Poids brut', `${p.gross_kg} kg`)}
      ${row('Tare', `${p.tare_kg} kg`)}
      ${row('Poids net', `${p.net_kg} kg`)}
      ${row('Taux d’humidité', p.humidity_pct ? `${p.humidity_pct} %` : '—')}
      ${row('Qualité', label.quality(p.quality))}
      ${row('Prix unitaire', `${formatAmount(p.unit_price, p.currency)} / kg`)}
    </table>
    <h2>Montants</h2>
    <table>
      <tr class="tot"><td>Montant total</td><td class="v">${esc(formatAmount(p.total_amount, p.currency))}</td></tr>
      ${row('Avance imputée', formatAmount(p.advance_applied, p.currency))}
      ${pays}
      ${row('Montant payé', formatAmount(p.paid_amount, p.currency))}
      <tr class="tot"><td>Solde restant</td><td class="v">${esc(formatAmount(p.balance, p.currency))}</td></tr>
    </table>
    <div class="sig"><div>Le fournisseur</div><div>L’acheteur — ${esc(d.buyerName)}</div></div>
    <p style="font-size:11px;color:#777;margin-top:24px">CACAO PROFIT — KING TECH SOLUTIONS</p>
  </body></html>`;
}

export async function shareReceipt(d: ReceiptData): Promise<void> {
  const { uri } = await Print.printToFileAsync({ html: receiptHtml(d) });
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: `Reçu ${d.purchase.number ?? ''}`, UTI: 'com.adobe.pdf' });
  }
}

export async function printReceipt(d: ReceiptData): Promise<void> {
  await Print.printAsync({ html: receiptHtml(d) });
}
