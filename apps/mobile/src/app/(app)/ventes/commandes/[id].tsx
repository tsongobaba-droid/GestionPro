import { canOrderTransition, ORDER_STATUSES, type OrderStatus } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../../auth/session-context';
import { errorText } from '../../../../lib/api';
import { useRefs } from '../../../../purchases/refs';
import { PendingSalesList, SaleStatusTag, salesLabel, useSalesData } from '../../../../sales/components';
import { orderHtml, printHtml, sharePdf } from '../../../../sales/documents';
import { salesOp } from '../../../../sales/store';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Field, ListItem, Muted, Screen, Subtitle, Tag, Title, Toggle } from '../../../../ui/components';
import { formatAmount, formatDate, formatKg } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

/** Détail d'une commande (Prompt 7 §4) : étapes, réservation du stock, bon de commande, vente liée. */
export default function OrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, can, active } = useActiveCompany();
  const { notifyChange } = useSync();
  const d = useSalesData(companyId);
  const refs = useRefs(companyId);
  const [reserve, setReserve] = useState(true);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const o = d.orders.find((x) => x.id === id);
  const pendingCreate = d.pending.find((op) => op.id === id);
  if (!o) {
    return (
      <Screen>
        <Banner kind="info">{pendingCreate ? 'Commande enregistrée sur le téléphone : elle sera envoyée au retour d’Internet.' : 'Commande introuvable. Synchronisez puis réessayez.'}</Banner>
        <PendingSalesList ops={d.pending} filter={(op) => op.id === id} />
      </Screen>
    );
  }
  const sales = d.sales.filter((s) => s.order_id === o.id);
  const company = { name: active?.company_name ?? '', logoPath: active?.logo_path ?? null };
  const next = ORDER_STATUSES.filter((s) => canOrderTransition(o.status, s.value));

  async function move(status: OrderStatus) {
    if (!deviceId || !o) return;
    setMessage(null);
    if (status === 'cancelled' && reason.trim().length < 3) return setMessage({ kind: 'error', text: 'Motif d’annulation obligatoire.' });
    if (status === 'confirmed' && reserve && !o.depot_id) return setMessage({ kind: 'error', text: 'Pour réserver, la commande doit indiquer un dépôt.' });
    await salesOp(db, { companyId, userId, deviceId }, 'order.status', { id: undefined, order_id: o.id, status,
      reserve: status === 'confirmed' ? reserve : undefined, reason: reason.trim() || null });
    notifyChange();
    setReason('');
    setMessage({ kind: 'success', text: `Étape « ${salesLabel.order(status)} » enregistrée.` });
  }
  const doc = () => orderHtml(company, o, d.customer(o.customer_id));

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>Commande {o.number}</Title>
        <Tag label={salesLabel.order(o.status)} tone={o.status === 'cancelled' ? 'danger' : 'info'} />
        <Muted>Client : {d.customerName(o.customer_id)}</Muted>
        <Muted>{salesLabel.state(o.state)} · qualité {salesLabel.quality(o.quality)} · {formatKg(o.quantity_kg)}</Muted>
        <Muted>Prix négocié : {o.negotiated_price ? `${formatAmount(o.negotiated_price, o.currency)}/kg` : '—'}</Muted>
        <Muted>Dépôt : {refs.depotName(o.depot_id)} · livraison prévue {formatDate(o.expected_delivery)}</Muted>
        {o.reservation_id ? <Muted>🔖 Stock réservé pour cette commande.</Muted> : null}
        {o.status_reason ? <Muted>Motif : {o.status_reason}</Muted> : null}
        {o.notes ? <Muted>{o.notes}</Muted> : null}
        <Button label="Bon de commande (PDF)" variant="secondary" onPress={() => void sharePdf(doc(), `Commande ${o.number}`).catch((e: unknown) => setMessage({ kind: 'error', text: errorText(e) }))} />
        <Button label="Imprimer" variant="link" onPress={() => void printHtml(doc()).catch(() => undefined)} />
      </Card>

      {next.length > 0 && (can('sales.create') || can('sales.validate')) ? (
        <Card>
          <Subtitle>Étape suivante</Subtitle>
          {next.some((s) => s.value === 'confirmed') ? <Toggle label="Réserver le stock à la confirmation" value={reserve} onChange={setReserve} /> : null}
          <Field label="Motif (obligatoire pour annuler)" value={reason} onChangeText={setReason} />
          {next.map((s) => (
            <Button key={s.value} label={s.label} variant={s.value === 'cancelled' ? 'secondary' : undefined} onPress={() => void move(s.value)} />
          ))}
          <Muted>L’annulation libère le stock réservé.</Muted>
        </Card>
      ) : null}

      <Card>
        <Subtitle>Ventes issues de la commande</Subtitle>
        {sales.map((s) => (
          <ListItem key={s.id} title={`${s.number} · ${formatKg(s.quantity_kg)}`} subtitle={formatAmount(s.net_amount, s.currency)} right={<SaleStatusTag s={s} />}
                    onPress={() => router.push({ pathname: '/ventes/[id]', params: { id: s.id } })} />
        ))}
        {sales.length === 0 ? <Muted>Pas encore de vente.</Muted> : null}
        {can('sales.create') && ['confirmed', 'partially_prepared', 'ready', 'partially_delivered'].includes(o.status) ? (
          <Button label="🧾 Transformer en vente" onPress={() => router.push({ pathname: '/ventes/nouvelle', params: { order: o.id } })} />
        ) : null}
      </Card>
      <PendingSalesList ops={d.pending} filter={(op) => op.payload.order_id === o.id} />
    </Screen>
  );
}
