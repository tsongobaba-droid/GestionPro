import { router } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../../auth/session-context';
import { CacheAge, PendingList, stockLabel, TRANSFER_TONE, useStockData } from '../../../../stock/components';
import { Button, Card, Choice, ListItem, Muted, Screen, Subtitle, Tag } from '../../../../ui/components';
import { formatDateTime, formatKg } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

/** Suivi des transferts entre dépôts (Prompt 6 §6). */
export default function TransfersScreen() {
  const { companyId, can } = useActiveCompany();
  const s = useStockData(companyId);
  const [filter, setFilter] = useState<'open' | 'done' | 'all'>('open');
  const name = (id: string) => s.depots.find((d) => d.depot_id === id)?.name ?? '—';
  const shown = s.transfers.filter((t) => filter === 'all' || (filter === 'open' ? !['closed', 'cancelled'].includes(t.status) : ['closed', 'cancelled'].includes(t.status)));

  return (
    <Screen>
      <Card>
        {can('stock.transfers') ? <Button label="Nouveau transfert" onPress={() => router.push('/stock/transferts/nouveau')} /> : null}
        <Choice value={filter} onChange={setFilter} options={[{ value: 'open', label: 'En cours' }, { value: 'done', label: 'Terminés' }, { value: 'all', label: 'Tous' }]} />
        <CacheAge at={s.at} />
      </Card>
      <PendingList ops={s.pending} filter={(op) => op.type.startsWith('transfer.')} />
      <Card>
        <Subtitle>Transferts ({shown.length})</Subtitle>
        {shown.map((t) => (
          <ListItem key={t.id} title={`${t.number} · ${name(t.from_depot_id)} → ${name(t.to_depot_id)}`}
                    subtitle={`${formatKg(t.shipped_kg ?? t.quantity_kg)} ${t.state === 'dry' ? 'sec' : 'humide'}${Number(t.received_kg) > 0 ? ` · reçu ${formatKg(t.received_kg)}` : ''} · ${formatDateTime(t.departed_at ?? t.created_at)}`}
                    right={<Tag label={stockLabel.transfer(t.status)} tone={TRANSFER_TONE[t.status]} />}
                    onPress={() => router.push({ pathname: '/stock/transferts/[id]', params: { id: t.id } })} />
        ))}
        {shown.length === 0 ? <Muted>Aucun transfert.</Muted> : null}
      </Card>
    </Screen>
  );
}
