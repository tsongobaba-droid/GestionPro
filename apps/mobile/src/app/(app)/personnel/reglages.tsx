import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import { useRemote } from '../../../lib/use-remote';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Field, Muted, OnlineOnly, Screen, Title, Toggle } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Settings {
  buyer_multi_zone: boolean; inactivity_days: number; unjustified_days: number; unusual_expense_factor: string; unusual_activity_factor: string;
  undelivered_days: number; quantity_gap_pct: string; report_every_days: number | null;
}
type Form = { multi: boolean } & Record<Exclude<keyof Settings, 'buyer_multi_zone'>, string>;
const DEFAULTS: Settings = { buyer_multi_zone: true, inactivity_days: 7, unjustified_days: 14, unusual_expense_factor: '3', unusual_activity_factor: '3', undelivered_days: 3, quantity_gap_pct: '2', report_every_days: null };

const toForm = (d: Settings): Form => ({ multi: d.buyer_multi_zone, inactivity_days: String(d.inactivity_days), unjustified_days: String(d.unjustified_days),
  unusual_expense_factor: d.unusual_expense_factor, unusual_activity_factor: d.unusual_activity_factor, undelivered_days: String(d.undelivered_days),
  quantity_gap_pct: d.quantity_gap_pct, report_every_days: d.report_every_days ? String(d.report_every_days) : '' });

/** Réglages du personnel : plusieurs zones par acheteur, seuils des alertes. */
export default function StaffSettingsScreen() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('staff_settings')
      .select('buyer_multi_zone, inactivity_days, unjustified_days, unusual_expense_factor:unusual_expense_factor::text, unusual_activity_factor:unusual_activity_factor::text, undelivered_days, quantity_gap_pct:quantity_gap_pct::text, report_every_days')
      .eq('company_id', companyId).maybeSingle();
    if (error) throw new Error(error.message);
    return (data as Settings | null) ?? DEFAULTS;
  }, [companyId]);
  const remote = useRemote(load, DEFAULTS);
  const [draft, setDraft] = useState<Form | null>(null);
  const s = draft ?? toForm(remote.data);
  const setS = setDraft;
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const set = (k: Exclude<keyof Form, 'multi'>) => (v: string) => setS({ ...s, [k]: v });

  async function save() {
    setMsg(null);
    try {
      await rpc('save_staff_settings', { p_company: companyId, p_data: { ...s, buyer_multi_zone: s.multi, report_every_days: s.report_every_days || null } });
      setMsg({ kind: 'success', text: 'Réglages enregistrés.' });
      setDraft(null);
      remote.reload();
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  return (
    <Screen>
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      <Card>
        <Title>Réglages du personnel</Title>
        <Toggle label="Un acheteur peut travailler dans plusieurs zones" value={s.multi} onChange={(v) => setS({ ...s, multi: v })}
                hint="Désactivé : une nouvelle zone termine l’ancienne affectation (l’historique est gardé)." />
        <Field label="Acheteur inactif après (jours sans achat)" value={s.inactivity_days ?? ''} onChangeText={set('inactivity_days')} keyboardType="number-pad" />
        <Field label="Fonds non justifiés après (jours)" value={s.unjustified_days ?? ''} onChangeText={set('unjustified_days')} keyboardType="number-pad" />
        <Field label="Dépense inhabituelle : fois la moyenne" value={s.unusual_expense_factor ?? ''} onChangeText={set('unusual_expense_factor')} keyboardType="decimal-pad" />
        <Field label="Activité inhabituelle : fois la moyenne journalière" value={s.unusual_activity_factor ?? ''} onChangeText={set('unusual_activity_factor')} keyboardType="decimal-pad" />
        <Field label="Achat non livré au dépôt après (jours)" value={s.undelivered_days ?? ''} onChangeText={set('undelivered_days')} keyboardType="number-pad" />
        <Field label="Écart de quantité toléré (%)" value={s.quantity_gap_pct ?? ''} onChangeText={set('quantity_gap_pct')} keyboardType="decimal-pad" />
        <Field label="Rapport d’activité attendu tous les (jours, vide = pas d’alerte)" value={s.report_every_days ?? ''} onChangeText={set('report_every_days')} keyboardType="number-pad" />
        <Button label="Enregistrer" onPress={() => void save()} />
        <Muted>Le blocage ou l’autorisation au-delà du prix maximum se règle dans Gestion → Entreprise (politique de prix).</Muted>
      </Card>
    </Screen>
  );
}
