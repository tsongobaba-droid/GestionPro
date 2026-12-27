import { INCIDENT_SEVERITIES, INCIDENT_STATUSES, type IncidentSeverity, type IncidentStatus } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Chips } from '../../../../analytics/components';
import { RemoteState, useAction, useRpc } from '../../../../billing/components';
import { rpc } from '../../../../lib/api';
import type { Incident, SecurityOverview } from '../../../../security/types';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Field, ListItem, Muted, Screen, Subtitle, Toggle } from '../../../../ui/components';
import { formatDateTime } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

/** Fiche d'incident (Prompt 14 §14) : gravité, comptes concernés, mesures, cause, personnes prévenues et suivi. */
export default function IncidentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { isOnline } = useSync();
  const remote = useRpc<SecurityOverview>('admin_security_overview');
  if (!isOnline || !remote.data) return <RemoteState remote={remote} />;
  const i = remote.data.incidents.find((x) => x.id === id);
  if (id !== 'nouveau' && !i) return <Screen><Banner kind="error">Incident introuvable.</Banner></Screen>;
  return <Screen><Form key={i?.id ?? 'new'} i={i ?? null} reload={remote.reload} /></Screen>;
}

function Form({ i, reload }: { i: Incident | null; reload: () => void }) {
  const [f, setF] = useState({ title: i?.title ?? '', description: i?.description ?? '', affected: i?.affected ?? '', measures: i?.measures ?? '', root_cause: i?.root_cause ?? '' });
  const [severity, setSeverity] = useState<IncidentSeverity>(i?.severity ?? 'important');
  const [status, setStatus] = useState<IncidentStatus>(i?.status ?? 'open');
  const [told, setTold] = useState(i?.people_notified ?? false);
  const [note, setNote] = useState('');
  const act = useAction(reload);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const save = () => act.run(() => rpc('admin_incident_save', { p_id: i?.id ?? null, p_note: note || null, p_data: { ...f, severity, status, people_notified: told, detected_at: i?.detected_at ?? '' } }), 'Incident enregistré.')
    .then((ok) => { if (ok) { setNote(''); if (!i) router.back(); } });
  return (
    <>
      <Card>
        <Subtitle>{i ? i.number : 'Nouvel incident'}</Subtitle>
        <Field label="Titre" value={f.title} onChangeText={set('title')} maxLength={160} />
        <Field label="Que s’est-il passé ?" value={f.description} onChangeText={set('description')} multiline maxLength={4000} />
        <Chips options={(Object.keys(INCIDENT_SEVERITIES) as IncidentSeverity[]).map((k) => ({ value: k, label: INCIDENT_SEVERITIES[k] }))} value={severity} onChange={setSeverity} />
        <Chips options={(Object.keys(INCIDENT_STATUSES) as IncidentStatus[]).map((k) => ({ value: k, label: INCIDENT_STATUSES[k] }))} value={status} onChange={setStatus} />
        <Field label="Comptes ou données concernés" value={f.affected} onChangeText={set('affected')} multiline />
        <Field label="Mesures prises" value={f.measures} onChangeText={set('measures')} multiline />
        <Field label="Cause" value={f.root_cause} onChangeText={set('root_cause')} multiline />
        <Toggle label="Personnes concernées prévenues" value={told} onChange={setTold} />
        <Field label="Ajouter une note de suivi" value={note} onChangeText={setNote} multiline maxLength={4000} />
        {act.banner}
        <Button label="Enregistrer" loading={act.busy} disabled={f.title.trim().length < 3 || f.description.trim().length < 3} onPress={() => void save()} />
      </Card>
      {i ? (
        <Card>
          <Subtitle>Suivi</Subtitle>
          {i.notes.length === 0 ? <Muted>Aucune note.</Muted> : null}
          {i.notes.map((n, k) => <ListItem key={k} title={n.body} subtitle={`${formatDateTime(n.created_at)} · ${n.author ?? ''}`} />)}
        </Card>
      ) : null}
    </>
  );
}
