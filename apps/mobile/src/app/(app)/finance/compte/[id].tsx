import { closingSummary, dec, newId } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../../auth/session-context';
import { ACCOUNT_KIND_LABEL, ACCOUNT_KIND_PERMISSION, BalanceTag, ProvisionalNote, useFinanceActor, useFinanceData } from '../../../../finance/components';
import { financeOp } from '../../../../finance/store';
import { errorText, rpc } from '../../../../lib/api';
import { useRemote } from '../../../../lib/use-remote';
import { shareCsv, sharePdf, tableHtml } from '../../../../sales/documents';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Field, ListItem, Muted, Screen, Stat, StatRow, Subtitle, Tag, Title } from '../../../../ui/components';
import { formatAmount, formatDate, formatDateTime, parseAmount } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

interface Journal {
  account: string; currency: string; from: string; to: string; opening: string; closing: string;
  rows: { id: string; moved_at: string; direction: 'in' | 'out'; amount: string; nature: string; number: string | null; label: string | null; conflict: boolean; balance: string }[];
}
const NATURE: Record<string, string> = {
  sale_payment: 'Encaissement vente', supplier_payment: 'Paiement fournisseur', advance: 'Avance fournisseur', income: 'Recette', expense: 'Dépense',
  obligation_in: 'Créance encaissée', obligation_out: 'Dette payée / prêt versé', loan_in: 'Emprunt reçu', loan_out: 'Remboursement emprunt',
  transfer_in: 'Transfert reçu', transfer_out: 'Transfert envoyé', closing_in: 'Écart de clôture (+)', closing_out: 'Écart de clôture (−)',
  buyer_funds_out: 'Fonds remis à un acheteur', buyer_funds_in: 'Fonds rendus par un acheteur',
};

