import { COMMISSION_KINDS, COCOA_QUALITIES } from '@cacao/core';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import { useRemote } from '../../../lib/use-remote';
import { CURRENCIES, monthStart, staffLabel, todayIso, useEmployees } from '../../../staff/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, OnlineOnly, Screen, Subtitle, Tag, Title } from '../../../ui/components';
import { formatAmount, formatDate, formatKg, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Rule { id: string; name: string; kind: string; rate: string; currency: string; period: string; min_kg: string | null; quality: string | null; threshold_pct: string | null; cap: string | null; buyer_id: string | null; status: string }
interface Commission { id: string; rule_id: string; buyer_id: string; period_start: string; period_end: string; base_kg: string; amount: string; currency: string; status: 'calculated' | 'validated' | 'rejected'; payslip_id: string | null; decision_note: string | null }
const STATUS = { calculated: ['Prévisionnelle', 'warning'], validated: ['Validée', 'success'], rejected: ['Rejetée', 'danger'] } as const;

/** Règles de commissions et primes, calcul prévisionnel de la période, validation (calculé ≠ validé ≠ payé). */
export default function CommissionsScreen() {
  const { companyId, userId, can } = useActiveCompany();
  const { isOnline } = useSync();
  const emps = useEmployees();
  const manage = can('staff.commissions');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayIso());
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [r, setR] = useState({ name: '', kind: 'per_kg', rate: '', currency: 'USD', min_kg: '', quality: 'bonne', threshold_pct: '100', cap: '', buyer: '' });
  const load = useCallback(async () => {
    const [rules, comms] = await Promise.all([
      supabase.from('commission_rules').select('id, name, kind, rate:rate::text, currency, period, min_kg:min_kg::text, quality, threshold_pct:threshold_pct::text, cap:cap::text, buyer_id, status')
        .eq('company_id', companyId).eq('status', 'active').order('created_at'),
      supabase.from('commissions').select('id, rule_id, buyer_id, period_start, period_end, base_kg:base_kg::text, amount:amount::text, currency, status, payslip_id, decision_note')
        .eq('company_id', companyId).lte('period_start', to).gte('period_end', from).order('period_start', { ascending: false }).limit(500),
    ]);
    if (rules.error) throw new Error(rules.error.message);
    return { rules: (rules.data ?? []) as Rule[], comms: (comms.data ?? []) as Commission[] };
  }, [companyId, from, to]);
  const data = useRemote(load, { rules: [] as Rule[], comms: [] as Commission[] });
  const ruleName = (id: string) => data.data.rules.find((x) => x.id === id)?.name ?? 'Règle archivée';

  async function run(fn: () => Promise<unknown>, ok: string | ((res: unknown) => string)) {
    setMsg(null);
    try {
      const res = await fn();
      setMsg({ kind: 'success', text: typeof ok === 'string' ? ok : ok(res) });
      data.reload();
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  return (
    <Screen>
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      <Card>
        <Title>Commissions de la période</Title>
        <Field label="Du (AAAA-MM-JJ)" value={from} onChangeText={setFrom} />
        <Field label="Au (AAAA-MM-JJ)" value={to} onChangeText={setTo} />
        {manage ? <Button label="Calculer les commissions prévisionnelles" onPress={() => void run(() => rpc<{ calculated: number }>('calculate_commissions', { p_company: companyId, p_from: from, p_to: to }),
          (res) => `${(res as { calculated: number }).calculated} commission(s) calculée(s). Elles restent prévisionnelles jusqu’à leur validation.`)} /> : null}
        <Muted>Une commission calculée n’est pas due tant qu’elle n’est pas validée ; elle est payée par la fiche de paie.</Muted>
      </Card>
      {data.data.comms.map((c) => (
        <Card key={c.id}>
          <Subtitle>{emps.name(c.buyer_id)} · {formatAmount(c.amount, c.currency)}</Subtitle>
          <Tag label={c.payslip_id ? 'Sur une fiche de paie' : STATUS[c.status][0]} tone={c.payslip_id ? 'info' : STATUS[c.status][1]} />
          <Muted>{ruleName(c.rule_id)} · base {formatKg(c.base_kg)} · {formatDate(c.period_start)} → {formatDate(c.period_end)}</Muted>
          {c.decision_note ? <Muted>Note : {c.decision_note}</Muted> : null}
          {manage && c.status === 'calculated' && c.buyer_id !== userId ? (
            <>
              <Field label="Note (obligatoire pour rejeter)" value={notes[c.id] ?? ''} onChangeText={(v) => setNotes({ ...notes, [c.id]: v })} />
              <Button label="Valider" onPress={() => void run(() => rpc('validate_commission', { p_id: c.id, p_approve: true, p_note: notes[c.id] || null }), 'Commission validée.')} />
              <Button label="Rejeter" variant="secondary" onPress={() => void run(() => rpc('validate_commission', { p_id: c.id, p_approve: false, p_note: notes[c.id] || null }), 'Commission rejetée.')} />
            </>
          ) : null}
        </Card>
      ))}
      <Card>
        <Title>Règles</Title>
        {data.data.rules.map((x) => (
          <ListItem key={x.id} title={x.name} subtitle={`${staffLabel.commission(x.kind)} · ${x.rate} ${x.currency}${x.min_kg ? ` · dès ${x.min_kg} kg` : ''}${x.cap ? ` · plafond ${x.cap}` : ''}${x.buyer_id ? ` · ${emps.name(x.buyer_id)}` : ' · tous les acheteurs'}`}
                    right={manage ? <Button label="Archiver" variant="link" onPress={() => void run(() => rpc('save_commission_rule', { p_company: companyId, p_rule: x.id, p_data: { archive: 'true' } }), 'Règle archivée.')} /> : null} />
        ))}
        {!data.data.rules.length ? <Muted>Aucune règle active.</Muted> : null}
      </Card>
      {manage ? (
        <Card>
          <Subtitle>Nouvelle règle</Subtitle>
          <Field label="Nom" value={r.name} onChangeText={(v) => setR({ ...r, name: v })} placeholder="Ex. Commission campagne" />
          <Choice value={r.kind} onChange={(v) => setR({ ...r, kind: v })} options={COMMISSION_KINDS} />
          <Field label={r.kind === 'per_kg' || r.kind === 'quality_bonus' ? 'Montant par kg' : r.kind === 'per_ton' ? 'Montant par tonne' : 'Montant de la prime'} value={r.rate} onChangeText={(v) => setR({ ...r, rate: v })} keyboardType="decimal-pad" />
          <Choice value={r.currency} onChange={(v) => setR({ ...r, currency: v })} options={CURRENCIES} />
          <Field label={r.kind === 'volume_bonus' ? 'Seuil de kg (obligatoire)' : 'Minimum de kg (facultatif)'} value={r.min_kg} onChangeText={(v) => setR({ ...r, min_kg: v })} keyboardType="decimal-pad" />
          {r.kind === 'quality_bonus' ? <Choice value={r.quality} onChange={(v) => setR({ ...r, quality: v })} options={COCOA_QUALITIES} /> : null}
          {r.kind === 'objective_bonus' ? <Field label="Objectif atteint à (%)" value={r.threshold_pct} onChangeText={(v) => setR({ ...r, threshold_pct: v })} keyboardType="decimal-pad" /> : null}
          <Field label="Plafond (facultatif)" value={r.cap} onChangeText={(v) => setR({ ...r, cap: v })} keyboardType="decimal-pad" />
          <Muted>Acheteur concerné</Muted>
          <Choice value={r.buyer} onChange={(v) => setR({ ...r, buyer: v })} options={[{ value: '', label: 'Tous les acheteurs' }, ...emps.buyers.map((b) => ({ value: b.user_id ?? '', label: b.full_name }))]} />
          <Button label="Créer la règle" onPress={() => void run(() => rpc('save_commission_rule', { p_company: companyId, p_rule: null, p_data: {
            name: r.name, kind: r.kind, rate: parseAmount(r.rate, 4), currency: r.currency, min_kg: r.min_kg || null, quality: r.kind === 'quality_bonus' ? r.quality : null,
            threshold_pct: r.kind === 'objective_bonus' ? r.threshold_pct : null, cap: r.cap || null, buyer_id: r.buyer || null, valid_from: from } }), 'Règle créée.')} />
        </Card>
      ) : null}
    </Screen>
  );
}
