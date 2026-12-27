import { useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';
import { useSession } from '../../auth/session-context';
import { useAction, useRpc } from '../../billing/components';
import { rpc } from '../../lib/api';
import { LEGAL, LEGAL_VERSION } from '../../security/legal';
import { Button, Card, Muted, Screen, Subtitle, Tag, Title } from '../../ui/components';
import { formatDate } from '../../ui/format';
import { colors } from '../../ui/theme';

/** Politique de confidentialité et conditions d'utilisation, lisibles avant l'inscription et sans Internet. */
export default function LegalScreen() {
  const { doc } = useLocalSearchParams<{ doc: string }>();
  const { session } = useSession();
  const kind = doc === 'terms' ? 'terms' : 'privacy';
  const d = LEGAL[kind];
  return (
    <Screen>
      <Title>{d.title}</Title>
      <Muted>Version {LEGAL_VERSION}</Muted>
      {d.sections.map((s) => (
        <Card key={s.title}>
          <Subtitle>{s.title}</Subtitle>
          <Text style={{ color: colors.text, lineHeight: 21 }}>{s.text}</Text>
        </Card>
      ))}
      {session ? <Acceptance doc={kind} /> : null}
    </Screen>
  );
}

/** Accord de la personne connectée (utile aux comptes créés par un responsable). */
function Acceptance({ doc }: { doc: 'privacy' | 'terms' }) {
  const status = useRpc<Record<string, string>>('legal_status');
  const act = useAction(status.reload);
  if (!status.data) return null;
  const at = status.data[`${doc}:${LEGAL_VERSION}`];
  return (
    <Card>
      {at ? <Tag label={`Accepté le ${formatDate(at)}`} tone="success" /> : (
        <Button label="J’ai lu et j’accepte" loading={act.busy} onPress={() => void act.run(() => rpc('legal_accept', { p_document: doc, p_version: LEGAL_VERSION }))} />
      )}
      {act.banner}
    </Card>
  );
}
