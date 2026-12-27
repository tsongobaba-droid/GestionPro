import { PERIOD_LABELS } from '@cacao/core';
import { router, type Href } from 'expo-router';
import type { Config } from '../../../billing/admin';
import { RemoteState, useRpc } from '../../../billing/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, ListItem, Muted, Screen, Subtitle, Tag } from '../../../ui/components';
import { formatAmount, formatDateTime } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Formules, prix et historique des tarifs (Prompt 13 §4). */
export default function KtsPlans() {
  const { isOnline } = useSync();
  const remote = useRpc<Config>('admin_billing_config');
  if (!isOnline || !remote.data) return <RemoteState remote={remote} />;
  const { plans, price_history } = remote.data;
  const noPrice = plans.filter((p) => p.is_public && p.active).every((p) => p.prices.every((x) => !x.active));
  return (
    <Screen>
      {noPrice ? <Banner kind="warning">Aucun prix n’est encore fixé : vos clients ne peuvent pas s’abonner. Touchez une formule pour fixer ses prix.</Banner> : null}
      <Card>
        <Subtitle>Formules</Subtitle>
        {plans.map((p) => (
          <ListItem key={p.code} title={p.name} subtitle={p.prices.filter((x) => x.active).map((x) => `${PERIOD_LABELS[x.period]} ${formatAmount(x.amount, x.currency)}`).join(' · ') || (p.is_public ? 'Aucun prix' : 'Non vendue')}
                    right={<Tag label={!p.active ? 'Désactivée' : p.is_public ? 'En vente' : 'Interne'} tone={p.active && p.is_public ? 'success' : 'neutral'} />}
                    onPress={() => router.push(`/kts/formule/${p.code}` as Href)} />
        ))}
        <Button label="➕ Nouvelle formule" variant="secondary" onPress={() => router.push('/kts/formule/nouvelle' as Href)} />
        <Button label="Actualiser" variant="link" onPress={remote.reload} />
      </Card>
      <Card>
        <Subtitle>Historique des prix</Subtitle>
        {price_history.length === 0 ? <Muted>Aucun changement de prix.</Muted> : null}
        {price_history.map((h) => (
          <ListItem key={h.id} title={`${plans.find((p) => p.code === h.plan_code)?.name ?? h.plan_code} · ${PERIOD_LABELS[h.period]}`}
                    subtitle={`${h.old_amount === null ? 'nouveau' : formatAmount(String(h.old_amount), h.currency)} → ${formatAmount(String(h.new_amount), h.currency)}${h.new_active ? '' : ' (retiré)'} · ${formatDateTime(h.changed_at)} · ${h.changed_by_name ?? ''}`} />
        ))}
      </Card>
    </Screen>
  );
}
