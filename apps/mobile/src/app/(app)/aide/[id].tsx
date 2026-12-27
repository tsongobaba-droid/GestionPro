import { articleById, articlesFor } from '@cacao/core';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Text, View } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import { tx } from '../../../i18n/translate';
import { Button, Card, Denied, Empty, Screen, Subtitle, Title } from '../../../ui/components';
import { Icon } from '../../../ui/icon';
import { colors, font, spacing } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const Body = ({ children }: { children: string }) => <Text style={{ flex: 1, color: colors.text, fontSize: font.body + 1, lineHeight: 24 }}>{tx(children)}</Text>;
const Row = ({ mark, text }: { mark: React.ReactNode; text: string }) => (
  <View style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start', paddingVertical: spacing.xs }}>{mark}<Body>{text}</Body></View>
);

/** Un chapitre du mode d'emploi. */
export default function ArticleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { can } = useActiveCompany();
  const a = articleById(id);
  if (!a) return <Screen><Empty icon="book-open" title="Ce chapitre n’existe pas" action="Retour à l’aide" onAction={() => router.replace('/aide')} /></Screen>;
  if (!articlesFor(can).includes(a)) return <Denied />;
  return (
    <Screen>
      <Title>{a.title}</Title>
      <Card>
        <Row mark={<Icon name="target" size={22} />} text={a.purpose} />
        <Row mark={<Icon name="calendar" size={22} />} text={a.when} />
        <Row mark={<Icon name="map" size={22} />} text={a.access} />
      </Card>
      <Card>
        <Subtitle>Étapes</Subtitle>
        {a.steps.map((s, i) => (
          <Row key={s} text={s} mark={<View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: colors.cacao, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: colors.white, fontWeight: '800' }}>{i + 1}</Text></View>} />
        ))}
      </Card>
      <Card>
        <Subtitle>À renseigner</Subtitle>
        {a.fields.map((s) => <Row key={s} mark={<Icon name="square-pen" size={20} />} text={s} />)}
      </Card>
      <Card>
        <Subtitle>Résultat attendu</Subtitle>
        <Row mark={<Icon name="circle-check" size={22} color={colors.green} />} text={a.result} />
      </Card>
      <Card>
        <Subtitle>Erreurs à éviter</Subtitle>
        {a.mistakes.map((s) => <Row key={s} mark={<Icon name="triangle-alert" size={20} color={colors.warning} />} text={s} />)}
      </Card>
      <Button label="Je n’ai pas trouvé ma réponse" variant="secondary" onPress={() => router.push(`/assistance/nouvelle?ecran=${encodeURIComponent(`/aide/${a.id}`)}` as Href)} />
    </Screen>
  );
}
