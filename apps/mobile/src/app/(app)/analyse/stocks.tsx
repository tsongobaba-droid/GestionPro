import { router, type Href } from 'expo-router';
import { BarChart, FilterCard, Line, Note, Restricted, SectionHeader, num, useFilters, useSection } from '../../../analytics/components';
import type { StockData } from '../../../analytics/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, ListItem, Loading, Muted, OnlineOnly, Screen, Stat, StatRow, Subtitle, Tag } from '../../../ui/components';
import { formatAmount, formatDate, formatKg } from '../../../ui/format';
import { colors } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const LOSS: Record<string, string> = { loss: 'Pertes déclarées', drying_loss: 'Pertes au séchage', transfer_gap: 'Écarts de transfert' };

/** Analyse des stocks (Prompt 10 §5) : physique, disponible, réservé, transit ; vieux lots, pertes, écarts. */
export default function StockAnalysisScreen() {
  const { isOnline } = useSync();
  const filters = useFilters();
  const d = useSection<StockData>('stock', filters);

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const x = d.data;
  return (
    <Screen>
      <FilterCard filters={filters} period={false} zone={false} currency={false} />
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      {d.loading && !x ? <Loading /> : null}
      <Restricted data={x} />
      {x && !x.restricted ? (
        <>
          <Card>
            <SectionHeader title="Stock aujourd’hui" status={x.status} />
            <StatRow>
              <Stat label="Physique" value={formatKg(x.total_kg)} />
              <Stat label="Disponible" value={formatKg(x.available_kg)} tone="success" />
            </StatRow>
            <Line label="Humide" value={formatKg(x.wet_kg)} />
            <Line label="En séchage" value={formatKg(x.drying_kg)} />
            <Line label="Sec (disponible sec)" value={`${formatKg(x.dry_kg)} (${formatKg(x.available_dry_kg)})`} />
            <Line label="En transit" value={formatKg(x.transit_kg)} />
            <Line label="Réservé" value={formatKg(x.reserved_kg)} />
            {x.value.map((v, i) => <Line key={i} label={`Valeur du stock ${v.stage === 'wet' ? 'humide' : 'sec'}`} value={formatAmount(v.amount, v.currency)} />)}
            <Note>{x.value_note}</Note>
          </Card>
          {x.negative.length ? <Banner kind="warning">Stock négatif : {x.negative.map((n) => `${n.depot} (${n.state}) ${formatKg(n.kg)}`).join(', ')}. Un mouvement manque peut-être.</Banner> : null}
          <Card>
            <Subtitle>Dépôts (du plus rempli au moins rempli)</Subtitle>
            <BarChart bars={x.by_depot.map((dp) => ({ label: dp.name, value: num(dp.wet) + num(dp.dry), display: `${formatKg(dp.available)} dispo` }))} />
            {x.by_depot.map((dp) => (
              <ListItem key={dp.id} title={dp.name} onPress={() => router.push(`/stock/depot/${dp.id}` as Href)}
                subtitle={`Humide ${formatKg(dp.wet)} · sec ${formatKg(dp.dry)} · transit ${formatKg(dp.transit)} · réservé ${formatKg(dp.reserved)} · sorties 7 j ${formatKg(dp.out_7d)}${dp.days_of_cover ? ` · ≈ ${dp.days_of_cover.replace('.', ',')} j de stock` : ''}`} />
            ))}
          </Card>
          <Card>
            <Subtitle>Stock sec par qualité</Subtitle>
            <BarChart color={colors.green} bars={x.by_quality.map((q) => ({ label: q.quality, value: num(q.kg), display: formatKg(q.kg) }))} />
          </Card>
          <Card>
            <Subtitle>Lots secs en stock</Subtitle>
            {(x.by_lot ?? []).length === 0 ? <Muted>Aucun lot sec en stock.</Muted> : null}
            {(x.by_lot ?? []).map((l) => (
              <ListItem key={l.id} title={`${l.number} · ${formatKg(l.kg)}`} subtitle={`${l.days} jour(s) en stock${l.quality ? ` · ${l.quality}` : ''}`}
                right={l.old ? <Tag label={`+${x.old_days} j`} tone="warning" /> : null} onPress={() => router.push(`/sechage/${l.id}` as Href)} />
            ))}
          </Card>
          <Card>
            <Subtitle>Pertes (30 jours) et écarts</Subtitle>
            {x.losses_30d.length === 0 ? <Muted>Aucune perte enregistrée sur 30 jours.</Muted> : null}
            {x.losses_30d.map((l) => <Line key={l.kind} label={LOSS[l.kind] ?? l.kind} value={formatKg(l.kg)} />)}
            {(x.inventory_gaps_90d ?? []).map((g) => <Line key={g.number} label={`Inventaire ${g.number} (${g.status})`} value={formatKg(g.gap_kg)} />)}
          </Card>
          <Card>
            <Subtitle>Transferts non réceptionnés</Subtitle>
            {x.transfers_open.length === 0 ? <Muted>Aucun transfert en attente.</Muted> : null}
            {x.transfers_open.map((t) => (
              <ListItem key={t.id} title={`${t.number} · ${formatKg(t.kg)}`} subtitle={t.departed_at ? `Parti le ${formatDate(t.departed_at)}` : t.status}
                onPress={() => router.push(`/stock/transferts/${t.id}` as Href)} />
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
