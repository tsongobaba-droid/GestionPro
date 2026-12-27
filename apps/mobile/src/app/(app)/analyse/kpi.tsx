import { KPI_LIBRARY } from '@cacao/core';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { FilterCard, Line, Note, StatusTag, useAnalyticsRpc, useFilters } from '../../../analytics/components';
import type { Kpi, KpiData } from '../../../analytics/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Loading, Muted, OnlineOnly, Screen, Subtitle, Tag } from '../../../ui/components';
import { formatAmount, formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

function kpiValue(k: Pick<Kpi, 'unit' | 'currency'>, v: string | null) {
  if (v === null) return 'non disponible';
  if (k.unit === 'currency_per_kg') return `${formatAmount(v, k.currency)}/kg`;
  if (k.unit === 'pct') return `${v.replace('.', ',')} %`;
  if (k.unit === 'days') return `${v.replace('.', ',')} jours`;
  return v.replace('.', ',');
}

/** Bibliothèque d'indicateurs (Prompt 10 §11) : définition, formule, valeur, évolution, source, objectif et seuils. */
export default function KpiScreen() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const filters = useFilters();
  const { f, params } = filters;
  const d = useAnalyticsRpc<KpiData>('analytics_kpis', { p_company: companyId, p_from: f.from, p_to: f.to, p_filters: params });
  const [open, setOpen] = useState<string | null>(null);

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const x = d.data;
  return (
    <Screen>
      <FilterCard filters={filters} />
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      {d.loading && !x ? <Loading /> : null}
      {x ? <Muted>Comparé à la période du {formatDate(x.previous_from)} au {formatDate(x.previous_to)} · {x.currency === 'CDF' ? 'FC' : x.currency}</Muted> : null}
      {x?.kpis.map((k) => {
        const def = KPI_LIBRARY.find((l) => l.code === k.code);
        const e = k.evolution;
        const better = e.pct === null ? null : (Number(e.pct) > 0) !== k.lower_is_better;
        return (
          <Card key={k.code}>
            <Subtitle>{def?.name ?? k.code}</Subtitle>
            <Line label="Valeur" value={kpiValue(k, k.value)} />
            <Line label="Période précédente" value={kpiValue(k, k.previous)} />
            <Line label="Évolution" value={e.pct !== null ? `${Number(e.pct) > 0 ? '+' : ''}${e.pct.replace('.', ',')} %` : '—'} />
            {e.note ? <Note>{e.note}</Note> : null}
            {k.target || k.alert_min || k.alert_max ? (
              <Line label="Objectif · seuils" value={`${kpiValue(k, k.target)} · ${k.alert_min ? `min ${kpiValue(k, k.alert_min)}` : ''} ${k.alert_max ? `max ${kpiValue(k, k.alert_max)}` : ''}`} />
            ) : null}
            <StatusTag status={k.data_status} />
            {k.status === 'alert' ? <Tag label="Hors des seuils fixés" tone="warning" /> : null}
            {better !== null && Number(e.pct) !== 0 ? <Tag label={better ? 'En amélioration' : 'En recul'} tone={better ? 'success' : 'warning'} /> : null}
            <Button label={open === k.code ? 'Masquer la définition' : 'Définition et formule'} variant="link" onPress={() => setOpen(open === k.code ? null : k.code)} />
            {open === k.code && def ? (
              <>
                <Muted>{def.definition}</Muted>
                <Muted>Formule : {def.formula}</Muted>
                <Muted>Source : {def.source}</Muted>
              </>
            ) : null}
          </Card>
        );
      })}
      {x ? <Note>{x.note}</Note> : null}
    </Screen>
  );
}
