import { router, type Href } from 'expo-router';
import { useActiveCompany } from '../../../auth/session-context';
import { Note, useAnalyticsRpc } from '../../../analytics/components';
import type { AnalyticsAlert } from '../../../analytics/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, ListItem, Loading, Muted, OnlineOnly, Screen, Tag } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const SCREEN: Record<string, string> = { purchases: '/analyse/achats', drying: '/analyse/sechage', stock: '/analyse/stocks', sales: '/analyse/ventes',
  finance: '/analyse/finance', profit: '/analyse/rentabilite', buyers: '/analyse/acheteurs' };

/** Alertes analytiques (Prompt 10 §14) : des signaux à vérifier, jamais des accusations. */
export default function AnalyticsAlertsScreen() {
  const { companyId, can } = useActiveCompany();
  const { isOnline } = useSync();
  const d = useAnalyticsRpc<AnalyticsAlert[]>('analytics_alerts', { p_company: companyId });

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  return (
    <Screen>
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      {d.loading && !d.data ? <Loading /> : null}
      <Card>
        {d.data && d.data.length === 0 ? <Banner kind="success">Aucune alerte : les indicateurs sont dans les seuils fixés.</Banner> : null}
        {(d.data ?? []).map((a, i) => (
          <ListItem key={i} title={a.text} onPress={SCREEN[a.section] ? () => router.push(SCREEN[a.section] as Href) : undefined}
            right={<Tag label={a.level === 'warning' ? 'À vérifier' : 'Info'} tone={a.level === 'warning' ? 'warning' : 'info'} />} />
        ))}
        <Note>Une alerte signale un chiffre inhabituel à vérifier. Elle ne désigne aucun responsable.</Note>
        <Muted>Vous ne voyez que les alertes des parties que vous êtes autorisé à consulter.</Muted>
      </Card>
      {can('analytics.settings') ? <Button label="Régler les seuils d’alerte" variant="secondary" onPress={() => router.push('/analyse/reglages')} /> : null}
    </Screen>
  );
}
