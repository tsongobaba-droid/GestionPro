import { TICKET_CATEGORIES } from '@cacao/core';
import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useRef } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { RemoteState, useRpc } from '../../../billing/components';
import type { TicketRow } from '../../../services/support';
import { TicketTag } from '../../../support/components';
import { useSync } from '../../../sync/sync-context';
import { Button, Card, Empty, ListItem, Muted, Screen } from '../../../ui/components';
import { formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Mes demandes d'assistance. Personne d'autre dans l'entreprise ne les voit. */
export default function MyTickets() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const remote = useRpc<TicketRow[]>('support_my_tickets', { p_company: companyId });
  const { reload } = remote;
  const first = useRef(true);
  useFocusEffect(useCallback(() => { if (first.current) first.current = false; else reload(); }, [reload]));
  if (!isOnline || !remote.data) return <RemoteState remote={remote} />;
  const ask = () => router.push('/assistance/nouvelle');
  return (
    <Screen>
      <Button label="➕ Nouvelle demande" onPress={ask} />
      <Muted>Vos demandes sont visibles par vous et par KING TECH SOLUTIONS seulement.</Muted>
      {remote.data.length === 0 ? <Empty icon="message-circle" title="Aucune demande" text="Un problème ou une idée ? Écrivez-nous." /> : (
        <Card>
          {remote.data.map((t) => (
            <ListItem key={t.id} title={t.subject} subtitle={`${t.number} · ${TICKET_CATEGORIES[t.category]} · ${formatDate(t.updated_at)}${t.last_side === 'support' && t.status !== 'closed' ? ' · réponse reçue' : ''}`}
                      right={<TicketTag status={t.status} />} onPress={() => router.push(`/assistance/${t.id}` as Href)} />
          ))}
        </Card>
      )}
    </Screen>
  );
}
