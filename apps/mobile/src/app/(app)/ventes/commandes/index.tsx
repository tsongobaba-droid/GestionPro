import { ORDER_STATUSES } from '@cacao/core';
import { router } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../../auth/session-context';
import { PendingSalesList, salesLabel, useSalesData } from '../../../../sales/components';
import { Button, Card, Choice, ListItem, Muted, Screen, Tag } from '../../../../ui/components';
import { formatAmount, formatDate, formatKg } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

/** Commandes clients (Prompt 7 §4) : une commande n'est jamais une vente. */
export default function OrdersScreen() {
  const { companyId, can } = useActiveCompany();
  const d = useSalesData(companyId);
  const [status, setStatus] = useState<string>('open');
  const list = d.orders.filter((o) => (status === 'open' ? !['delivered', 'cancelled'].includes(o.status) : status === 'all' || o.status === status));
  return (
    <Screen>
      {can('sales.create') ? <Button label="➕ Nouvelle commande" onPress={() => router.push('/ventes/commandes/nouvelle')} /> : null}
      <Card>
        <Choice value={status} onChange={setStatus} options={[{ value: 'open', label: 'En cours' }, { value: 'all', label: 'Toutes' },
          ...ORDER_STATUSES.map((s) => ({ value: s.value, label: s.label }))]} />
        {list.map((o) => (
          <ListItem key={o.id} title={`${o.number} · ${d.customerName(o.customer_id)}`}
                    subtitle={`${formatDate(o.ordered_at)} · ${formatKg(o.quantity_kg)}${o.negotiated_price ? ` à ${formatAmount(o.negotiated_price, o.currency)}/kg` : ''}${o.expected_delivery ? ` · livraison ${formatDate(o.expected_delivery)}` : ''}`}
                    right={<Tag label={salesLabel.order(o.status)} tone={o.status === 'cancelled' ? 'danger' : o.status === 'delivered' ? 'success' : 'info'} />}
                    onPress={() => router.push({ pathname: '/ventes/commandes/[id]', params: { id: o.id } })} />
        ))}
        {list.length === 0 ? <Muted>Aucune commande.</Muted> : null}
      </Card>
      <PendingSalesList ops={d.pending} filter={(op) => op.type.startsWith('order.')} />
    </Screen>
  );
}
