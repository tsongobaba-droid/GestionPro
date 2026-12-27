import { timesDecimals } from '@cacao/core';
import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { supabase } from '../lib/supabase';
import { formatAmount, formatDate, formatDateTime, formatKg } from '../ui/format';
import { salesLabel, saleRemaining } from './components';
import type { Customer, Delivery, Order, Sale, SalePayment, SaleReturn } from './store';

/**
 * Documents commerciaux (Prompt 7 §10) : facture, bon de commande, bon de livraison, reçu de paiement,
 * relevé de compte client et avoir. Générés sur le téléphone (même hors connexion), en PDF partageable.
 * Un document d'une opération pas encore confirmée par le serveur porte la mention PROVISOIRE.
 */
export interface CompanyInfo { name: string; logoPath: string | null }

const esc = (s: string | null | undefined) =>
  (s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

function page(company: CompanyInfo, title: string, number: string, body: string, opts: { provisional?: boolean; status?: string | null; signatures?: [string, string] } = {}) {
  const logo = company.logoPath ? supabase.storage.from('company-logos').getPublicUrl(company.logoPath).data.publicUrl : null;
  const [left, right] = opts.signatures ?? ['Le client', 'Pour l’entreprise'];
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    body{font-family:Helvetica,Arial,sans-serif;color:#222;padding:24px;max-width:720px;margin:auto;font-size:13px}
    header{display:flex;align-items:center;gap:12px;border-bottom:2px solid #5a3a1b;padding-bottom:8px}
    header img{width:64px;height:64px;object-fit:cover;border-radius:6px} h1{font-size:20px;margin:0} h2{font-size:15px;margin:16px 0 6px}
    table{width:100%;border-collapse:collapse} th,td{padding:5px 4px;border-bottom:1px solid #eee;text-align:left} th{background:#f6efe7}
    td.v,th.v{text-align:right} .tot td{font-weight:700;border-top:2px solid #222} .st{color:#b45309;font-weight:700;margin-top:8px}
    .cols{display:flex;gap:24px} .cols div{flex:1}
    .sig{margin-top:48px;display:flex;justify-content:space-between} .sig div{border-top:1px solid #222;width:45%;text-align:center;padding-top:4px;font-size:12px}
  </style></head><body>
    <header>${logo ? `<img src="${esc(logo)}"/>` : ''}<div><h1>${esc(company.name)}</h1><div>${esc(title)}</div></div></header>
    <h2>${esc(title)} N° ${esc(number)}</h2>
    ${opts.provisional ? '<div class="st">PROVISOIRE — pas encore confirmé par le serveur</div>' : ''}
    ${opts.status ? `<div class="st">${esc(opts.status)}</div>` : ''}
    ${body}
    <div class="sig"><div>${esc(left)}</div><div>${esc(right)}</div></div>
    <p style="font-size:11px;color:#777;margin-top:24px">CACAO PROFIT — KING TECH SOLUTIONS</p>
  </body></html>`;
}

const row = (k: string, v: string) => `<tr><td>${esc(k)}</td><td class="v">${esc(v)}</td></tr>`;
function customerBlock(c: Customer | undefined) {
  if (!c) return '';
  return `<div><b>Client</b><br/>${esc(c.name)} (${esc(c.code)})<br/>${esc([c.address, c.city, c.country].filter(Boolean).join(', '))}<br/>${esc(c.phone ?? '')}${c.email ? `<br/>${esc(c.email)}` : ''}</div>`;
}
function cocoaLine(s: Pick<Sale, 'state' | 'quality' | 'quantity_kg' | 'unit_price' | 'currency' | 'gross_amount'>) {
  return `<table><tr><th>Désignation</th><th class="v">Quantité</th><th class="v">Prix unitaire</th><th class="v">Montant</th></tr>
    <tr><td>${esc(salesLabel.state(s.state))} — qualité ${esc(salesLabel.quality(s.quality))}</td><td class="v">${esc(formatKg(s.quantity_kg))}</td>
    <td class="v">${esc(formatAmount(s.unit_price, s.currency))}/kg</td><td class="v">${esc(formatAmount(s.gross_amount, s.currency))}</td></tr></table>`;
}

export function invoiceHtml(company: CompanyInfo, s: Sale, c: Customer | undefined) {
  const pays = s.payments.filter((p) => p.status === 'active');
  const status = s.status === 'cancelled' ? `ANNULÉE — ${s.cancel_reason ?? ''}` : s.status === 'draft' ? 'BROUILLON — vente non validée' : null;
  return page(company, 'Facture de vente', s.number, `
    <div class="cols">${customerBlock(c)}<div><b>Date</b> : ${esc(formatDate(s.sold_at))}<br/><b>Échéance</b> : ${esc(formatDate(s.due_date))}</div></div>
    <h2>Détail</h2>${cocoaLine(s)}
    <table>
      ${row('Montant brut', formatAmount(s.gross_amount, s.currency))}
      ${Number(s.discount) > 0 ? row('Remise', `− ${formatAmount(s.discount, s.currency)}`) : ''}
      ${Number(s.extra_fees) > 0 ? row('Frais supplémentaires', formatAmount(s.extra_fees, s.currency)) : ''}
      <tr class="tot"><td>Montant net à payer</td><td class="v">${esc(formatAmount(s.net_amount, s.currency))}</td></tr>
      ${pays.map((p) => row(`Paiement ${p.receipt_number} du ${formatDate(p.paid_at)} (${salesLabel.method(p.method)})`, formatAmount(p.amount_applied, s.currency))).join('')}
      ${Number(s.credited_amount) > 0 ? row('Avoirs', `− ${formatAmount(s.credited_amount, s.currency)}`) : ''}
      <tr class="tot"><td>Solde restant</td><td class="v">${esc(formatAmount(s.balance, s.currency))}</td></tr>
    </table>`, { status });
}

export function orderHtml(company: CompanyInfo, o: Order, c: Customer | undefined) {
  return page(company, 'Bon de commande', o.number, `
    <div class="cols">${customerBlock(c)}<div><b>Date</b> : ${esc(formatDate(o.ordered_at))}<br/><b>Livraison prévue</b> : ${esc(formatDate(o.expected_delivery))}<br/><b>Statut</b> : ${esc(salesLabel.order(o.status))}</div></div>
    <h2>Cacao demandé</h2>
    <table><tr><th>Désignation</th><th class="v">Quantité</th><th class="v">Prix négocié</th><th class="v">Montant estimé</th></tr>
    <tr><td>${esc(salesLabel.state(o.state))} — qualité ${esc(salesLabel.quality(o.quality))}</td><td class="v">${esc(formatKg(o.quantity_kg))}</td>
    <td class="v">${o.negotiated_price ? esc(formatAmount(o.negotiated_price, o.currency)) + '/kg' : '—'}</td>
    <td class="v">${o.negotiated_price ? esc(formatAmount(timesDecimals(o.quantity_kg, o.negotiated_price), o.currency)) : '—'}</td></tr></table>
    ${o.payment_terms ? `<p><b>Conditions de paiement</b> : ${esc(o.payment_terms)}</p>` : ''}
    ${o.notes ? `<p>${esc(o.notes)}</p>` : ''}
    <p style="font-size:12px;color:#555">Une commande n’est pas une vente : la facture sera établie à la vente.</p>`);
}

export function deliveryNoteHtml(company: CompanyInfo, d: Delivery, s: Sale, c: Customer | undefined, depotName: string) {
  return page(company, 'Bon de livraison', d.number, `
    <div class="cols">${customerBlock(c)}<div><b>Vente</b> : ${esc(s.number)}<br/><b>Dépôt de départ</b> : ${esc(depotName)}<br/><b>Départ</b> : ${esc(formatDateTime(d.departed_at))}<br/><b>Livraison prévue</b> : ${esc(formatDateTime(d.expected_at))}</div></div>
    <table>
      ${row('Désignation', `${salesLabel.state(s.state)} — qualité ${salesLabel.quality(s.quality)}`)}
      ${row('Quantité expédiée', formatKg(d.shipped_kg))}
      ${row('Quantité réceptionnée', d.received_kg ? formatKg(d.received_kg) : '………………')}
      ${d.gap_kg && Number(d.gap_kg) > 0 ? row('Écart', `${formatKg(d.gap_kg)} — ${d.gap_reason ?? ''}`) : ''}
      ${row('Transporteur', d.carrier ?? '—')}${row('Véhicule', d.vehicle ?? '—')}${row('Chauffeur', d.driver ?? '—')}
      ${row('Reste à livrer sur la vente', formatKg(saleRemaining(s)))}
    </table>
    ${d.receiver_name ? `<p>Reçu par : ${esc(d.receiver_name)}${d.receipt_confirmation ? ` — ${esc(d.receipt_confirmation)}` : ''}</p>` : ''}`,
  { signatures: ['Réception par le client', 'Le chauffeur / l’expéditeur'], status: d.status === 'dispute' ? 'LITIGE' : null });
}

export function paymentReceiptHtml(company: CompanyInfo, p: Pick<SalePayment, 'receipt_number' | 'paid_at' | 'amount' | 'currency' | 'method' | 'reference'>, s: Sale | null,
  c: Customer | undefined, provisional: boolean, balanceAfter: string | null) {
  return page(company, 'Reçu de paiement', p.receipt_number, `
    <div class="cols">${customerBlock(c)}<div><b>Date</b> : ${esc(formatDateTime(p.paid_at))}<br/><b>Mode</b> : ${esc(salesLabel.method(p.method))}${p.reference ? `<br/><b>Référence</b> : ${esc(p.reference)}` : ''}</div></div>
    <table>
      ${s ? row('Vente / facture', s.number) : ''}
      ${s ? row('Montant de la facture', formatAmount(s.net_amount, s.currency)) : ''}
      <tr class="tot"><td>Montant reçu</td><td class="v">${esc(formatAmount(p.amount, p.currency))}</td></tr>
      ${balanceAfter !== null && s ? row('Solde restant', formatAmount(balanceAfter, s.currency)) : ''}
    </table>`, { provisional, signatures: ['Le client', 'Reçu par'] });
}

export interface StatementData {
  sales: { number: string; sold_at: string; net_amount: string; paid_amount: string; credited_amount: string; balance: string; currency: string; due_date: string | null }[];
  payments: { receipt_number: string; paid_at: string; amount: string; currency: string; method: string; sale_number: string }[];
  totals: { currency: string; billed: string; paid: string; credited: string; balance: string }[];
}
export function statementHtml(company: CompanyInfo, c: Customer, st: StatementData) {
  return page(company, 'Relevé de compte client', `${c.code} — ${formatDate(new Date().toISOString())}`, `
    <div class="cols">${customerBlock(c)}<div></div></div>
    <h2>Factures</h2>
    <table><tr><th>Facture</th><th>Date</th><th>Échéance</th><th class="v">Montant</th><th class="v">Payé</th><th class="v">Solde</th></tr>
      ${st.sales.map((s) => `<tr><td>${esc(s.number)}</td><td>${esc(formatDate(s.sold_at))}</td><td>${esc(formatDate(s.due_date))}</td><td class="v">${esc(formatAmount(s.net_amount, s.currency))}</td><td class="v">${esc(formatAmount(s.paid_amount, s.currency))}</td><td class="v">${esc(formatAmount(s.balance, s.currency))}</td></tr>`).join('')}
    </table>
    <h2>Paiements reçus</h2>
    <table><tr><th>Reçu</th><th>Date</th><th>Facture</th><th>Mode</th><th class="v">Montant</th></tr>
      ${st.payments.map((p) => `<tr><td>${esc(p.receipt_number)}</td><td>${esc(formatDate(p.paid_at))}</td><td>${esc(p.sale_number)}</td><td>${esc(salesLabel.method(p.method))}</td><td class="v">${esc(formatAmount(p.amount, p.currency))}</td></tr>`).join('')}
    </table>
    <h2>Totaux</h2>
    <table>${st.totals.map((t) => `${row(`Facturé (${t.currency})`, formatAmount(t.billed, t.currency))}${row('Payé', formatAmount(t.paid, t.currency))}${Number(t.credited) > 0 ? row('Avoirs', formatAmount(t.credited, t.currency)) : ''}<tr class="tot"><td>Solde dû</td><td class="v">${esc(formatAmount(t.balance, t.currency))}</td></tr>`).join('')}</table>`);
}

export function creditNoteHtml(company: CompanyInfo, r: SaleReturn, s: Sale, c: Customer | undefined) {
  return page(company, 'Avoir commercial', r.credit_number ?? r.number, `
    <div class="cols">${customerBlock(c)}<div><b>Date</b> : ${esc(formatDate(r.decided_at ?? r.returned_at))}<br/><b>Facture d’origine</b> : ${esc(s.number)}<br/><b>Retour</b> : ${esc(r.number)}</div></div>
    <table>
      ${row('Quantité retournée', formatKg(r.quantity_kg))}
      ${row('Motif', `${salesLabel.reason(r.reason)}${r.reason_text ? ` — ${r.reason_text}` : ''}`)}
      <tr class="tot"><td>Montant de l’avoir</td><td class="v">${esc(formatAmount(r.amount ?? '0', s.currency))}</td></tr>
      ${row('Solde de la facture après avoir', formatAmount(s.balance, s.currency))}
    </table>`);
}

/** Tableau simple (rapports) en PDF. */
export function tableHtml(company: CompanyInfo, title: string, subtitle: string, headers: string[], rows: string[][]) {
  return page(company, title, subtitle, `<table><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>
    ${rows.map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</table>`, { signatures: ['Établi par', 'Visa'] });
}

export async function sharePdf(html: string, title: string): Promise<void> {
  const { uri } = await Print.printToFileAsync({ html });
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: title, UTI: 'com.adobe.pdf' });
}
export async function printHtml(html: string): Promise<void> {
  await Print.printAsync({ html });
}

/** Export pour Excel : fichier CSV (séparateur « ; », UTF-8 avec BOM) qu'Excel ouvre directement. */
export async function shareCsv(fileName: string, headers: string[], rows: string[][]): Promise<void> {
  const cell = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const csv = '\uFEFF' + [headers, ...rows].map((r) => r.map(cell).join(';')).join('\r\n');
  const file = new File(Paths.cache, fileName.replace(/[^A-Za-z0-9_.-]/g, '_'));
  file.create({ overwrite: true });
  await file.write(csv);
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', dialogTitle: fileName, UTI: 'public.comma-separated-values-text' });
}
