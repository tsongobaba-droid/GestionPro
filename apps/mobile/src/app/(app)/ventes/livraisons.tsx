import { router } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { PendingSalesList, saleRemaining, salesLabel, useSalesData } from '../../../sales/components';
import { Card, Choice, ListItem, Muted, Screen, Subtitle, Tag } from '../../../ui/components';
import { formatDate, formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Suivi des livraisons (Prompt 7 §5) : en cours, en retard, ventes encore à livrer. */
export default function DeliveriesScreen() {
  const { companyId } = useActiveCompany();
  const d = useSalesData(companyId);
  const [tab, setTab] = useState('open');
  const all = d.sales.flatMap((s) => s.deliveries.map((x) => ({ ...x, sale: s })));
  const now = new Date().toISOString();
  const list = all.filter((x) => (tab === 'open' ? ['preparing', 'ready', 'shipped', 'in_transit', 'dispute'].includes(x.status)
    : tab === 'late' ? ['preparing', 'ready', 'shipped', 'in_transit'].includes(x.status) && !!x.expected_at && x.expected_at < now : true))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const toDeliver = d.sales.filter((s) => s.status === 'validated' && Number(saleRemaining(s)) > 0);
  return (
    <Screen>
      <Card>
        <Choice value={tab} onChange={setTab} options={[{ value: 'open', label: 'En cours' }, { value: 'late', label: 'En retard' }, { value: 'all', label: 'Toutes' }]} />
        {list.map((x) => (
          <ListItem key={x.id} title={`${x.number} · ${d.customerName(x.sale.customer_id)}`}
                    subtitle={`Vente ${x.sale.number} · ${formatKg(x.shipped_kg)}${x.received_kg ? ` → ${formatKg(x.received_kg)}` : ''}${x.expected_at ? ` · prévue ${formatDate(x.expected_at)}` : ''}`}
                    right={<Tag label={salesLabel.delivery(x.status)} tone={x.status === 'dispute' ? 'danger' : x.status === 'delivered' ? 'success' : 'info'} />}
                    onPress={() => router.push({ pathname: '/ventes/livraison/[id]', params: { id: x.id } })} />
        ))}
        {list.length === 0 ? <Muted>Aucune livraison.</Muted> : null}
      </Card>
      <Card>
        <Subtitle>Ventes encore à livrer ({toDeliver.length})</Subtitle>
        {toDeliver.map((s) => (
          <ListItem key={s.id} title={`${s.number} · ${d.customerName(s.customer_id)}`} subtitle={`Reste ${formatKg(saleRemaining(s))} sur ${formatKg(s.quantity_kg)}`}
                    onPress={() => router.push({ pathname: '/ventes/[id]', params: { id: s.id } })} />
        ))}
        {toDeliver.length === 0 ? <Muted>Tout est livré.</Muted> : null}
      </Card>
      <PendingSalesList ops={d.pending} filter={(op) => op.type.startsWith('delivery.')} />
    </Screen>
  );
}
