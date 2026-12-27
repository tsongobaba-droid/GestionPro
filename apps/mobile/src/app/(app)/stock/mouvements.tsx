import { MOVEMENT_KINDS } from '@cacao/core';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { CacheAge, PendingList, stockLabel, useStockData } from '../../../stock/components';
import { Card, Choice, Empty, ListItem, Muted, Paged, Screen, Subtitle } from '../../../ui/components';
import { formatDateTime, formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Journal des mouvements (Prompt 6 §3) : la source de vérité du stock, jamais modifiée. */
export default function MovementsScreen() {
  const params = useLocalSearchParams<{ depot?: string }>();
  const { companyId } = useActiveCompany();
  const s = useStockData(companyId);
  const [depot, setDepot] = useState(params.depot ?? '');
  const [kind, setKind] = useState('');
  const [dir, setDir] = useState<'all' | 'in' | 'out'>('all');
  const shown = s.movements.filter((m) => (!depot || m.depot_id === depot) && (!kind || m.kind === kind)
    && (dir === 'all' || (dir === 'in' ? Number(m.quantity_kg) > 0 : Number(m.quantity_kg) < 0)));
  const depotName = (id: string) => s.depots.find((d) => d.depot_id === id)?.name ?? '—';

  return (
    <Screen>
      <Card>
        <Choice value={depot} onChange={setDepot} options={[{ value: '', label: 'Tous les dépôts' }, ...s.depots.map((d) => ({ value: d.depot_id, label: d.name }))]} />
        <Choice value={dir} onChange={setDir} options={[{ value: 'all', label: 'Tout' }, { value: 'in', label: 'Entrées' }, { value: 'out', label: 'Sorties' }]} />
        <Choice value={kind} onChange={setKind} options={[{ value: '', label: 'Tous les types' }, ...MOVEMENT_KINDS.map((k) => ({ value: k.value, label: k.label }))]} />
        <Muted>Un mouvement validé n’est jamais modifié : une erreur se corrige par une régularisation, visible ici.</Muted>
        <CacheAge at={s.at} />
      </Card>
      {s.pending.length > 0 ? (
        <Card>
          <Subtitle>Pas encore envoyé</Subtitle>
          <PendingList ops={s.pending} />
        </Card>
      ) : null}
      <Card>
        <Subtitle>Mouvements ({shown.length})</Subtitle>
        <Paged items={shown} empty={<Empty icon="arrow-left-right" title="Aucun mouvement pour ces filtres" text="les 400 plus récents sont gardés sur le téléphone." />} render={(m) => (
          <ListItem key={m.id} title={`${Number(m.quantity_kg) > 0 ? '+' : ''}${formatKg(m.quantity_kg)} · ${stockLabel.state(m.state)} · ${depotName(m.depot_id)}`}
                    subtitle={`${stockLabel.kind(m.kind)} · ${formatDateTime(m.moved_at)}${m.reference ? ` · ${m.reference}` : ''}${m.reason ? ` · ${m.reason}` : ''}${m.notes ? ` · ${m.notes}` : ''}`} />
        )} />
      </Card>
    </Screen>
  );
}
