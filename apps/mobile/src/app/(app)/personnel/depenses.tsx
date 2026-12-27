import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { type BuyerExpense as Row, listBuyerExpenses } from '../../../services/staff';
import { useRemote } from '../../../lib/use-remote';
import { useRefs } from '../../../purchases/refs';
import { useEmployees } from '../../../staff/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, OnlineOnly, Screen, Subtitle, Tag, Title } from '../../../ui/components';
import { formatAmount, formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const TONE = { pending: 'warning', validated: 'success', rejected: 'danger', cancelled: 'neutral' } as const;
const LABEL = { pending: 'En attente', validated: 'Validée', rejected: 'Rejetée', cancelled: 'Annulée' } as const;

/** Dépenses déclarées par les acheteurs : approuver ou rejeter (motif obligatoire pour un rejet). */
export default function BuyerExpensesScreen() {
  const { companyId, userId, can } = useActiveCompany();
  const { isOnline } = useSync();
  const refs = useRefs(companyId);
  const emps = useEmployees();
  const [status, setStatus] = useState<'pending' | 'validated' | 'rejected'>('pending');
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const load = useCallback(() => listBuyerExpenses(companyId, status), [companyId, status]);
  const rows = useRemote(load, [] as Row[]);

  async function decide(r: Row, approve: boolean) {
    setMsg(null);
    try {
      await rpc('validate_finance_entry', { p_entry: r.id, p_approve: approve, p_reason: reasons[r.id]?.trim() || null });
      setMsg({ kind: 'success', text: approve ? 'Dépense validée : elle justifie une partie des fonds de l’acheteur.' : 'Dépense rejetée.' });
      rows.reload();
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  return (
    <Screen>
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      {rows.error ? <Banner kind="error">{rows.error}</Banner> : null}
      <Card>
        <Title>Dépenses des acheteurs</Title>
        <Choice value={status} onChange={setStatus} options={[{ value: 'pending', label: 'À valider' }, { value: 'validated', label: 'Validées' }, { value: 'rejected', label: 'Rejetées' }]} />
        {!rows.data.length ? <Muted>{rows.loading ? 'Chargement…' : 'Aucune dépense.'}</Muted> : null}
      </Card>
      {rows.data.map((r) => (
        <Card key={r.id}>
          <Subtitle>{formatAmount(r.amount, r.currency)} · {r.category?.label ?? 'Dépense'}</Subtitle>
          <Tag label={LABEL[r.status]} tone={TONE[r.status]} />
          {r.over_budget ? <Tag label="Dépasse le budget" tone="danger" /> : null}
          <Muted>{r.number} · {formatDate(r.entry_date)} · {emps.name(r.buyer_id)}{r.zone_id ? ` · ${refs.zoneName(r.zone_id)}` : ''}</Muted>
          {r.notes ? <Muted>Motif : {r.notes}</Muted> : null}
          {r.attachment ? <Muted>Justificatif : {r.attachment}</Muted> : null}
          {r.cancel_reason ? <Muted>Motif du rejet : {r.cancel_reason}</Muted> : null}
          {r.status === 'pending' && r.buyer_id !== userId && (can('staff.expenses') || can('finance.validate')) ? (
            <>
              <Field label="Commentaire (obligatoire pour rejeter)" value={reasons[r.id] ?? ''} onChangeText={(v) => setReasons({ ...reasons, [r.id]: v })} />
              {r.over_budget && !can('budgets.override') ? <Muted>Dépassement de budget : seul un responsable avec le droit « Approuver un dépassement » peut valider.</Muted> : null}
              <Button label="Valider" onPress={() => void decide(r, true)} disabled={r.over_budget && !can('budgets.override')} />
              <Button label="Rejeter" variant="secondary" onPress={() => void decide(r, false)} />
            </>
          ) : null}
        </Card>
      ))}
    </Screen>
  );
}
