import { TICKET_PRIORITY, TICKET_STATUS, type HelpAnswer, type TicketPriority, type TicketStatus } from '@cacao/core';
import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useAction } from '../billing/components';
import { tx } from '../i18n/translate';
import { supportImageUrl, type TicketMessage } from '../services/support';
import { Button, Tag } from '../ui/components';
import { formatDateTime } from '../ui/format';
import { Icon } from '../ui/icon';
import { colors, font, radius, spacing } from '../ui/theme';

const STATUS_TONE: Record<TicketStatus, 'info' | 'warning' | 'success' | 'neutral'> = { new: 'info', in_progress: 'info', waiting: 'warning', resolved: 'success', closed: 'neutral' };
export const TicketTag = ({ status }: { status: TicketStatus }) => <Tag label={TICKET_STATUS[status]} tone={STATUS_TONE[status]} />;
export const PriorityTag = ({ priority }: { priority: TicketPriority }) => (
  <Tag label={TICKET_PRIORITY[priority]} tone={priority === 'urgent' ? 'danger' : priority === 'high' ? 'warning' : 'neutral'} />
);

/** Question qui s'ouvre et montre sa réponse. */
export function Answer({ a, onMore }: { a: HelpAnswer; onMore?: ((id: string) => void) | undefined }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: colors.border, paddingVertical: spacing.md, gap: spacing.sm }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 32 }}>
        <Text style={{ flex: 1, color: colors.text, fontWeight: '700', fontSize: font.body + 1 }}>{tx(a.q)}</Text>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={20} color={colors.muted} />
      </Pressable>
      {open ? <Text style={{ color: colors.text, fontSize: font.body, lineHeight: 22 }}>{tx(a.a)}</Text> : null}
      {open && a.more && onMore ? <Button label="Voir les étapes" variant="link" onPress={() => onMore(a.more!)} /> : null}
    </View>
  );
}

/** Échange d'une demande : la personne à droite, KING TECH SOLUTIONS à gauche, notes internes signalées. */
export function Thread({ messages, side }: { messages: readonly TicketMessage[]; side: 'user' | 'support' }) {
  return (
    <View style={{ gap: spacing.md }}>
      {messages.map((m) => {
        const own = m.side === side || (side === 'support' && m.side === 'internal');
        return (
          <View key={m.id} style={{ alignSelf: own ? 'flex-end' : 'flex-start', maxWidth: '92%', gap: spacing.xs, padding: spacing.md, borderRadius: radius.md,
            backgroundColor: m.side === 'internal' ? colors.warningLight : own ? colors.cacaoSoft : colors.greenLight }}>
            <Text style={{ color: colors.muted, fontSize: font.small, fontWeight: '700' }}>{m.side === 'internal' ? `${tx('Note interne')} · ` : ''}{m.author ?? '—'} · {formatDateTime(m.created_at)}</Text>
            <Text selectable style={{ color: colors.text, fontSize: font.body, lineHeight: 22 }}>{m.body}</Text>
            {m.attachment ? <Attachment path={m.attachment} /> : null}
          </View>
        );
      })}
    </View>
  );
}

function Attachment({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const act = useAction();
  if (url) return <Image source={{ uri: url }} style={{ width: 240, height: 320, borderRadius: radius.sm }} contentFit="contain" accessibilityLabel={tx('Capture d’écran jointe')} />;
  return (
    <>
      <Button label="Voir l’image" variant="link" loading={act.busy} onPress={() => void act.run(async () => setUrl(await supportImageUrl(path)))} />
      {act.banner}
    </>
  );
}
