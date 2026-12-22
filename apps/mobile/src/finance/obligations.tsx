import { dec, newId, obligationStatus, type CurrencyCode } from '@cacao/core';
import { useSQLiteContext } from 'expo-sqlite';
import { useState, type ReactNode } from 'react';
import { useActiveCompany } from '../auth/session-context';
import { errorText, rpc } from '../lib/api';
import { useSync } from '../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Subtitle, Tag, Title, Toggle } from '../ui/components';
import { formatAmount, formatDate, parseAmount } from '../ui/format';
import { AccountChoice, CURRENCIES, OBLIGATION_KINDS, PayForm, sumByCurrency, useFinanceActor, useFinanceData } from './components';
import { financeOp, type Obligation } from './store';

const STATUS_TAG: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral' }> = {
  settled: { label: 'Soldée', tone: 'success' }, overdue: { label: 'En retard', tone: 'danger' }, partial: { label: 'Partielle', tone: 'info' },
  open: { label: 'Ouverte', tone: 'warning' }, cancelled: { label: 'Annulée', tone: 'neutral' },
};

/** Écran commun dettes / autres créances (Prompt 8 §8–§9) : création, remboursement partiel, échéances, annulation motivée. */
export function ObligationsScreen({ direction, header }: { direction: 'payable' | 'receivable'; header: ReactNode }) {
  const db = useSQLiteContext();
  const actor = useFinanceActor();
  const { companyId, can } = useActiveCompany();
  const { isOnline, notifyChange, sync } = useSync();
  const d = useFinanceData(companyId);
  const perm = direction === 'payable' ? 'finance.debts' : 'finance.receivables';
  const kinds = OBLIGATION_KINDS[direction];
  const today = new Date().toISOString().slice(0, 10);
  const list = d.obligations.filter((o) => o.direction === direction);
  const [open, setOpen] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [reason, setReason] = useState('');
  const [f, setF] = useState({ kind: kinds[0].value as string, counterparty: '', amount: '', currency: 'USD' as CurrencyCode, due: '', origin: '', terms: '', rate: '', fromCash: false, account: '' });
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const st = (o: Obligation) => obligationStatus({ initial: o.initial_amount, settled: o.settled_amount, dueDate: o.due_date, cancelled: o.status === 'cancelled' }, today);

  async function create() {
    setMsg(null);
    if (!actor) return;
    const amount = parseAmount(f.amount, 2);
    if (f.counterparty.trim().length < 2) return setMsg({ kind: 'error', text: direction === 'payable' ? 'Nom du créancier obligatoire.' : 'Nom du débiteur obligatoire.' });
    if (!amount || dec(amount).lte(0)) return setMsg({ kind: 'error', text: 'Montant invalide.' });
    const withCash = direction === 'receivable' && f.fromCash;
    if (withCash && !f.account) return setMsg({ kind: 'error', text: 'Choisissez la caisse qui verse le prêt.' });
    await financeOp(db, actor, 'finance.obligation.create', {
      id: newId(), direction, kind: f.kind, counterparty: f.counterparty.trim(), amount, currency: f.currency, due_date: f.due.trim() || null,
      origin: f.origin.trim() || null, terms: f.terms.trim() || null, interest_rate: f.rate.trim() || null, opened_at: today,
      account_id: withCash ? f.account : null, local_effect: withCash ? [{ account_id: f.account, delta: dec(amount).neg().toFixed(2) }] : [],
    });
    notifyChange();
    setShowNew(false);
    setF({ ...f, counterparty: '', amount: '', due: '', origin: '', terms: '', rate: '' });
    setMsg({ kind: 'success', text: direction === 'payable' ? 'Dette enregistrée.' : 'Créance enregistrée.' });
  }

  async function cancel(o: Obligation) {
    setMsg(null);
    try {
      await rpc('cancel_finance_obligation', { p_obligation: o.id, p_reason: reason });
      await sync('manual');
      setReason(''); setOpen(null);
      setMsg({ kind: 'success', text: 'Annulée (tracée dans l’historique).' });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  const totals = sumByCurrency(list.filter((o) => o.status === 'active'), (o) => o.currency, (o) => o.balance);
  return (
    <Screen>
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      {header}
      <Card>
        <Title>{direction === 'payable' ? 'Autres dettes' : 'Autres créances'}</Title>
        {totals.map(([c, v]) => <Muted key={c}>Reste {direction === 'payable' ? 'à payer' : 'à recevoir'} : {formatAmount(v, c)}</Muted>)}
        {can(perm) ? <Button label={showNew ? 'Fermer' : direction === 'payable' ? 'Nouvelle dette' : 'Nouvelle créance / prêt accordé'} variant="secondary" onPress={() => setShowNew(!showNew)} /> : null}
        {showNew ? (
          <>
            <Choice value={f.kind} onChange={set('kind')} options={kinds.map((k) => ({ value: k.value, label: k.label }))} />
            <Field label={direction === 'payable' ? 'Créancier (à qui vous devez)' : 'Débiteur (qui vous doit)'} value={f.counterparty} onChangeText={set('counterparty')} />
            <Field label="Montant" value={f.amount} onChangeText={set('amount')} keyboardType="decimal-pad" />
            <Choice value={f.currency} onChange={(v) => setF({ ...f, currency: v, account: '' })} options={CURRENCIES} />
            <Field label="Échéance (AAAA-MM-JJ)" value={f.due} onChangeText={set('due')} />
            <Field label="Origine (facture, contrat…)" value={f.origin} onChangeText={set('origin')} />
            <Field label="Conditions" value={f.terms} onChangeText={set('terms')} />
            <Field label="Taux d’intérêt annuel % (optionnel)" value={f.rate} onChangeText={set('rate')} keyboardType="decimal-pad" />
            {direction === 'receivable' ? (
              <>
                <Toggle label="L’argent sort maintenant d’une caisse (prêt versé)" value={f.fromCash} onChange={(v) => setF({ ...f, fromCash: v })} />
                {f.fromCash ? <AccountChoice accounts={d.accounts} value={f.account} onChange={set('account')} currency={f.currency} /> : null}
                <Muted>Un prêt accordé ou une avance n’est pas une dépense : c’est de l’argent à récupérer.</Muted>
              </>
            ) : null}
            <Button label="Enregistrer" onPress={() => void create()} />
          </>
        ) : null}
      </Card>
      {list.filter((o) => o.id === open).map((o) => (
        <Card key={`open-${o.id}`}>
          <Subtitle>{o.number} · {o.counterparty}</Subtitle>
          <Muted>Initial {formatAmount(o.initial_amount, o.currency)} · réglé {formatAmount(o.settled_amount, o.currency)} · reste {formatAmount(o.balance, o.currency)}</Muted>
          {o.due_date ? <Muted>Échéance : {formatDate(o.due_date)}</Muted> : null}
          {o.origin ? <Muted>Origine : {o.origin}</Muted> : null}
          {o.terms ? <Muted>Conditions : {o.terms}</Muted> : null}
          {o.status === 'active' && Number(o.balance) > 0 && can('finance.payments') && actor ? (
            <PayForm accounts={d.accounts} currency={o.currency} remaining={o.balance} direction={direction === 'payable' ? 'out' : 'in'}
                     label={direction === 'payable' ? 'Rembourser' : 'Encaisser'}
                     onSubmit={async (p) => {
                       await financeOp(db, actor, 'finance.obligation.pay', { obligation_id: o.id, ...p, moved_at: new Date().toISOString() });
                       notifyChange(); setOpen(null);
                       setMsg({ kind: 'success', text: 'Enregistré.' });
                     }} />
          ) : null}
          {o.status === 'active' && can(perm) && isOnline ? (
            <>
              <Field label="Motif d’annulation" value={reason} onChangeText={setReason} />
              <Button label="Annuler" variant="secondary" onPress={() => void cancel(o)} />
            </>
          ) : null}
          <Button label="Fermer" variant="link" onPress={() => setOpen(null)} />
        </Card>
      ))}
      <Card>
        {list.map((o) => {
          const s = STATUS_TAG[st(o)] ?? STATUS_TAG.open!;
          return (
            <ListItem key={o.id} title={`${o.number} · ${o.counterparty}`}
                      subtitle={`${kinds.find((k) => k.value === o.kind)?.label ?? o.kind} · reste ${formatAmount(o.balance, o.currency)} sur ${formatAmount(o.initial_amount, o.currency)}${o.due_date ? ` · échéance ${formatDate(o.due_date)}` : ''}`}
                      right={<Tag label={s.label} tone={s.tone} />} onPress={() => setOpen(o.id)} />
          );
        })}
        {list.length === 0 ? <Muted>Aucune.</Muted> : null}
      </Card>
    </Screen>
  );
}
