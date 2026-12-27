import { PERFORMANCE_WEIGHTS } from '@cacao/core';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { rpc } from '../../../lib/api';
import { useRemote } from '../../../lib/use-remote';
import { useRefs } from '../../../purchases/refs';
import { monthStart, staffLabel, todayIso } from '../../../staff/components';
import type { BuyerPerf } from '../../../staff/store';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, OnlineOnly, Screen, Stat, StatRow, Subtitle, Tag, Title } from '../../../ui/components';
import { formatAmount, formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const CRITERIA: Record<keyof typeof PERFORMANCE_WEIGHTS, string> = {
  volume: 'Volume', price: 'Respect des prix', quality: 'Qualité', delivery: 'Livraison au dépôt', expenses: 'Maîtrise des dépenses', justification: 'Justification des fonds',
};

/** Classement des acheteurs sur une période : jamais sur la quantité seule (score sur 6 critères pondérés). */
export default function PerformanceScreen() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const refs = useRefs(companyId);
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayIso());
  const [zone, setZone] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => rpc<{ buyers: BuyerPerf[]; note: string }>('buyer_performance', { p_company: companyId, p_from: from, p_to: to, p_filters: { zone_id: zone || null } }),
    [companyId, from, to, zone]);
  const perf = useRemote(load, { buyers: [] as BuyerPerf[], note: '' });

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  return (
    <Screen>
      {perf.error ? <Banner kind="error">{perf.error}</Banner> : null}
      <Card>
        <Title>Performances</Title>
        <Field label="Du (AAAA-MM-JJ)" value={from} onChangeText={setFrom} />
        <Field label="Au (AAAA-MM-JJ)" value={to} onChangeText={setTo} />
        <Choice value={zone} onChange={setZone} options={[{ value: '', label: 'Toutes les zones' }, ...refs.activeZones.map((z) => ({ value: z.id, label: z.name }))]} />
        <Muted>{perf.data.note}</Muted>
        <Muted>Poids : {Object.entries(PERFORMANCE_WEIGHTS).map(([k, v]) => `${CRITERIA[k as keyof typeof CRITERIA]} ${v} %`).join(' · ')}</Muted>
      </Card>
      {perf.data.buyers.map((b) => (
        <Card key={b.buyer_id}>
          <Subtitle>n° {b.rank} · {b.name}</Subtitle>
          <Tag label={`Score ${b.score} / 100`} tone={Number(b.score) >= 70 ? 'success' : Number(b.score) >= 50 ? 'warning' : 'danger'} />
          <StatRow>
            <Stat label="Achats" value={String(b.stats.purchases)} />
            <Stat label="Quantité" value={formatKg(b.stats.kg)} />
          </StatRow>
          {b.stats.by_currency.map((c) => <Muted key={c.currency}>{formatAmount(c.amount, c.currency)} · prix moyen {c.avg_price ? formatAmount(c.avg_price, c.currency) : '—'} / kg</Muted>)}
          <Muted>Fournisseurs : {b.stats.suppliers} (nouveaux : {b.stats.new_suppliers}) · avances : {b.stats.advances} · au-dessus du prix max : {b.stats.above_max}</Muted>
          <Muted>Livré au dépôt : {formatKg(b.stats.delivered_kg)}{b.stats.undelivered ? ` · ${b.stats.undelivered} achat(s) non livré(s)` : ''}</Muted>
          <Button label={open === b.buyer_id ? 'Masquer le détail' : 'Voir le détail'} variant="link" onPress={() => setOpen(open === b.buyer_id ? null : b.buyer_id)} />
          {open === b.buyer_id ? (
            <>
              {Object.entries(b.components).map(([k, v]) => <ListItem key={k} title={CRITERIA[k as keyof typeof CRITERIA]} right={<Tag label={`${v} / 100`} tone="neutral" />} />)}
              {b.objectives.map((o, i) => <ListItem key={i} title={`${staffLabel.metric(o.metric)} (${staffLabel.period(o.period).toLowerCase()})`} subtitle={`Objectif ${o.target} · réalisé ${o.actual} · écart ${o.gap}`}
                                                    right={<Tag label={`${o.pct} %`} tone={Number(o.pct) >= 100 ? 'success' : 'warning'} />} />)}
              {b.stats.by_zone.map((z) => <Muted key={z.zone}>• {z.zone} : {formatKg(z.kg)} ({z.purchases} achat(s))</Muted>)}
            </>
          ) : null}
        </Card>
      ))}
      {!perf.loading && !perf.data.buyers.length ? <Muted>Aucun acheteur sur cette période.</Muted> : null}
    </Screen>
  );
}
