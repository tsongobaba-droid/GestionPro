import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { BarChart, Chips, FilterCard, Line, Note, Restricted, SectionHeader, kg, num, pct, useFilters, useSection } from '../../../analytics/components';
import type { DryingData } from '../../../analytics/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, ListItem, Loading, Muted, OnlineOnly, Screen, Stat, StatRow, Subtitle } from '../../../ui/components';
import { formatKg } from '../../../ui/format';
import { colors } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const BY = [{ value: 'zone', label: 'Zone' }, { value: 'quality', label: 'Qualité' }, { value: 'method', label: 'Méthode' }, { value: 'depot', label: 'Dépôt' }, { value: 'month', label: 'Mois' }] as const;
type By = (typeof BY)[number]['value'];

/** Analyse du séchage et du rendement (Prompt 10 §4) : théorique, estimé et réel ; moyennes pondérées par les volumes. */
export default function DryingAnalysisScreen() {
  const { isOnline } = useSync();
  const filters = useFilters();
  const d = useSection<DryingData>('drying', filters);
  const [by, setBy] = useState<By>('zone');

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const x = d.data;
  return (
    <Screen>
      <FilterCard filters={filters} currency={false} />
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      {d.loading && !x ? <Loading /> : null}
      <Restricted data={x} />
      {x && !x.restricted ? (
        <>
          <Card>
            <SectionHeader title="Rendement des lots terminés" status={x.status} />
            <StatRow>
              <Stat label="Rendement réel (pondéré)" value={pct(x.yield_pct)} tone="success" />
              <Stat label="Rendement théorique" value={pct(x.theoretical_yield_pct)} />
            </StatRow>
            <Line label="Lots terminés" value={String(x.finished_count)} />
            <Line label="Poids humide initial" value={formatKg(x.initial_kg)} />
            <Line label="Poids sec théorique" value={kg(x.theoretical_final_kg)} />
            <Line label="Poids sec réel" value={formatKg(x.final_kg)} />
            <Line label="Perte théorique · réelle" value={`${kg(x.theoretical_loss_kg)} · ${kg(x.real_loss_kg)}`} />
            <Line label="Humidité initiale moyenne" value={pct(x.avg_moisture_pct)} />
            <Line label="Durée moyenne de séchage" value={x.avg_days ? `${x.avg_days.replace('.', ',')} jours` : 'non disponible'} />
            {x.missing_final_weight ? <Banner kind="warning">{x.missing_final_weight} lot(s) terminé(s) sans poids final : rendement incomplet.</Banner> : null}
          </Card>
          <Card>
            <Subtitle>Lots en cours (estimé)</Subtitle>
            <Line label="Lots en séchage" value={String(x.in_progress_count)} />
            <Line label="Poids humide engagé" value={formatKg(x.in_progress_wet_kg)} />
            <Line label="Poids sec estimé (dernière pesée)" value={kg(x.in_progress_estimated_kg)} />
            <Line label="Envoyé au séchage sur la période" value={`${formatKg(x.sent_wet_kg)} (${x.sent_count} lot(s))`} />
          </Card>
          <Card>
            <Subtitle>Comparer le rendement par</Subtitle>
            <Chips value={by} onChange={setBy} options={BY} />
            <BarChart color={colors.green} bars={(x.compare?.[by] ?? []).map((g) => ({ label: `${g.name} (${g.lots} lot(s))`, value: num(g.yield_pct), display: pct(g.yield_pct) }))} />
            <Note>Chaque groupe : Σ poids sec ÷ Σ poids humide. Un gros lot pèse plus qu’un petit.</Note>
          </Card>
          <Card>
            <Subtitle>Détail par lot</Subtitle>
            {(x.lots ?? []).length === 0 ? <Muted>Aucun lot terminé sur la période.</Muted> : null}
            {(x.lots ?? []).map((l) => (
              <ListItem key={l.id} title={`${l.number} · ${pct(l.yield_pct)}`}
                subtitle={`${formatKg(l.initial_kg)} à ${pct(l.initial_moisture)} → théorique ${kg(l.theoretical_final_kg)}, réel ${formatKg(l.final_kg)} · perte ${formatKg(l.real_loss_kg)} · ${l.days.replace('.', ',')} j`}
                onPress={() => router.push(`/sechage/${l.id}` as Href)} />
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
