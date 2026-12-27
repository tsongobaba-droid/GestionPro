import { router, type Href } from 'expo-router';
import { useActiveCompany } from '../../../auth/session-context';
import {
  ACCOUNT_KIND, FilterCard, Line, Note, Restricted, SectionHeader, kg, money, pct, perKg, useAnalyticsRpc, useFilters,
} from '../../../analytics/components';
import type { DashboardData } from '../../../analytics/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, Loading, Muted, OnlineOnly, Screen, Stat, StatRow, Tile, TileGrid } from '../../../ui/components';
import { formatAmount, formatDateTime, formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const go = (href: string) => () => router.push(href as Href);

/** Tableau de bord général (Prompt 10 §1) : achats, séchage, stocks, ventes, finance et rentabilité de la période. */
export default function GeneralDashboardScreen() {
  const { companyId, can } = useActiveCompany();
  const { isOnline } = useSync();
  const filters = useFilters();
  const { f, params } = filters;
  const d = useAnalyticsRpc<DashboardData>('analytics_dashboard', { p_company: companyId, p_from: f.from, p_to: f.to, p_filters: params });

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const x = d.data;
  return (
    <Screen>
      <FilterCard filters={filters} />
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      {d.loading && !x ? <Loading /> : null}
      {x ? (
        <>
          {x.alerts.length || x.quality_issues ? (
            <Card>
              <StatRow>
                <Stat label="Alertes" value={String(x.alerts.length)} tone={x.alerts.length ? 'warning' : 'success'} onPress={go('/analyse/alertes')} />
                <Stat label="Contrôles à vérifier" value={String(x.quality_issues)} tone={x.quality_issues ? 'warning' : 'success'} onPress={go('/analyse/qualite')} />
              </StatRow>
            </Card>
          ) : null}

          <Card>
            <SectionHeader title="A. Achats" status={x.purchases.status} />
            <Restricted data={x.purchases} />
            {!x.purchases.restricted ? (
              <>
                <StatRow>
                  <Stat label="Kg achetés" value={formatKg(x.purchases.kg)} onPress={go('/analyse/achats')} />
                  <Stat label="Achats" value={String(x.purchases.count)} />
                </StatRow>
                {x.purchases.by_currency.map((c) => (
                  <Line key={c.currency} label={`Montant ${c.currency === 'CDF' ? 'FC' : c.currency} · prix moyen`} value={`${formatAmount(c.amount, c.currency)} · ${perKg(c.avg_price, c.currency)}`} />
                ))}
                {x.purchases.by_zone.slice(0, 3).map((z, i) => <Line key={`z${i}`} label={`Zone ${z.name}`} value={formatKg(z.kg)} />)}
                {x.purchases.by_buyer.slice(0, 3).map((b, i) => <Line key={`b${i}`} label={`Acheteur ${b.name}`} value={formatKg(b.kg)} />)}
                {x.purchases.pending_approval ? <Muted>{x.purchases.pending_approval} achat(s) en attente d’approbation, non comptés.</Muted> : null}
              </>
            ) : null}
          </Card>

          <Card>
            <SectionHeader title="B. Séchage" status={x.drying.status} />
            <Restricted data={x.drying} />
            {!x.drying.restricted ? (
              <>
                <StatRow>
                  <Stat label="Rendement pondéré" value={pct(x.drying.yield_pct)} onPress={go('/analyse/sechage')} />
                  <Stat label="Lots en cours" value={String(x.drying.in_progress_count)} />
                </StatRow>
                <Line label="Humide envoyé au séchage" value={formatKg(x.drying.sent_wet_kg)} />
                <Line label="Sec obtenu (lots terminés)" value={formatKg(x.drying.final_kg)} />
                <Line label="Perte théorique / réelle" value={`${kg(x.drying.theoretical_loss_kg)} / ${kg(x.drying.real_loss_kg)}`} />
                <Line label="Humidité moyenne à l’entrée" value={pct(x.drying.avg_moisture_pct)} />
                <Line label="Lots terminés" value={String(x.drying.finished_count)} />
              </>
            ) : null}
          </Card>

          <Card>
            <SectionHeader title="C. Stocks (aujourd’hui)" status={x.stock.status} />
            <Restricted data={x.stock} />
            {!x.stock.restricted ? (
              <>
                <StatRow>
                  <Stat label="Stock physique" value={formatKg(x.stock.total_kg)} onPress={go('/analyse/stocks')} />
                  <Stat label="Disponible à la vente" value={formatKg(x.stock.available_kg)} tone="success" />
                </StatRow>
                <Line label="Humide · en séchage · sec" value={`${formatKg(x.stock.wet_kg)} · ${formatKg(x.stock.drying_kg)} · ${formatKg(x.stock.dry_kg)}`} />
                <Line label="En transit · réservé" value={`${formatKg(x.stock.transit_kg)} · ${formatKg(x.stock.reserved_kg)}`} />
                {x.stock.value.map((v, i) => <Line key={i} label={`Valeur ${v.stage === 'wet' ? 'humide' : 'sec'} (au coût)`} value={formatAmount(v.amount, v.currency)} />)}
              </>
            ) : null}
          </Card>

          <Card>
            <SectionHeader title="D. Ventes" status={x.sales.status} />
            <Restricted data={x.sales} />
            {!x.sales.restricted ? (
              <>
                <StatRow>
                  <Stat label="Kg vendus" value={formatKg(x.sales.kg)} onPress={go('/analyse/ventes')} />
                  <Stat label="Ventes" value={String(x.sales.count)} />
                </StatRow>
                {x.sales.by_currency.map((c) => (
                  <Muted key={c.currency}>
                    {c.currency === 'CDF' ? 'FC' : c.currency} : chiffre d’affaires {formatAmount(c.revenue, c.currency)} · prix moyen {perKg(c.avg_price, c.currency)} · encaissé {formatAmount(c.collected, c.currency)} · reste {formatAmount(c.outstanding, c.currency)} · payées {c.paid}, partielles {c.partial}, à crédit {c.unpaid}
                  </Muted>
                ))}
                <Note>Le chiffre d’affaires n’est pas un bénéfice.</Note>
              </>
            ) : null}
          </Card>

          <Card>
            <SectionHeader title="E. Finance" status={x.finance.status} />
            <Restricted data={x.finance} />
            {!x.finance.restricted ? (
              <>
                {(x.finance.balances ?? []).map((b, i) => <Line key={i} label={`${ACCOUNT_KIND[b.kind] ?? b.kind} (${b.count})`} value={formatAmount(b.balance, b.currency)} onPress={go('/analyse/finance')} />)}
                {(x.finance.receipts ?? []).map((r, i) => <Line key={`r${i}`} label="Recettes de la période" value={formatAmount(r.amount, r.currency)} />)}
                {(x.finance.expenses ?? []).map((e, i) => <Line key={`e${i}`} label="Dépenses engagées · payées" value={`${formatAmount(e.committed, e.currency)} · ${formatAmount(e.paid, e.currency)}`} />)}
                <Note>Une entrée d’argent (apport, emprunt) n’est pas un bénéfice. FC et USD restent séparés.</Note>
              </>
            ) : null}
          </Card>

          <Card>
            <SectionHeader title="F. Rentabilité" status={x.profit.status} />
            <Restricted data={x.profit} />
            {!x.profit.restricted ? (
              <>
                <Line label="Prix moyen d’achat" value={perKg(x.profit.avg_purchase_price, x.currency)} />
                <Line label="Coût de revient du kg sec" value={perKg(x.profit.cost_per_dry_kg, x.currency)} onPress={go('/analyse/rentabilite')} />
                <Line label="Prix moyen de vente" value={perKg(x.profit.avg_sale_price, x.currency)} />
                {(x.profit.income_statement?.by_currency ?? []).map((c) => (
                  <Muted key={c.currency}>
                    {c.currency === 'CDF' ? 'FC' : c.currency} : marge brute {money(c.gross_margin, c.currency)} · charges {money(c.operating, c.currency)} · résultat estimé {money(c.net_result, c.currency)}{c.realized_net !== undefined ? ` · réalisé ${money(c.realized_net, c.currency)}` : ''}
                  </Muted>
                ))}
              </>
            ) : null}
          </Card>

          <Muted>Calculé le {formatDateTime(x.generated_at)}</Muted>
        </>
      ) : null}

      <TileGrid>
        <Tile icon="🛒" label="Achats" onPress={go('/analyse/achats')} />
        <Tile icon="☀️" label="Séchage" onPress={go('/analyse/sechage')} />
        <Tile icon="🏬" label="Stocks" onPress={go('/analyse/stocks')} />
        <Tile icon="🤝" label="Ventes" tone="green" onPress={go('/analyse/ventes')} />
        <Tile icon="🏦" label="Finance" tone="gold" onPress={go('/analyse/finance')} />
        <Tile icon="📈" label="Rentabilité" tone="gold" onPress={go('/analyse/rentabilite')} />
        <Tile icon="🧑‍🌾" label="Acheteurs" tone="green" onPress={go('/analyse/acheteurs')} />
        <Tile icon="🗺️" label="Zones" onPress={go('/analyse/zones')} />
        <Tile icon="🎯" label="Indicateurs" onPress={go('/analyse/kpi')} />
        <Tile icon="⚖️" label="Comparer" hint="Deux périodes" onPress={go('/analyse/comparaison')} />
        <Tile icon="🔔" label="Alertes" onPress={go('/analyse/alertes')} />
        <Tile icon="✅" label="Fiabilité" hint="Contrôles" onPress={go('/analyse/qualite')} />
        <Tile icon="📄" label="Rapports" hint="PDF et Excel" onPress={go('/analyse/rapports')} />
        {can('analytics.settings') ? <Tile icon="⚙️" label="Seuils" hint="Alertes, objectifs" onPress={go('/analyse/reglages')} /> : null}
      </TileGrid>
    </Screen>
  );
}
