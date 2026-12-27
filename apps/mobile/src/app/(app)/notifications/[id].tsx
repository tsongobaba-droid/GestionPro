import { CATEGORY_LABELS, PRIORITY_LABELS } from '@cacao/core';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import { CommentsCard, StatusTag, when } from '../../../notifications/components';
import {
  COMMENTABLE, loadNotifications, notificationAction, PRIORITY_ICON, PRIORITY_TONE, refHref, type NotificationAction,
} from '../../../notifications/store';
import { useLocal } from '../../../purchases/refs';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Muted, Screen, Tag, Title } from '../../../ui/components';
import { colors, spacing } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const SNOOZE = [{ label: '1 heure', hours: 1 }, { label: 'Ce soir (4 h)', hours: 4 }, { label: 'Demain', hours: 24 }, { label: '1 semaine', hours: 168 }];
const later = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const MESSAGES: Record<NotificationAction, string> = {
  read: 'Marquée comme lue.', read_all: 'Tout est lu.', acknowledge: 'Accusé de réception enregistré.', snooze: 'Rappel reporté.',
  archive: 'Archivée.', resolve: 'Marquée comme résolue.',
};

/** Détail d'une notification : explication, lien vers l'opération, actions et discussion (Prompt 12 §5, §7, §10). */
export default function NotificationDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId } = useActiveCompany();
  const { version, notifyChange } = useSync();
  const data = useLocal((d) => loadNotifications(d, companyId, userId), { at: null, items: [] }, [companyId, userId, version]);
  const n = data.items.find((x) => x.id === id);
  const [msg, setMsg] = useState<string | null>(null);
  const [snooze, setSnooze] = useState(false);
  const marked = useRef(false);
  const actor = { companyId, userId, deviceId: deviceId ?? '' };

  // Ouvrir une notification la marque comme lue (une seule fois, même hors connexion).
  useEffect(() => {
    if (!n || n.status !== 'unread' || marked.current) return;
    marked.current = true;
    void notificationAction(db, actor, 'read', [n.id]).then(notifyChange);
  });

  async function act(action: NotificationAction, extra: Record<string, unknown> = {}) {
    if (!n) return;
    await notificationAction(db, actor, action, [n.id], extra);
    setMsg(MESSAGES[action]);
    setSnooze(false);
    notifyChange();
  }

  if (!n) {
    return <Screen><Banner kind="info">Notification introuvable sur ce téléphone. Synchronisez puis réessayez.</Banner></Screen>;
  }
  const href = refHref(n.ref_type, n.ref_id);
  const open = n.status !== 'resolved' && n.status !== 'archived';
  return (
    <Screen>
      <Card>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          <Tag label={`${PRIORITY_ICON[n.priority]} ${PRIORITY_LABELS[n.priority]}`} tone={PRIORITY_TONE[n.priority]} />
          <Tag label={CATEGORY_LABELS[n.category]} />
          <StatusTag status={n.status} />
          {n.escalated ? <Tag label="Transmise à la direction" tone="warning" /> : null}
        </View>
        <Title>{n.title}</Title>
        <Text style={{ color: colors.text, fontSize: 16, lineHeight: 22 }}>{n.body}</Text>
        <Muted>Signalée le {when(n.created_at)}{n.group_count > 1 ? ` · signalée ${n.group_count} fois` : ''}{n.reminder_count ? ` · ${n.reminder_count} rappel(s)` : ''}</Muted>
        {n.resolved_at ? <Muted>Résolue le {when(n.resolved_at)}{n.auto_resolved ? ' (la situation a disparu)' : ''}</Muted> : null}
        {href ? <Button label="➡️ Ouvrir l’opération concernée" onPress={() => router.push(href as Href)} /> : null}
      </Card>
      <Card>
        {msg ? <Banner kind="success">{msg} {open ? '' : ''}(envoi à la prochaine synchronisation)</Banner> : null}
        <View style={{ gap: spacing.sm }}>
          {open && n.status !== 'acknowledged' ? <Button label="👍 J’ai pris connaissance" variant="secondary" onPress={() => void act('acknowledge')} /> : null}
          {open ? <Button label="✅ Marquer comme résolue" onPress={() => void act('resolve')} /> : null}
          {open ? <Button label="⏰ Me le rappeler plus tard" variant="secondary" onPress={() => setSnooze(!snooze)} /> : null}
          {snooze ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {SNOOZE.map((s) => <Button key={s.hours} label={s.label} variant="link" onPress={() => void act('snooze', { until: later(s.hours) })} />)}
            </View>
          ) : null}
          {n.status !== 'archived' ? <Button label="🗄️ Archiver" variant="link" onPress={() => void act('archive')} /> : null}
        </View>
        <Muted>« Résolue » signifie que la situation a été traitée. Si elle persiste, une nouvelle alerte sera envoyée plus tard.</Muted>
      </Card>
      {n.ref_type && n.ref_id && (COMMENTABLE as readonly string[]).includes(n.ref_type) ? (
        <Card><CommentsCard refType={n.ref_type} refId={n.ref_id} /></Card>
      ) : null}
    </Screen>
  );
}
