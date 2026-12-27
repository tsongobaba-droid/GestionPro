import { looksSecret, newId, TICKET_CATEGORIES } from '@cacao/core';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { RemoteState, useAction, useRpc } from '../../../billing/components';
import { confirmTicket, pickSupportImage, replyTicket, type Ticket } from '../../../services/support';
import { Thread, TicketTag } from '../../../support/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, Screen, Subtitle, Title } from '../../../ui/components';
import { formatDateTime } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const SCORES = ['1', '2', '3', '4', '5'].map((v) => ({ value: v, label: v }));

/** Suivi d'une demande : échange, confirmation de la résolution, réouverture, note. */
export default function TicketScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { userId } = useActiveCompany();
  const { isOnline } = useSync();
  const remote = useRpc<Ticket>('support_ticket_get', { p_id: id });
  const act = useAction(remote.reload);
  const [body, setBody] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [replyId, setReplyId] = useState(() => newId());
  const [score, setScore] = useState('');
  const [comment, setComment] = useState('');
  const t = remote.data;
  if (!isOnline || !t) return <RemoteState remote={remote} />;
  const secret = looksSecret(body);
  const send = () => act.run(() => replyTicket(t.id, replyId, body, image), 'Message envoyé.').then((ok) => { if (ok) { setBody(''); setImage(null); setReplyId(newId()); } });
  return (
    <Screen>
      <Title>{t.subject}</Title>
      <Card>
        <TicketTag status={t.status} />
        <Muted>{`${t.number} · ${TICKET_CATEGORIES[t.category]} · envoyée le ${formatDateTime(t.created_at)}`}</Muted>
        {t.target_hours && t.status === 'new' ? <Muted>{`Objectif de première réponse : ${t.target_hours} h. C’est un objectif, pas une garantie.`}</Muted> : null}
        {t.status === 'waiting' ? <Banner kind="warning">KING TECH SOLUTIONS attend votre réponse.</Banner> : null}
      </Card>
      <Card><Thread messages={t.messages} side="user" /></Card>
      {act.banner}
      {t.mine && t.status === 'resolved' ? (
        <Card>
          <Subtitle>Le problème est-il réglé ?</Subtitle>
          <Muted>Votre note de 1 (mauvais) à 5 (très bien), facultative :</Muted>
          <Choice options={SCORES} value={score} onChange={setScore} />
          <Field label="Commentaire (facultatif)" value={comment} onChangeText={setComment} maxLength={500} />
          <Button label="Oui, c’est réglé" loading={act.busy} onPress={() => void act.run(() => confirmTicket(t.id, true, score ? Number(score) : null, comment), 'Merci. La demande est fermée.')} />
          <Button label="Non, le problème continue" variant="secondary" disabled={act.busy} onPress={() => void act.run(() => confirmTicket(t.id, false, null, ''), 'La demande est rouverte. Expliquez ce qui ne va pas.')} />
        </Card>
      ) : null}
      {t.status === 'closed' ? <Muted>{`Demande fermée${t.score ? ` · votre note : ${t.score} sur 5` : ''}. Pour un nouveau problème, créez une nouvelle demande.`}</Muted> : t.mine ? (
        <Card>
          <Subtitle>Ajouter un message</Subtitle>
          <Field label="Message" value={body} onChangeText={setBody} multiline maxLength={4000} />
          {secret ? <Banner kind="error">Ce texte semble contenir un mot de passe ou une clé. Effacez-le.</Banner> : null}
          <Button label={image ? 'Image ajoutée' : '📷 Ajouter une image'} variant="link" onPress={() => void act.run(async () => { const p = await pickSupportImage(userId); if (p) setImage(p); return p ? 'Image prête : envoyez votre message.' : 'Aucune image choisie.'; })} />
          <Button label="Envoyer" loading={act.busy} disabled={!body.trim() || secret} onPress={() => void send()} />
          {t.status !== 'resolved' ? <Button label="Mon problème est réglé : fermer" variant="link" onPress={() => void act.run(() => confirmTicket(t.id, true, null, ''), 'La demande est fermée.')} /> : null}
        </Card>
      ) : null}
    </Screen>
  );
}
