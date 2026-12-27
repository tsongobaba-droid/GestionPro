import { ACTION_LABELS, type LogRow } from '../../../billing/admin';
import { RemoteState, useRpc } from '../../../billing/components';
import { useSync } from '../../../sync/sync-context';
import { Card, ListItem, Muted, Screen, Subtitle } from '../../../ui/components';
import { formatDateTime } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Journal des actions de l'administration commerciale (non modifiable). */
export default function KtsLog() {
  const { isOnline } = useSync();
  const remote = useRpc<LogRow[]>('admin_billing_log', { p_limit: 200 });
  if (!isOnline || !remote.data) return <RemoteState remote={remote} />;
  return (
    <Screen>
      <Card>
        <Subtitle>Dernières actions</Subtitle>
        {remote.data.length === 0 ? <Muted>Aucune action.</Muted> : null}
        {remote.data.map((l) => (
          <ListItem key={l.id} title={ACTION_LABELS[l.action] ?? l.action}
                    subtitle={[formatDateTime(l.created_at), l.actor, l.company ?? l.target_id, typeof l.details.reason === 'string' ? l.details.reason : null].filter(Boolean).join(' · ')} />
        ))}
      </Card>
    </Screen>
  );
}