/** Détail d'un compte : solde, journal, clôture de caisse, rapprochement bancaire (Prompt 8 §2–§4, §13). */
export default function AccountDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const actor = useFinanceActor();
  const { companyId, can, active } = useActiveCompany();
  const { isOnline, notifyChange, sync } = useSync();
  const d = useFinanceData(companyId);
  const a = d.account(id);
  const load = useCallback(() => (isOnline && a?.balance !== null ? rpc<Journal>('account_journal', { p_account: id }) : Promise.resolve(null)), [id, isOnline, a?.balance]);
  const journal = useRemote<Journal | null>(load, null);
  const [declared, setDeclared] = useState('');
  const [justif, setJustif] = useState('');
  const [stmt, setStmt] = useState('');
  const [stmtNote, setStmtNote] = useState('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  if (!a) return <Screen><Muted>Compte introuvable : synchronisez.</Muted></Screen>;
  const bal = d.balanceOf(a);
  const closings = d.closings.filter((c) => c.account_id === a.id);
  const company = { name: active?.company_name ?? '', logoPath: active?.logo_path ?? null };
  const preview = bal !== null && declared.trim() && parseAmount(declared, 2) ? closingSummary('0', bal, '0', parseAmount(declared, 2) ?? '0') : null;

  async function submitClosing() {
    setMsg(null);
    if (!actor) return;
    const v = parseAmount(declared, 2);
    if (v === null) return setMsg({ kind: 'error', text: 'Saisissez le montant compté physiquement.' });
    if (preview && !dec(preview.gap).isZero() && justif.trim().length < 3) return setMsg({ kind: 'error', text: 'Écart constaté : justification obligatoire.' });
    await financeOp(db, actor, 'finance.closing.submit', { id: newId(), account_id: a!.id, declared: v, justification: justif.trim() || null,
      closing_date: new Date().toISOString().slice(0, 10) });
    notifyChange();
    setDeclared(''); setJustif('');
    setMsg({ kind: 'success', text: 'Clôture enregistrée : elle sera recalculée par le serveur puis validée par un responsable.' });
  }

  async function reconcile() {
    setMsg(null);
    const v = parseAmount(stmt, 2);
    if (v === null) return setMsg({ kind: 'error', text: 'Solde du relevé invalide.' });
    try {
      const r = await rpc<{ book_balance: string; gap: string }>('save_bank_reconciliation', { p_account: a!.id, p_date: new Date().toISOString().slice(0, 10),
        p_statement_balance: v, p_notes: stmtNote.trim() || null });
      setMsg({ kind: 'success', text: `Rapprochement enregistré. Solde comptable ${formatAmount(r.book_balance, a!.currency)}, écart ${formatAmount(r.gap, a!.currency)}.` });
      setStmt(''); setStmtNote('');
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  const rows = journal.data?.rows ?? [];
  const exportRows = rows.map((r) => [formatDate(r.moved_at), r.number ?? '', r.label ?? '', NATURE[r.nature] ?? r.nature, r.direction === 'in' ? r.amount : '', r.direction === 'out' ? r.amount : '', r.balance]);
  const headers = ['Date', 'Pièce', 'Libellé', 'Nature', 'Entrée', 'Sortie', 'Solde'];

  return (
    <Screen>
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      <Card>
        <Title>{a.name}</Title>
        <Muted>{ACCOUNT_KIND_LABEL[a.kind]} · {a.currency}{a.code ? ` · ${a.code}` : ''}{a.operator ? ` · ${a.operator}` : ''}{a.bank_name ? ` · ${a.bank_name}` : ''}{a.account_ref ? ` · ${a.account_ref}` : ''}{a.location ? ` · ${a.location}` : ''}</Muted>
        <StatRow>
          <Stat label="Solde" value={bal !== null ? formatAmount(bal, a.currency) : 'non visible'} tone={bal !== null && Number(bal) < 0 ? 'danger' : 'success'} />
          <Stat label="Ouverture" value={`${formatAmount(a.opening_balance, a.currency)} le ${formatDate(a.opening_date)}`} />
        </StatRow>
        {bal !== null ? <BalanceTag provisional={d.provisional} /> : null}
        <ProvisionalNote show={d.provisional} />
        {a.last_closing ? <Muted>Clôturé jusqu’au {formatDate(a.last_closing)} : les opérations de ces jours ne peuvent plus être modifiées.</Muted> : null}
        {Number(a.conflicts) > 0 ? <Banner kind="warning">{a.conflicts} opération(s) arrivée(s) hors connexion ont rendu le solde négatif : vérifiez-les ci-dessous (⚠️).</Banner> : null}
        {can(ACCOUNT_KIND_PERMISSION[a.kind] ?? '') ? <Button label="Modifier la fiche" variant="secondary" onPress={() => router.push({ pathname: '/finance/compte-form', params: { id: a.id } })} /> : null}
      </Card>

      <Card>
        <Subtitle>Journal du compte</Subtitle>
        {!isOnline ? <Muted>Connexion nécessaire pour afficher le journal détaillé.</Muted> : null}
        {journal.error ? <Banner kind="error">{journal.error}</Banner> : null}
        {rows.slice().reverse().slice(0, 60).map((r) => (
          <ListItem key={`${r.nature}-${r.id}`} title={`${r.conflict ? '⚠️ ' : ''}${r.direction === 'in' ? '+' : '−'} ${formatAmount(r.amount, a.currency)} · ${NATURE[r.nature] ?? r.nature}`}
                    subtitle={`${formatDateTime(r.moved_at)} · ${r.number ?? ''} ${r.label ?? ''} · solde ${formatAmount(r.balance, a.currency)}`} />
        ))}
        {journal.data && rows.length === 0 ? <Muted>Aucun mouvement.</Muted> : null}
        {rows.length > 0 ? (
          <>
            <Button label="Journal en PDF" variant="secondary" onPress={() => void sharePdf(tableHtml(company, `Journal — ${a.name}`, `${a.currency} · ouverture ${journal.data?.opening} · clôture ${journal.data?.closing}`, headers, exportRows), `journal-${a.name}`)} />
            <Button label="Journal en Excel (CSV)" variant="secondary" onPress={() => void shareCsv(`journal-${a.name}`, headers, exportRows)} />
          </>
        ) : null}
      </Card>

      {can('finance.close') && bal !== null ? (
        <Card>
          <Subtitle>Clôturer la journée</Subtitle>
          <Muted>Comptez l’argent réellement présent. Le serveur calcule le solde théorique (ouverture + entrées − sorties) et l’écart.</Muted>
          <Field label={`Montant compté (${a.currency})`} value={declared} onChangeText={setDeclared} keyboardType="decimal-pad" />
          {preview ? <Muted>Solde attendu ≈ {formatAmount(bal, a.currency)} · écart estimé {formatAmount(preview.gap, a.currency)}{d.provisional ? ' (provisoire)' : ''}</Muted> : null}
          <Field label="Justification de l’écart" value={justif} onChangeText={setJustif} multiline />
          <Button label="Soumettre la clôture" onPress={() => void submitClosing()} />
        </Card>
      ) : null}

      {a.kind === 'banque' && can('finance.banks') && isOnline ? (
        <Card>
          <Subtitle>Rapprochement bancaire</Subtitle>
          <Muted>Comparez le solde du relevé de la banque avec le solde de l’application à aujourd’hui.</Muted>
          <Field label="Solde du relevé" value={stmt} onChangeText={setStmt} keyboardType="decimal-pad" />
          <Field label="Explication en cas d’écart" value={stmtNote} onChangeText={setStmtNote} />
          <Button label="Enregistrer le rapprochement" variant="secondary" onPress={() => void reconcile()} />
        </Card>
      ) : null}

      <Card>
        <Subtitle>Clôtures</Subtitle>
        {closings.map((c) => (
          <ListItem key={c.id} title={`${c.number} · ${formatDate(c.closing_date)}`}
                    subtitle={`Théorique ${formatAmount(c.theoretical, a.currency)} · compté ${formatAmount(c.declared, a.currency)} · écart ${formatAmount(c.gap, a.currency)}${c.justification ? ` · ${c.justification}` : ''}`}
                    right={<Tag label={c.status === 'validated' ? 'Validée' : c.status === 'rejected' ? 'Rejetée' : 'À valider'} tone={c.status === 'validated' ? 'success' : c.status === 'rejected' ? 'danger' : 'warning'} />} />
        ))}
        {closings.length === 0 ? <Muted>Aucune clôture.</Muted> : null}
        {isOnline ? <Button label="Actualiser" variant="link" onPress={() => { void sync('manual'); journal.reload(); }} /> : null}
      </Card>
    </Screen>
  );
}
