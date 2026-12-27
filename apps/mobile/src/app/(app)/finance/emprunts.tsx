import { checkLoanRepayment, dec, loanSchedule, type CurrencyCode } from '@cacao/core';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { AccountChoice, CURRENCIES, LOAN_SOURCES, useFinanceActor, useFinanceData } from '../../../finance/components';
import { financeOp, type Loan } from '../../../finance/store';
import { errorText, rpc } from '../../../lib/api';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Subtitle, Tag, Title } from '../../../ui/components';
import { formatAmount, formatDate, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/**
 * Emprunts et financements (Prompt 8 §10). Le capital reçu n'est pas un revenu ; un remboursement sépare
 * capital (diminue la dette) et intérêts/frais (charges financières). L'enregistrement d'un emprunt se fait en ligne.
 */
export default function LoansScreen() {
  const db = useSQLiteContext();
  const actor = useFinanceActor();
  const { companyId, can } = useActiveCompany();
  const { isOnline, notifyChange, sync } = useSync();
  const d = useFinanceData(companyId);
  const [showNew, setShowNew] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [f, setF] = useState({ source: 'bank', lender: '', principal: '', currency: 'USD' as CurrencyCode, account: '', rate: '', months: '', first: '', guarantees: '', documents: '' });
  const [r, setR] = useState({ account: '', principal: '', interest: '', fees: '', reference: '' });
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const principal = parseAmount(f.principal, 2);
  const months = Number(f.months);
  const schedule = principal && Number.isInteger(months) && months > 0 && /^\d{4}-\d{2}-\d{2}$/.test(f.first) && f.source !== 'equity'
    ? loanSchedule(principal, f.rate.trim() || '0', months, f.first) : [];

  async function create() {
    setMsg(null);
    if (f.lender.trim().length < 2) return setMsg({ kind: 'error', text: 'Nom du prêteur ou de l’apporteur obligatoire.' });
    if (!principal || dec(principal).lte(0)) return setMsg({ kind: 'error', text: 'Montant invalide.' });
    try {
      await rpc('create_loan', { p_company: companyId, p_data: {
        source_kind: f.source, lender: f.lender.trim(), principal, currency: f.currency, account_id: f.account || null, interest_rate: f.rate.trim() || null,
        duration_months: f.months.trim() || null, first_due: f.first.trim() || null, guarantees: f.guarantees.trim() || null, documents: f.documents.trim() || null,
        received_at: new Date().toISOString().slice(0, 10) } });
      await sync('manual');
      setShowNew(false);
      setMsg({ kind: 'success', text: f.source === 'equity' ? 'Apport enregistré.' : 'Emprunt enregistré avec son échéancier.' });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  async function repay(l: Loan) {
    setMsg(null);
    if (!actor) return;
    const p = parseAmount(r.principal || '0', 2);
    const i = parseAmount(r.interest || '0', 2);
    const fe = parseAmount(r.fees || '0', 2);
    if (p === null || i === null || fe === null) return setMsg({ kind: 'error', text: 'Montants invalides.' });
    if (!r.account) return setMsg({ kind: 'error', text: 'Choisissez le compte qui paie.' });
    let total: string;
    try {
      total = checkLoanRepayment(l.balance, p, i, fe).total;
    } catch (e) {
      return setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
    await financeOp(db, actor, 'finance.loan.repay', { loan_id: l.id, account_id: r.account, principal: p, interest: i, fees: fe, reference: r.reference.trim() || null,
      moved_at: new Date().toISOString(), local_effect: [{ account_id: r.account, delta: dec(total).neg().toFixed(2) }] });
    notifyChange();
    setR({ account: '', principal: '', interest: '', fees: '', reference: '' });
    setOpen(null);
    setMsg({ kind: 'success', text: `Remboursement de ${formatAmount(total, l.currency)} enregistré.` });
  }

  async function cancel(l: Loan) {
    setMsg(null);
    try {
      await rpc('cancel_loan', { p_loan: l.id, p_reason: reason });
      await sync('manual');
      setOpen(null);
      setMsg({ kind: 'success', text: 'Emprunt annulé.' });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  return (
    <Screen>
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      <Card>
        <Title>Emprunts et financements</Title>
        <Muted>Un emprunt reçu fait entrer de l’argent mais n’est pas un revenu. Seuls les intérêts et frais sont des charges.</Muted>
        {can('finance.debts') && isOnline ? <Button label={showNew ? 'Fermer' : 'Nouvel emprunt ou apport'} variant="secondary" onPress={() => setShowNew(!showNew)} /> : null}
        {can('finance.debts') && !isOnline ? <Muted>Connexion nécessaire pour enregistrer un nouvel emprunt (les remboursements fonctionnent hors connexion).</Muted> : null}
        {showNew ? (
          <>
            <Choice value={f.source} onChange={set('source')} options={LOAN_SOURCES} />
            <Field label="Prêteur / apporteur" value={f.lender} onChangeText={set('lender')} />
            <Field label="Montant reçu" value={f.principal} onChangeText={set('principal')} keyboardType="decimal-pad" />
            <Choice value={f.currency} onChange={(v) => setF({ ...f, currency: v, account: '' })} options={CURRENCIES} />
            <AccountChoice accounts={d.accounts} value={f.account} onChange={set('account')} currency={f.currency} label="Compte qui reçoit l’argent" />
            {f.source !== 'equity' ? (
              <>
                <Field label="Taux d’intérêt annuel %" value={f.rate} onChangeText={set('rate')} keyboardType="decimal-pad" />
                <Field label="Durée (mois)" value={f.months} onChangeText={set('months')} keyboardType="number-pad" />
                <Field label="Première échéance (AAAA-MM-JJ)" value={f.first} onChangeText={set('first')} />
                <Field label="Garanties" value={f.guarantees} onChangeText={set('guarantees')} />
                {schedule.length ? <Muted>Échéancier : {schedule.length} mensualités, la première de {formatAmount(dec(schedule[0]!.principal).plus(schedule[0]!.interest).toFixed(2), f.currency)} le {formatDate(schedule[0]!.dueDate)}.</Muted> : null}
              </>
            ) : <Muted>Des fonds propres ne se remboursent pas.</Muted>}
            <Field label="Documents (références)" value={f.documents} onChangeText={set('documents')} />
            <Button label="Enregistrer" onPress={() => void create()} />
          </>
        ) : null}
      </Card>
      {d.loans.filter((l) => l.id === open).map((l) => (
        <Card key={`open-${l.id}`}>
          <Subtitle>{l.number} · {l.lender}</Subtitle>
          <Muted>Capital {formatAmount(l.principal, l.currency)} · remboursé {formatAmount(l.principal_repaid, l.currency)} · reste {formatAmount(l.balance, l.currency)}</Muted>
          <Muted>Intérêts payés {formatAmount(l.interest_paid, l.currency)} · frais {formatAmount(l.fees_paid, l.currency)}{l.interest_rate ? ` · taux ${l.interest_rate} %` : ''}</Muted>
          {l.installments.slice().sort((a, b) => a.due_date.localeCompare(b.due_date)).map((i) => (
            <Muted key={i.id}>{formatDate(i.due_date)} : capital {formatAmount(i.principal, l.currency)} + intérêts {formatAmount(i.interest, l.currency)}</Muted>
          ))}
          {l.source_kind !== 'equity' && Number(l.balance) > 0 && can('finance.payments') && can('finance.debts') ? (
            <>
              <AccountChoice accounts={d.accounts} value={r.account} onChange={(v) => setR({ ...r, account: v })} currency={l.currency} label="Compte qui paie" />
              <Field label="Capital remboursé" value={r.principal} onChangeText={(v) => setR({ ...r, principal: v })} keyboardType="decimal-pad" />
              <Field label="Intérêts" value={r.interest} onChangeText={(v) => setR({ ...r, interest: v })} keyboardType="decimal-pad" />
              <Field label="Frais" value={r.fees} onChangeText={(v) => setR({ ...r, fees: v })} keyboardType="decimal-pad" />
              <Field label="Référence" value={r.reference} onChangeText={(v) => setR({ ...r, reference: v })} />
              <Button label="Enregistrer le remboursement" onPress={() => void repay(l)} />
            </>
          ) : null}
          {can('finance.debts') && isOnline ? (
            <>
              <Field label="Motif d’annulation" value={reason} onChangeText={setReason} />
              <Button label="Annuler l’emprunt" confirm="Annuler cet emprunt ? L’historique est conservé." variant="secondary" onPress={() => void cancel(l)} />
            </>
          ) : null}
          <Button label="Fermer" variant="link" onPress={() => setOpen(null)} />
        </Card>
      ))}
      <Card>
        {d.loans.map((l) => (
          <ListItem key={l.id} title={`${l.number} · ${l.lender}`}
                    subtitle={`${LOAN_SOURCES.find((s) => s.value === l.source_kind)?.label ?? l.source_kind} · ${formatAmount(l.principal, l.currency)} reçu le ${formatDate(l.received_at)}${l.source_kind !== 'equity' ? ` · reste ${formatAmount(l.balance, l.currency)}` : ''}`}
                    right={l.source_kind === 'equity' ? <Tag label="Fonds propres" tone="info" /> : <Tag label={Number(l.balance) > 0 ? 'En cours' : 'Remboursé'} tone={Number(l.balance) > 0 ? 'warning' : 'success'} />}
                    onPress={() => setOpen(l.id)} />
        ))}
        {d.loans.length === 0 ? <Muted>Aucun emprunt.</Muted> : null}
      </Card>
    </Screen>
  );
}
