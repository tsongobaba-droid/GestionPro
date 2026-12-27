import { plain } from '@cacao/core';
import { useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { useActiveCompany } from '../../auth/session-context';
import type { Overview } from '../../billing/api';
import { useAction, useRpc } from '../../billing/components';
import { tx } from '../../i18n/translate';
import { useSync } from '../../sync/sync-context';
import { Button, Card, Empty, Field, Muted, Screen, Subtitle } from '../../ui/components';
import { Icon } from '../../ui/icon';
import { colors, font, spacing } from '../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../ui/error-screen';

const FAQ: { q: string; a: string }[] = [
  { q: 'Comment enregistrer un achat ?', a: 'Sur l’accueil, touchez « Nouvelle opération », puis « Nouvel achat ». Choisissez le fournisseur, entrez le poids et le prix : le total se calcule tout seul.' },
  { q: 'Je n’ai pas Internet, que se passe-t-il ?', a: 'Continuez à travailler. Vos opérations restent sur le téléphone avec la mention « pas encore envoyé ». Elles partent dès le retour d’Internet.' },
  { q: 'Que veut dire « pas encore envoyé » ?', a: 'L’opération est gardée sur le téléphone, mais le serveur ne l’a pas encore vérifiée. Elle est définitive seulement après l’envoi.' },
  { q: 'Une opération a été refusée, que faire ?', a: 'Ouvrez Profil, puis Synchronisation. Le motif est indiqué. Corrigez, puis enregistrez de nouveau.' },
  { q: 'Quelle différence entre poids théorique, estimé et réel ?', a: 'Théorique : calculé avec l’humidité. Estimé : corrigé par vos anciens séchages. Réel : le poids que vous avez pesé après le séchage. Seul le poids réel compte dans le stock.' },
  { q: 'Pourquoi un prix est-il refusé ?', a: 'Votre entreprise a fixé un prix maximum. Au-dessus, il faut une justification et l’accord du responsable.' },
  { q: 'Je ne vois pas un menu', a: 'Chaque personne voit seulement ce que son rôle et la formule de l’entreprise permettent. Demandez au propriétaire.' },
  { q: 'J’ai perdu mon téléphone', a: 'Prévenez tout de suite votre responsable. Il ouvre Profil, Sécurité et appareils, puis « Révoquer » : le téléphone ne peut plus rien lire.' },
];

/** Aide : réponses simples, lisibles sans Internet, puis contact de l'assistance (Prompt 15 §13). */
export default function HelpScreen() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const contact = useRpc<Overview>('billing_overview', { p_company: companyId }).data?.settings;
  const act = useAction();
  const list = FAQ.filter((f) => plain(`${f.q} ${f.a}`).includes(plain(q)));
  const link = (url: string) => void act.run(async () => { await Linking.openURL(url).catch(() => { throw new Error('Impossible d’ouvrir l’application demandée sur ce téléphone.'); }); }, 'Ouverture…');
  return (
    <Screen>
      <Field label="Quelle est votre question ?" value={q} onChangeText={setQ} placeholder="Ex. Internet, prix, téléphone perdu" />
      <Card>
        <Subtitle>Questions fréquentes</Subtitle>
        {list.length === 0 ? <Empty icon="search" title="Pas de réponse à cette question" text="Contactez l’assistance ci-dessous." /> : null}
        {list.map((f) => (
          <Pressable key={f.q} accessibilityRole="button" accessibilityState={{ expanded: open === f.q }} onPress={() => setOpen(open === f.q ? null : f.q)}
                     style={{ paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border, gap: spacing.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <Text style={{ flex: 1, color: colors.text, fontWeight: '700', fontSize: font.body + 1 }}>{tx(f.q)}</Text>
              <Icon name={open === f.q ? 'chevron-up' : 'chevron-down'} size={20} color={colors.muted} />
            </View>
            {open === f.q ? <Text style={{ color: colors.text, fontSize: font.body, lineHeight: 22 }}>{tx(f.a)}</Text> : null}
          </Pressable>
        ))}
      </Card>
      <Card>
        <Subtitle>Nous joindre</Subtitle>
        {contact?.seller_phone ? <Button label={`📞 ${contact.seller_phone}`} variant="secondary" onPress={() => link(`tel:${contact.seller_phone?.replace(/\s/g, '')}`)} /> : null}
        {contact?.seller_email ? <Button label={`✉️ ${contact.seller_email}`} variant="secondary" onPress={() => link(`mailto:${contact.seller_email}`)} /> : null}
        {!contact?.seller_phone && !contact?.seller_email ? <Muted>{isOnline ? 'Les coordonnées de KING TECH SOLUTIONS ne sont pas encore publiées.' : 'Les coordonnées s’afficheront avec Internet.'}</Muted> : null}
        {act.banner}
      </Card>
    </Screen>
  );
}
