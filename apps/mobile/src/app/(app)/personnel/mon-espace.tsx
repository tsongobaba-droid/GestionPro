import { router, type Href } from 'expo-router';
import { useActiveCompany } from '../../../auth/session-context';
import { CashBlock, PendingStaffList, staffLabel, useBuyerSpace } from '../../../staff/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, ListItem, Muted, Screen, Stat, StatRow, Subtitle, Tag, Tile, TileGrid, Title } from '../../../ui/components';
import { formatAmount, formatDate, formatDateTime, formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Espace simplifié de l'acheteur (Prompt 9 §19) : fonctionne hors connexion avec les dernières données reçues. */
export default function BuyerSpace() {
  const { can } = useActiveCompany();
  const { isOnline } = useSync();
  const { summary, at, pending } = useBuyerSpace();
  const go = (href: Href) => () => router.push(href);
  const m = summary?.month ?? null;

  return (
    <Screen>
      {!isOnline ? <Banner kind="info">Hors connexion : vos achats, avances, dépenses et rapports restent sur le téléphone et partent au retour d’Internet. Les montants ci-dessous datent de la dernière synchronisation.</Banner> : null}
      <TileGrid>
        {can('purchases.create') ? <Tile icon="➕" label="Achat" hint="Acheter du cacao" tone="green" onPress={go('/achats/nouveau')} /> : null}
        {can('advances.manage') ? <Tile icon="💵" label="Avance" hint="À un fournisseur" onPress={go('/avances/nouvelle')} /> : null}
        <Tile icon="🧾" label="Dépense" hint="Transport, repas…" tone="gold" onPress={go('/personnel/depense')} />
        <Tile icon="📝" label="Rapport du jour" hint="Activité terrain" onPress={go('/personnel/rapport-activite')} />
        <Tile icon="🏷️" label="Autorisation" hint="Prix exceptionnel" onPress={go('/prix')} />
        <Tile icon="🛒" label="Mes achats" hint="Liste et reçus" onPress={go('/achats')} />
      </TileGrid>

      <Card>
        <Title>Mon argent</Title>
        {summary ? <CashBlock cash={summary.cash} /> : <Muted>Synchronisez une première fois avec Internet pour voir votre budget.</Muted>}
        {at ? <Muted>Données du serveur du {formatDateTime(at)}</Muted> : null}
      </Card>

      {pending.length ? (
        <Card>
          <Subtitle>Saisies pas encore confirmées</Subtitle>
          <Muted>Elles sont sur le téléphone (local) : le serveur ne les a pas encore confirmées.</Muted>
          <PendingStaffList ops={pending} />
        </Card>
      ) : null}

      {summary?.zones.length ? (
        <Card>
          <Subtitle>Mes zones</Subtitle>
          {summary.zones.map((z) => <ListItem key={z.zone_id} title={z.zone} subtitle={z.kind === 'temporary' ? `Temporaire jusqu’au ${formatDate(z.planned_end)}` : 'Permanente'}
                                              right={z.primary ? <Tag label="Principale" tone="info" /> : null} />)}
        </Card>
      ) : null}

      {m ? (
        <Card>
          <Title>Mon mois</Title>
          <StatRow>
            <Stat label="Achats" value={String(m.stats.purchases)} />
            <Stat label="Quantité" value={formatKg(m.stats.kg)} />
          </StatRow>
          {m.stats.by_currency.map((c) => <Muted key={c.currency}>{formatAmount(c.amount, c.currency)} · prix moyen {c.avg_price ? formatAmount(c.avg_price, c.currency) : '—'} / kg</Muted>)}
          <StatRow>
            <Stat label="Score" value={`${m.score} / 100`} tone="info" />
            <Stat label="Rang" value={`n° ${m.rank}`} />
          </StatRow>
          {m.objectives.map((o, i) => (
            <ListItem key={i} title={`${staffLabel.metric(o.metric)} (${staffLabel.period(o.period).toLowerCase()})`}
                      subtitle={`Objectif ${o.target} · réalisé ${o.actual}`}
                      right={<Tag label={`${o.pct} %`} tone={Number(o.pct) >= 100 ? 'success' : Number(o.pct) >= 70 ? 'warning' : 'danger'} />} />
          ))}
        </Card>
      ) : null}

      {summary?.funds.length ? (
        <Card>
          <Subtitle>Fonds reçus et rendus</Subtitle>
          {summary.funds.map((f) => <ListItem key={f.id} title={`${f.direction === 'remit' ? 'Reçu' : 'Rendu'} ${formatAmount(f.amount, f.currency)}`} subtitle={`${f.number} · ${formatDate(f.moved_at)} · ${f.reason}`} />)}
        </Card>
      ) : null}

      {summary?.alerts.length ? (
        <Card>
          <Subtitle>Points à vérifier</Subtitle>
          {summary.alerts.map((a, i) => <Muted key={i}>• {a.text}</Muted>)}
        </Card>
      ) : null}
    </Screen>
  );
}
