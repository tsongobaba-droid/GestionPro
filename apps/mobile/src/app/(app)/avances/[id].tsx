import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { label, syncTag, useLocal } from '../../../purchases/refs';
import { type AdvanceRow } from '../../../purchases/store';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Field, ListItem, Loading, Muted, Screen, Stat, StatRow, Subtitle, Tag, Title } from '../../../ui/components';
import { formatAmount, formatDate, formatDateTime } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Détail d'une avance : montant initial conservé, régularisations successives, reliquat. */
export default function AdvanceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { can } = useActiveCompany();
  const { isOnline, sync } = useSync();
  const advance = useLocal((db) => db.getFirstAsync<AdvanceRow>(
    `SELECT t.*, o.status AS op_status, o.server_message, s.name AS supplier_name FROM advances t
     LEFT JOIN outbox o ON o.id = t.id LEFT JOIN suppliers s ON s.id = t.supplier_id WHERE t.id = ?`, [id]), null, [id]);
  const regs = useLocal((db) => db.getAllAsync<{ id: string; amount: string; status: string; created_at: string; purchase_id: string; number: string | null }>(
    `SELECT r.id, r.amount, r.status, r.created_at, r.purchase_id, p.number FROM regularizations r
     LEFT JOIN purchases p ON p.id = r.purchase_id WHERE r.advance_id = ? ORDER BY r.created_at`, [id]), [], [id]);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  if (!advance) return <Loading />;
  const st = syncTag(advance);

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>Avance {advance.number ?? 'provisoire'}</Title>
        {st ? <Tag label={st.label} tone={st.tone} /> : advance.status === 'cancelled' ? <Tag label="Annulée" tone="neutral" /> : null}
        <ListItem title="Fournisseur" subtitle={advance.supplier_name ?? '—'}
                  onPress={() => router.push({ pathname: '/fournisseurs/[id]', params: { id: advance.supplier_id } })} />
        <ListItem title="Date" subtitle={formatDate(advance.advance_date)} />
        <ListItem title="Mode de remise" subtitle={label.method(advance.method)} />
        <ListItem title="Motif" subtitle={advance.reason} />
        {advance.receipt_ref ? <ListItem title="Référence du reçu" subtitle={advance.receipt_ref} /> : null}
        <StatRow>
          <Stat label="Montant initial" value={formatAmount(advance.amount, advance.currency)} />
          <Stat label="Déjà régularisé" value={formatAmount(advance.settled_amount, advance.currency)} tone="success" />
          <Stat label="Reliquat" value={formatAmount(advance.remaining_amount, advance.currency)} tone="info" />
        </StatRow>
      </Card>
      <Card>
        <Subtitle>Régularisations ({regs.length})</Subtitle>
        {regs.map((r) => (
          <ListItem key={r.id} title={`${formatAmount(r.amount, advance.currency)} sur l’achat ${r.number ?? 'provisoire'}`}
                    subtitle={`${formatDateTime(r.created_at)}${r.status === 'cancelled' ? ' · ANNULÉE' : ''}`}
                    onPress={() => router.push({ pathname: '/achats/[id]', params: { id: r.purchase_id } })} />
        ))}
        {regs.length === 0 ? <Muted>Pas encore déduite d’une livraison. Elle le sera depuis le formulaire d’achat.</Muted> : null}
      </Card>
      {can('finance.receipts') && advance.status === 'active' && advance.sync_state === 'synced' && Number(advance.remaining_amount) > 0 ? (
        <Card>
          <Subtitle>Le fournisseur rend l’argent</Subtitle>
          <Muted>Si le fournisseur ne livre pas et rembourse l’avance en argent, enregistrez-le ici : le reliquat diminue et la caisse est créditée.</Muted>
          <Button label="Remboursement en argent" variant="secondary" onPress={() => router.push({ pathname: '/finance/operation', params: {
            kind: 'income', category: 'remboursement_avance', origin_type: 'advance', origin_id: advance.id, amount: advance.remaining_amount,
            currency: advance.currency, counterparty: advance.supplier_name ?? '' } })} />
        </Card>
      ) : null}
      {can('advances.manage') && advance.status === 'active' && advance.sync_state === 'synced' && advance.settled_amount === '0.00' ? (
        <Card>
          <Subtitle>Annuler l’avance (erreur de saisie)</Subtitle>
          <Field label="Motif" value={reason} onChangeText={setReason} />
          <Button label="Annuler l’avance" confirm="Annuler cette avance ? L’historique est conservé." variant="secondary" disabled={!isOnline || reason.trim().length < 3}
                  onPress={() => rpc('cancel_advance', { p_advance: id, p_reason: reason }).then(
                    () => { setMessage({ kind: 'success', text: 'Avance annulée.' }); void sync('manual'); },
                    (e: unknown) => setMessage({ kind: 'error', text: errorText(e) }))} />
        </Card>
      ) : null}
    </Screen>
  );
}
