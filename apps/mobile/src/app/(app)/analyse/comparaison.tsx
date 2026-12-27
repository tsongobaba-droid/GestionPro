import { periodRange } from '@cacao/core';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { Chips, Line, Note, todayIso, useAnalyticsRpc } from '../../../analytics/components';
import type { Evolution } from '../../../analytics/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, Field, Loading, Muted, OnlineOnly, Screen, Subtitle } from '../../../ui/components';
import { formatAmount, formatDate, formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const MODES = [{ value: 'week', label: 'Semaine / précédente' }, { value: 'month', label: 'Mois / précédent' }, { value: 'year', label: 'Année / précédente' }, { value: 'custom', label: 'Deux périodes au choix' }] as const;
type Mode = (typeof MODES)[number]['value'];
const LABELS: Record<string, { label: string; unit: 'kg' | 'money' | 'price' | 'pct' | 'count' }> = {
  purchases_count: { label: 'Nombre d’achats', unit: 'count' }, purchases_kg: { label: 'Kg achetés', unit: 'kg' }, purchases_amount: { label: 'Montant des achats', unit: 'money' },
  avg_purchase_price: { label: 'Prix moyen d’achat', unit: 'price' }, sales_count: { label: 'Nombre de ventes', unit: 'count' }, sales_kg: { label: 'Kg vendus', unit: 'kg' },
  revenue: { label: 'Chiffre d’affaires', unit: 'money' }, avg_sale_price: { label: 'Prix moyen de vente', unit: 'price' }, drying_yield: { label: 'Rendement au séchage', unit: 'pct' },
  dry_kg: { label: 'Kg secs obtenus', unit: 'kg' }, expenses: { label: 'Dépenses validées', unit: 'money' }, receipts: { label: 'Recettes validées', unit: 'money' },
  margin_per_kg: { label: 'Marge par kg vendu', unit: 'price' },
};

/** Comparaison de deux périodes (Prompt 10 §13) : valeur 1, valeur 2, écart et évolution, sans pourcentage trompeur. */
export default function CompareScreen() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const [mode, setMode] = useState<Mode>('month');
  const [currency, setCurrency] = useState('');
  const [custom, setCustom] = useState({ from1: '', to1: '', from2: '', to2: '' });
  const today = todayIso();
  const pair = mode === 'week' ? [periodRange('this_week', today), periodRange('last_week', today)]
    : mode === 'month' ? [periodRange('this_month', today), periodRange('last_month', today)]
      : mode === 'year' ? [periodRange('this_year', today), periodRange('last_year', today)]
        : [{ from: custom.from1, to: custom.to1 }, { from: custom.from2, to: custom.to2 }];
  const [a, b] = pair as [{ from: string; to: string }, { from: string; to: string }];
  const ready = [a.from, a.to, b.from, b.to].every((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
  const d = useAnalyticsRpc<{ currency: string; metrics: (Evolution & { code: string })[]; note: string }>('analytics_compare', ready
    ? { p_company: companyId, p_from1: a.from, p_to1: a.to, p_from2: b.from, p_to2: b.to, p_filters: { currency: currency || null } }
    : { p_company: companyId, p_from1: today, p_to1: today, p_from2: today, p_to2: today, p_filters: {} });

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const cur = d.data?.currency ?? 'USD';
  const show = (unit: string, v: string | null) => (v === null ? 'non disponible' : unit === 'kg' ? formatKg(v) : unit === 'money' ? formatAmount(v, cur)
    : unit === 'price' ? `${formatAmount(v, cur)}/kg` : unit === 'pct' ? `${v.replace('.', ',')} %` : v.replace(/\.00$/, ''));
  return (
    <Screen>
      <Card>
        <Chips value={mode} onChange={setMode} options={MODES} />
        {mode === 'custom' ? (
          <>
            <Field label="Période 1 : du (AAAA-MM-JJ)" value={custom.from1} onChangeText={(v) => setCustom({ ...custom, from1: v })} />
            <Field label="Période 1 : au" value={custom.to1} onChangeText={(v) => setCustom({ ...custom, to1: v })} />
            <Field label="Période 2 : du" value={custom.from2} onChangeText={(v) => setCustom({ ...custom, from2: v })} />
            <Field label="Période 2 : au" value={custom.to2} onChangeText={(v) => setCustom({ ...custom, to2: v })} />
          </>
        ) : null}
        <Chips value={currency} onChange={setCurrency} options={[{ value: '', label: 'Devise principale' }, { value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
        {ready ? <Muted>Période 1 : {formatDate(a.from)} → {formatDate(a.to)} · Période 2 : {formatDate(b.from)} → {formatDate(b.to)}</Muted> : <Muted>Saisissez les quatre dates.</Muted>}
      </Card>
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      {d.loading && !d.data ? <Loading /> : null}
      {ready && d.data ? (
        <>
          {d.data.metrics.map((m) => {
            const l = LABELS[m.code] ?? { label: m.code, unit: 'count' as const };
            return (
              <Card key={m.code}>
                <Subtitle>{l.label}</Subtitle>
                <Line label="Période 1" value={show(l.unit, m.current)} />
                <Line label="Période 2" value={show(l.unit, m.previous)} />
                <Line label="Écart" value={m.diff === null ? '—' : `${Number(m.diff) > 0 ? '+' : ''}${show(l.unit, m.diff)}`} />
                <Line label="Évolution" value={m.pct === null ? '—' : `${Number(m.pct) > 0 ? '+' : ''}${m.pct.replace('.', ',')} %`} />
                {m.note ? <Note>{m.note}</Note> : null}
              </Card>
            );
          })}
          <Note>{d.data.note}</Note>
        </>
      ) : null}
    </Screen>
  );
}
