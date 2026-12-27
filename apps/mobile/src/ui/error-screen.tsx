import { router, useSegments, type ErrorBoundaryProps } from 'expo-router';
import { useEffect } from 'react';
import { Text, View } from 'react-native';
import { reportError } from '../lib/report-error';
import { Button, Card, Muted, Screen, Title } from './components';
import { Icon } from './icon';
import { colors, font } from './theme';

/** Un écran en panne n'arrête jamais l'application : explication simple, nouvel essai, retour à l'accueil. Les saisies enregistrées sont gardées. */
export function ErrorScreen({ error, retry }: ErrorBoundaryProps) {
  // « achats/[id] » et non l'adresse complète : aucun identifiant n'est transmis.
  const screen = useSegments().join('/');
  useEffect(() => reportError(screen, error), [screen, error]);
  return (
    <Screen>
      <Card>
        <View style={{ alignItems: 'center', gap: 8 }}><Icon name="triangle-alert" size={44} color={colors.warning} /></View>
        <Title>Cet écran n’a pas pu s’afficher</Title>
        <Text style={{ color: colors.text, fontSize: font.body, lineHeight: 22 }}>Vos opérations déjà enregistrées sont gardées. Réessayez, ou revenez à l’accueil. Si le problème continue, contactez l’assistance avec le message ci-dessous.</Text>
        <Muted>{error.message.slice(0, 160)}</Muted>
        <Button label="🔄 Réessayer" onPress={() => void retry()} />
        <Button label="🏠 Retour à l’accueil" variant="secondary" onPress={() => { router.dismissTo('/'); void retry(); }} />
      </Card>
    </Screen>
  );
}
