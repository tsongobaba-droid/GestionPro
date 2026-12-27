import { TICKET_CATEGORIES, TICKET_STATUS, type TicketCategory } from '@cacao/core';
import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { RemoteState, useRpc } from '../../../../billing/components';
import type { AdminTicketRow } from '../../../../services/support';
import { PriorityTag } from '../../../../support/components';
import { useSync } from '../../../../sync/sync-context';
import { Card, Empty, ListItem, Muted, Screen, Toggle } from '../../../../ui/components';
import { formatDateTime } from '../../../../ui/format';
import { Select } from '../../../../ui/pickers';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

const STATES = [{ value: 'open', label: 'À traiter' }, ...Object.entries(TICKET_STATUS).map(([value, label]) => ({ value, label })), { value: 'all', label: 'Toutes' }];

/** File des demandes : les plus urgentes, puis les plus anciennes d'abord. */
export default function KtsTickets() {
  const { isOnline } = useSync();
  const [status, setStatus] = useState('open');
  const [category, setCategory] = useState('');
  const [mine, setMine] = useState(false);
  const remote = useRpc<AdminTicketRow[]>('admin_support_list', { p_filters: { status, category, mine } });
  const { reload } = remote;
  const first = useRef(true);
  useFocusEffect(useCallback(() => { if (first.current) first.current = false; else reload(); }, [reload]));
  if (!isOnline || !remote.data) return <RemoteState remote={remote} />;
  return (
    <Screen>
      <Card>
        <ListItem icon="chart-column" title="Suivi de l’assistance" subtitle="Délais, satisfaction, problèmes fréquents" onPress={() => router.push('/kts/assistance/suivi')} />
        <ListItem icon="settings" title="Réglages" subtitle="Priorités et objectifs de délai" onPress={() => router.push('/kts/assistance/reglages')} />
      </Card>
      <Card>
        <Select options={STATES} value={status} onChange={setStatus} />
        <Select options={[{ value: '', label: 'Toutes les catégories' }, ...(Object.keys(TICKET_CATEGORIES) as TicketCategory[]).map((c) => ({ value: c as string, label: TICKET_CATEGORIES[c] }))]} value={category} onChange={setCategory} />
        <Toggle label="Seulement les miennes" value={mine} onChange={setMine} />
      </Card>
      {remote.data.length === 0 ? <Empty icon="message-circle" title="Aucune demande" /> : (
        <Card>
          <Muted>{`${remote.data.length} demande(s)`}</Muted>
          {remote.data.map((t) => (
            <ListItem key={t.id} title={t.subject} right={<PriorityTag priority={t.priority} />} onPress={() => router.push(`/kts/assistance/${t.id}` as Href)}
                      subtitle={`${t.late ? '⏰ Objectif dépassé · ' : ''}${TICKET_STATUS[t.status]} · ${t.company} · ${TICKET_CATEGORIES[t.category]} · ${formatDateTime(t.created_at)} · ${t.assigned_name ?? 'non affectée'}`} />
          ))}
        </Card>
      )}
    </Screen>
  );
}
