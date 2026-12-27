import { router } from 'expo-router';
import { FilterCard, Line, Note, Restricted, SectionHeader, pct, perKg, useFilters, useSection } from '../../../analytics/components';
import type { BuyersData } from '../../../analytics/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, Loading, Muted, OnlineOnly, Screen, Tag } from '../../../ui/components';
import { formatAmount, formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Acheteurs de terrain (Prompt 10 §9) : classement multicritère, jamais sur le seul volume. */
export default function BuyersAnalysisScreen() {
  const { isOnline } = useSync();
  const filters = useFilters();
  const d = useSection<BuyersData>('buyers', filters);

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const x = d.data;
  return (
    <Screen>
      <FilterCard filters={filters} depot={false} currency={false} />
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      {d.loading && !x ? <Loading /> : null}
      <Restricted data={x} />
      {x && !x.restricted ? (
        <>
          <Card>
            <SectionHeader title="Classement des acheteurs" status={x.status} />
            {x.buyers.length === 0 ? <Muted>Aucun acheteur actif sur la période.</Muted> : null}
            <Note>Score : volume 30 %, prix 20 %, qualité 15 %, livraison 15 %, dépenses 10 %, justification des fonds 10 %.</Note>
          </Card>
          {x.buyers.map((b) => (
            <Card key={b.buyer_id}>
              <SectionHeader title={`${b.rank}. ${b.name} · score ${b.score.replace('.', ',')}`} />
              <Line label="Kg achetés · achats" value={`${formatKg(b.stats.kg)} · ${b.stats.purchases}`} />
              {b.stats.by_currency.map((c) => <Line key={c.currency} label={`Montant · prix moyen (${c.currency === 'CDF' ? 'FC' : c.currency})`} value={`${formatAmount(c.amount, c.currency)} · ${perKg(c.avg_price, c.currency)}`} />)}
              <Line label="Régularité (jours avec achats)" value={`${pct(b.regularity_pct)} (${b.active_days} j)`} />
              <Line label="Achats au-dessus du prix maximum" value={String(b.stats.above_max)} />
              {(b.expenses ?? []).map((e) => <Line key={`e${e.currency}`} label={`Dépenses déclarées · validées (${e.currency === 'CDF' ? 'FC' : e.currency})`} value={`${formatAmount(e.declared, e.currency)} · ${formatAmount(e.validated, e.currency)}`} />)}
              {b.cash.map((c) => <Line key={`c${c.currency}`} label={`Fonds reçus · justifiés · à justifier (${c.currency === 'CDF' ? 'FC' : c.currency})`} value={`${formatAmount(c.received, c.currency)} · ${formatAmount(c.justified, c.currency)} · ${formatAmount(c.to_justify, c.currency)}`} />)}
              {b.objectives.map((o, i) => <Line key={`o${i}`} label={`Objectif ${o.metric}`} value={pct(o.pct)} />)}
              {b.budget_respected ? <Tag label="Budget respecté" tone="success" /> : <Tag label="Dépassement de budget à vérifier" tone="warning" />}
            </Card>
          ))}
          <Card>
            <Line label="Voir les performances détaillées" value="Personnel" onPress={() => router.push('/personnel/performances')} />
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
