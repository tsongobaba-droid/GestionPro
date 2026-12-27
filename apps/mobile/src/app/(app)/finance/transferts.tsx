import { dec, newId, transferPlan } from '@cacao/core';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { AccountChoice, useFinanceActor, useFinanceData } from '../../../finance/components';
import { financeOp } from '../../../finance/store';
import { errorText, rpc } from '../../../lib/api';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Field, ListItem, Muted, Screen, Subtitle, Tag, Title } from '../../../ui/components';
import { formatAmount, formatDate, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/**
 * Transferts internes (Prompt 8 §11) : caisse → banque, banque → caisse, Mobile Money → caisse, entre deux Mobile Money…
 * Un transfert n'est ni une recette ni une dépense ; les frais sont enregistrés à part comme dépense financière.
 */
export default function TransfersScreen() {
  const db = useSQLiteContext();
  const actor = useFinanceActor();
  const { companyId, can } = useActiveCompany();
  const { isOnline, notifyChange, sync } = useSync();
  const d = useFinanceData(companyId);
  const [f, setF] = useState({ from: '', to: '', amount: '', fee: '', rate: '', reference: '', notes: '' });
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const from = d.account(f.from);
  const to = d.account(f.to);
  const amount = parseAmount(f.amount, 2);
  const fee = f.fee.trim() ? parseAmount(f.fee, 2) : '0';
  const rate = f.rate.trim() ? parseAmount(f.rate, 4) : null;
  let plan: ReturnType<typeof transferPlan> | null = null;
  let planError: string | null = null;
  if (from && to && amount && (from.currency === to.currency || rate)) {
    try {
      plan = transferPlan({ fromAccount: from.id, toAccount: to.id, fromCurrency: from.currency, toCurrency: to.currency, amount, fee: fee ?? '0', usdToCdf: rate });
    } catch (e) {
      planError = e instanceof Error ? e.message : String(e);
    }
  }

  async function save() {
    setMsg(null);
    if (!actor || !from || !to) return setMsg({ kind: 'error', text: 'Choisissez le compte qui envoie et celui qui reçoit.' });
    if (!amount || dec(amount).lte(0)) return setMsg({ kind: 'error', text: 'Montant invalide.' });
    if (fee === null) return setMsg({ kind: 'error', text: 'Frais invalides.' });
    if (planError) return setMsg({ kind: 'error', text: planError });
    const effect = [{ account_id: from.id, delta: dec(amount).plus(fee).neg().toFixed(2) }];
    if (plan?.inAmount) effect.push({ account_id: to.id, delta: plan.inAmount });
    await financeOp(db, actor, 'finance.transfer.create', { id: newId(), from_account_id: from.id, to_account_id: to.id, amount, fee, exchange_rate: rate,
      reference: f.reference.trim() || null, notes: f.notes.trim() || null, transferred_at: new Date().toISOString(), local_effect: effect });
    notifyChange();
    setF({ from: '', to: '', amount: '', fee: '', rate: '', reference: '', notes: '' });
    setMsg({ kind: 'success', text: 'Transfert enregistré.' });
  }

  async function cancel(id: string) {
    setMsg(null);
    try {
      await rpc('cancel_finance_transfer', { p_transfer: id, p_reason: reason });
      await sync('manual');
      setReason('');
      setMsg({ kind: 'success', text: 'Transfert annulé (les deux mouvements et les frais sont annulés).' });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  return (
    <Screen>
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      {can('finance.payments') ? (
        <Card>
          <Title>Nouveau transfert</Title>
          <AccountChoice accounts={d.accounts} value={f.from} onChange={set('from')} label="Depuis" />
          <AccountChoice accounts={d.accounts.filter((a) => a.id !== f.from)} value={f.to} onChange={set('to')} label="Vers" />
          <Field label={`Montant envoyé${from ? ` (${from.currency})` : ''}`} value={f.amount} onChangeText={set('amount')} keyboardType="decimal-pad" />
          <Field label="Frais (payés par le compte qui envoie)" value={f.fee} onChangeText={set('fee')} keyboardType="decimal-pad" />
          {from && to && from.currency !== to.currency ? <Field label="Taux USD → FC (vide = taux enregistré du jour)" value={f.rate} onChangeText={set('rate')} keyboardType="decimal-pad" /> : null}
          {plan ? <Muted>{from?.name} : −{formatAmount(plan.totalOut, from?.currency)} · {to?.name} : +{plan.inAmount ? formatAmount(plan.inAmount, to?.currency) : 'au taux du jour'}{Number(fee) > 0 ? ` · frais ${formatAmount(fee, from?.currency)} en dépense` : ''}</Muted> : null}
          <Field label="Référence (bordereau, n° de transaction)" value={f.reference} onChangeText={set('reference')} />
          <Field label="Notes" value={f.notes} onChangeText={set('notes')} />
          <Button label="Enregistrer le transfert" onPress={() => void save()} />
          <Muted>Un transfert ne change pas le total de votre trésorerie (sauf les frais) : ce n’est ni une recette ni une dépense.</Muted>
        </Card>
      ) : null}
      <Card>
        <Subtitle>Transferts récents</Subtitle>
        {d.transfers.map((t) => (
          <ListItem key={t.id} title={`${t.number} · ${d.accountName(t.from_account_id)} → ${d.accountName(t.to_account_id)}`}
                    subtitle={`${formatDate(t.transferred_at)} · ${formatAmount(t.amount, t.currency)}${t.to_currency !== t.currency ? ` → ${formatAmount(t.to_amount, t.to_currency)} (taux ${t.exchange_rate})` : ''}${Number(t.fee) > 0 ? ` · frais ${formatAmount(t.fee, t.currency)}` : ''}${t.reference ? ` · ${t.reference}` : ''}`}
                    right={<Tag label={t.status === 'cancelled' ? 'Annulé' : 'Effectué'} tone={t.status === 'cancelled' ? 'neutral' : 'success'} />} />
        ))}
        {d.transfers.length === 0 ? <Muted>Aucun transfert.</Muted> : null}
        {can('finance.update') && isOnline && d.transfers.some((t) => t.status === 'validated') ? (
          <>
            <Subtitle>Annuler un transfert</Subtitle>
            <Field label="Motif" value={reason} onChangeText={setReason} />
            {d.transfers.filter((t) => t.status === 'validated').slice(0, 5).map((t) => (
              <Button key={t.id} label={`Annuler ${t.number}`} variant="secondary" onPress={() => void cancel(t.id)} />
            ))}
          </>
        ) : null}
      </Card>
    </Screen>
  );
}
