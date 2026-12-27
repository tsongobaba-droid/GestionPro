import { CATEGORY_LABELS, NOTIFICATION_RULES, PRIORITY_LABELS, type NotificationCategory } from '@cacao/core';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { useRemote } from '../../../lib/use-remote';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Field, Loading, Muted, OnlineOnly, Screen, Subtitle, Tag, Toggle } from '../../../ui/components';
import { colors, spacing } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Settings {
  drying_max_days: number; missing_result_days: number; reminder_hours: number; escalate_hours: number; disabled_categories: string[];
  external_channels: string[]; sms_provider: string | null; email_provider: string | null; whatsapp_provider: string | null; can_edit: boolean; rules_note: string;
}
const COMPANY_CATEGORIES: NotificationCategory[] = ['purchases', 'drying', 'stock', 'finance', 'buyers', 'admin', 'comments'];
const int = (s: string) => Number.parseInt(s, 10);

/** Règles de l'entreprise (Prompt 12 §8–9) : délais, rappels, escalade, catégories et canaux externes. */
export default function NotificationSettings() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const load = useCallback(() => rpc<Settings>('notification_settings_get', { p_company: companyId }), [companyId]);
  const remote = useRemote(load, null as Settings | null);
  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  if (remote.error) return <Screen><Banner kind="error">{remote.error}</Banner></Screen>;
  if (!remote.data) return <Screen><Loading /></Screen>;
  return <SettingsForm s={remote.data} companyId={companyId} />;
}

function SettingsForm({ s, companyId }: { s: Settings; companyId: string }) {
  const [drying, setDrying] = useState(String(s.drying_max_days));
  const [result, setResult] = useState(String(s.missing_result_days));
  const [remind, setRemind] = useState(String(s.reminder_hours));
  const [escalate, setEscalate] = useState(String(s.escalate_hours));
  const [off, setOff] = useState<string[]>(s.disabled_categories);
  const [ext, setExt] = useState<string[]>(s.external_channels);
  const [providers, setProviders] = useState({ sms: s.sms_provider ?? '', email: s.email_provider ?? '', whatsapp: s.whatsapp_provider ?? '' });
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const nums = [int(drying), int(result), int(remind), int(escalate)];
    if (nums.some((n) => !Number.isFinite(n) || n < 0)) { setMsg({ kind: 'error', text: 'Entrez des nombres entiers.' }); return; }
    setBusy(true);
    try {
      const text = await rpc<string>('notification_settings_save', { p_company: companyId, p_data: {
        drying_max_days: nums[0], missing_result_days: nums[1], reminder_hours: nums[2], escalate_hours: nums[3], disabled_categories: off,
        external_channels: ext, sms_provider: providers.sms, email_provider: providers.email, whatsapp_provider: providers.whatsapp } });
      setMsg({ kind: 'success', text });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }
  const flip = (list: string[], v: string, on: boolean) => (on ? [...list.filter((x) => x !== v), v] : list.filter((x) => x !== v));
  return (
    <Screen>
      {!s.can_edit ? <Banner kind="info">Consultation seulement : seule une personne autorisée peut modifier ces règles.</Banner> : null}
      <Card>
        <Subtitle>Délais</Subtitle>
        <Field label="Durée maximale de séchage (jours)" value={drying} onChangeText={setDrying} keyboardType="number-pad" editable={s.can_edit} />
        <Field label="Délai pour saisir le poids final (jours)" value={result} onChangeText={setResult} keyboardType="number-pad" editable={s.can_edit} />
        <Field label="Premier rappel après (heures)" value={remind} onChangeText={setRemind} keyboardType="number-pad" editable={s.can_edit} />
        <Muted>Les rappels suivants sont espacés : 2 fois, 4 fois plus tard… au maximum une fois par semaine.</Muted>
        <Field label="Transmettre à la direction après (heures)" value={escalate} onChangeText={setEscalate} keyboardType="number-pad" editable={s.can_edit} />
        <Muted>{s.rules_note}</Muted>
      </Card>
      <Card>
        <Subtitle>Catégories actives dans l’entreprise</Subtitle>
        {COMPANY_CATEGORIES.map((c) => (
          <Toggle key={c} label={CATEGORY_LABELS[c]} value={!off.includes(c)} onChange={(v) => setOff(flip(off, c, !v))} disabled={!s.can_edit} />
        ))}
        <Muted>La sécurité ne peut pas être désactivée pour l’entreprise.</Muted>
      </Card>
      <Card>
        <Subtitle>Canaux externes</Subtitle>
        <Muted>Aucun prestataire n’est configuré par défaut. Sans prestataire, l’envoi est noté « Échec : aucun prestataire configuré ». Les clés secrètes du prestataire se placent uniquement sur le serveur, jamais ici.</Muted>
        {(['sms', 'email', 'whatsapp'] as const).map((c) => (
          <View key={c}>
            <Toggle label={c === 'sms' ? 'SMS' : c === 'email' ? 'E-mail' : 'WhatsApp'} value={ext.includes(c)} onChange={(v) => setExt(flip(ext, c, v))} disabled={!s.can_edit} />
            {ext.includes(c) ? <Field label="Nom du prestataire" value={providers[c]} onChangeText={(t) => setProviders({ ...providers, [c]: t })} editable={s.can_edit} /> : null}
          </View>
        ))}
      </Card>
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      {s.can_edit ? <Button label="Enregistrer les règles" onPress={() => void save()} loading={busy} /> : null}
      <Card>
        <Subtitle>Toutes les alertes automatiques</Subtitle>
        {NOTIFICATION_RULES.map((r) => (
          <View key={r.code} style={{ paddingVertical: spacing.xs, borderBottomWidth: 1, borderBottomColor: colors.border, gap: 2 }}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>{r.label}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
              <Tag label={CATEGORY_LABELS[r.category]} />
              <Tag label={PRIORITY_LABELS[r.priority]} tone={r.priority === 'info' ? 'info' : r.priority === 'attention' ? 'warning' : 'danger'} />
              <Tag label={r.trigger === 'event' ? 'Immédiate' : 'Contrôle régulier'} />
            </View>
            <Muted>Pour : {r.recipients}{r.setting ? ` · Réglage : ${r.setting}` : ''}</Muted>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
