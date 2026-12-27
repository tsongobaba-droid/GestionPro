import {
  CATEGORY_LABELS, CHANNEL_LABELS, NOTIFICATION_CATEGORIES, NOTIFICATION_PRIORITIES, PRIORITY_LABELS, type NotificationCategory, type NotificationPriority,
} from '@cacao/core';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { useRemote } from '../../../lib/use-remote';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Loading, Muted, OnlineOnly, Screen, Subtitle, Toggle } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Prefs {
  disabled_categories: NotificationCategory[]; channels: Record<string, boolean>; quiet_start: string | null; quiet_end: string | null;
  push_min_priority: NotificationPriority; language: 'fr' | 'en'; external_consent: boolean; phone: string | null; email: string | null;
  company_external_channels: string[]; company_disabled_categories: string[]; push_registered: boolean;
}
const HOUR = /^([01]?\d|2[0-3]):[0-5]\d$/;

/** Préférences personnelles (Prompt 12 §8) : catégories, téléphone, heures calmes, canaux externes avec consentement. */
export default function NotificationPreferences() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const load = useCallback(() => rpc<Prefs>('notification_preferences_get', { p_company: companyId }), [companyId]);
  const remote = useRemote(load, null as Prefs | null);
  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  if (remote.error) return <Screen><Banner kind="error">{remote.error}</Banner></Screen>;
  if (!remote.data) return <Screen><Loading /></Screen>;
  return <PrefsForm initial={remote.data} companyId={companyId} />;
}

function PrefsForm({ initial, companyId }: { initial: Prefs; companyId: string }) {
  const [off, setOff] = useState<NotificationCategory[]>(initial.disabled_categories);
  const [push, setPush] = useState(initial.channels.push !== false);
  const [ext, setExt] = useState<Record<string, boolean>>({ sms: !!initial.channels.sms, email: !!initial.channels.email, whatsapp: !!initial.channels.whatsapp });
  const [quiet, setQuiet] = useState(!!initial.quiet_start);
  const [qs, setQs] = useState(initial.quiet_start ?? '21:00');
  const [qe, setQe] = useState(initial.quiet_end ?? '06:00');
  const [min, setMin] = useState<NotificationPriority>(initial.push_min_priority);
  const [consent, setConsent] = useState(initial.external_consent);
  const [phone, setPhone] = useState(initial.phone ?? '');
  const [email, setEmail] = useState(initial.email ?? '');
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const toggle = (c: NotificationCategory, on: boolean) => setOff(on ? off.filter((x) => x !== c) : [...off, c]);
  async function save() {
    if (quiet && (!HOUR.test(qs) || !HOUR.test(qe))) { setMsg({ kind: 'error', text: 'Heures calmes : écrivez par exemple 21:00 et 06:00.' }); return; }
    setBusy(true);
    try {
      const text = await rpc<string>('notification_preferences_save', { p_company: companyId, p_data: {
        disabled_categories: off, channels: { push, ...ext }, quiet_start: quiet ? qs : '', quiet_end: quiet ? qe : '',
        push_min_priority: min, language: 'fr', external_consent: consent, phone, email } });
      setMsg({ kind: 'success', text });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen>
      <Card>
        <Subtitle>Catégories que je reçois</Subtitle>
        {NOTIFICATION_CATEGORIES.map((c) => (
          <Toggle key={c} label={CATEGORY_LABELS[c]} value={!off.includes(c)} onChange={(v) => toggle(c, v)}
                  disabled={initial.company_disabled_categories.includes(c)}
                  hint={c === 'security' ? 'Les alertes critiques de sécurité (rôle, permissions, compte) restent toujours affichées.'
                    : initial.company_disabled_categories.includes(c) ? 'Désactivée par l’entreprise.' : undefined} />
        ))}
      </Card>
      <Card>
        <Subtitle>📱 Sur le téléphone</Subtitle>
        <Toggle label={CHANNEL_LABELS.push} value={push} onChange={setPush}
                hint={initial.push_registered ? 'Ce téléphone est enregistré.' : 'Disponible avec la version installée de l’application (pas dans Expo Go).'} />
        <Muted>Priorité minimale pour faire sonner le téléphone</Muted>
        <Choice options={NOTIFICATION_PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABELS[p] }))} value={min} onChange={setMin} />
        <Toggle label="Heures calmes (pas de sonnerie)" value={quiet} onChange={setQuiet} hint="Les alertes critiques sonnent quand même." />
        {quiet ? (
          <>
            <Field label="Début (HH:MM)" value={qs} onChangeText={setQs} keyboardType="numbers-and-punctuation" maxLength={5} />
            <Field label="Fin (HH:MM)" value={qe} onChangeText={setQe} keyboardType="numbers-and-punctuation" maxLength={5} />
          </>
        ) : null}
        <Muted>Les notifications restent toujours visibles dans l’application.</Muted>
      </Card>
      <Card>
        <Subtitle>✉️ SMS, e-mail, WhatsApp</Subtitle>
        {initial.company_external_channels.length === 0 ? (
          <Muted>Votre entreprise n’a pas encore activé ces canaux.</Muted>
        ) : (
          <>
            <Toggle label="J’accepte de recevoir les alertes importantes par ces canaux" value={consent} onChange={setConsent} />
            {(['sms', 'email', 'whatsapp'] as const).filter((c) => initial.company_external_channels.includes(c)).map((c) => (
              <Toggle key={c} label={CHANNEL_LABELS[c]} value={ext[c] ?? false} onChange={(v) => setExt({ ...ext, [c]: v })} disabled={!consent} />
            ))}
            {ext.sms || ext.whatsapp ? <Field label="Numéro de téléphone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="+243 …" /> : null}
            {ext.email ? <Field label="Adresse e-mail" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" /> : null}
            <Muted>Un envoi n’est marqué « confirmé » que lorsque le prestataire le confirme.</Muted>
          </>
        )}
      </Card>
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      <Button label="Enregistrer mes préférences" onPress={() => void save()} loading={busy} />
    </Screen>
  );
}
