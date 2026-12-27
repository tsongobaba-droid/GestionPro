import { OBJECTIVE_METRICS, OBJECTIVE_PERIODS } from '@cacao/core';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import { useRemote } from '../../../lib/use-remote';
import { CURRENCIES, staffLabel, useEmployees } from '../../../staff/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, OnlineOnly, Screen, Subtitle, Title } from '../../../ui/components';
import { formatDate, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Obj { id: string; buyer_id: string; metric: string; period: string; target: string; currency: string | null; valid_from: string; valid_to: string | null }

/** Objectifs par acheteur : jour, semaine ou mois (kg, prix moyen maximum, budget, nouveaux fournisseurs, livraison, qualité). */
export default function ObjectivesScreen() {
  const { companyId, can } = useActiveCompany();
  const { isOnline } = useSync();
  const emps = useEmployees();
  const manage = can('staff.update') || can('budgets.manage');
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [f, setF] = useState({ buyer: '', metric: 'kg', period: 'month', target: '', currency: 'USD', from: new Date().toISOString().slice(0, 10), to: '' });
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('buyer_objectives').select('id, buyer_id, metric, period, target:target::text, currency, valid_from, valid_to')
      .eq('company_id', companyId).eq('status', 'active').order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as Obj[];
  }, [companyId]);
  const objs = useRemote(load, [] as Obj[]);
  const money = f.metric === 'avg_price_max' || f.metric === 'budget';

  async function run(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: 'success', text: ok });
      objs.reload();
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  return (
    <Screen>
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      <Card>
        <Title>Objectifs en cours</Title>
        {objs.data.map((o) => (
          <ListItem key={o.id} title={`${emps.name(o.buyer_id)} · ${staffLabel.metric(o.metric)}`}
                    subtitle={`${o.target}${o.currency ? ` ${o.currency}` : ''} ${staffLabel.period(o.period).toLowerCase()} · depuis le ${formatDate(o.valid_from)}${o.valid_to ? ` jusqu’au ${formatDate(o.valid_to)}` : ''}`}
                    right={manage ? <Button label="Retirer" variant="link" onPress={() => void run(() => rpc('archive_objective', { p_id: o.id }), 'Objectif retiré.')} /> : null} />
        ))}
        {!objs.data.length ? <Muted>Aucun objectif.</Muted> : null}
      </Card>
      {manage ? (
        <Card>
          <Subtitle>Nouvel objectif</Subtitle>
          <Choice value={f.buyer} onChange={(v) => setF({ ...f, buyer: v })} options={emps.buyers.map((b) => ({ value: b.user_id ?? '', label: b.full_name }))} />
          <Choice value={f.metric} onChange={(v) => setF({ ...f, metric: v })} options={OBJECTIVE_METRICS} />
          <Choice value={f.period} onChange={(v) => setF({ ...f, period: v })} options={OBJECTIVE_PERIODS} />
          <Field label={f.metric.endsWith('_pct') ? 'Objectif (%)' : money ? 'Montant maximum' : 'Objectif'} value={f.target} onChangeText={(v) => setF({ ...f, target: v })} keyboardType="decimal-pad" />
          {money ? <Choice value={f.currency} onChange={(v) => setF({ ...f, currency: v })} options={CURRENCIES} /> : null}
          <Field label="À partir du (AAAA-MM-JJ)" value={f.from} onChangeText={(v) => setF({ ...f, from: v })} />
          <Field label="Jusqu’au (facultatif)" value={f.to} onChangeText={(v) => setF({ ...f, to: v })} />
          <Button label="Enregistrer l’objectif" onPress={() => void run(() => rpc('save_objective', { p_company: companyId, p_data: {
            buyer_id: f.buyer, metric: f.metric, period: f.period, target: parseAmount(f.target, 2), currency: money ? f.currency : null, valid_from: f.from, valid_to: f.to || null } }), 'Objectif enregistré.')} />
          <Muted>Un objectif mensuel est ramené à la période consultée (ex. 15 jours = la moitié). Les pourcentages et le prix moyen ne sont pas ramenés.</Muted>
        </Card>
      ) : null}
    </Screen>
  );
}
