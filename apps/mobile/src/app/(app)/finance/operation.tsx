import { dec, EXPENSE_GROUPS, INCOME_GROUPS, needsApproval, newId, type CurrencyCode } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { AccountChoice, CURRENCIES, useFinanceActor, useFinanceData } from '../../../finance/components';
import { financeOp } from '../../../finance/store';
import { useRefs } from '../../../purchases/refs';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, Screen, Title, Toggle } from '../../../ui/components';
import { parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/**
 * Nouvelle recette ou dépense (Prompt 8 §5–§6), même hors connexion. Les catégories gérées par un autre écran
 * (achats de cacao, paiements de ventes, emprunts) ne sont pas proposées : elles seraient comptées deux fois.
 * Une dépense non payée devient une dette et ne touche pas la trésorerie.
 */
export default function NewEntryScreen() {
  const params = useLocalSearchParams<{ kind?: string; origin_type?: string; origin_id?: string; category?: string; amount?: string; currency?: string; counterparty?: string }>();
  const kind = params.kind === 'income' ? 'income' : 'expense';
  const db = useSQLiteContext();
  const actor = useFinanceActor();
  const { companyId, can } = useActiveCompany();
  const { notifyChange, isOnline } = useSync();
  const d = useFinanceData(companyId);
  const refs = useRefs(companyId);
  const groups = kind === 'income' ? INCOME_GROUPS : EXPENSE_GROUPS;
  const cats = d.categories.filter((c) => c.kind === kind && !c.managed_by);
  const [group, setGroup] = useState(params.category ? d.categories.find((c) => c.code === params.category)?.grp ?? groups[0].value : groups[0].value);
  const [f, setF] = useState({
    category: params.category ?? '', amount: params.amount ?? '', currency: (params.currency as CurrencyCode) ?? 'USD', date: new Date().toISOString().slice(0, 10),
    due: '', depot: '', counterparty: params.counterparty ?? '', notes: '', attachment: '', paid: true, account: '', paidAmount: '', rate: '', reference: '',
  });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const threshold = kind === 'expense' ? (f.currency === 'USD' ? d.settings?.approval_usd : d.settings?.approval_cdf) ?? null : null;
  const amount = parseAmount(f.amount, 2);
  const willWait = kind === 'expense' && !!amount && needsApproval(amount, threshold) && !can('finance.validate');
  const acc = d.account(f.account);

  async function save() {
    setError(null);
    if (!actor) return;
    if (!f.category) return setError('Choisissez une catégorie.');
    if (!amount || dec(amount).lte(0)) return setError('Montant invalide.');
    let payment: Record<string, unknown> | null = null;
    let effect: { account_id: string; delta: string }[] = [];
    if (f.paid && !willWait) {
      if (!acc) return setError(kind === 'income' ? 'Choisissez la caisse qui reçoit l’argent.' : 'Choisissez la caisse qui paie.');
      const paidAmount = acc.currency === f.currency ? (f.paidAmount.trim() ? parseAmount(f.paidAmount, 2) : amount) : parseAmount(f.paidAmount, 2);
      if (!paidAmount) return setError(acc.currency === f.currency ? 'Montant payé invalide.' : `Montant payé en ${acc.currency} obligatoire.`);
      const rate = f.rate.trim() ? parseAmount(f.rate, 4) : null;
      payment = { id: newId(), account_id: acc.id, amount: paidAmount, exchange_rate: rate, reference: f.reference.trim() || null, moved_at: new Date(`${f.date}T12:00:00`).toISOString() };
      effect = [{ account_id: acc.id, delta: kind === 'income' ? paidAmount : dec(paidAmount).neg().toFixed(2) }];
    }
    await financeOp(db, actor, 'finance.entry.create', {
      id: newId(), kind, category: f.category, amount, currency: f.currency, entry_date: f.date, due_date: f.due.trim() || null,
      depot_id: f.depot || null, counterparty: f.counterparty.trim() || null, notes: f.notes.trim() || null, attachment: f.attachment.trim() || null,
      origin_type: params.origin_type ?? null, origin_id: params.origin_id ?? null, payment, local_effect: effect,
    });
    notifyChange();
    router.replace('/finance/operations');
  }

  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>{kind === 'income' ? 'Nouvelle recette' : 'Nouvelle dépense'}</Title>
        {kind === 'income' ? <Muted>Une entrée d’argent n’est pas toujours un chiffre d’affaires : un apport ou un remboursement n’est pas une vente. Les paiements de clients s’enregistrent sur la vente.</Muted>
          : <Muted>Les achats de cacao et paiements fournisseurs s’enregistrent dans « Achats » ; les emprunts dans « Emprunts ».</Muted>}
        <Muted>Famille</Muted>
        <Choice value={group} onChange={(v) => { setGroup(v); setF({ ...f, category: '' }); }} options={groups.map((g) => ({ value: g.value, label: g.label }))} />
        <Muted>Catégorie</Muted>
        <Choice value={f.category} onChange={set('category')} options={cats.filter((c) => c.grp === group).map((c) => ({ value: c.code, label: c.label }))} />
        {f.category === 'remboursement_avance' && !params.origin_id ? <Muted>Pour un remboursement d’avance, ouvrez l’avance concernée et utilisez « Remboursement en argent ».</Muted> : null}
        <Field label="Montant" value={f.amount} onChangeText={set('amount')} keyboardType="decimal-pad" />
        <Choice value={f.currency} onChange={(v) => setF({ ...f, currency: v, account: '' })} options={CURRENCIES} />
        <Field label="Date (AAAA-MM-JJ)" value={f.date} onChangeText={set('date')} />
        <Field label={kind === 'income' ? 'Payeur' : 'Bénéficiaire'} value={f.counterparty} onChangeText={set('counterparty')} />
        {kind === 'expense' ? (
          <>
            <Muted>Dépôt concerné (optionnel)</Muted>
            <Choice value={f.depot} onChange={set('depot')} options={[{ value: '', label: 'Aucun' }, ...refs.activeDepots.map((x) => ({ value: x.id, label: x.name }))]} />
          </>
        ) : null}
        <Field label="Pièce justificative (n° de facture, reçu…)" value={f.attachment} onChangeText={set('attachment')} />
        <Field label="Notes" value={f.notes} onChangeText={set('notes')} />
      </Card>
      <Card>
        <Toggle label={kind === 'income' ? 'Argent déjà reçu' : 'Dépense payée maintenant'} value={f.paid} onChange={(v) => setF({ ...f, paid: v })} />
        {willWait ? <Banner kind="warning">Montant au-dessus du seuil d’approbation : la dépense attendra la validation d’un responsable avant d’être payée.</Banner> : null}
        {f.paid && !willWait ? (
          <>
            <AccountChoice accounts={d.accounts} value={f.account} onChange={set('account')} />
            {acc && acc.currency !== f.currency ? (
              <>
                <Field label={`Montant payé en ${acc.currency}`} value={f.paidAmount} onChangeText={set('paidAmount')} keyboardType="decimal-pad" />
                <Field label="Taux USD → FC (vide = taux enregistré du jour)" value={f.rate} onChangeText={set('rate')} keyboardType="decimal-pad" />
              </>
            ) : <Field label="Montant payé (vide = tout)" value={f.paidAmount} onChangeText={set('paidAmount')} keyboardType="decimal-pad" />}
            <Field label="Référence de paiement" value={f.reference} onChangeText={set('reference')} />
          </>
        ) : (
          <>
            {kind === 'expense' ? <Muted>Non payée : elle devient une dette à payer, la trésorerie ne change pas.</Muted> : <Muted>Non reçue : la recette reste à encaisser.</Muted>}
            <Field label="Échéance (AAAA-MM-JJ, optionnel)" value={f.due} onChangeText={set('due')} />
          </>
        )}
        <Button label="Enregistrer" onPress={() => void save()} />
        {!isOnline ? <Muted>Hors connexion : enregistré sur le téléphone, envoyé au retour d’Internet.</Muted> : null}
      </Card>
    </Screen>
  );
}
