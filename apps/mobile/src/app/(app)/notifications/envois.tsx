import { CHANNEL_LABELS, DELIVERY_LABELS, type Channel, type NotifDeliveryStatus } from '@cacao/core';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import { rpc } from '../../../lib/api';
import { useRemote } from '../../../lib/use-remote';
import { when } from '../../../notifications/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, Loading, Muted, OnlineOnly, Screen, Subtitle, Tag, Toggle } from '../../../ui/components';
import { colors, spacing } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Delivery {
  id: string; channel: Channel; status: NotifDeliveryStatus; attempts: number; provider: string | null; error: string | null;
  next_attempt_at: string | null; sent_at: string | null; confirmed_at: string | null; created_at: string; title: string; recipient: string;
}
const TONE: Record<NotifDeliveryStatus, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  pending: 'neutral', sent: 'info', confirmed: 'success', failed: 'danger', retry_scheduled: 'warning', skipped: 'neutral',
};

/** Historique des envois (Prompt 12 §13) : jamais « confirmé » sans confirmation du prestataire. */
export default function DeliveryHistory() {
  const { companyId, can } = useActiveCompany();
  const { isOnline, version } = useSync();
  const [all, setAll] = useState(false);
  const load = useCallback(async () => {
    void version;
    return rpc<Delivery[]>('notification_deliveries_list', { p_company: companyId, p_all: all });
  }, [companyId, all, version]);
  const remote = useRemote(load, [] as Delivery[]);
  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  return (
    <Screen>
      <Card>
        <Muted>Les notifications restent toujours visibles dans l’application. Cet historique concerne les envois sur le téléphone, par SMS, e-mail ou WhatsApp.</Muted>
        {can('notifications.deliveries') ? <Toggle label="Voir les envois de toute l’entreprise" value={all} onChange={setAll} /> : null}
      </Card>
      {remote.error ? <Banner kind="error">{remote.error}</Banner> : null}
      {remote.loading && !remote.data.length ? <Loading /> : null}
      <Card>
        <Subtitle>{remote.data.length} envoi(s)</Subtitle>
        {!remote.loading && remote.data.length === 0 ? <Muted>Aucun envoi pour l’instant.</Muted> : null}
        {remote.data.map((d) => (
          <View key={d.id} style={{ paddingVertical: spacing.xs, borderBottomWidth: 1, borderBottomColor: colors.border, gap: 2 }}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>{d.title}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
              <Tag label={CHANNEL_LABELS[d.channel]} />
              <Tag label={DELIVERY_LABELS[d.status]} tone={TONE[d.status]} />
              {d.attempts > 1 ? <Tag label={`${d.attempts} tentatives`} /> : null}
            </View>
            <Muted>
              {all ? `${d.recipient} · ` : ''}{when(d.created_at)}
              {d.confirmed_at ? ` · confirmé ${when(d.confirmed_at)}` : d.sent_at ? ` · envoyé ${when(d.sent_at)}` : ''}
              {d.next_attempt_at && d.status === 'retry_scheduled' ? ` · prochaine tentative ${when(d.next_attempt_at)}` : ''}
            </Muted>
            {d.error ? <Text style={{ color: colors.danger }}>{d.error}</Text> : null}
          </View>
        ))}
      </Card>
    </Screen>
  );
}
