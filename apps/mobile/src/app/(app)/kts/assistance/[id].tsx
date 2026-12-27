import { newId, TICKET_CATEGORIES, TICKET_PRIORITY, TICKET_STATUS, type TicketPriority, type TicketStatus } from '@cacao/core';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { KeyValue, RemoteState, useAction, useRpc } from '../../../../billing/components';
import { adminReply, adminUpdate, type AdminTicket, type SupportConfig } from '../../../../services/support';
import { Thread, TicketTag } from '../../../../support/components';
import { useSync } from '../../../../sync/sync-context';
import { Button, Card, Choice, Field, Muted, Screen, Subtitle, Title, Toggle } from '../../../../ui/components';
import { formatDateTime } from '../../../../ui/format';
import { Select } from '../../../../ui/pickers';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

const AFTER = [{ value: 'in_progress', label: 'En cours' }, { value: 'waiting', label: 'Attendre sa réponse' }, { value: 'resolved', label: 'Résolu' }] as const;
const EVENT: Record<string, string> = { created: 'Demande reçue', status: 'Statut', priority: 'Priorité', assigned: 'Affectation', reopened: 'Rouverte', scored: 'Note du client' };
const labelOf = (kind: string, v: string | null) => (v === null ? '' : kind === 'status' || kind === 'reopened' ? TICKET_STATUS[v as TicketStatus] : kind === 'priority' ? TICKET_PRIORITY[v as TicketPriority] : kind === 'created' ? '' : v);

/** Traitement d'une demande par KING TECH SOLUTIONS. */
export default function KtsTicket() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { isOnline } = useSync();
  const remote = useRpc<AdminTicket>('support_ticket_get', { p_id: id });
  const config = useRpc<SupportConfig>('admin_support_config').data;
  const act = useAction(remote.reload);
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const [after, setAfter] = useState<(typeof AFTER)[number]['value']>('waiting');
  const [replyId, setReplyId] = useState(() => newId());
  const t = remote.data;
  if (!isOnline || !t?.events) return <RemoteState remote={remote} />;
  const update = (data: Record<string, unknown>) => void act.run(() => adminUpdate(t.id, data), 'Demande mise à jour.');
  const send = () => act.run(() => adminReply(t.id, replyId, body, internal, internal ? null : after), internal ? 'Note enregistrée.' : 'Réponse envoyée.').then((ok) => { if (ok) { setBody(''); setReplyId(newId()); } });
  return (
    <Screen>
      <Title>{t.subject}</Title>
      <Card>
        <TicketTag status={t.status} />
        <KeyValue label="Numéro" value={t.number} />
        <KeyValue label="Entreprise" value={t.company} />
        <KeyValue label="Demandeur" value={t.author ?? '—'} />
        <KeyValue label="Catégorie" value={TICKET_CATEGORIES[t.category]} />
        <KeyValue label="Reçue le" value={formatDateTime(t.created_at)} />
        <KeyValue label="Première réponse" value={t.first_reply_at ? formatDateTime(t.first_reply_at) : 'pas encore'} />
        {t.resolved_at ? <KeyValue label="Résolue le" value={formatDateTime(t.resolved_at)} /> : null}
        {t.score ? <KeyValue label="Note du client" value={`${t.score} sur 5${t.score_comment ? ` — ${t.score_comment}` : ''}`} /> : null}
        {t.tech ? <Muted>{`Informations techniques (jointes avec accord) : ${Object.entries(t.tech).map(([k, v]) => `${k} ${v}`).join(' · ')}`}</Muted> : null}
        <Muted>Vous voyez seulement cette demande, pas les données de l’entreprise. Pour un diagnostic, demandez l’accord du propriétaire depuis sa fiche client.</Muted>
      </Card>
      <Card><Thread messages={t.messages} side="support" /></Card>
      {act.banner}
      {t.status !== 'closed' ? (
        <Card>
          <Subtitle>{internal ? 'Note interne' : 'Répondre'}</Subtitle>
          <Field label="Message" value={body} onChangeText={setBody} multiline maxLength={4000} />
          <Toggle label="Note interne (le client ne la voit pas)" value={internal} onChange={setInternal} />
          {internal ? null : <><Muted>Après l’envoi, la demande passe à :</Muted><Choice options={AFTER} value={after} onChange={setAfter} /></>}
          <Button label={internal ? 'Enregistrer la note' : 'Envoyer la réponse'} loading={act.busy} disabled={!body.trim()} onPress={() => void send()} />
        </Card>
      ) : null}
      <Card>
        <Subtitle>Suivi</Subtitle>
        <Muted>Responsable :</Muted>
        <Select options={[{ value: '', label: 'Non affectée' }, ...(config?.agents ?? []).map((a) => ({ value: a.id, label: a.name }))]} value={t.assigned_to ?? ''} onChange={(v) => update({ assigned_to: v })} />
        <Muted>Priorité :</Muted>
        <Choice options={(Object.keys(TICKET_PRIORITY) as TicketPriority[]).map((p) => ({ value: p, label: TICKET_PRIORITY[p] }))} value={t.priority} onChange={(v) => update({ priority: v })} />
        {t.status === 'closed' || t.status === 'resolved'
          ? <Button label="Rouvrir la demande" variant="secondary" disabled={act.busy} onPress={() => update({ status: 'in_progress' })} />
          : <Button label="Marquer comme résolue" variant="secondary" disabled={act.busy} onPress={() => update({ status: 'resolved' })} />}
        <Button label="Ouvrir la fiche du client" variant="link" onPress={() => router.push(`/kts/client/${t.company_id}` as Href)} />
      </Card>
      <Card>
        <Subtitle>Historique</Subtitle>
        {t.events.map((e, i) => <Muted key={`${e.at}-${i}`}>{`${formatDateTime(e.at)} · ${EVENT[e.kind] ?? e.kind} ${[labelOf(e.kind, e.old), labelOf(e.kind, e.new)].filter(Boolean).join(' → ')}${e.actor ? ` · ${e.actor}` : ''}`}</Muted>)}
      </Card>
    </Screen>
  );
}
