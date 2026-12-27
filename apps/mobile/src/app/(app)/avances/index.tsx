import { dec } from '@cacao/core';
import { router } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { syncTag, useLocal } from '../../../purchases/refs';
import { listAdvances } from '../../../purchases/store';
import { Button, Card, Choice, ListItem, Muted, Screen, Stat, StatRow, Tag, Title } from '../../../ui/components';
import { formatAmount, formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Avances aux fournisseurs (Prompt 4 §4) : une avance est une créance sur le fournisseur, pas une dépense. */
export default function AdvancesScreen() {
  const { companyId, can } = useActiveCompany();
  const advances = useLocal((db) => listAdvances(db, companyId), [], [companyId]);
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const list = advances.filter((a) => filter === 'all' || (a.status === 'active' && dec(a.remaining_amount).gt(0)));
  const outstanding = (cur: 'USD' | 'CDF') => advances.filter((a) => a.currency === cur && a.status === 'active')
    .reduce((s, a) => s.plus(dec(a.remaining_amount)), dec(0)).toFixed(2);

  return (
    <Screen>
      {can('advances.manage') ? <Button label="Remettre une avance" onPress={() => router.push('/avances/nouvelle')} /> : null}
      <Card>
        <Title>Avances non régularisées</Title>
        <StatRow>
          <Stat label="En USD" value={formatAmount(outstanding('USD'), 'USD')} tone="info" />
          <Stat label="En FC" value={formatAmount(outstanding('CDF'), 'CDF')} tone="info" />
        </StatRow>
        <Muted>Une avance reste une créance sur le fournisseur jusqu’à sa régularisation sur une livraison.</Muted>
      </Card>
      <Card>
        <Choice value={filter} onChange={setFilter} options={[{ value: 'open', label: 'À régulariser' }, { value: 'all', label: 'Toutes' }]} />
        {list.map((a) => {
          const st = syncTag(a);
          return (
            <ListItem key={a.id} title={`${a.supplier_name ?? '—'} · ${formatAmount(a.amount, a.currency)}`}
                      subtitle={`${a.number ?? 'Provisoire'} · ${formatDate(a.advance_date)} · reste ${formatAmount(a.remaining_amount, a.currency)}`}
                      right={st ? <Tag label={st.label.slice(0, 18)} tone={st.tone} />
                        : a.status === 'cancelled' ? <Tag label="Annulée" tone="neutral" />
                          : dec(a.remaining_amount).isZero() ? <Tag label="Régularisée" tone="success" /> : <Tag label="En cours" tone="info" />}
                      onPress={() => router.push({ pathname: '/avances/[id]', params: { id: a.id } })} />
          );
        })}
        {list.length === 0 ? <Muted>Aucune avance.</Muted> : null}
      </Card>
    </Screen>
  );
}
