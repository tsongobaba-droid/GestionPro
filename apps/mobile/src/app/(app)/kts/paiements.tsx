import { BILLING_PAYMENT_LABELS, type BillingPaymentStatus } from '@cacao/core';
import { Image } from 'expo-image';
import { useState } from 'react';
import { Chips } from '../../../analytics/components';
import type { AdminPayment } from '../../../billing/admin';
import { PAY_TONE, periodLabel, type Cur } from '../../../billing/api';
import { Empty, KeyValue, RemoteState, useAction, useRpc } from '../../../billing/components';
import { friendlyError, rpc } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Field, Muted, Screen, Subtitle, Tag, Toggle } from '../../../ui/components';
import { formatAmount, formatDate, formatDateTime } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

type StatusFilter = BillingPaymentStatus | '';
const STATUS: { value: StatusFilter; label: string }[] = [
  { value: 'pending', label: 'À vérifier' }, { value: 'confirmed', label: 'Confirmés' }, { value: 'rejected', label: 'Refusés' },
  { value: 'refunded', label: 'Remboursés' }, { value: '', label: 'Tous' },
];

/** Vérification des paiements déclarés (Prompt 13 §6) : confirmer, refuser, rembourser — toujours journalisé. */
export default function KtsPayments() {
  const { isOnline } = useSync();
  const [status, setStatus] = useState<StatusFilter>('pending');
  const [currency, setCurrency] = useState<Cur | ''>('');
  const remote = useRpc<AdminPayment[]>('admin_payments', { p_filters: { status, currency } });
  const act = useAction(remote.reload);
  if (!isOnline || !remote.data) return <RemoteState remote={remote} />;
  return (
    <Screen>
      <Card>
        <Chips options={STATUS} value={status} onChange={setStatus} />
        <Chips options={[{ value: '', label: 'Toutes devises' }, { value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} value={currency} onChange={setCurrency} />
        <Muted>Vérifiez d’abord l’argent reçu sur votre compte (Mobile Money, banque, caisse). Une confirmation active l’abonnement et émet la facture.</Muted>
      </Card>
      {act.banner}
      {remote.data.length === 0 ? <Empty>Aucun paiement ici.</Empty> : null}
      {remote.data.map((p) => <PaymentCard key={p.id} p={p} act={act} />)}
    </Screen>
  );
}

function PaymentCard({ p, act }: { p: AdminPayment; act: ReturnType<typeof useAction> }) {
  const [mode, setMode] = useState<'confirm' | 'reject' | 'refund' | null>(null);
  const [reason, setReason] = useState('');
  const [stop, setStop] = useState(true);
  const [proof, setProof] = useState<string | null>(null);
  const view = useAction();
  async function showProof() {
    const { data, error } = await supabase.storage.from('payment-proofs').createSignedUrl(p.proof_path!, 600);
    if (error) throw new Error(friendlyError(error.message));
    setProof(data.signedUrl);
  }
  return (
    <Card>
      <Subtitle>{p.company_name}</Subtitle>
      <Tag label={BILLING_PAYMENT_LABELS[p.status]} tone={PAY_TONE[p.status]} />
      <KeyValue label="Montant" value={formatAmount(p.amount, p.currency)} strong />
      <KeyValue label="Formule" value={`${p.plan_name} (${periodLabel(p.period)})`} />
      <KeyValue label="Moyen" value={p.method} />
      <KeyValue label="Référence" value={p.reference ?? 'aucune'} />
      <KeyValue label="Payé le" value={formatDate(p.paid_on)} />
      <Muted>{p.number} · demande {p.order_number} · déclaré le {formatDateTime(p.created_at)}</Muted>
      {p.payer_note ? <Muted>Remarque du client : {p.payer_note}</Muted> : null}
      {p.validated_at ? <Muted>Traité par {p.validated_by_name ?? 'le prestataire'} le {formatDateTime(p.validated_at)}</Muted> : null}
      {p.reject_reason || p.refund_reason ? <Banner kind="warning">Motif : {p.refund_reason ?? p.reject_reason}</Banner> : null}
      {p.proof_path && !proof ? <Button label="🖼️ Voir la preuve" variant="link" loading={view.busy} onPress={() => void view.run(showProof, 'Preuve affichée.')} /> : null}
      {proof ? <Image source={{ uri: proof }} style={{ width: '100%', height: 320 }} contentFit="contain" /> : null}
      {p.status === 'pending' && mode === null ? (
        <>
          <Button label="✅ Confirmer le paiement" onPress={() => setMode('confirm')} />
          <Button label="Refuser" variant="secondary" onPress={() => setMode('reject')} />
        </>
      ) : null}
      {p.status === 'confirmed' && mode === null ? <Button label="Enregistrer un remboursement" variant="link" onPress={() => setMode('refund')} /> : null}
      {mode === 'confirm' ? (
        <>
          <Banner kind="warning">Avez-vous bien reçu {formatAmount(p.amount, p.currency)}{p.reference ? ` (réf. ${p.reference})` : ''} ?</Banner>
          <Button label="Oui, argent reçu" loading={act.busy} onPress={() => void act.run(() => rpc('admin_payment_confirm', { p_payment: p.id }))} />
        </>
      ) : null}
      {mode === 'reject' || mode === 'refund' ? (
        <>
          <Field label="Motif (visible par le client)" value={reason} onChangeText={setReason} maxLength={300} />
          {mode === 'refund' ? (
            <>
              <Banner kind="warning">Rendez d’abord l’argent au client vous-même : l’application ne fait qu’enregistrer le remboursement.</Banner>
              <Toggle label="Mettre fin à l’abonnement payé" value={stop} onChange={setStop} />
            </>
          ) : null}
          <Button label={mode === 'refund' ? 'Enregistrer le remboursement' : 'Refuser le paiement'} loading={act.busy} disabled={reason.trim().length < 3}
                  onPress={() => void act.run(() => (mode === 'refund' ? rpc('admin_payment_refund', { p_payment: p.id, p_reason: reason, p_stop: stop })
                    : rpc('admin_payment_reject', { p_payment: p.id, p_reason: reason })))} />
        </>
      ) : null}
      {mode ? <Button label="Retour" variant="link" onPress={() => setMode(null)} /> : null}
    </Card>
  );
}
