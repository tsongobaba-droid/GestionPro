import { CATEGORY_LABELS, PRIORITY_LABELS, STATUS_LABELS, type NotificationStatus } from '@cacao/core';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useActiveCompany } from '../auth/session-context';
import { rpc } from '../lib/api';
import { useRemote } from '../lib/use-remote';
import { useLocal } from '../purchases/refs';
import { useSync } from '../sync/sync-context';
import { Banner, Button, Choice, Field, Muted, Subtitle, Tag } from '../ui/components';
import { colors, radius, spacing } from '../ui/theme';
import {
  CATEGORY_ICON, COMMENT_KINDS, notifOp, pendingComments, PRIORITY_ICON, PRIORITY_TONE, type AppNotification, type CommentKind, type OperationComment,
} from './store';

const STATUS_TONE: Record<NotificationStatus, 'neutral' | 'info' | 'success' | 'warning'> = {
  unread: 'warning', read: 'neutral', acknowledged: 'info', resolved: 'success', archived: 'neutral',
};
export const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Une ligne de la liste : icône de catégorie, priorité (texte + couleur, jamais la couleur seule), titre, date. */
export function NotificationRow({ n, onPress }: { n: AppNotification; onPress: () => void }) {
  const unread = n.status === 'unread';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${PRIORITY_LABELS[n.priority]} : ${n.title}`} onPress={onPress}
               style={{ flexDirection: 'row', gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border }}>
      <Text style={{ fontSize: 22 }}>{CATEGORY_ICON[n.category]}</Text>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: colors.text, fontWeight: unread ? '800' : '500', fontSize: 15 }}>{unread ? '● ' : ''}{n.title}</Text>
        <Text style={{ color: colors.muted }} numberOfLines={2}>{n.body}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center' }}>
          <Tag label={`${PRIORITY_ICON[n.priority]} ${PRIORITY_LABELS[n.priority]}`} tone={PRIORITY_TONE[n.priority]} />
          {n.status !== 'unread' ? <Tag label={STATUS_LABELS[n.status]} tone={STATUS_TONE[n.status]} /> : null}
          {n.group_count > 1 ? <Tag label={`×${n.group_count}`} /> : null}
          <Muted>{CATEGORY_LABELS[n.category]} · {when(n.last_sent_at ?? n.created_at)}</Muted>
        </View>
      </View>
    </Pressable>
  );
}

export function StatusTag({ status }: { status: NotificationStatus }) {
  return <Tag label={STATUS_LABELS[status]} tone={STATUS_TONE[status]} />;
}

/**
 * Discussion liée à une opération (achat, lot, transfert, dépense, vente…) : visible uniquement par les personnes
 * qui peuvent voir l'opération. Un commentaire s'écrit hors connexion et part à la prochaine synchronisation.
 */
export function CommentsCard({ refType, refId }: { refType: string; refId: string }) {
  const db = useSQLiteContext();
  const { companyId, userId, deviceId } = useActiveCompany();
  const { isOnline, version, notifyChange } = useSync();
  const pending = useLocal((d) => pendingComments(d, companyId, refType, refId), [], [companyId, refType, refId, version]);
  const load = useCallback(async () => {
    void version;
    return rpc<OperationComment[]>('operation_comments_list', { p_company: companyId, p_ref_type: refType, p_ref_id: refId });
  }, [companyId, refType, refId, version]);
  const remote = useRemote(load, [] as OperationComment[]);
  const [kind, setKind] = useState<CommentKind>('comment');
  const [body, setBody] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  async function send() {
    if (!body.trim()) return;
    await notifOp(db, { companyId, userId, deviceId: deviceId ?? '' }, 'comment.create', { ref_type: refType, ref_id: refId, kind, body: body.trim(), mentions: [] });
    setBody('');
    setMsg('Commentaire enregistré (envoi à la prochaine synchronisation).');
    notifyChange();
  }
  const list = [...remote.data, ...pending.filter((p) => !remote.data.some((r) => r.id === p.id))];
  return (
    <View style={{ gap: spacing.sm }}>
      <Subtitle>💬 Commentaires</Subtitle>
      {!isOnline ? <Muted>Hors connexion : les commentaires déjà envoyés s’afficheront au retour d’Internet.</Muted> : null}
      {remote.error && isOnline ? <Banner kind="error">{remote.error}</Banner> : null}
      {list.length === 0 ? <Muted>Aucun commentaire pour l’instant.</Muted> : null}
      {list.map((c) => (
        <View key={c.id} style={{ backgroundColor: colors.cream, borderRadius: radius.md, padding: spacing.sm, gap: 2 }}>
          <Text style={{ color: colors.text, fontWeight: '700' }}>
            {c.author_id === userId ? 'Moi' : c.author} · <Text style={{ fontWeight: '400', color: colors.muted }}>{when(c.created_at)}</Text>
          </Text>
          {c.kind !== 'comment' ? <Tag label={COMMENT_KINDS.find((k) => k.value === c.kind)?.label ?? c.kind} tone="info" /> : null}
          <Text style={{ color: colors.text }}>{c.body}</Text>
          {c.pending ? <Tag label="En attente d’envoi" tone="warning" /> : null}
        </View>
      ))}
      <Choice options={COMMENT_KINDS} value={kind} onChange={setKind} />
      <Field label="Votre message" value={body} onChangeText={setBody} multiline maxLength={1000} />
      <Button label="Envoyer le commentaire" onPress={() => void send()} disabled={!body.trim()} />
      {msg ? <Banner kind="success">{msg}</Banner> : null}
    </View>
  );
}
