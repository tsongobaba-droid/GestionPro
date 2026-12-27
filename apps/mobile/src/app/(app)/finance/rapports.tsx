import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { useFinanceData } from '../../../finance/components';
import { errorText, rpc } from '../../../lib/api';
import { shareCsv, sharePdf, tableHtml } from '../../../sales/documents';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, OnlineOnly, Screen, Subtitle, Title } from '../../../ui/components';
import { formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const REPORTS = [
  { value: 'cash_journal', label: 'Journal de caisse' }, { value: 'bank_journal', label: 'Journal bancaire' }, { value: 'mobile_journal', label: 'Journal Mobile Money' },
  { value: 'receipts', label: 'Recettes' }, { value: 'expenses', label: 'Dépenses' }, { value: 'supplier_payments', label: 'Paiements fournisseurs' },
  { value: 'customer_payments', label: 'Encaissements clients' }, { value: 'advances', label: 'Avances' }, { value: 'debts', label: 'Dettes' },
  { value: 'receivables', label: 'Créances' }, { value: 'loans', label: 'Emprunts' }, { value: 'transfers', label: 'Transferts' },
  { value: 'treasury', label: 'Trésorerie (tous comptes)' }, { value: 'results', label: 'Résultats' },
];
interface Report { title: string; columns: string[]; rows: string[][]; from: string; to: string }

/** Les 14 rapports financiers (Prompt 8 §18), filtrés par période, compte et devise, exportables en PDF et Excel (CSV). */
export default function FinanceReportsScreen() {
  const { companyId, active, can } = useActiveCompany();
  const { isOnline } = useSync();
  const d = useFinanceData(companyId);
  const [kind, setKind] = useState('cash_journal');
  const [from, setFrom] = useState(new Date().toISOString().slice(0, 8) + '01');
  const [to, setTo] = useState('');
  const [account, setAccount] = useState('');
  const [currency, setCurrency] = useState('');
  const [rep, setRep] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const company = { name: active?.company_name ?? '', logoPath: active?.logo_path ?? null };

  async function load() {
    setError(null);
    setBusy(true);
    try {
      setRep(await rpc<Report>('finance_report', { p_company: companyId, p_kind: kind, p_from: from || null, p_to: to || null,
        p_filters: { account_id: account || null, currency: currency || null } }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const subtitle = rep ? `${rep.from > '1901' ? `du ${formatDate(rep.from)} ` : ''}au ${formatDate(rep.to)}${currency ? ` · ${currency}` : ''}${account ? ` · ${d.accountName(account)}` : ''}` : '';
  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>Rapports financiers</Title>
        <Choice value={kind} onChange={(v) => { setKind(v); setRep(null); }} options={REPORTS} />
        <Field label="Du (AAAA-MM-JJ, vide = début)" value={from} onChangeText={setFrom} />
        <Field label="Au (AAAA-MM-JJ, vide = aujourd’hui)" value={to} onChangeText={setTo} />
        <Muted>Devise</Muted>
        <Choice value={currency} onChange={setCurrency} options={[{ value: '', label: 'Toutes' }, { value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
        {kind.endsWith('journal') || kind === 'treasury' ? (
          <>
            <Muted>Compte</Muted>
            <Choice value={account} onChange={setAccount} options={[{ value: '', label: 'Tous' }, ...d.accounts.map((a) => ({ value: a.id, label: `${a.name} (${a.currency})` }))]} />
          </>
        ) : null}
        <Button label="Afficher le rapport" onPress={() => void load()} loading={busy} />
      </Card>
      {rep ? (
        <Card>
          <Subtitle>{rep.title} · {rep.rows.length} ligne(s)</Subtitle>
          <Muted>{subtitle}</Muted>
          {rep.rows.slice(0, 25).map((r, i) => <Muted key={i}>{r.filter((x) => x !== '').join(' · ')}</Muted>)}
          {rep.rows.length > 25 ? <Muted>… les {rep.rows.length} lignes sont dans le PDF et le fichier Excel.</Muted> : null}
          {can('reports.export') || can('finance.read') ? (
            <>
              <Button label="Exporter en PDF" variant="secondary" onPress={() => void sharePdf(tableHtml(company, rep.title, subtitle, rep.columns, rep.rows), rep.title)} />
              <Button label="Exporter en Excel (CSV)" variant="secondary" onPress={() => void shareCsv(rep.title, rep.columns, rep.rows)} />
            </>
          ) : null}
        </Card>
      ) : null}
    </Screen>
  );
}
