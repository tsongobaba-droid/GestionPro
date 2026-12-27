import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { ENTRY_STATUS, PayForm, PendingFinanceList, useFinanceActor, useFinanceData } from '../../../finance/components';
import { financeOp, type FinanceEntry } from '../../../finance/store';
import { errorText, rpc } from '../../../lib/api';
import { useRefs } from '../../../purchases/refs';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Subtitle, Tag, Title } from '../../../ui/components';
import { formatAmount, formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Recettes et dépenses : liste, paiement (même partiel), validation des grosses dépenses, annulation motivée (Prompt 8 §5–§6). */
export default function EntriesScreen() {
  const db = useSQLiteContext();
  const actor = useFinanceActor();
  const { companyId, can } = useActiveCompany();
  const { isOnline, notifyChange, sync } = useSync();
  const d = useFinanceData(companyId);
  const refs = useRefs(companyId);
  const [kind, setKind] = useState('expense');
  const [status, setStatus] = useState('all');
  const [open, setOpen] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const list = d.entries.filter((e) => (kind === 'all' || e.kind === kind) && (status === 'all'
    || (status === 'unpaid' && e.status === 'validated' && Number(e.balance) > 0) || (status === 'pending' && e.status === 'pending')
    || (status === 'paid' && e.status === 'validated' && Number(e.balance) === 0)));

  async function online(fn: string, params: Record<string, unknown>, ok: string) {
    setMsg(null);
    try {
      await rpc(fn, params);
      await sync('manual');
      setMsg({ kind: 'success', text: ok });
      setOpen(null); setReason('');
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  function detail(e: FinanceEntry) {
    return (
      <Card key={`open-${e.id}`}>
        <Subtitle>{e.number} · {d.categoryLabel(e.category_id)}</Subtitle>
        <Muted>{formatDate(e.entry_date)} · {formatAmount(e.amount, e.currency)} · payé {formatAmount(e.paid_amount, e.currency)} · reste {formatAmount(e.balance, e.currency)}</Muted>
        {e.counterparty ? <Muted>{e.kind === 'income' ? 'Payeur' : 'Bénéficiaire'} : {e.counterparty}</Muted> : null}
        {e.depot_id ? <Muted>Dépôt : {refs.depotName(e.depot_id)}</Muted> : null}
        {e.due_date ? <Muted>Échéance : {formatDate(e.due_date)}</Muted> : null}
        {e.notes ? <Muted>{e.notes}</Muted> : null}
        {e.cancel_reason ? <Muted>Motif : {e.cancel_reason}</Muted> : null}
        {e.status === 'validated' && Number(e.balance) > 0 && can('finance.payments') && actor ? (
          <PayForm accounts={d.accounts} currency={e.currency} remaining={e.balance} direction={e.kind === 'income' ? 'in' : 'out'}
                   label={e.kind === 'income' ? 'Encaisser' : 'Payer'}
                   onSubmit={async (p) => {
                     await financeOp(db, actor, 'finance.entry.pay', { entry_id: e.id, ...p, moved_at: new Date().toISOString() });
                     notifyChange();
                     setOpen(null);
                     setMsg({ kind: 'success', text: 'Paiement enregistré.' });
                   }} />
        ) : null}
        {e.status === 'pending' && can('finance.validate') && isOnline ? (
          <>
            <Button label="Valider la dépense" onPress={() => void online('validate_finance_entry', { p_entry: e.id, p_approve: true, p_reason: null }, 'Dépense validée : elle peut être payée.')} />
            <Field label="Motif du rejet" value={reason} onChangeText={setReason} />
            <Button label="Rejeter" variant="secondary" onPress={() => void online('validate_finance_entry', { p_entry: e.id, p_approve: false, p_reason: reason }, 'Dépense rejetée.')} />
          </>
        ) : null}
        {(e.status === 'validated' || e.status === 'pending') && can('finance.update') && isOnline ? (
          <>
            <Field label="Motif d’annulation" value={reason} onChangeText={setReason} />
            <Button label="Annuler l’opération" confirm="Annuler cette opération ? Le solde de la caisse sera corrigé. L’historique est conservé." variant="secondary" onPress={() => void online('cancel_finance_entry', { p_entry: e.id, p_reason: reason }, 'Opération annulée (tracée).')} />
            <Muted>Une opération payée doit d’abord voir ses paiements annulés (détail du compte). Rien n’est supprimé : tout reste dans l’historique.</Muted>
          </>
        ) : null}
        <Button label="Fermer" variant="link" onPress={() => setOpen(null)} />
      </Card>
    );
  }

  return (
    <Screen>
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      <Card>
        <Title>Recettes et dépenses</Title>
        <Choice value={kind} onChange={setKind} options={[{ value: 'expense', label: '⬆️ Dépenses' }, { value: 'income', label: '⬇️ Recettes' }, { value: 'all', label: 'Tout' }]} />
        <Choice value={status} onChange={setStatus} options={[{ value: 'all', label: 'Toutes' }, { value: 'unpaid', label: 'Non payées (dettes)' },
          { value: 'pending', label: 'À valider' }, { value: 'paid', label: 'Payées' }]} />
        {can('finance.expenses') ? <Button label="Nouvelle dépense" variant="secondary" onPress={() => router.push({ pathname: '/finance/operation', params: { kind: 'expense' } })} /> : null}
        {can('finance.receipts') ? <Button label="Nouvelle recette" variant="secondary" onPress={() => router.push({ pathname: '/finance/operation', params: { kind: 'income' } })} /> : null}
      </Card>
      {d.pending.length > 0 ? <Card><Subtitle>En attente d’envoi</Subtitle><PendingFinanceList ops={d.pending} /></Card> : null}
      {list.filter((e) => e.id === open).map(detail)}
      <Card>
        {list.slice(0, 150).map((e) => (
          <ListItem key={e.id} title={`${e.kind === 'income' ? '⬇️' : '⬆️'} ${e.number} · ${d.categoryLabel(e.category_id)}`}
                    subtitle={`${formatDate(e.entry_date)} · ${formatAmount(e.amount, e.currency)}${Number(e.balance) > 0 && e.status === 'validated' ? ` · reste ${formatAmount(e.balance, e.currency)}` : ''}${e.counterparty ? ` · ${e.counterparty}` : ''}`}
                    right={e.status === 'validated' ? <Tag label={Number(e.balance) === 0 ? 'Payée' : Number(e.paid_amount) > 0 ? 'Partielle' : 'Non payée'} tone={Number(e.balance) === 0 ? 'success' : 'warning'} />
                      : <Tag label={ENTRY_STATUS[e.status]?.label ?? e.status} tone={ENTRY_STATUS[e.status]?.tone ?? 'neutral'} />}
                    onPress={() => setOpen(e.id)} />
        ))}
        {list.length === 0 ? <Muted>Aucune opération.</Muted> : null}
      </Card>
    </Screen>
  );
}
