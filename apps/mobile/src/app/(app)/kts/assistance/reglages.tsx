import { TICKET_CATEGORIES, TICKET_PRIORITY, type TicketCategory, type TicketPriority } from '@cacao/core';
import { useState } from 'react';
import { RemoteState, useAction, useRpc } from '../../../../billing/components';
import { saveSupportSettings, type Hours, type SupportConfig } from '../../../../services/support';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Field, Muted, Screen, Subtitle, Toggle } from '../../../../ui/components';
import { Select } from '../../../../ui/pickers';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

const LEVELS = Object.keys(TICKET_PRIORITY) as TicketPriority[];
const CATEGORIES = Object.keys(TICKET_CATEGORIES) as TicketCategory[];
const text = (h: Hours) => Object.fromEntries(LEVELS.map((l) => [l, h[l] === null || h[l] === undefined ? '' : String(h[l])])) as Record<TicketPriority, string>;
const okInt = (v: string, max: number) => v.trim() === '' || (/^\d{1,4}$/.test(v.trim()) && Number(v) >= 1 && Number(v) <= max);
const toHours = (h: Record<TicketPriority, string>) => Object.fromEntries(LEVELS.map((l) => [l, h[l].trim() === '' ? null : Number(h[l])]));

/** Priorités et objectifs de délai. Un objectif n'est jamais présenté comme une promesse. */
export default function KtsSupportSettings() {
  const { isOnline } = useSync();
  const remote = useRpc<SupportConfig>('admin_support_config');
  if (!isOnline || !remote.data) return <RemoteState remote={remote} />;
  return <SettingsForm s={remote.data.settings} />;
}

function SettingsForm({ s }: { s: SupportConfig['settings'] }) {
  const [reply, setReply] = useState(text(s.first_reply_hours));
  const [solve, setSolve] = useState(text(s.resolution_hours));
  const [priority, setPriority] = useState(s.default_priority);
  const [show, setShow] = useState(s.show_targets);
  const [close, setClose] = useState(s.auto_close_days ? String(s.auto_close_days) : '');
  const act = useAction();
  const valid = LEVELS.every((l) => okInt(reply[l], 8760) && okInt(solve[l], 8760)) && okInt(close, 365);
  const save = () => void act.run(() => saveSupportSettings({ first_reply_hours: toHours(reply), resolution_hours: toHours(solve), default_priority: priority, show_targets: show, auto_close_days: close.trim() === '' ? null : Number(close) }), 'Réglages enregistrés.');
  return (
    <Screen>
      <Card>
        <Subtitle>Première réponse, en heures</Subtitle>
        <Muted>Vide = pas d’objectif. Fixez seulement ce que votre équipe peut vraiment tenir.</Muted>
        {LEVELS.map((l) => <Field key={l} label={`Priorité ${TICKET_PRIORITY[l].toLowerCase()}`} value={reply[l]} onChangeText={(v) => setReply({ ...reply, [l]: v })} keyboardType="number-pad" />)}
      </Card>
      <Card>
        <Subtitle>Résolution, en heures</Subtitle>
        {LEVELS.map((l) => <Field key={l} label={`Priorité ${TICKET_PRIORITY[l].toLowerCase()}`} value={solve[l]} onChangeText={(v) => setSolve({ ...solve, [l]: v })} keyboardType="number-pad" />)}
      </Card>
      <Card>
        <Toggle label="Montrer l’objectif de réponse aux clients" value={show} onChange={setShow} />
        {show ? <Banner kind="warning">Les clients verront cet objectif. Vérifiez que vous pouvez le tenir.</Banner> : null}
        <Field label="Fermer une demande résolue après … jours sans réponse (vide = jamais)" value={close} onChangeText={setClose} keyboardType="number-pad" />
      </Card>
      <Card>
        <Subtitle>Priorité de départ par catégorie</Subtitle>
        {CATEGORIES.map((c) => [<Muted key={`${c}-l`}>{TICKET_CATEGORIES[c]}</Muted>, <Select key={c} options={LEVELS.map((l) => ({ value: l, label: TICKET_PRIORITY[l] }))} value={priority[c] ?? 'normal'} onChange={(v) => setPriority({ ...priority, [c]: v })} />])}
      </Card>
      {act.banner}
      <Button label="Enregistrer" loading={act.busy} disabled={!valid} onPress={save} />
    </Screen>
  );
}
