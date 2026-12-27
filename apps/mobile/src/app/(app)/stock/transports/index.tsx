import { router } from 'expo-router';
import { useActiveCompany } from '../../../../auth/session-context';
import { CacheAge, PendingList, stockLabel, useStockData } from '../../../../stock/components';
import { Button, Card, ListItem, Muted, Screen, Subtitle, Tag } from '../../../../ui/components';
import { formatAmount, formatDateTime, formatKg } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

/** Liste des transports (Prompt 6 §9). */
export default function TransportsScreen() {
  const { companyId, can } = useActiveCompany();
  const s = useStockData(companyId);
  const name = (id: string | null) => (id ? s.depots.find((d) => d.depot_id === id)?.name ?? '—' : null);
  return (
    <Screen>
      <Card>
        {can('transport.manage') ? <Button label="Nouveau transport" onPress={() => router.push('/stock/transports/nouveau')} /> : null}
        <Muted>Un transport lié à un transfert se crée directement au départ du transfert.</Muted>
        <CacheAge at={s.at} />
      </Card>
      <PendingList ops={s.pending} filter={(op) => op.type.startsWith('transport.')} />
      <Card>
        <Subtitle>Transports ({s.transports.length})</Subtitle>
        {s.transports.map((t) => (
          <ListItem key={t.id} title={`${t.number} · ${stockLabel.transportKind(t.kind)}`}
                    subtitle={`${name(t.from_depot_id) ?? '—'} → ${name(t.destination_depot_id) ?? t.destination ?? '—'} · ${t.vehicle ?? 'véhicule ?'}${t.departure_kg ? ` · ${formatKg(t.departure_kg)}` : ''} · ${formatAmount(t.cost, t.currency)} · ${formatDateTime(t.departure_at ?? t.created_at)}`}
                    right={<Tag label={stockLabel.transport(t.status)} tone={t.status === 'arrived' ? 'success' : t.status === 'cancelled' ? 'danger' : 'warning'} />}
                    onPress={() => router.push({ pathname: '/stock/transports/[id]', params: { id: t.id } })} />
        ))}
        {s.transports.length === 0 ? <Muted>Aucun transport.</Muted> : null}
      </Card>
    </Screen>
  );
}
