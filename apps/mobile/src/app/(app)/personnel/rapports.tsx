import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { useRefs } from '../../../purchases/refs';
import { shareCsv, sharePdf, tableHtml } from '../../../sales/documents';
import { useEmployees } from '../../../staff/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, OnlineOnly, Screen, Subtitle, Title } from '../../../ui/components';
import { formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const REPORTS = [
  { value: 'individual', label: 'Rapport individuel d’un acheteur' }, { value: 'purchases', label: 'Achats par acheteur' },
  { value: 'expenses', label: 'Dépenses par acheteur' }, { value: 'budgets', label: 'Budgets attribués' }, { value: 'funds', label: 'Fonds remis et justifiés' },
  { value: 'advances', label: 'Avances fournisseurs' }, { value: 'commissions', label: 'Commissions' }, { value: 'payroll', label: 'Salaires' },
  { value: 'objectives', label: 'Objectifs' }, { value: 'zones', label: 'Par zone' }, { value: 'comparison', label: 'Comparaison des performances' },
];
interface Report { title: string; columns: string[]; rows: string[][]; from: string; to: string }

/** Les 11 rapports du personnel (Prompt 9 §17), filtrés par période, acheteur et zone ; PDF et Excel (CSV). */
export default function StaffReportsScreen() {
  const { companyId, active, can } = useActiveCompany();
  const { isOnline } = useSync();
  const refs = useRefs(companyId);
  const emps = useEmployees();
  const [kind, setKind] = useState('individual');
  const [from, setFrom] = useState(new Date().toISOString().slice(0, 8) + '01');
  const [to, setTo] = useState('');
  const [buyer, setBuyer] = useState('');
  const [zone, setZone] = useState('');
  const [rep, setRep] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const company = { name: active?.company_name ?? '', logoPath: active?.logo_path ?? null };

  async function load() {
    setError(null);
    setBusy(true);
    try {
      setRep(await rpc<Report>('staff_report', { p_company: companyId, p_kind: kind, p_from: from || null, p_to: to || null, p_filters: { buyer_id: buyer || null, zone_id: zone || null } }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const subtitle = rep ? `du ${formatDate(rep.from)} au ${formatDate(rep.to)}${buyer ? ` · ${emps.name(buyer)}` : ''}${zone ? ` · ${refs.zoneName(zone)}` : ''}` : '';
  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>Rapports du personnel</Title>
        <Choice value={kind} onChange={(v) => { setKind(v); setRep(null); }} options={REPORTS.filter((r) => r.value !== 'payroll' || can('staff.payroll'))} />
        <Field label="Du (AAAA-MM-JJ)" value={from} onChangeText={setFrom} />
        <Field label="Au (AAAA-MM-JJ, vide = aujourd’hui)" value={to} onChangeText={setTo} />
        <Muted>Acheteur{kind === 'individual' ? ' (obligatoire)' : ''}</Muted>
        <Choice value={buyer} onChange={setBuyer} options={[{ value: '', label: 'Tous' }, ...emps.buyers.map((b) => ({ value: b.user_id ?? '', label: b.full_name }))]} />
        <Muted>Zone</Muted>
        <Choice value={zone} onChange={setZone} options={[{ value: '', label: 'Toutes' }, ...refs.activeZones.map((z) => ({ value: z.id, label: z.name }))]} />
        <Button label="Afficher le rapport" onPress={() => void load()} loading={busy} />
      </Card>
      {rep ? (
        <Card>
          <Subtitle>{rep.title} · {rep.rows.length} ligne(s)</Subtitle>
          <Muted>{subtitle}</Muted>
          {rep.rows.slice(0, 25).map((r, i) => <Muted key={i}>{r.filter((x) => x !== '' && x !== null).join(' · ')}</Muted>)}
          {rep.rows.length > 25 ? <Muted>… les {rep.rows.length} lignes sont dans le PDF et le fichier Excel.</Muted> : null}
          {can('reports.export') || can('staff.read') ? (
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
