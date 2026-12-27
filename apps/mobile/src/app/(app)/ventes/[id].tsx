import { checkDeliveryQuantity, checkReturnQuantity, checkSalePayment, dec, newId, PAYMENT_METHODS, RETURN_REASONS, type PaymentMethod, type ReturnReason } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { useRefs } from '../../../purchases/refs';
import { PendingSalesList, saleRemaining, SaleStatusTag, salesLabel, useSalesData } from '../../../sales/components';
import { creditNoteHtml, invoiceHtml, paymentReceiptHtml, printHtml, sharePdf } from '../../../sales/documents';
import { salesOp } from '../../../sales/store';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Stat, StatRow, Subtitle, Tag, Title } from '../../../ui/components';
import { formatAmount, formatDate, formatDateTime, formatKg, parseAmount } from '../../../ui/format';
import { CommentsCard } from '../../../notifications/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Margin {
  revenue: string; cocoa_cost: string | null; direct_costs: string; margin: string | null; margin_pct: string | null; kind: string; note: string;
  cost?: { cost_per_kg?: string; basis?: string; final?: boolean } | null;
}
interface Trace { lots: { number: string; quantity_kg: string; purchases: { number: string; supplier: string; quantity_kg: string; purchased_at: string }[] }[]; depot: string; note: string | null }

