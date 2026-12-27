import { payslipNet } from '@cacao/core';
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import { useRemote } from '../../../lib/use-remote';
import { CURRENCIES, monthStart, todayIso, useEmployees } from '../../../staff/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, OnlineOnly, Screen, Subtitle, Tag, Title } from '../../../ui/components';
import { formatAmount, formatDate, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Slip {
  id: string; number: string; employee_id: string; period_start: string; period_end: string; base_salary: string; bonuses: string; commissions: string;
  deductions: string; salary_advances: string; net_amount: string; currency: string; status: 'draft' | 'validated' | 'cancelled'; entry_id: string | null;
  entry: { paid_amount: string; balance: string } | null;
}

/** Salaires simplifiés : base + primes + commissions validées − retenues − avances = net. Le paiement passe par la finance. */
export default function PayrollScreen() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const emps = useEmployees();
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [reason, setReason] = useState('');
  const [f, setF] = useState({ employee: '', from: monthStart(), to: todayIso(), currency: 'USD', base: '', bonuses: '', deductions: '', advances: '', notes: '' });
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('payslips')
      .select('id, number, employee_id, period_start, period_end, base_salary:base_salary::text, bonuses:bonuses::text, commissions:commissions::text, deductions:deductions::text, salary_advances:salary_advances::text, net_amount:net_amount::text, currency, status, entry_id, entry:finance_entries!payslips_entry_id_fkey(paid_amount:paid_amount::text, balance:balance::text)')
      .eq('company_id', companyId).neq('status', 'cancelled').order('period_start', { ascending: false }).limit(300);
    if (error) throw new Error(error.message);
    return (data ?? []) as unknown as Slip[];
  }, [companyId]);
  const slips = useRemote(load, [] as Slip[]);
  const emp = emps.list.find((e) => e.id === f.employee);
  let preview: string | null = null;
  try {
    preview = payslipNet({ base: f.base || (emp?.salary_currency === f.currency ? emp?.salary ?? '0' : '0'), bonuses: f.bonuses || '0', deductions: f.deductions || '0', advances: f.advances || '0' });
  } catch { preview = null; }

  async function run(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: 'success', text: ok });
      slips.reload();
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  return (
    <Screen>
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      <Card>
        <Title>Nouvelle fiche de paie</Title>
        <Choice value={f.employee} onChange={(v) => setF({ ...f, employee: v })} options={emps.list.filter((e) => e.status !== 'inactive').map((e) => ({ value: e.id, label: e.full_name }))} />
        <Field label="Du (AAAA-MM-JJ)" value={f.from} onChangeText={(v) => setF({ ...f, from: v })} />
        <Field label="Au (AAAA-MM-JJ)" value={f.to} onChangeText={(v) => setF({ ...f, to: v })} />
        <Choice value={f.currency} onChange={(v) => setF({ ...f, currency: v })} options={CURRENCIES} />
        <Field label={`Salaire de base${emp?.salary ? ` (fiche : ${formatAmount(emp.salary, emp.salary_currency)})` : ''}`} value={f.base} onChangeText={(v) => setF({ ...f, base: v })} keyboardType="decimal-pad" />
        <Field label="Primes" value={f.bonuses} onChangeText={(v) => setF({ ...f, bonuses: v })} keyboardType="decimal-pad" />
        <Field label="Retenues" value={f.deductions} onChangeText={(v) => setF({ ...f, deductions: v })} keyboardType="decimal-pad" />
        <Field label="Avances sur salaire déjà données" value={f.advances} onChangeText={(v) => setF({ ...f, advances: v })} keyboardType="decimal-pad" />
        <Muted>Les commissions validées de la période sont ajoutées automatiquement. Net estimé sans commissions : {preview ? formatAmount(preview, f.currency) : 'négatif — vérifiez les retenues'}.</Muted>
        <Button label="Créer la fiche (brouillon)" onPress={() => void run(() => rpc('create_payslip', { p_company: companyId, p_data: {
          employee_id: f.employee, period_start: f.from, period_end: f.to, currency: f.currency, base_salary: f.base ? parseAmount(f.base, 2) : null,
          bonuses: f.bonuses ? parseAmount(f.bonuses, 2) : null, deductions: f.deductions ? parseAmount(f.deductions, 2) : null,
          salary_advances: f.advances ? parseAmount(f.advances, 2) : null, notes: f.notes || null } }), 'Fiche créée en brouillon.')} />
      </Card>
      <Field label="Motif d’annulation" value={reason} onChangeText={setReason} />
      {slips.data.map((s) => (
        <Card key={s.id}>
          <Subtitle>{emps.list.find((e) => e.id === s.employee_id)?.full_name ?? '—'} · net {formatAmount(s.net_amount, s.currency)}</Subtitle>
          <Tag label={s.status === 'draft' ? 'Brouillon' : s.entry && Number(s.entry.balance) === 0 ? 'Payée' : 'Validée, à payer'}
               tone={s.status === 'draft' ? 'warning' : s.entry && Number(s.entry.balance) === 0 ? 'success' : 'info'} />
          <Muted>{s.number} · {formatDate(s.period_start)} → {formatDate(s.period_end)}</Muted>
          <Muted>Base {s.base_salary} + primes {s.bonuses} + commissions {s.commissions} − retenues {s.deductions} − avances {s.salary_advances}</Muted>
          {s.entry ? <Muted>Payé {formatAmount(s.entry.paid_amount, s.currency)} · reste {formatAmount(s.entry.balance, s.currency)}</Muted> : null}
          {s.status === 'draft' ? <Button label="Valider (crée la dépense « salaires »)" onPress={() => void run(() => rpc('validate_payslip', { p_id: s.id }), 'Fiche validée : le salaire est une dette à payer dans Finance.')} /> : null}
          {s.status === 'validated' && s.entry && Number(s.entry.balance) > 0 ? <Button label="Payer dans Finance" variant="secondary" onPress={() => router.push('/finance/operations')} /> : null}
          <Button label="Annuler la fiche" confirm="Annuler cette fiche de paie ?" variant="link" onPress={() => void run(() => rpc('cancel_payslip', { p_id: s.id, p_reason: reason.trim() || null }), 'Fiche annulée.')} />
        </Card>
      ))}
      <Muted>Outil simplifié de suivi des rémunérations, sans calcul réglementaire des cotisations.</Muted>
    </Screen>
  );
}
