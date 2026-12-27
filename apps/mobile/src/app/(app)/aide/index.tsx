import { ANSWERS, articlesFor, HELP_TOPICS, helpForScreen, searchHelp, type HelpTopic } from '@cacao/core';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { Linking } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import type { Overview } from '../../../billing/api';
import { useAction, useRpc } from '../../../billing/components';
import { Answer } from '../../../support/components';
import { useSync } from '../../../sync/sync-context';
import { Button, Card, Empty, Field, ListItem, Muted, Screen, Subtitle } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const TOPIC_ICON: Record<HelpTopic, string> = {
  start: 'sprout', buying: 'shopping-cart', drying: 'sun', stock: 'warehouse', sales: 'handshake', money: 'wallet', team: 'users', decide: 'brain', account: 'smartphone',
};

/** Centre d'aide : aide de l'écran, recherche, mode d'emploi, formation, réponses et demandes. Lisible sans Internet. */
export default function HelpScreen() {
  const { companyId, can } = useActiveCompany();
  const { ecran } = useLocalSearchParams<{ ecran?: string }>();
  const { isOnline } = useSync();
  const [q, setQ] = useState('');
  const [topic, setTopic] = useState<HelpTopic | null>(null);
  const contact = useRpc<Overview>('billing_overview', { p_company: companyId }).data?.settings;
  const act = useAction();
  const here = helpForScreen(can, ecran ?? '');
  const hits = searchHelp(can, q);
  const articles = articlesFor(can);
  const go = (h: string) => () => router.push(h as Href);
  const more = (id: string) => (articles.some((a) => a.id === id) ? router.push(`/aide/${id}` as Href) : undefined);
  const ask = go(`/assistance/nouvelle${ecran ? `?ecran=${encodeURIComponent(ecran)}` : ''}`);
  const link = (url: string) => void act.run(async () => { await Linking.openURL(url).catch(() => { throw new Error('Impossible d’ouvrir l’application demandée sur ce téléphone.'); }); }, 'Ouverture…');
  return (
    <Screen>
      <Field label="Quelle est votre question ?" value={q} onChangeText={setQ} placeholder="Ex. avance, prix refusé, téléphone perdu" />
      {q.trim().length > 2 ? (
        <Card>
          <Subtitle>Résultats</Subtitle>
          {hits.length === 0 ? <Empty icon="search" title="Pas de réponse à cette question" text="Essayez un autre mot, ou écrivez à l’assistance." action="Demander de l’aide" onAction={ask} /> : null}
          {hits.map((h) => {
            const answer = h.type === 'answer' ? ANSWERS.find((a) => a.id === h.id) : undefined;
            return answer ? <Answer key={h.id} a={answer} onMore={more} /> : <ListItem key={h.id} icon="book-open" title={h.title} subtitle={h.text} onPress={go(`/aide/${h.id}`)} />;
          })}
        </Card>
      ) : (
        <>
          {here.articles.length + here.answers.length > 0 ? (
            <Card>
              <Subtitle>Aide de cet écran</Subtitle>
              {here.articles.map((a) => <ListItem key={a.id} icon="book-open" title={a.title} subtitle={a.purpose} onPress={go(`/aide/${a.id}`)} />)}
              {here.answers.map((a) => <Answer key={a.id} a={a} onMore={more} />)}
            </Card>
          ) : null}
          <Card>
            <ListItem icon="medal" title="Se former pas à pas" subtitle="Leçons et exercices pour votre métier" onPress={go('/aide/formation')} />
            <ListItem icon="message-circle" title="Mes demandes d’assistance" subtitle="Réponses de KING TECH SOLUTIONS" onPress={go('/assistance')} />
            <ListItem icon="sparkles" title="Nouveautés" subtitle="Ce qui change dans chaque version" onPress={go('/aide/nouveautes')} />
          </Card>
          <Card>
            <Subtitle>Mode d’emploi</Subtitle>
            {(Object.keys(HELP_TOPICS) as HelpTopic[]).map((t) => {
              const list = articles.filter((a) => a.topic === t);
              if (!list.length) return null;
              return [
                <ListItem key={t} icon={TOPIC_ICON[t]} title={HELP_TOPICS[t]} subtitle={topic === t ? 'Toucher pour fermer' : `${list.length} chapitre(s)`} onPress={() => setTopic(topic === t ? null : t)} />,
                ...(topic === t ? list.map((a) => <ListItem key={a.id} title={a.title} subtitle={a.purpose} onPress={go(`/aide/${a.id}`)} />) : []),
              ];
            })}
          </Card>
          <Card>
            <Subtitle>Questions fréquentes</Subtitle>
            {ANSWERS.filter((a) => a.kind === 'faq').map((a) => <Answer key={a.id} a={a} onMore={more} />)}
          </Card>
          <Card>
            <Subtitle>Messages d’erreur</Subtitle>
            {ANSWERS.filter((a) => a.kind === 'error').map((a) => <Answer key={a.id} a={a} onMore={more} />)}
          </Card>
        </>
      )}
      <Card>
        <Subtitle>Nous joindre</Subtitle>
        <Button label="Demander de l’aide" onPress={ask} />
        {contact?.seller_phone ? <Button label={`📞 ${contact.seller_phone}`} variant="secondary" onPress={() => link(`tel:${contact.seller_phone?.replace(/\s/g, '')}`)} /> : null}
        {contact?.seller_email ? <Button label={`✉️ ${contact.seller_email}`} variant="secondary" onPress={() => link(`mailto:${contact.seller_email}`)} /> : null}
        {!contact?.seller_phone && !contact?.seller_email ? <Muted>{isOnline ? 'Le téléphone et l’e-mail de KING TECH SOLUTIONS ne sont pas encore publiés.' : 'Le téléphone et l’e-mail s’afficheront avec Internet.'}</Muted> : null}
        {act.banner}
      </Card>
    </Screen>
  );
}
