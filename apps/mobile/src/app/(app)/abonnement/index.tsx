import { BILLING_PAYMENT_LABELS, BILLING_PERIODS, daysLeft, DISPLAY_STATUS_LABELS, displayStatus, PERIOD_LABELS, type BillingPeriod, type DisplayStatus } from '@cacao/core';
import { useState } from 'react';
import { View } from 'react-native';
import { Chips, todayIso } from '../../../analytics/components';
import { useActiveCompany } from '../../../auth/session-context';
import {
  billingDocumentHtml, curLabel, KIND_LABELS, ORDER_STATUS, PAY_TONE, periodLabel, pickProof, type Cur, type Order, type Overview, type Plan,
} from '../../../billing/api';
import { KeyValue, LimitLine, RemoteState, useAction, useRpc } from '../../../billing/components';
import { rpc } from '../../../lib/api';
import { sharePdf } from '../../../sales/documents';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Subtitle, Tag, Title, Toggle } from '../../../ui/components';
import { formatAmount, formatDate } from '../../../ui/format';
import { spacing } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const TONE: Record<DisplayStatus, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  trial: 'info', pending_payment: 'warning', active: 'success', expiring_soon: 'warning', grace: 'danger', expired: 'danger', suspended: 'danger', cancelled: 'neutral',
};
const nowDate = () => new Date();
const limitText = (n: number | null, one: string, many: string) => (n === null ? `${many} illimités` : `${n} ${n > 1 ? many : one}`);

/** Abonnement de l'entreprise ou du compte individuel (Prompt 13 §3 à §11). */
export default function SubscriptionScreen() {
  const { companyId, refreshMemberships } = useActiveCompany();
  const { isOnline } = useSync();
  const remote = useRpc<Overview>('billing_overview', { p_company: companyId });
  const o = remote.data;
  if (!o || !isOnline) return <RemoteState remote={remote} />;
  const reload = () => { remote.reload(); void refreshMemberships(); };
  const s = o.subscription;
  const status = displayStatus(s, nowDate(), o.settings.notice_days);
  const left = daysLeft(s.current_period_end, nowDate());
  const pending = o.orders.find((x) => x.status === 'pending_payment');
  return (
    <Screen>
      <Card>
        <Title>Formule {s.plan_name}</Title>
        <Tag label={DISPLAY_STATUS_LABELS[status]} tone={TONE[status]} />
        <KeyValue label="Échéance" value={s.current_period_end ? `${formatDate(s.current_period_end)}${left !== null && left >= 0 ? ` (${left} jour${left > 1 ? 's' : ''})` : ''}` : 'Sans échéance'} strong />
        {s.price_amount ? <KeyValue label="Prix souscrit" value={`${formatAmount(s.price_amount, s.currency)} · ${periodLabel(s.billing_period)}`} /> : null}
        {s.status_reason ? <Banner kind="warning">Motif : {s.status_reason}</Banner> : null}
        {status === 'grace' ? <Banner kind="warning">Vous pouvez encore travailler pendant {o.settings.grace_days} jours après l’échéance. Pensez à renouveler.</Banner> : null}
        {!o.writable ? <Banner kind="error">Consultation seulement : vos données sont conservées et vous pouvez les exporter. Renouvelez pour enregistrer de nouvelles opérations.</Banner> : null}
        <Muted>Un seul abonnement couvre toute l’entreprise : vos employés et acheteurs ne paient rien.</Muted>
      </Card>
      <Card>
        <Subtitle>Utilisation</Subtitle>
        <LimitLine label="Utilisateurs actifs" used={o.usage.users} max={o.limits.users} />
        <LimitLine label="Dépôts actifs" used={o.usage.depots} max={o.limits.depots} />
        <LimitLine label="Zones actives" used={o.usage.zones} max={o.limits.zones} />
        <LimitLine label="Achats ce mois-ci" used={o.usage.purchases_month} max={o.limits.purchases_month} />
      </Card>
      {!o.can_manage ? <Banner kind="info">Seul le propriétaire (ou une personne autorisée) peut choisir une formule et payer.</Banner> : (
        <>
          {pending ? <PendingOrder o={o} order={pending} companyId={companyId} reload={reload} /> : <Subscribe o={o} companyId={companyId} reload={reload} />}
          <History o={o} />
        </>
      )}
    </Screen>
  );
}

