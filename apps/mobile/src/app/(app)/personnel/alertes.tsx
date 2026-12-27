import { useCallback } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { rpc } from '../../../lib/api';
import { useRemote } from '../../../lib/use-remote';
import type { StaffAlert } from '../../../staff/store';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, ListItem, Muted, OnlineOnly, Screen, Tag, Title } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const KIND: Record<string, string> = {
  budget_overrun: 'Budget', price_above_max: 'Prix', funds_unjustified: 'Fonds à justifier', advance_open: 'Avance', unusual_expense: 'Dépense',
  undelivered: 'Livraison', quantity_gap: 'Écart de quantité', report_late: 'Rapport', unusual_activity: 'Activité', inactive_buyer: 'Inactivité',
};

/** Alertes neutres : elles signalent un point à vérifier, jamais une faute. Seuils dans Réglages. */
export default function StaffAlertsScreen() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const load = useCallback(() => rpc<StaffAlert[]>('staff_alerts', { p_company: companyId }), [companyId]);
  const alerts = useRemote(load, [] as StaffAlert[]);

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  return (
    <Screen>
      {alerts.error ? <Banner kind="error">{alerts.error}</Banner> : null}
      <Card>
        <Title>Points à vérifier ({alerts.data.length})</Title>
        <Muted>Ces alertes servent à vérifier une situation avec l’acheteur ; elles ne signifient pas qu’il y a une faute.</Muted>
        {alerts.data.map((a, i) => <ListItem key={i} title={a.text} right={<Tag label={KIND[a.kind] ?? a.kind} tone={a.level === 'warning' ? 'warning' : 'info'} />} />)}
        {!alerts.loading && !alerts.data.length ? <Muted>Rien à signaler.</Muted> : null}
        <Button label="Actualiser" variant="secondary" onPress={alerts.reload} />
      </Card>
    </Screen>
  );
}
