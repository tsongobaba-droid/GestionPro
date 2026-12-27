import { dec } from '@cacao/core';
import { router, type Href } from 'expo-router';
import { useActiveCompany } from '../../../auth/session-context';
import { CacheAge, Levels, PendingList, stockLabel, sumLevels, useStockData } from '../../../stock/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, ListItem, Muted, Screen, Stat, StatRow, Subtitle, Tile, TileGrid, Title } from '../../../ui/components';
import { formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Tableau de bord logistique (Prompt 6 §12) : stock par état et par dépôt, flux, alertes, accès rapides. */
export default function StockHome() {
  const { companyId, can } = useActiveCompany();
  const { isOnline } = useSync();
  const s = useStockData(companyId);
  const go = (href: Href) => () => router.push(href);
  const total = sumLevels(s.depots);
  const flow = s.overview?.flow;
  const openTransfers = s.transfers.filter((t) => !['closed', 'cancelled'].includes(t.status));
  const late = s.transports.filter((t) => t.status === 'in_transit').length;

  return (
    <Screen>
      {!isOnline ? <Banner kind="info">Hors connexion : vous voyez le dernier stock reçu. Vos saisies partiront au retour d’Internet.</Banner> : null}
      <Card>
        <Title>Stock de l’entreprise</Title>
        <Levels d={total} />
        <Muted>Stock physique total : {formatKg(dec(total.wet).plus(dec(total.drying)).plus(dec(total.dry)).plus(dec(total.transit)).toFixed(3))} — chaque kilo n’est compté qu’une fois (humide, séchage, sec ou transit).</Muted>
        <CacheAge at={s.at} />
      </Card>

      {s.overview && s.overview.alerts.length > 0 ? (
        <Card>
          <Subtitle>Alertes ({s.overview.alerts.length})</Subtitle>
          {s.overview.alerts.map((a, i) => (
            <Banner key={`${a.kind}-${i}`} kind={a.kind === 'negative' || a.kind === 'weight_gap' ? 'error' : 'warning'}>{a.text}</Banner>
          ))}
        </Card>
      ) : null}

      <TileGrid>
        {can('stock.entries') ? <Tile icon="📥" label="Entrée" hint="Achat ou retour" tone="green" badge={flow?.awaiting_entry ? String(flow.awaiting_entry) : null} onPress={go('/stock/entree')} /> : null}
        {can('stock.exits') ? <Tile icon="📤" label="Sortie" hint="Vente, transport, perte" onPress={go('/stock/sortie')} /> : null}
        <Tile icon="🚚" label="Transferts" hint="Entre dépôts" badge={openTransfers.length ? String(openTransfers.length) : null} onPress={go('/stock/transferts')} />
        {can('transport.manage') || can('stock.read') ? <Tile icon="🛻" label="Transports" hint="Véhicules et coûts" badge={late ? String(late) : null} onPress={go('/stock/transports')} /> : null}
        <Tile icon="📋" label="Inventaires" hint="Comptage physique" onPress={go('/stock/inventaire')} />
        <Tile icon="📒" label="Mouvements" hint="Journal du stock" onPress={go('/stock/mouvements')} />
        <Tile icon="🔖" label="Réservations" hint="Pour un client" onPress={go('/stock/reservations')} />
        {can('stock.value') ? <Tile icon="💲" label="Valeur du stock" hint="Coût et valorisation" onPress={go('/stock/valorisation')} /> : null}
        {can('stock.validate') ? <Tile icon="⚖️" label="Ajustement" hint="Correction autorisée" onPress={() => router.push({ pathname: '/stock/sortie', params: { mode: 'adjust' } })} /> : null}
        {can('stock.validate') || can('depots.manage') ? <Tile icon="🔔" label="Seuils d’alerte" hint="Réglages" tone="gold" onPress={go('/stock/reglages')} /> : null}
      </TileGrid>

      {flow ? (
        <Card>
          <Subtitle>30 derniers jours</Subtitle>
          <StatRow>
            <Stat label="Entrées (achats, retours)" value={formatKg(flow.entries_30d)} tone="info" />
            <Stat label="Cacao sec obtenu" value={formatKg(flow.dry_in_30d)} tone="success" />
          </StatRow>
          <StatRow>
            <Stat label="Sorties (ventes, transport)" value={formatKg(flow.exits_30d)} />
            <Stat label="Pertes constatées" value={formatKg(flow.losses_30d)} tone={dec(flow.losses_30d).gt(0) ? 'warning' : 'neutral'} />
            <Stat label="Transferts en cours" value={String(flow.transfers_open)} />
          </StatRow>
        </Card>
      ) : null}

      <Card>
        <Subtitle>Comparer les dépôts ({s.depots.length})</Subtitle>
        {s.depots.map((d) => (
          <ListItem key={d.depot_id} title={`${d.name}${d.code ? ` (${d.code})` : ''}${d.status !== 'active' ? ' · inactif' : ''}`}
                    subtitle={`Humide ${formatKg(d.wet)} · séchage ${formatKg(d.drying)} · sec ${formatKg(d.dry)}${dec(d.transit).gt(0) ? ` · transit ${formatKg(d.transit)}` : ''} · ${stockLabel.depotType(d.type)}`}
                    onPress={() => router.push({ pathname: '/stock/depot/[id]', params: { id: d.depot_id } })} />
        ))}
        {s.depots.length === 0 ? <Muted>Aucun dépôt autorisé. Les dépôts se créent dans Gestion → Zones et dépôts.</Muted> : null}
      </Card>

      {s.pending.length > 0 ? (
        <Card>
          <Subtitle>Saisies en attente ou refusées</Subtitle>
          <PendingList ops={s.pending} />
        </Card>
      ) : null}
    </Screen>
  );
}