/** Fiche vente (Prompt 7 §3, §6–§10) : montants, paiements, livraisons, retours, marge, traçabilité, documents. */
export default function SaleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, can, active } = useActiveCompany();
  const { notifyChange, isOnline, sync } = useSync();
  const d = useSalesData(companyId);
  const refs = useRefs(companyId);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [pay, setPay] = useState({ amount: '', method: 'especes' as PaymentMethod, account: '', ref: '' });
  const [del, setDel] = useState({ kg: '', carrier: '', vehicle: '', driver: '', expected: '', cost: '' });
  const [ret, setRet] = useState({ kg: '', reason: 'quality' as ReturnReason, text: '', condition: '' });
  const [reason, setReason] = useState('');
  const [margin, setMargin] = useState<Margin | null>(null);
  const [trace, setTrace] = useState<Trace | null>(null);
  const s = d.sales.find((x) => x.id === id);
  const queued = d.pending.find((op) => op.id === id);
  const actor = { companyId, userId, deviceId: deviceId ?? '' };
  const company = { name: active?.company_name ?? '', logoPath: active?.logo_path ?? null };

  if (!s) {
    return (
      <Screen>
        <Banner kind={queued?.status === 'rejected' ? 'error' : 'info'}>
          {queued ? (queued.status === 'rejected' ? `Vente refusée par le serveur : ${queued.server_message ?? ''}` : 'Vente enregistrée sur le téléphone : elle sera vérifiée et validée par le serveur au retour d’Internet.') : 'Vente introuvable. Synchronisez puis réessayez.'}
        </Banner>
        <PendingSalesList ops={d.pending} filter={(op) => op.id === id || op.payload.sale_id === id} />
      </Screen>
    );
  }
  const sale = s;
  const customer = d.customer(sale.customer_id);
  const ops = d.pending.filter((op) => op.payload.sale_id === sale.id && op.status !== 'rejected');
  const pendingPaid = ops.filter((op) => op.type === 'sale.payment').reduce((a, op) => a.plus(dec(String(op.payload.amount ?? '0'))), dec(0));
  const balanceNow = dec(sale.balance).minus(pendingPaid);
  const remaining = saleRemaining(sale);
  const returnedKg = sale.returns.filter((r) => r.status === 'active').reduce((a, r) => a + Number(r.quantity_kg), 0);
  const accounts = refs.accounts.filter((a) => a.status === 'active' && a.currency === sale.currency);
  const validated = sale.status === 'validated';

  async function online(fn: () => Promise<unknown>, ok: string) {
    setMessage(null);
    try {
      await fn();
      setMessage({ kind: 'success', text: ok });
      void sync('manual');
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    }
  }
  async function queue(type: Parameters<typeof salesOp>[2], payload: Record<string, unknown>, ok: string) {
    if (!deviceId) return;
    await salesOp(db, actor, type, payload);
    notifyChange();
    setMessage({ kind: 'success', text: `${ok}${isOnline ? '' : ' (envoi au retour d’Internet)'}` });
  }

  async function addPayment() {
    setMessage(null);
    const amt = parseAmount(pay.amount, 2);
    if (!amt) return setMessage({ kind: 'error', text: 'Montant invalide.' });
    let after: string;
    try {
      after = checkSalePayment(balanceNow.toFixed(2), amt).balanceAfter;
    } catch (e) {
      return setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
    const pid = newId();
    const paidAt = new Date().toISOString();
    await queue('sale.payment', { id: pid, sale_id: sale.id, amount: amt, currency: sale.currency, method: pay.method, account_id: pay.account || null,
      reference: pay.ref.trim() || null, paid_at: paidAt }, `Paiement de ${formatAmount(amt, sale.currency)} enregistré, solde ${formatAmount(after, sale.currency)}.`);
    setPay({ ...pay, amount: '', ref: '' });
    // Reçu provisoire immédiat (le numéro définitif REC-… est attribué par le serveur).
    await sharePdf(paymentReceiptHtml(company, { receipt_number: `PROV-${pid.slice(-6).toUpperCase()}`, paid_at: paidAt, amount: amt, currency: sale.currency,
      method: pay.method, reference: pay.ref.trim() || null }, sale, customer, true, after), 'Reçu provisoire').catch(() => undefined);
  }
  async function addDelivery() {
    setMessage(null);
    const kg = parseAmount(del.kg, 3);
    if (!kg) return setMessage({ kind: 'error', text: 'Quantité expédiée invalide.' });
    try {
      checkDeliveryQuantity(sale.quantity_kg, sale.deliveries.map((x) => ({ status: x.status, shippedKg: x.shipped_kg, receivedKg: x.received_kg })), kg);
    } catch (e) {
      return setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
    const cost = del.cost.trim() ? parseAmount(del.cost, 2) : null;
    await queue('delivery.create', { id: newId(), sale_id: sale.id, shipped_kg: kg, status: 'shipped', carrier: del.carrier.trim() || null,
      vehicle: del.vehicle.trim() || null, driver: del.driver.trim() || null, departed_at: new Date().toISOString(),
      expected_at: /^\d{4}-\d{2}-\d{2}$/.test(del.expected) ? `${del.expected}T12:00:00Z` : null,
      transport_cost: cost ?? '0', currency: cost ? sale.currency : null }, `Livraison de ${formatKg(kg)} enregistrée.`);
    setDel({ kg: '', carrier: '', vehicle: '', driver: '', expected: '', cost: '' });
  }
  async function addReturn() {
    setMessage(null);
    const kg = parseAmount(ret.kg, 3);
    if (!kg) return setMessage({ kind: 'error', text: 'Quantité retournée invalide.' });
    try {
      checkReturnQuantity(sale.quantity_kg, returnedKg.toFixed(3), kg);
    } catch (e) {
      return setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
    await queue('return.create', { id: newId(), sale_id: sale.id, quantity_kg: kg, reason: ret.reason, reason_text: ret.text.trim() || null,
      condition: ret.condition.trim() || null, returned_at: new Date().toISOString() }, 'Retour enregistré : il reste hors stock jusqu’au contrôle.');
    setRet({ ...ret, kg: '', text: '', condition: '' });
  }

  const invoice = () => invoiceHtml(company, sale, customer);

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>Vente {sale.number}</Title>
        <SaleStatusTag s={sale} />
        {sale.blocked_reason && sale.status === 'draft' ? <Banner kind="warning">Vente bloquée : {sale.blocked_reason}</Banner> : null}
        {sale.cancel_reason ? <Banner kind="error">Annulée : {sale.cancel_reason}</Banner> : null}
        <ListItem title={d.customerName(sale.customer_id)} subtitle={customer ? `${customer.code} · ${customer.phone ?? ''}` : null}
                  onPress={() => router.push({ pathname: '/ventes/clients/[id]', params: { id: sale.customer_id } })} />
        <Muted>{formatDateTime(sale.sold_at)} · dépôt {refs.depotName(sale.depot_id)}</Muted>
        <Muted>{salesLabel.state(sale.state)} · qualité {salesLabel.quality(sale.quality)}{sale.humidity_pct ? ` · humidité ${sale.humidity_pct} %` : ''}</Muted>
        <Muted>{formatKg(sale.quantity_kg)} × {formatAmount(sale.unit_price, sale.currency)}/kg{sale.reference_price ? ` (référence ${formatAmount(sale.reference_price, sale.currency)} — ${salesLabel.priceKind(sale.reference_kind)})` : ''}</Muted>
        <StatRow>
          <Stat label="Montant net" value={formatAmount(sale.net_amount, sale.currency)} tone="info" />
          <Stat label="Payé" value={formatAmount(sale.paid_amount, sale.currency)} tone="success" />
          <Stat label="Reste à payer" value={formatAmount(sale.balance, sale.currency)} tone={dec(sale.balance).gt(0) ? 'warning' : 'neutral'} />
        </StatRow>
        {dec(sale.discount).gt(0) || dec(sale.extra_fees).gt(0) || dec(sale.credited_amount).gt(0) ? (
          <Muted>Brut {formatAmount(sale.gross_amount, sale.currency)} · remise {formatAmount(sale.discount, sale.currency)} · frais {formatAmount(sale.extra_fees, sale.currency)} · avoirs {formatAmount(sale.credited_amount, sale.currency)}</Muted>
        ) : null}
        {sale.due_date && dec(sale.balance).gt(0) ? <Muted>Échéance : {formatDate(sale.due_date)}</Muted> : null}
        <Button label="Facture (PDF)" variant="secondary" onPress={() => void sharePdf(invoice(), `Facture ${sale.number}`).catch((e: unknown) => setMessage({ kind: 'error', text: errorText(e) }))} />
        <Button label="Imprimer la facture" variant="link" onPress={() => void printHtml(invoice()).catch(() => undefined)} />
      </Card>

      {sale.status === 'draft' ? (
        <Card>
          <Subtitle>Brouillon</Subtitle>
          <Button label="Valider la vente maintenant" onPress={() => void queue('sale.validate', { sale_id: sale.id }, 'Validation demandée au serveur.')} />
          <Muted>Le serveur refuse la validation si le stock, le prix ou le crédit ne le permettent pas (le motif s’affiche ici).</Muted>
        </Card>
      ) : null}

      {validated || sale.status === 'draft' ? (
        <Card>
          <Subtitle>Paiements ({sale.payments.filter((p) => p.status === 'active').length})</Subtitle>
          {sale.payments.map((p) => (
            <ListItem key={p.id} title={`${p.receipt_number} · ${formatAmount(p.amount, p.currency)}`}
                      subtitle={`${formatDateTime(p.paid_at)} · ${salesLabel.method(p.method)}${p.currency !== sale.currency ? ` · compté ${formatAmount(p.amount_applied, sale.currency)}` : ''}${p.status === 'cancelled' ? ` · annulé : ${p.cancel_reason ?? ''}` : ''}`}
                      right={p.status === 'cancelled' ? <Tag label="Annulé" tone="danger" /> : <Tag label="Reçu" tone="success" />}
                      onPress={p.status === 'active' ? () => void sharePdf(paymentReceiptHtml(company, p, sale, customer, false, null), `Reçu ${p.receipt_number}`).catch(() => undefined) : undefined} />
          ))}
          <PendingSalesList ops={ops} filter={(op) => op.type === 'sale.payment'} />
          {(can('sales.payments') || can('finance.payments')) && balanceNow.gt(0) ? (
            <>
              <Field label={`Montant reçu (reste ${formatAmount(balanceNow.toFixed(2), sale.currency)})`} value={pay.amount} onChangeText={(v) => setPay({ ...pay, amount: v })} keyboardType="decimal-pad" />
              <Button label="Tout le solde" variant="link" onPress={() => setPay({ ...pay, amount: balanceNow.toFixed(2) })} />
              <Choice value={pay.method} onChange={(v) => setPay({ ...pay, method: v })} options={PAYMENT_METHODS.map((m) => ({ value: m.value, label: m.label }))} />
              {accounts.length > 0 ? <Choice value={pay.account} onChange={(v) => setPay({ ...pay, account: v })} options={[{ value: '', label: 'Sans compte' }, ...accounts.map((a) => ({ value: a.id, label: a.name }))]} /> : null}
              <Field label="Référence" value={pay.ref} onChangeText={(v) => setPay({ ...pay, ref: v })} />
              <Button label="Enregistrer le paiement (reçu provisoire)" onPress={() => void addPayment()} />
            </>
          ) : null}
          {dec(sale.balance).eq(0) && validated ? <Muted>✅ Vente entièrement payée.</Muted> : null}
        </Card>
      ) : null}

      {validated ? (
        <Card>
          <Subtitle>Livraisons — reste à livrer {formatKg(remaining)}</Subtitle>
          {sale.deliveries.map((x) => (
            <ListItem key={x.id} title={`${x.number} · ${formatKg(x.shipped_kg)}${x.received_kg ? ` → reçu ${formatKg(x.received_kg)}` : ''}`}
                      subtitle={`${salesLabel.delivery(x.status)}${x.vehicle ? ` · ${x.vehicle}` : ''}${x.gap_kg && Number(x.gap_kg) > 0 ? ` · écart ${formatKg(x.gap_kg)}` : ''}`}
                      onPress={() => router.push({ pathname: '/ventes/livraison/[id]', params: { id: x.id } })} />
          ))}
          <PendingSalesList ops={ops} filter={(op) => op.type.startsWith('delivery.')} />
          {can('sales.deliveries') && dec(remaining).gt(0) ? (
            <>
              <Field label="Quantité expédiée (kg)" value={del.kg} onChangeText={(v) => setDel({ ...del, kg: v })} keyboardType="decimal-pad" />
              <Button label={`Tout le reste (${formatKg(remaining)})`} variant="link" onPress={() => setDel({ ...del, kg: remaining })} />
              <Field label="Transporteur" value={del.carrier} onChangeText={(v) => setDel({ ...del, carrier: v })} />
              <Field label="Véhicule (plaque)" value={del.vehicle} onChangeText={(v) => setDel({ ...del, vehicle: v })} />
              <Field label="Chauffeur" value={del.driver} onChangeText={(v) => setDel({ ...del, driver: v })} />
              <Field label="Arrivée prévue (AAAA-MM-JJ)" value={del.expected} onChangeText={(v) => setDel({ ...del, expected: v })} />
              <Field label={`Coût du transport (${sale.currency}, à la charge de l’entreprise)`} value={del.cost} onChangeText={(v) => setDel({ ...del, cost: v })} keyboardType="decimal-pad" />
              <Button label="Expédier" onPress={() => void addDelivery()} />
            </>
          ) : null}
        </Card>
      ) : null}

      {validated ? (
        <Card>
          <Subtitle>Retours ({sale.returns.length})</Subtitle>
          {sale.returns.map((r) => (
            <ListItem key={r.id} title={`${r.number} · ${formatKg(r.quantity_kg)} · ${salesLabel.reason(r.reason)}`}
                      subtitle={`${salesLabel.decision(r.decision)}${r.amount ? ` · ${formatAmount(r.amount, sale.currency)}` : ''}${r.credit_number ? ` · ${r.credit_number}` : ''}`}
                      onPress={r.credit_number ? () => void sharePdf(creditNoteHtml(company, r, sale, customer), `Avoir ${r.credit_number ?? ''}`).catch(() => undefined) : () => router.push('/ventes/retours')} />
          ))}
          <PendingSalesList ops={ops} filter={(op) => op.type === 'return.create'} />
          {can('sales.deliveries') || can('sales.create') ? (
            <>
              <Field label="Quantité retournée (kg)" value={ret.kg} onChangeText={(v) => setRet({ ...ret, kg: v })} keyboardType="decimal-pad" />
              <Choice value={ret.reason} onChange={(v) => setRet({ ...ret, reason: v })} options={RETURN_REASONS.map((r) => ({ value: r.value, label: r.label }))} />
              <Field label="Précisions" value={ret.text} onChangeText={(v) => setRet({ ...ret, text: v })} />
              <Field label="État du cacao retourné" value={ret.condition} onChangeText={(v) => setRet({ ...ret, condition: v })} />
              <Button label="Enregistrer le retour" variant="secondary" onPress={() => void addReturn()} />
              <Muted>Un retour n’est jamais remis en stock automatiquement : un responsable décide après contrôle.</Muted>
            </>
          ) : null}
        </Card>
      ) : null}

      {validated ? (
        <Card>
          <Subtitle>Rentabilité et traçabilité</Subtitle>
          {can('sales.margins') ? <Button label="Voir la marge" variant="secondary" disabled={!isOnline} onPress={() => void online(async () => setMargin(await rpc<Margin>('sale_margin', { p_sale: sale.id })), 'Marge calculée.')} /> : null}
          {margin ? (
            <>
              <StatRow>
                <Stat label="CA net (avoirs déduits)" value={formatAmount(margin.revenue, sale.currency)} />
                <Stat label="Coût du cacao" value={margin.cocoa_cost ? formatAmount(margin.cocoa_cost, sale.currency) : 'inconnu'} />
                <Stat label="Coûts directs" value={formatAmount(margin.direct_costs, sale.currency)} />
              </StatRow>
              <Stat label={margin.kind === 'actual' ? 'Marge réelle' : 'Marge estimée'} value={margin.margin ? `${formatAmount(margin.margin, sale.currency)}${margin.margin_pct ? ` (${margin.margin_pct} %)` : ''}` : '—'}
                    tone={margin.margin && Number(margin.margin) < 0 ? 'danger' : 'success'} />
              {margin.cost?.cost_per_kg ? <Muted>Coût de revient : {formatAmount(margin.cost.cost_per_kg, sale.currency)}/kg</Muted> : null}
              <Muted>{margin.note}</Muted>
            </>
          ) : null}
          <Button label="Origine du cacao (lots, achats, fournisseurs)" variant="secondary" disabled={!isOnline} onPress={() => void online(async () => setTrace(await rpc<Trace>('sale_traceability', { p_sale: sale.id })), 'Traçabilité chargée.')} />
          {trace ? (
            <>
              <Muted>Dépôt : {trace.depot}</Muted>
              {trace.lots.map((l) => (
                <Muted key={l.number}>Lot {l.number} ({formatKg(l.quantity_kg)}) ← {l.purchases.map((p) => `${p.number} de ${p.supplier} (${formatKg(p.quantity_kg)})`).join(', ') || 'aucun achat'}</Muted>
              ))}
              {trace.note ? <Muted>{trace.note}</Muted> : null}
            </>
          ) : null}
          {!isOnline ? <Muted>Connexion Internet nécessaire.</Muted> : null}
        </Card>
      ) : null}

      {sale.status !== 'cancelled' && (can('sales.validate') || (sale.status === 'draft' && sale.seller_id === userId)) ? (
        <Card>
          <Subtitle>Annuler la vente</Subtitle>
          <Field label="Motif (obligatoire)" value={reason} onChangeText={setReason} />
          <Button label="Annuler la vente" confirm="Annuler cette vente ? Le cacao retourne dans le stock. L’historique est conservé." variant="secondary" disabled={!isOnline || reason.trim().length < 3}
                  onPress={() => void online(() => rpc('cancel_sale', { p_sale: sale.id, p_reason: reason.trim() }), 'Vente annulée : le stock a été rétabli par un mouvement de correction.')} />
          <Muted>Impossible si des paiements, livraisons ou retours existent : annulez-les d’abord. L’historique est conservé.</Muted>
        </Card>
      ) : null}
      <Card><CommentsCard refType="sale" refId={sale.id} /></Card>
    </Screen>
  );
}
