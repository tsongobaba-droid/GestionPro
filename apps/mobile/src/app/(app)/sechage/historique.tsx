import { DRYING_METHODS, type DryingMethod } from '@cacao/core';
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { lotLabel, pct } from '../../../drying/components';
import { rpc } from '../../../lib/api';
import { useRemote } from '../../../lib/use-remote';
import { useRefs } from '../../../purchases/refs';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, Choice, ListItem, Loading, Muted, OnlineOnly, Screen, Stat, StatRow, Subtitle, Title } from '../../../ui/components';
import { formatDate, formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Group { dim: string; key: string; lots: number; initial_kg: string; final_kg: string; loss_pct: string | null; theoretical_loss_pct: string | null }
interface History {
  lots: number; initial_kg: string; final_kg: string; loss_pct: string | null; theoretical_loss_pct: string | null; groups: Group[];
  recent: { id: string; number: string; finished_at: string; zone: string | null; method: string; initial_kg: string; final_kg: string;
    loss_pct: string; theoretical_loss_pct: string | null; initial_moisture: string | null; initial_moisture_source: string | null }[];
}
const DIMS: { key: string; label: string }[] = [
  { key: 'zone', label: 'Par zone d’approvisionnement' }, { key: 'moisture', label: 'Par humidité initiale' },
  { key: 'final_moisture', label: 'Par humidité finale' }, { key: 'quality', label: 'Par qualité du cacao' },
  { key: 'method', label: 'Par méthode de séchage' }, { key: 'month', label: 'Par mois' },
];

/** Historique des lots terminés et indicateurs de rendement réels (Prompt 5 §14) — données de l'entreprise uniquement. */
export default function DryingHistoryScreen() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const { activeZones } = useRefs(companyId);
  const [period, setPeriod] = useState<'month' | 'year' | 'all'>('year');
  const [zone, setZone] = useState('');
  const [method, setMethod] = useState<'' | DryingMethod>('');
  const from = period === 'all' ? null : period === 'month' ? new Date(new Date().setDate(1)).toISOString().slice(0, 10) : `${new Date().getFullYear()}-01-01`;
  const load = useCallback(() => (isOnline ? rpc<History>('drying_history', { p_company: companyId, p_from: from, p_to: null,
    p_zone: zone || null, p_method: method || null }) : Promise.resolve(null)), [companyId, isOnline, from, zone, method]);
  const { data, error, loading } = useRemote(load, null);
  if (!isOnline) return <Screen><OnlineOnly /></Screen>;

  return (
    <Screen>
      <Card>
        <Choice value={period} onChange={setPeriod} options={[{ value: 'month', label: 'Ce mois' }, { value: 'year', label: 'Cette année' }, { value: 'all', label: 'Tout' }]} />
        {activeZones.length > 0 ? <Choice value={zone} onChange={setZone} options={[{ value: '', label: 'Toutes zones' }, ...activeZones.map((z) => ({ value: z.id, label: z.name }))]} /> : null}
        <Choice value={method} onChange={setMethod} options={[{ value: '', label: 'Toutes méthodes' }, ...DRYING_METHODS.map((m) => ({ ...m }))]} />
      </Card>
      {error ? <Banner kind="error">{error}</Banner> : null}
      {loading && !data ? <Loading /> : null}
      {data ? (
        <>
          <Card>
            <Title>Rendement réel des lots terminés</Title>
            <StatRow>
              <Stat label="Lots terminés" value={String(data.lots)} />
              <Stat label="Cacao mis au séchage" value={formatKg(data.initial_kg)} />
              <Stat label="Cacao sec obtenu" value={formatKg(data.final_kg)} tone="success" />
            </StatRow>
            <StatRow>
              <Stat label="Perte réelle moyenne" value={pct(data.loss_pct)} tone="warning" />
              <Stat label="Perte théorique moyenne" value={pct(data.theoretical_loss_pct)} />
            </StatRow>
            <Muted>Ces résultats réels serviront à améliorer les estimations de CACAO PROFIT INTELLIGENCE. Ils ne sont jamais partagés avec une autre entreprise.</Muted>
          </Card>
          {DIMS.map((d) => {
            const rows = data.groups.filter((g) => g.dim === d.key);
            if (rows.length === 0) return null;
            return (
              <Card key={d.key}>
                <Subtitle>{d.label}</Subtitle>
                {rows.map((g) => (
                  <ListItem key={g.key} title={d.key === 'method' ? lotLabel.method(g.key) : g.key}
                            subtitle={`${g.lots} lot(s) · ${formatKg(g.initial_kg)} → ${formatKg(g.final_kg)} · perte réelle ${pct(g.loss_pct)} · théorique ${pct(g.theoretical_loss_pct)}`} />
                ))}
              </Card>
            );
          })}
          <Card>
            <Subtitle>Derniers lots terminés</Subtitle>
            {data.recent.map((l) => (
              <ListItem key={l.id} title={`${l.number} · ${formatKg(l.initial_kg)} → ${formatKg(l.final_kg)}`}
                        subtitle={`${formatDate(l.finished_at)} · ${l.zone ?? 'Sans zone'} · perte ${pct(l.loss_pct)} (théorique ${pct(l.theoretical_loss_pct)}) · humidité ${pct(l.initial_moisture)} — ${lotLabel.source(l.initial_moisture_source)}`}
                        onPress={() => router.push({ pathname: '/sechage/[id]', params: { id: l.id } })} />
            ))}
            {data.recent.length === 0 ? <Muted>Aucun lot terminé sur cette période.</Muted> : null}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
