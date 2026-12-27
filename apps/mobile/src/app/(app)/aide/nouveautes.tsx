import Constants from 'expo-constants';
import { listReleases, type AdminRelease } from '../../../services/releases';
import { useRemote } from '../../../lib/use-remote';
import { RemoteState } from '../../../billing/components';
import { useSync } from '../../../sync/sync-context';
import { Card, Muted, Screen, Subtitle } from '../../../ui/components';
import { formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Notes des versions publiées. */
export default function NewsScreen() {
  const { isOnline } = useSync();
  const remote = useRemote<AdminRelease[] | null>(listReleases, null);
  if (!isOnline || !remote.data) return <RemoteState remote={remote} />;
  const list = remote.data.filter((r) => r.published);
  return (
    <Screen>
      <Muted>Ce téléphone utilise la version {Constants.expoConfig?.version ?? 'inconnue'}.</Muted>
      {list.length === 0 ? <Card><Muted>Aucune nouveauté publiée pour l’instant.</Muted></Card> : null}
      {list.map((r) => (
        <Card key={r.version}>
          <Subtitle>{`Version ${r.version}`}</Subtitle>
          <Muted>{formatDate(r.released_on)}</Muted>
          <Muted>{r.notes}</Muted>
        </Card>
      ))}
    </Screen>
  );
}