function Subscribe({ o, companyId, reload }: { o: Overview; companyId: string; reload: () => void }) {
  const [currency, setCurrency] = useState<Cur>(o.subscription.currency ?? 'USD');
  const [period, setPeriod] = useState<BillingPeriod>(o.subscription.billing_period ?? 'month');
  const [plan, setPlan] = useState<string>('');
  const [promo, setPromo] = useState('');
  const [autoRenew, setAutoRenew] = useState(false);
  const [preview, setPreview] = useState<{ key: string; discount: string; amount_due: string } | null>(null);
  const act = useAction(reload);
  const check = useAction();
  const price = (p: Plan) => p.prices.find((x) => x.period === period && x.currency === currency)?.amount ?? null;
  const offered = o.plans.filter((p) => price(p) !== null);
  const chosen = offered.find((p) => p.code === plan);
  const key = `${plan}|${period}|${currency}|${promo}`;
  const losesDays = chosen && o.subscription.status === 'active' && chosen.code !== o.subscription.plan_code;
  const args = { p_company: companyId, p_plan: plan, p_period: period, p_currency: currency };
  return (
    <Card>
      <Subtitle>Choisir une formule</Subtitle>
      {o.plans.every((p) => p.prices.length === 0) ? (
        <Banner kind="info">Les tarifs ne sont pas encore publiés. Contactez {o.settings.seller_name}{o.settings.seller_phone ? ` au ${o.settings.seller_phone}` : ''}.</Banner>
      ) : (
        <>
          <Chips options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} value={currency} onChange={setCurrency} />
          <Chips options={BILLING_PERIODS.map((p) => ({ value: p, label: PERIOD_LABELS[p] }))} value={period} onChange={setPeriod} />
          {offered.length === 0 ? <Muted>Aucune formule pour cette durée et cette devise.</Muted> : null}
          {offered.map((p) => (
            <View key={p.code} style={{ gap: 2, paddingVertical: spacing.sm }}>
              <Button label={`${p.code === plan ? '✔️ ' : ''}${p.name} — ${formatAmount(price(p), currency)}`} variant={p.code === plan ? 'primary' : 'secondary'} onPress={() => setPlan(p.code)} />
              {p.description ? <Muted>{p.description}</Muted> : null}
              <Muted>{[limitText(p.max_users, 'utilisateur', 'utilisateurs'), limitText(p.max_depots, 'dépôt', 'dépôts'), limitText(p.max_zones, 'zone', 'zones'),
                p.support_level === 'priority' ? 'assistance prioritaire' : null].filter(Boolean).join(' · ')}</Muted>
              {p.conditions ? <Muted>{p.conditions}</Muted> : null}
            </View>
          ))}
          {chosen ? (
            <>
              <Field label="Code promotionnel (facultatif)" value={promo} onChangeText={setPromo} autoCapitalize="characters" maxLength={30} />
              {promo.trim() ? <Button label="Vérifier le code" variant="link" loading={check.busy}
                onPress={() => void check.run(async () => { const r = await rpc<{ discount: string; amount_due: string }>('billing_promo_preview', { ...args, p_code: promo }); setPreview({ key, ...r }); }, 'Code valable.')} /> : null}
              {check.banner}
              {preview?.key === key ? <><KeyValue label="Réduction" value={formatAmount(preview.discount, currency)} /><KeyValue label="À payer" value={formatAmount(preview.amount_due, currency)} strong /></> : null}
              {o.auto_renew_available ? <Toggle label="Renouveler automatiquement" value={autoRenew} onChange={setAutoRenew} hint="Avec votre accord ; désactivable à tout moment." /> : null}
              {losesDays ? <Banner kind="warning">Changer de formule démarre une nouvelle période dès la confirmation du paiement : les jours restants de la formule actuelle ne sont pas reportés.</Banner> : null}
              <Button label={`Demander la formule ${chosen.name}`} loading={act.busy}
                      onPress={() => void act.run(() => rpc('billing_subscribe', { ...args, p_promo: promo.trim() || null, p_auto_renew: autoRenew }), 'Demande enregistrée. Il reste à payer.')} />
            </>
          ) : null}
        </>
      )}
      {act.banner}
    </Card>
  );
}

