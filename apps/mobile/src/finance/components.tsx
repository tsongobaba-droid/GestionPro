import { dec, SYSTEM_CATEGORIES, type CurrencyCode } from '@cacao/core';
import { useState } from 'react';
import { View } from 'react-native';
import { useActiveCompany } from '../auth/session-context';
import { cacheKey } from '../db/cache';
import { useCached } from '../db/use-cached';
import { useLocal } from '../purchases/refs';
import { Banner, Button, Choice, Field, ListItem, Muted, Tag } from '../ui/components';
import { formatAmount, formatDateTime, parseAmount } from '../ui/format';
import {
  countUnsentOps, FINANCE_CACHE, listPendingFinanceOps, type Closing, type FinanceAccount, type FinanceCategoryRow, type FinanceEntry,
  type FinanceSettings, type Loan, type Obligation, type PendingFinanceOp, type Transfer,
} from './store';

export const ACCOUNT_KIND_LABEL: Record<string, string> = { caisse: 'Caisse', banque: 'Banque', mobile_money: 'Mobile Money' };
export const ACCOUNT_KIND_ICON: Record<string, string> = { caisse: '💵', banque: '🏦', mobile_money: '📱' };
export const ACCOUNT_KIND_PERMISSION: Record<string, string> = { caisse: 'finance.cash', banque: 'finance.banks', mobile_money: 'finance.mobile_money' };
export const CURRENCIES = [{ value: 'USD' as CurrencyCode, label: 'Dollar (USD)' }, { value: 'CDF' as CurrencyCode, label: 'Franc congolais (FC)' }];
export const ENTRY_STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'info' }> = {
  pending: { label: 'À valider', tone: 'warning' }, validated: { label: 'Validée', tone: 'success' },
  rejected: { label: 'Rejetée', tone: 'danger' }, cancelled: { label: 'Annulée', tone: 'neutral' },
};
export const OBLIGATION_KINDS = {
  payable: [{ value: 'supplier', label: 'Fournisseur' }, { value: 'transport', label: 'Transporteur' }, { value: 'operating', label: 'Charge de fonctionnement' },
    { value: 'other_payable', label: 'Autre dette' }],
  receivable: [{ value: 'loan_granted', label: 'Prêt accordé' }, { value: 'other_receivable', label: 'Autre créance' }],
} as const;
export const LOAN_SOURCES = [{ value: 'equity', label: 'Fonds propres (apport)' }, { value: 'bank', label: 'Emprunt bancaire' },
  { value: 'individual', label: 'Prêt d’un particulier' }, { value: 'partner', label: 'Financement d’un partenaire' }, { value: 'other', label: 'Autre source' }];

export const FINANCE_OP_LABELS: Record<string, string> = {
  'finance.entry.create': 'Recette ou dépense', 'finance.entry.pay': 'Paiement', 'finance.transfer.create': 'Transfert interne',
  'finance.obligation.create': 'Dette ou créance', 'finance.obligation.pay': 'Remboursement / encaissement', 'finance.loan.repay': 'Remboursement d’emprunt',
  'finance.closing.submit': 'Clôture de caisse',
};

/** Effet attendu d'une saisie sur les soldes (calculé sur le téléphone, ignoré par le serveur). */
export type LocalEffect = { account_id: string; delta: string }[];

/** Toutes les données financières en cache + saisies en attente, avec soldes provisoires. */
export function useFinanceData(companyId: string) {
  const accountsCached = useCached<FinanceAccount[]>(cacheKey(companyId, FINANCE_CACHE.accounts));
  const entries = useCached<FinanceEntry[]>(cacheKey(companyId, FINANCE_CACHE.entries))?.value ?? [];
  const cats = useCached<FinanceCategoryRow[]>(cacheKey(companyId, FINANCE_CACHE.categories))?.value ?? [];
  const obligations = useCached<Obligation[]>(cacheKey(companyId, FINANCE_CACHE.obligations))?.value ?? [];
  const loans = useCached<Loan[]>(cacheKey(companyId, FINANCE_CACHE.loans))?.value ?? [];
  const transfers = useCached<Transfer[]>(cacheKey(companyId, FINANCE_CACHE.transfers))?.value ?? [];
  const closings = useCached<Closing[]>(cacheKey(companyId, FINANCE_CACHE.closings))?.value ?? [];
  const settings = useCached<FinanceSettings | null>(cacheKey(companyId, FINANCE_CACHE.settings))?.value ?? null;
  const pending = useLocal((db) => listPendingFinanceOps(db, companyId), [] as PendingFinanceOp[], [companyId]);
  const unsent = useLocal((db) => countUnsentOps(db, companyId), 0, [companyId]);
  const accounts = accountsCached?.value ?? [];
  const deltas = new Map<string, ReturnType<typeof dec>>();
  for (const op of pending) {
    if (op.status !== 'pending' && op.status !== 'sending') continue;
    for (const e of (op.payload.local_effect as LocalEffect | undefined) ?? []) deltas.set(e.account_id, (deltas.get(e.account_id) ?? dec(0)).plus(e.delta));
  }
  // Catégories : celles du serveur, sinon la liste système embarquée (premier lancement hors connexion).
  const categories: FinanceCategoryRow[] = cats.length ? cats : SYSTEM_CATEGORIES.map((c) => ({
    id: c.code, company_id: null, kind: c.kind, code: c.code, label: c.label, grp: c.group, pl_line: c.line, managed_by: c.managedBy ?? null, status: 'active',
  }));
  return {
    at: accountsCached?.at ?? null, accounts, entries, categories, obligations, loans, transfers, closings, settings, pending, unsent,
    provisional: unsent > 0,
    /** Solde affiché : celui du serveur + effet des saisies non envoyées. Jamais présenté comme définitif tant qu'il reste des saisies. */
    balanceOf: (a: FinanceAccount) => (a.balance === null ? null : dec(a.balance).plus(deltas.get(a.id) ?? 0).toFixed(2)),
    account: (id: string | null | undefined) => accounts.find((a) => a.id === id),
    accountName: (id: string | null | undefined) => accounts.find((a) => a.id === id)?.name ?? '—',
    category: (id: string | null | undefined) => categories.find((c) => c.id === id),
    categoryLabel: (id: string | null | undefined) => categories.find((c) => c.id === id)?.label ?? '—',
  };
}

