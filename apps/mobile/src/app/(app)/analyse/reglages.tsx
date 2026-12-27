import { KPI_LIBRARY } from '@cacao/core';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { Chips, Note } from '../../../analytics/components';
import type { AnalyticsSettings } from '../../../analytics/types';
import { errorText, rpc } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import { useRemote } from '../../../lib/use-remote';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Field, Muted, OnlineOnly, Screen, Subtitle } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

type Draft = Record<keyof AnalyticsSettings, string>;
const FIELDS: { key: keyof AnalyticsSettings; label: string }[] = [
  { key: 'max_purchase_price_usd', label: 'Prix d’achat maximum (USD/kg)' }, { key: 'max_purchase_price_cdf', label: 'Prix d’achat maximum (FC/kg)' },
  { key: 'max_cost_per_kg_usd', label: 'Coût du kg sec maximum (USD)' }, { key: 'max_cost_per_kg_cdf', label: 'Coût du kg sec maximum (FC)' },
  { key: 'min_yield_pct', label: 'Rendement minimum au séchage (%)' }, { key: 'yield_drop_points', label: 'Alerte si le rendement baisse de (points)' },
  { key: 'loss_increase_pct', label: 'Alerte si les pertes augmentent de (%)' }, { key: 'min_margin_pct', label: 'Marge brute minimum (%)' },
  { key: 'receivable_days', label: 'Créance client ancienne après (jours)' }, { key: 'debt_due_days', label: 'Prévenir avant l’échéance d’une dette (jours)' },
  { key: 'performance_drop_pct', label: 'Alerte si les achats baissent de (%)' },
];
const DEFAULTS: Draft = { max_purchase_price_usd: '', max_purchase_price_cdf: '', max_cost_per_kg_usd: '', max_cost_per_kg_cdf: '', min_yield_pct: '',
  yield_drop_points: '5', loss_increase_pct: '30', min_margin_pct: '5', receivable_days: '60', debt_due_days: '7', performance_drop_pct: '30' };

/** Seuils d'alerte et objectifs des indicateurs (Prompt 10 §11 et §14), réservés à « analytics.settings ». */
export default function AnalyticsSettingsScreen() {
  const { companyId, can } = useActiveCompany();
  const { isOnline } = useSync();
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('analytics_settings').select('*').eq('company_id', companyId).maybeSingle();
    if (error) throw error;
    const row = (data ?? {}) as Partial<Record<keyof AnalyticsSettings, string | number | null>>;
    return Object.fromEntries(FIELDS.map((f) => [f.key, row[f.key] === null || row[f.key] === undefined ? DEFAULTS[f.key] : String(row[f.key])])) as Draft;
  }, [companyId]);
  const s = useRemote(load, null as Draft | null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [kpi, setKpi] = useState<string>(KPI_LIBRARY[2]?.code ?? 'drying_yield');
  const [target, setTarget] = useState({ currency: '', target: '', min: '', max: '' });
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const values = draft ?? s.data ?? DEFAULTS;
  const def = KPI_LIBRARY.find((k) => k.code === kpi);

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      await rpc('save_analytics_settings', { p_company: companyId, p_data: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.replace(',', '.').trim()])) });
      setMsg({ kind: 'success', text: 'Seuils enregistrés.' });
      setDraft(null);
      s.reload();
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }
  async function saveTarget() {
    setBusy(true);
    setMsg(null);
    const n = (v: string) => (v.trim() === '' ? null : v.replace(',', '.').trim());
    try {
      await rpc('save_kpi_target', { p_company: companyId, p_code: kpi, p_currency: def?.unit === 'currency_per_kg' ? (target.currency || 'USD') : null,
        p_target: n(target.target), p_alert_min: n(target.min), p_alert_max: n(target.max) });
      setMsg({ kind: 'success', text: `Objectif « ${def?.name ?? kpi} » enregistré (vide = supprimé).` });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  if (!can('analytics.settings')) return <Screen><Banner kind="info">Ces réglages sont réservés aux responsables autorisés (« analytics.settings »).</Banner></Screen>;
  return (
    <Screen>
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      {s.error ? <Banner kind="error">{s.error}</Banner> : null}
      <Card>
        <Subtitle>Seuils d’alerte</Subtitle>
        {FIELDS.map((f) => (
          <Field key={f.key} label={f.label} value={values[f.key]} keyboardType="decimal-pad" onChangeText={(v) => setDraft({ ...values, [f.key]: v })} />
        ))}
        <Note>Laisser vide un prix ou un coût maximum pour ne pas surveiller ce seuil.</Note>
        <Button label="Enregistrer les seuils" onPress={() => void save()} loading={busy} />
      </Card>
      <Card>
        <Subtitle>Objectif d’un indicateur</Subtitle>
        <Chips value={kpi} onChange={setKpi} options={KPI_LIBRARY.map((k) => ({ value: k.code, label: k.name }))} />
        {def ? <Muted>{def.formula}</Muted> : null}
        {def?.unit === 'currency_per_kg' ? <Chips value={target.currency || 'USD'} onChange={(v) => setTarget({ ...target, currency: v })} options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} /> : null}
        <Field label="Objectif" value={target.target} keyboardType="decimal-pad" onChangeText={(v) => setTarget({ ...target, target: v })} />
        <Field label="Alerte si en dessous de" value={target.min} keyboardType="decimal-pad" onChangeText={(v) => setTarget({ ...target, min: v })} />
        <Field label="Alerte si au-dessus de" value={target.max} keyboardType="decimal-pad" onChangeText={(v) => setTarget({ ...target, max: v })} />
        <Button label="Enregistrer l’objectif" variant="secondary" onPress={() => void saveTarget()} loading={busy} />
      </Card>
    </Screen>
  );
}
