import { BILLING_PAYMENT_LABELS } from '@cacao/core';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ACTION_LABELS, SUB_STATUS, SUB_TONE, type CustomerHistory, type CustomerRow } from '../../../../billing/admin';
import { KIND_LABELS, ORDER_STATUS, PAY_TONE, periodLabel } from '../../../../billing/api';
import { KeyValue, RemoteState, useAction, useRpc } from '../../../../billing/components';
import { rpc } from '../../../../lib/api';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Field, ListItem, Muted, Screen, Subtitle, Tag, Title } from '../../../../ui/components';
import { formatAmount, formatDate, formatDateTime } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

type Action = 'support' | 'suspend' | 'reactivate' | 'cancel' | 'extend' | 'trial';
const LABELS: Record<Action, string> = {
  support: 'Demander un accès de support',
  suspend: 'Suspendre', reactivate: 'Réactiver', cancel: 'Annuler l’abonnement', extend: 'Prolonger l’échéance', trial: 'Offrir une période d’essai',
};

/** Fiche commerciale d'un client : abonnement, paiements, historique et actions motivées. */
export default function KtsCustomer() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { isOnline } = useSync();
  const customers = useRpc<CustomerRow[]>('admin_customers');
  const history = useRpc<CustomerHistory>('admin_customer_history', { p_company: id });
  const act = useAction(() => { customers.reload(); history.reload(); });
  const [action, setAction] = useState<Action | null>(null);
  const [reason, setReason] = useState('');
  const [days, setDays] = useState('30');
  if (!isOnline || !customers.data || !history.data) return <RemoteState remote={customers.error ? customers : history} />;
  const c = customers.data.find((x) => x.id === id);
  if (!c) return <Screen><Banner kind="error">Client introuvable.</Banner></Screen>;
  const h = history.data;
  const stopped = c.status === 'suspended' || c.status === 'cancelled';
  const actions: Action[] = stopped ? ['reactivate', 'trial'] : ['suspend', 'cancel', ...(c.current_period_end ? ['extend' as const] : []), ...(c.status === 'active' ? [] : ['trial' as const])];
  actions.push('support');
  const needsDays = action === 'extend' || action === 'trial';
  const n = Number.parseInt(days, 10);
  return (
    <Screen>
      <Card>
        <Title>{c.name}</Title>
        <Tag label={SUB_STATUS[c.status]} tone={SUB_TONE[c.status]} />
        <KeyValue label="Formule" value={c.plan_name} strong />
        {c.price_amount ? <KeyValue label="Prix souscrit" value={`${formatAmount(c.price_amount, c.currency)} · ${periodLabel(c.billing_period)}`} /> : null}
        <KeyValue label="Échéance" value={c.current_period_end ? formatDate(c.current_period_end) : 'Sans échéance'} />
        <KeyValue label="Type" value={c.type} />
        <KeyValue label="Utilisateurs" value={String(c.users)} />
        <KeyValue label="Contact" value={[c.manager_name, c.phone, c.email].filter(Boolean).join(' · ') || 'non renseigné'} />
        <KeyValue label="Ville" value={[c.city, c.country].filter(Boolean).join(', ')} />
        <KeyValue label="Client depuis" value={formatDate(c.created_at)} />
        {c.status_reason ? <Banner kind="warning">Motif : {c.status_reason}</Banner> : null}
      </Card>
      <Card>
        <Subtitle>Actions</Subtitle>
        {action === null ? actions.map((a) => <Button key={a} label={LABELS[a]} variant="secondary" onPress={() => setAction(a)} />) : (
          <>
            <Muted>{LABELS[action]} : le client est prévenu et l’action est journalisée. Ses données ne sont jamais supprimées.</Muted>
            {needsDays ? <Field label="Nombre de jours" value={days} onChangeText={setDays} keyboardType="number-pad" maxLength={3} /> : null}
            <Field label="Motif (visible par le client)" value={reason} onChangeText={setReason} maxLength={300} />
            <Button label={`Confirmer : ${LABELS[action]}`} loading={act.busy} disabled={reason.trim().length < 3 || (needsDays && !(n >= 1 && n <= 366))}
                    onPress={() => void act.run(() => (action === 'support' ? rpc('admin_support_request', { p_company: id, p_reason: reason }) : rpc('admin_subscription_action', { p_company: id, p_action: action, p_reason: reason, p_data: needsDays ? { days: n } : {} })))
                      .then((ok) => { if (ok) { setAction(null); setReason(''); } })} />
            <Button label="Retour" variant="link" onPress={() => setAction(null)} />
          </>
        )}
        {act.banner}
      </Card>
      <Card>
        <Subtitle>Paiements</Subtitle>
        {h.payments.length === 0 ? <Muted>Aucun paiement.</Muted> : null}
        {h.payments.map((p) => <ListItem key={p.id} title={`${p.number} · ${formatAmount(p.amount, p.currency)}`} subtitle={`${formatDate(p.paid_on)}${p.reference ? ` · réf. ${p.reference}` : ''}`}
                                         right={<Tag label={BILLING_PAYMENT_LABELS[p.status]} tone={PAY_TONE[p.status]} />} />)}
      </Card>
      <Card>
        <Subtitle>Abonnements</Subtitle>
        {h.orders.map((o) => <ListItem key={o.id} title={`${o.plan_name} · ${KIND_LABELS[o.kind]}`} subtitle={`${o.number} · ${periodLabel(o.period)}${o.period_start ? ` · du ${formatDate(o.period_start)} au ${formatDate(o.period_end)}` : ''}`}
                                       right={<Tag label={ORDER_STATUS[o.status]} />} />)}
      </Card>
      <Card>
        <Subtitle>Journal</Subtitle>
        {h.log.length === 0 ? <Muted>Aucune intervention.</Muted> : null}
        {h.log.map((l, i) => <ListItem key={i} title={ACTION_LABELS[l.action] ?? l.action} subtitle={`${formatDateTime(l.created_at)} · ${l.actor ?? ''}${typeof l.details.reason === 'string' ? ` · ${l.details.reason}` : ''}`} />)}
      </Card>
    </Screen>
  );
}
