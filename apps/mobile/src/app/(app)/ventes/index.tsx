import { dec } from '@cacao/core';
import { router, type Href } from 'expo-router';
import { useActiveCompany } from '../../../auth/session-context';
import { PendingSalesList, SaleStatusTag, useSalesData } from '../../../sales/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, ListItem, Muted, Screen, Stat, StatRow, Subtitle, Tile, TileGrid, Title } from '../../../ui/components';
import { formatAmount, formatDate, formatDateTime, formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Accueil commercial (Prompt 7 §14) : grandes tuiles, chiffres du mois, ventes récentes, saisies en attente. */
export default function SalesHome() {
  const { companyId, can } = useActiveCompany();
  const { isOnline } = useSync();
  const d = useSalesData(companyId);
  const go = (href: Href) => () => router.push(href);
  const month = new Date().toISOString().slice(0, 7);
  const monthSales = d.sales.filter((s) => s.status === 'validated' && s.sold_at.slice(0, 7) === month);
  const totals = new Map<string, { kg: number; revenue: number; collected: number }>();
  for (const s of monthSales) {
    const t = totals.get(s.currency) ?? { kg: 0, revenue: 0, collected: 0 };
    t.kg += Number(s.quantity_kg); t.revenue += Number(s.net_amount) - Number(s.credited_amount); t.collected += Number(s.paid_amount);
    totals.set(s.currency, t);
  }
  const receivables = new Map<string, number>();
  for (const r of d.receivables) receivables.set(r.currency, (receivables.get(r.currency) ?? 0) + Number(r.balance));
  const openOrders = d.orders.filter((o) => !['delivered', 'cancelled'].includes(o.status)).length;
  const drafts = d.sales.filter((s) => s.status === 'draft').length;
  const pendingReturns = d.sales.flatMap((s) => s.returns).filter((r) => r.status === 'active' && ['pending', 'quarantine', 'recheck'].includes(r.decision)).length;
  const toDeliver = d.sales.filter((s) => s.status === 'validated' && s.deliveries.every((x) => x.status === 'cancelled')).length;

  return (
    <Screen>
      {!isOnline ? <Banner kind="info">Hors connexion : vous pouvez préparer commandes, ventes, livraisons et reçus provisoires. Le serveur confirmera le stock au retour d’Internet.</Banner> : null}
      <TileGrid>
        {can('sales.create') ? <Tile icon="🧾" label="Nouvelle vente" hint="Client, cacao, prix" tone="green" onPress={go('/ventes/nouvelle')} /> : null}
        <Tile icon="📃" label="Ventes" hint="Liste et paiements" badge={drafts ? String(drafts) : null} onPress={go('/ventes/liste')} />
        <Tile icon="👥" label="Clients" hint="Fiches et relevés" onPress={go('/ventes/clients')} />
        <Tile icon="📝" label="Commandes" hint="Avant la vente" badge={openOrders ? String(openOrders) : null} onPress={go('/ventes/commandes')} />
        <Tile icon="🚛" label="Livraisons" hint="Expédier, réceptionner" badge={toDeliver ? String(toDeliver) : null} onPress={go('/ventes/livraisons')} />
        <Tile icon="⏳" label="Créances" hint="Clients qui doivent" badge={d.receivables.length ? String(d.receivables.length) : null} onPress={go('/ventes/creances')} />
        <Tile icon="↩️" label="Retours" hint="Contrôle et décision" badge={pendingReturns ? String(pendingReturns) : null} onPress={go('/ventes/retours')} />
        {can('sales.prices') || can('sales.validate') ? <Tile icon="🏷️" label="Prix de vente" hint="Habituel, négocié…" tone="gold" onPress={go('/ventes/prix')} /> : null}
        <Tile icon="📊" label="Tableau commercial" hint="Chiffres et rapports" onPress={go('/ventes/tableau')} />
      </TileGrid>

      <Card>
        <Title>Ce mois-ci</Title>
        {[...totals.entries()].map(([cur, t]) => (
          <StatRow key={cur}>
            <Stat label={`Ventes (${monthSales.filter((s) => s.currency === cur).length})`} value={formatKg(t.kg.toFixed(3))} />
            <Stat label="Chiffre d’affaires" value={formatAmount(t.revenue.toFixed(2), cur)} tone="info" />
            <Stat label="Encaissé" value={formatAmount(t.collected.toFixed(2), cur)} tone="success" />
          </StatRow>
        ))}
        {totals.size === 0 ? <Muted>Aucune vente validée ce mois-ci.</Muted> : null}
        {[...receivables.entries()].map(([cur, v]) => (
          <Stat key={cur} label={`Créances clients (${cur})`} value={formatAmount(v.toFixed(2), cur)} tone={v > 0 ? 'warning' : 'neutral'} onPress={go('/ventes/creances')} />
        ))}
        <Muted>Le chiffre d’affaires n’est pas un bénéfice : la marge se calcule avec le coût de revient du cacao.</Muted>
        {d.at ? <Muted>Données du {formatDateTime(d.at)}</Muted> : null}
      </Card>

      <Card>
        <Subtitle>Dernières ventes</Subtitle>
        {d.sales.slice(0, 8).map((s) => (
          <ListItem key={s.id} title={`${s.number} · ${d.customerName(s.customer_id)}`}
                    subtitle={`${formatDate(s.sold_at)} · ${formatKg(s.quantity_kg)} · ${formatAmount(s.net_amount, s.currency)}${dec(s.balance).gt(0) && s.status === 'validated' ? ` · reste ${formatAmount(s.balance, s.currency)}` : ''}`}
                    right={<SaleStatusTag s={s} />} onPress={() => router.push({ pathname: '/ventes/[id]', params: { id: s.id } })} />
        ))}
        {d.sales.length === 0 ? <Muted>Aucune vente pour l’instant.</Muted> : null}
      </Card>

      {d.pending.length > 0 ? (
        <Card>
          <Subtitle>Saisies en attente ou refusées</Subtitle>
          <PendingSalesList ops={d.pending} />
        </Card>
      ) : null}
    </Screen>
  );
}
