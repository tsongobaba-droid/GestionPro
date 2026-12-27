import { canDeliveryTransition, deliveryReceipt, DELIVERY_STATUSES, type DeliveryStatus } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../../auth/session-context';
import { errorText } from '../../../../lib/api';
import { useRefs } from '../../../../purchases/refs';
import { PendingSalesList, salesLabel, useSalesData } from '../../../../sales/components';
import { deliveryNoteHtml, printHtml, sharePdf } from '../../../../sales/documents';
import { salesOp } from '../../../../sales/store';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Subtitle, Tag, Title } from '../../../../ui/components';
import { formatAmount, formatDateTime, formatKg, parseAmount } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

/** Livraison (Prompt 7 §5) : étapes, réception partielle ou litige avec motif, bon de livraison. */
export default function DeliveryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, can, active } = useActiveCompany();
  const { notifyChange, isOnline } = useSync();
  const d = useSalesData(companyId);
  const refs = useRefs(companyId);
  const [rx, setRx] = useState({ kg: '', outcome: 'remainder_later' as 'remainder_later' | 'dispute', gap: '', receiver: '', confirmation: '' });
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const sale = d.sales.find((s) => s.deliveries.some((x) => x.id === id));
  const x = sale?.deliveries.find((v) => v.id === id);
  if (!sale || !x) return <Screen><Banner kind="info">Livraison introuvable sur ce téléphone (peut-être encore en attente d’envoi). Synchronisez puis réessayez.</Banner></Screen>;
  const dl = x;
  const company = { name: active?.company_name ?? '', logoPath: active?.logo_path ?? null };
  const note = () => deliveryNoteHtml(company, dl, sale, d.customer(sale.customer_id), refs.depotName(dl.depot_id));
  const next = DELIVERY_STATUSES.filter((s) => canDeliveryTransition(dl.status, s.value) && !['delivered', 'partially_delivered'].includes(s.value));
  const canReceive = ['shipped', 'in_transit', 'dispute'].includes(dl.status);

  async function send(payload: Record<string, unknown>, ok: string) {
    if (!deviceId) return;
    await salesOp(db, { companyId, userId, deviceId }, 'delivery.update', { delivery_id: dl.id, sale_id: sale?.id, ...payload });
    notifyChange();
    setMessage({ kind: 'success', text: `${ok}${isOnline ? '' : ' (envoi au retour d’Internet)'}` });
  }
  async function move(status: DeliveryStatus) {
    setMessage(null);
    if (['cancelled', 'dispute'].includes(status) && reason.trim().length < 3) return setMessage({ kind: 'error', text: 'Motif obligatoire.' });
    await send({ status, reason: reason.trim() || null }, `Étape « ${salesLabel.delivery(status)} » enregistrée.`);
    setReason('');
  }
  async function receive() {
    setMessage(null);
    const kg = parseAmount(rx.kg, 3);
    if (!kg) return setMessage({ kind: 'error', text: 'Quantité réceptionnée invalide.' });
    let r: { gapKg: string; status: string };
    try {
      r = deliveryReceipt(dl.shipped_kg, kg, rx.outcome);
    } catch (e) {
      return setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
    if (Number(r.gapKg) > 0 && rx.gap.trim().length < 3) return setMessage({ kind: 'error', text: 'Écart de quantité : motif obligatoire.' });
    await send({ received_kg: kg, outcome: rx.outcome, gap_reason: rx.gap.trim() || null, receiver_name: rx.receiver.trim() || null,
      receipt_confirmation: rx.confirmation.trim() || null, delivered_at: new Date().toISOString() }, `Réception de ${formatKg(kg)} enregistrée.`);
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>Livraison {dl.number}</Title>
        <Tag label={salesLabel.delivery(dl.status)} tone={dl.status === 'dispute' ? 'danger' : 'info'} />
        <ListItem title={`Vente ${sale.number} · ${d.customerName(sale.customer_id)}`} onPress={() => router.push({ pathname: '/ventes/[id]', params: { id: sale.id } })} />
        <Muted>Expédié : {formatKg(dl.shipped_kg)}{dl.received_kg ? ` · reçu ${formatKg(dl.received_kg)}` : ''}{dl.gap_kg && Number(dl.gap_kg) > 0 ? ` · écart ${formatKg(dl.gap_kg)} (${dl.gap_reason ?? ''})` : ''}</Muted>
        <Muted>Départ {formatDateTime(dl.departed_at)} · prévue {formatDateTime(dl.expected_at)}{dl.delivered_at ? ` · livrée ${formatDateTime(dl.delivered_at)}` : ''}</Muted>
        <Muted>{[dl.carrier, dl.vehicle, dl.driver].filter(Boolean).join(' · ') || 'Transport non précisé'}{Number(dl.transport_cost) > 0 ? ` · coût ${formatAmount(dl.transport_cost, dl.currency)}` : ''}</Muted>
        {dl.receiver_name ? <Muted>Reçu par {dl.receiver_name}{dl.receipt_confirmation ? ` — ${dl.receipt_confirmation}` : ''}</Muted> : null}
        {dl.status_reason ? <Muted>Motif : {dl.status_reason}</Muted> : null}
        <Button label="Bon de livraison (PDF)" variant="secondary" onPress={() => void sharePdf(note(), `Livraison ${dl.number}`).catch((e: unknown) => setMessage({ kind: 'error', text: errorText(e) }))} />
        <Button label="Imprimer" variant="link" onPress={() => void printHtml(note()).catch(() => undefined)} />
      </Card>
      {can('sales.deliveries') && canReceive ? (
        <Card>
          <Subtitle>Réception par le client</Subtitle>
          <Field label="Quantité réceptionnée (kg)" value={rx.kg} onChangeText={(v) => setRx({ ...rx, kg: v })} keyboardType="decimal-pad" />
          <Button label={`Tout reçu (${formatKg(dl.shipped_kg)})`} variant="link" onPress={() => setRx({ ...rx, kg: dl.shipped_kg })} />
          <Muted>S’il manque du cacao :</Muted>
          <Choice value={rx.outcome} onChange={(v) => setRx({ ...rx, outcome: v })} options={[{ value: 'remainder_later', label: 'Le reste sera livré plus tard' }, { value: 'dispute', label: 'Litige' }]} />
          <Field label="Motif de l’écart" value={rx.gap} onChangeText={(v) => setRx({ ...rx, gap: v })} />
          <Field label="Nom de la personne qui reçoit" value={rx.receiver} onChangeText={(v) => setRx({ ...rx, receiver: v })} />
          <Field label="Confirmation (signature, code…)" value={rx.confirmation} onChangeText={(v) => setRx({ ...rx, confirmation: v })} />
          <Button label="Confirmer la réception" onPress={() => void receive()} />
        </Card>
      ) : null}
      {can('sales.deliveries') && next.length > 0 ? (
        <Card>
          <Subtitle>Étape suivante</Subtitle>
          <Field label="Motif (annulation ou litige)" value={reason} onChangeText={setReason} />
          {next.map((s) => <Button key={s.value} label={s.label} variant={['cancelled', 'dispute'].includes(s.value) ? 'secondary' : undefined} onPress={() => void move(s.value)} />)}
        </Card>
      ) : null}
      <PendingSalesList ops={d.pending} filter={(op) => op.payload.delivery_id === dl.id} />
    </Screen>
  );
}
