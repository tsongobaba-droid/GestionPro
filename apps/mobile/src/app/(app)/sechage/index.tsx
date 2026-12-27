import { dec } from '@cacao/core';
import { router } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { lotLabel, lotSyncTag, STATUS_TONE } from '../../../drying/components';
import { listLots } from '../../../drying/store';
import { useLocal, useRefs } from '../../../purchases/refs';
import { Button, Card, Choice, Empty, Field, ListItem, Paged, Screen, Stat, StatRow, Tag, Title } from '../../../ui/components';
import { formatDate, formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

type Filter = 'open' | 'done' | 'all';

/** Liste des lots de séchage (Prompt 5 §15) — copie locale, disponible hors connexion. */
export default function LotsScreen() {
  const { companyId, can } = useActiveCompany();
  const { depotName, zoneName } = useRefs(companyId);
  const lots = useLocal((db) => listLots(db, companyId), [], [companyId]);
  const [filter, setFilter] = useState<Filter>('open');
  const [q, setQ] = useState('');
  const s = q.trim().toLowerCase();
  const list = lots.filter((l) => {
    const done = ['dried', 'available', 'closed', 'cancelled'].includes(l.status);
    if (filter === 'open' && done) return false;
    if (filter === 'done' && !done) return false;
    return !s || [l.number, depotName(l.depot_id), zoneName(l.zone_id)].some((v) => v?.toLowerCase().includes(s));
  });
  const drying = lots.filter((l) => l.status === 'drying' || l.status === 'control');
  const dryingKg = drying.reduce((acc, l) => acc.plus(dec(l.initial_kg)), dec(0)).toFixed();

  return (
    <Screen>
      {can('drying.manage') ? <Button label="Nouveau lot" onPress={() => router.push('/sechage/nouveau')} /> : null}
      <Button label="Historique et rendements" variant="secondary" onPress={() => router.push('/sechage/historique')} />
      <Card>
        <Title>Lots de séchage</Title>
        <StatRow>
          <Stat label="Lots en séchage" value={String(drying.length)} tone="warning" />
          <Stat label="Cacao en séchage" value={formatKg(dryingKg)} tone="info" />
        </StatRow>
      </Card>
      <Card>
        <Choice value={filter} onChange={setFilter} options={[{ value: 'open', label: 'En cours' }, { value: 'done', label: 'Terminés' }, { value: 'all', label: 'Tous' }]} />
        <Field label="Rechercher" value={q} onChangeText={setQ} placeholder="Numéro, dépôt ou zone" />
        <Paged items={list} empty={<Empty icon="sun" title="Aucun lot" text="Synchronisez ou créez-en un." />} render={(l) => {
          const st = lotSyncTag(l);
          return (
            <ListItem key={l.id} title={`${l.number ?? 'Lot provisoire'} · ${formatKg(l.initial_kg)}`}
                      subtitle={`${formatDate(l.created_at)} · ${depotName(l.depot_id)} · ${lotLabel.method(l.method)}${l.final_kg ? ` · sec ${formatKg(l.final_kg)}` : ''}`}
                      right={<Tag label={st ? st.label.slice(0, 18) : lotLabel.status(l.status)} tone={st?.tone ?? STATUS_TONE[l.status]} />}
                      onPress={() => router.push({ pathname: '/sechage/[id]', params: { id: l.id } })} />
          );
        }} />
      </Card>
    </Screen>
  );
}
