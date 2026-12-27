import {
  CATEGORY_LABELS, filterNotifications, NOTIFICATION_CATEGORIES, sortNotifications, unreadCount, type NotificationCategory, type NotificationFilter,
} from '@cacao/core';
import { router, type Href } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { View } from 'react-native';
import { Chips } from '../../../analytics/components';
import { useActiveCompany } from '../../../auth/session-context';
import { NotificationRow, when } from '../../../notifications/components';
import { loadNotifications, notificationAction } from '../../../notifications/store';
import { useLocal } from '../../../purchases/refs';
import { useSync } from '../../../sync/sync-context';
import { Button, Card, Empty, Muted, Paged, Screen, Stat, StatRow, Subtitle } from '../../../ui/components';
import { spacing } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

type StatusFilter = 'open' | 'unread' | 'resolved' | 'archived' | '';
const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: 'open', label: 'À traiter' }, { value: 'unread', label: 'Non lues' }, { value: 'resolved', label: 'Résolues' },
  { value: 'archived', label: 'Archivées' }, { value: '', label: 'Toutes' },
];
const CATEGORY_FILTERS: { value: NotificationCategory | ''; label: string }[] = [
  { value: '', label: 'Toutes catégories' }, ...NOTIFICATION_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })),
];
const nowDate = () => new Date();

/** Centre de notifications (Prompt 12 §5) : compteur, filtres, liste ; consultable hors connexion. */
export default function NotificationsScreen() {
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, can } = useActiveCompany();
  const { isOnline, version, notifyChange } = useSync();
  const data = useLocal((d) => loadNotifications(d, companyId, userId), { at: null, items: [] }, [companyId, userId, version]);
  const [status, setStatus] = useState<StatusFilter>('open');
  const [category, setCategory] = useState<NotificationCategory | ''>('');

  const now = nowDate();
  const visible = data.items.filter((n) => status === 'archived' || !n.snoozed_until || new Date(n.snoozed_until) <= now);
  const filter: NotificationFilter = { category, status: status === 'unread' ? 'unread' : status };
  const list = sortNotifications(filterNotifications(visible, filter));
  const unread = unreadCount(data.items, now);
  const critical = data.items.filter((n) => n.status === 'unread' && n.priority === 'critical').length;
  const snoozed = data.items.filter((n) => n.snoozed_until && new Date(n.snoozed_until) > now && n.status !== 'resolved').length;

  async function readAll() {
    await notificationAction(db, { companyId, userId, deviceId: deviceId ?? '' }, 'read_all', []);
    notifyChange();
  }
  return (
    <Screen>
      <Card>
        <StatRow>
          <Stat label="Non lues" value={String(unread)} tone={unread ? 'warning' : 'success'} onPress={() => setStatus('unread')} />
          <Stat label="Critiques" value={String(critical)} tone={critical ? 'danger' : 'neutral'} onPress={() => setStatus('unread')} />
          <Stat label="Reportées" value={String(snoozed)} />
        </StatRow>
        {data.at ? <Muted>Mise à jour : {when(data.at)}{isOnline ? '' : ' (hors connexion)'}</Muted> : <Muted>Synchronisez pour recevoir vos notifications.</Muted>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm }}>
          {unread ? <Button label="✔️ Tout marquer comme lu" variant="secondary" onPress={() => void readAll()} /> : null}
          <Button label="🔕 Mes préférences" variant="link" onPress={() => router.push('/notifications/preferences')} />
          <Button label="📨 Historique des envois" variant="link" onPress={() => router.push('/notifications/envois')} />
          {can('notifications.settings') ? <Button label="⚙️ Règles de l’entreprise" variant="link" onPress={() => router.push('/notifications/reglages')} /> : null}
        </View>
      </Card>
      <Card>
        <Chips options={STATUS_FILTERS} value={status} onChange={setStatus} />
        <Chips options={CATEGORY_FILTERS} value={category} onChange={setCategory} />
        <Subtitle>{list.length} notification(s)</Subtitle>
        <Paged items={list} empty={<Empty icon="bell" title="Rien à signaler" text="Les nouvelles alertes apparaîtront ici." />} render={(n) => <NotificationRow key={n.id} n={n} onPress={() => router.push(`/notifications/${n.id}` as Href)} />} />
        <Muted>Lire une notification ne veut pas dire que la situation est réglée : utilisez « Marquer comme résolue » une fois traitée.</Muted>
      </Card>
    </Screen>
  );
}