export function useFinanceActor() {
  const { companyId, userId, deviceId } = useActiveCompany();
  return deviceId ? { companyId, userId, deviceId } : null;
}

export function BalanceTag({ provisional }: { provisional: boolean }) {
  return provisional ? <Tag label="Provisoire" tone="warning" /> : <Tag label="Serveur" tone="success" />;
}

export function ProvisionalNote({ show }: { show: boolean }) {
  return show ? <Muted>Solde provisoire : des saisies attendent l’envoi. Le solde définitif est celui du serveur après synchronisation.</Muted> : null;
}

/** Choix d'un compte actif (filtré par devise si besoin). */
export function AccountChoice({ accounts, value, onChange, currency, label = 'Caisse ou compte' }: {
  accounts: FinanceAccount[]; value: string; onChange: (v: string) => void; currency?: CurrencyCode | null; label?: string;
}) {
  const list = accounts.filter((a) => a.status === 'active' && (!currency || a.currency === currency));
  return (
    <View>
      <Muted>{label}</Muted>
      {list.length ? (
        <Choice value={value} onChange={onChange} options={list.map((a) => ({ value: a.id, label: `${ACCOUNT_KIND_ICON[a.kind]} ${a.name} (${a.currency})` }))} />
      ) : <Muted>Aucun compte actif{currency ? ` en ${currency}` : ''}. Créez-le dans « Caisses et comptes ».</Muted>}
    </View>
  );
}

/**
 * Petit formulaire de paiement réutilisé (dépense, recette, dette, créance). Si le compte est dans une autre devise,
 * le taux de change est demandé et conservé avec l'opération (jamais recalculé).
 */
export function PayForm(props: {
  accounts: FinanceAccount[]; currency: CurrencyCode; remaining: string; direction: 'in' | 'out'; label: string;
  onSubmit: (p: { account_id: string; amount: string; exchange_rate: string | null; reference: string | null; local_effect: LocalEffect }) => Promise<void>;
}) {
  const [account, setAccount] = useState('');
  const [amount, setAmount] = useState(props.remaining);
  const [rate, setRate] = useState('');
  const [ref, setRef] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const acc = props.accounts.find((a) => a.id === account);
  const other = acc && acc.currency !== props.currency;
  async function go() {
    setError(null);
    if (!acc) return setError('Choisissez la caisse ou le compte.');
    const a = parseAmount(amount, 2);
    if (!a || dec(a).lte(0)) return setError('Montant invalide.');
    const r = rate.trim() ? parseAmount(rate, 4) : null;
    if (rate.trim() && !r) return setError('Taux invalide.');
    if (!other && dec(a).gt(props.remaining)) return setError(`Le montant dépasse le reste (${formatAmount(props.remaining, props.currency)}).`);
    setBusy(true);
    try {
      await props.onSubmit({ account_id: acc.id, amount: a, exchange_rate: other ? r : null, reference: ref.trim() || null,
        local_effect: [{ account_id: acc.id, delta: props.direction === 'in' ? a : dec(a).neg().toFixed(2) }] });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <AccountChoice accounts={props.accounts} value={account} onChange={setAccount} />
      <Field label={`Montant${acc ? ` (${acc.currency})` : ''}`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
      {other ? <Field label="Taux USD → FC (vide = taux du jour enregistré)" value={rate} onChangeText={setRate} keyboardType="decimal-pad" /> : null}
      {other ? <Muted>Le montant sera converti en {props.currency} au taux du jour et ce taux restera attaché au paiement.</Muted> : null}
      <Field label="Référence (n° de transaction, reçu…)" value={ref} onChangeText={setRef} />
      <Button label={props.label} onPress={() => void go()} loading={busy} />
    </View>
  );
}

export function PendingFinanceList({ ops }: { ops: PendingFinanceOp[] }) {
  if (!ops.length) return null;
  return (
    <View>
      {ops.map((op) => (
        <ListItem key={op.id} title={FINANCE_OP_LABELS[op.type] ?? op.type}
                  subtitle={`${formatDateTime(op.created_at)}${op.payload.amount ? ` · ${String(op.payload.amount)}${op.payload.currency ? ` ${String(op.payload.currency)}` : ''}` : ''}${op.server_message ? ` · ${op.server_message}` : ''}`}
                  right={<Tag label={op.status === 'rejected' ? 'Refusée' : op.status === 'conflict' ? 'Conflit' : 'À envoyer'}
                              tone={op.status === 'rejected' || op.status === 'conflict' ? 'danger' : 'warning'} />} />
      ))}
    </View>
  );
}

/** Totaux par devise (jamais d'addition FC + USD). */
export function sumByCurrency<T>(rows: T[], cur: (r: T) => string, amount: (r: T) => string): [string, string][] {
  const m = new Map<string, ReturnType<typeof dec>>();
  for (const r of rows) m.set(cur(r), (m.get(cur(r)) ?? dec(0)).plus(amount(r)));
  return [...m.entries()].map(([c, v]) => [c, v.toFixed(2)]);
}