function PendingOrder({ o, order, companyId, reload }: { o: Overview; order: Order; companyId: string; reload: () => void }) {
  const manual = o.methods.filter((m) => m.kind === 'manual');
  const [method, setMethod] = useState(manual[0]?.code ?? '');
  const [reference, setReference] = useState('');
  const [date, setDate] = useState(todayIso());
  const [proof, setProof] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const act = useAction(reload);
  const upload = useAction();
  const m = manual.find((x) => x.code === method);
  const waiting = o.payments.find((p) => p.subscription_id === order.id && p.status === 'pending');
  const rejected = o.payments.find((p) => p.subscription_id === order.id && p.status === 'rejected');
  return (
    <Card>
      <Subtitle>Demande {order.number} — {order.plan_name}</Subtitle>
      <KeyValue label="Durée" value={periodLabel(order.period)} />
      {Number(order.discount) > 0 ? <KeyValue label={`Réduction ${order.promo_code ?? ''}`} value={formatAmount(order.discount, order.currency)} /> : null}
      <KeyValue label="Montant à payer" value={formatAmount(order.amount_due, order.currency)} strong />
      {waiting ? (
        <Banner kind="info">Paiement {waiting.number} déclaré le {formatDate(waiting.created_at)}. {o.settings.seller_name} le vérifie : l’abonnement s’active dès sa confirmation.</Banner>
      ) : (
        <>
          {rejected ? <Banner kind="error">Paiement {rejected.number} non validé : {rejected.reject_reason}. Vous pouvez en déclarer un autre.</Banner> : null}
          <Muted>1. Payez par le moyen de votre choix. 2. Indiquez ici la référence.</Muted>
          <Choice options={manual.map((x) => ({ value: x.code, label: x.label }))} value={method} onChange={setMethod} />
          {m?.instructions ? <Banner kind="info">{m.instructions}</Banner> : null}
          <Field label={m?.needs_reference ? 'Référence de la transaction' : 'Référence (facultative)'} value={reference} onChangeText={setReference} maxLength={80} />
          <Field label="Date du paiement (AAAA-MM-JJ)" value={date} onChangeText={setDate} maxLength={10} />
          <Field label="Remarque (facultative)" value={note} onChangeText={setNote} maxLength={500} />
          <Button label={proof ? '✔️ Preuve ajoutée' : '📎 Ajouter une preuve (photo)'} variant="secondary" loading={upload.busy}
                  onPress={() => void upload.run(async () => { const p = await pickProof(companyId); if (p) setProof(p); return p ? 'Preuve ajoutée.' : 'Aucune photo choisie.'; })} />
          {upload.banner}
          <Button label="J’ai payé : envoyer pour vérification" loading={act.busy} disabled={!m || (m.needs_reference && reference.trim().length < 3)}
                  onPress={() => void act.run(() => rpc('billing_declare_payment', { p_company: companyId, p_order: order.id, p_method: method, p_reference: reference.trim() || null,
                    p_paid_on: date, p_proof_path: proof, p_note: note.trim() || null }), 'Paiement déclaré. Il sera vérifié avant l’activation.')} />
          <Button label="Annuler cette demande" variant="link" disabled={act.busy}
                  onPress={() => void act.run(() => rpc('billing_cancel_order', { p_company: companyId, p_order: order.id }))} />
        </>
      )}
      {act.banner}
    </Card>
  );
}

function History({ o }: { o: Overview }) {
  const act = useAction();
  return (
    <>
      <Card>
        <Subtitle>Factures et reçus</Subtitle>
        {o.invoices.length === 0 ? <Muted>Aucune facture : elle est créée après la confirmation d’un paiement.</Muted> : null}
        {o.invoices.map((i) => (
          <View key={i.id} style={{ gap: spacing.xs }}>
            <ListItem title={`${i.number} · ${formatAmount(i.amount, i.currency)}`} subtitle={`${i.plan_name} · du ${formatDate(i.period_start)} au ${formatDate(i.period_end)}`}
                      right={<Tag label={i.payment_status === 'refunded' ? 'Remboursé' : 'Payée'} tone={i.payment_status === 'refunded' ? 'info' : 'success'} />} />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              <Button label="📄 Facture PDF" variant="link" onPress={() => void act.run(() => sharePdf(billingDocumentHtml(i, 'invoice'), i.number), 'Facture prête.')} />
              <Button label="🧾 Reçu PDF" variant="link" onPress={() => void act.run(() => sharePdf(billingDocumentHtml(i, 'receipt'), i.receipt_number), 'Reçu prêt.')} />
            </View>
          </View>
        ))}
        {act.banner}
      </Card>
      <Card>
        <Subtitle>Paiements</Subtitle>
        {o.payments.length === 0 ? <Muted>Aucun paiement.</Muted> : null}
        {o.payments.map((p) => (
          <ListItem key={p.id} title={`${p.number} · ${formatAmount(p.amount, p.currency)}`}
                    subtitle={`${o.methods.find((m) => m.code === p.method)?.label ?? p.method} · ${formatDate(p.paid_on)}${p.reference ? ` · réf. ${p.reference}` : ''}${p.reject_reason ? ` · ${p.reject_reason}` : ''}`}
                    right={<Tag label={BILLING_PAYMENT_LABELS[p.status]} tone={PAY_TONE[p.status]} />} />
        ))}
      </Card>
      <Card>
        <Subtitle>Historique des abonnements</Subtitle>
        {o.orders.map((x) => (
          <ListItem key={x.id} title={`${x.plan_name} · ${KIND_LABELS[x.kind]}`}
                    subtitle={`${x.number}${x.currency ? ` · ${formatAmount(x.amount_due, x.currency)} (${curLabel(x.currency)})` : ''}${x.period_start ? ` · du ${formatDate(x.period_start)} au ${formatDate(x.period_end)}` : ''}`}
                    right={<Tag label={ORDER_STATUS[x.status]} />} />
        ))}
      </Card>
    </>
  );
}
