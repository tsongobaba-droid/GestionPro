import { looksSecret, newId, searchHelp, TICKET_CATEGORIES, type TicketCategory } from '@cacao/core';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { useAction } from '../../../billing/components';
import { createTicket, pickSupportImage, techInfo } from '../../../services/support';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Field, ListItem, Muted, OnlineOnly, Screen, Subtitle, Toggle } from '../../../ui/components';
import { Select } from '../../../ui/pickers';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const TECH_LABELS: Record<string, string> = { app_version: 'Version', platform: 'Système', os_version: 'Version du système', device: 'Téléphone', screen: 'Écran', unsent: 'Opérations en attente' };

/** Nouvelle demande : catégorie, description, capture facultative, informations techniques avec accord. */
export default function NewTicket() {
  const { ecran } = useLocalSearchParams<{ ecran?: string }>();
  const { companyId, userId, can } = useActiveCompany();
  const { isOnline, unsent } = useSync();
  const [id] = useState(() => newId());
  const [category, setCategory] = useState<TicketCategory | ''>('');
  const [f, setF] = useState({ subject: '', description: '', steps: '' });
  const [image, setImage] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const act = useAction();
  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const problem = category !== '' && category !== 'training' && category !== 'suggestion';
  const tech = techInfo(ecran, unsent);
  const secret = looksSecret(`${f.subject} ${f.description} ${f.steps}`);
  const ideas = f.subject.trim().length > 3 ? searchHelp(can, f.subject, 3).filter((h) => h.score >= 4) : [];
  const valid = category !== '' && f.subject.trim().length >= 3 && f.description.trim().length >= 10 && !secret;
  const send = () => act.run(() => createTicket(companyId, { id, category, ...f, steps: problem ? f.steps : '', attachment: image, tech_consent: problem && consent, tech: problem && consent ? tech : null }), 'Demande envoyée.')
    .then((ok) => { if (ok) router.replace(`/assistance/${id}` as Href); });
  return (
    <Screen>
      <Card>
        <Subtitle>Votre demande</Subtitle>
        <Select options={(Object.keys(TICKET_CATEGORIES) as TicketCategory[]).map((c) => ({ value: c, label: TICKET_CATEGORIES[c] }))} value={category as TicketCategory} onChange={setCategory} placeholder="Choisir le type de demande" />
        <Field label="Titre" value={f.subject} onChangeText={(v) => setF({ ...f, subject: v })} maxLength={120} placeholder="Ex. Mon achat n’est pas envoyé" />
        {ideas.length ? <Muted>Ces réponses peuvent vous aider tout de suite :</Muted> : null}
        {ideas.map((h) => <ListItem key={h.id} icon="lightbulb" title={h.title} subtitle={h.type === 'answer' ? h.text : null} onPress={h.type === 'article' ? () => router.push(`/aide/${h.id}` as Href) : undefined} />)}
        <Field label={category === 'training' ? 'Qui faut-il former, et sur quoi ?' : category === 'suggestion' ? 'Votre idée' : 'Que se passe-t-il ?'} value={f.description} onChangeText={(v) => setF({ ...f, description: v })} multiline maxLength={3000} />
        {problem ? <Field label="Que faisiez-vous juste avant ? (facultatif)" value={f.steps} onChangeText={(v) => setF({ ...f, steps: v })} multiline maxLength={800} /> : null}
        {secret ? <Banner kind="error">Ce texte semble contenir un mot de passe ou une clé. Effacez-le : KING TECH SOLUTIONS ne vous le demandera jamais.</Banner> : null}
      </Card>
      <Card>
        <Subtitle>Capture d’écran (facultatif)</Subtitle>
        <Muted>Cachez les montants ou les noms que vous ne voulez pas montrer.</Muted>
        {image ? <Banner kind="success">Image ajoutée.</Banner> : null}
        <Button label={image ? 'Changer l’image' : '📷 Ajouter une image'} variant="secondary" loading={act.busy} onPress={() => void act.run(async () => { const p = await pickSupportImage(userId); if (p) setImage(p); return p ? 'Image prête.' : 'Aucune image choisie.'; })} />
        {image ? <Button label="Ne pas joindre l’image" variant="link" onPress={() => setImage(null)} /> : null}
      </Card>
      {problem ? (
        <Card>
          <Toggle label="Joindre les informations techniques" value={consent} onChange={setConsent} hint="Elles aident à trouver la panne. Rien n’est envoyé sans votre accord." />
          <Muted>{Object.entries(tech).map(([k, v]) => `${TECH_LABELS[k] ?? k} : ${v}`).join(' · ')}</Muted>
        </Card>
      ) : null}
      {act.banner}
      <Button label="Envoyer la demande" loading={act.busy} disabled={!valid} onPress={() => void send()} />
    </Screen>
  );
}
