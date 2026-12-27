import type { OpStatus } from '@cacao/core';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback } from 'react';
import { View } from 'react-native';
import { useSession } from '../../auth/session-context';
import { useLocalQuery } from '../../db/use-local-query';
import { t } from '../../i18n';
import { useSync } from '../../sync/sync-context';
import { Banner, Button, Card, Empty, ListItem, Muted, Paged, Screen, Subtitle, Tag } from '../../ui/components';
import { formatDateTime } from '../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../ui/error-screen';

interface OpRow {
  id: string;
  type: string;
  status: OpStatus;
  created_at: string;
  attempts: number;
  last_error: string | null;
  server_message: string | null;
}
interface LogRow {
  id: number;
  finished_at: string;
  trigger: string;
  synced: number;
  rejected: number;
  conflicts: number;
  waiting: number;
  error: string | null;
}
const TONE: Record<OpStatus, 'warning' | 'info' | 'success' | 'danger'> = { pending: 'warning', sending: 'info', synced: 'success', rejected: 'danger', conflict: 'warning' };

/** Nom courant et icône de chaque opération : jamais de code technique à l'écran. */
const TYPES: Record<string, [string, string]> = {
  'exchange_rate.create': ['Taux de change', 'arrow-right-left'], 'price_approval.request': ['Demande de prix', 'tag'], 'supplier.create': ['Fournisseur', 'users'],
  'advance.create': ['Avance', 'hand-coins'], 'advance.regularize': ['Régularisation d’avance', 'hand-coins'], 'purchase.create': ['Achat', 'shopping-cart'], 'payment.create': ['Paiement', 'banknote'],
  'lot.create': ['Lot de séchage', 'sun'], 'lot.allocate': ['Cacao ajouté à un lot', 'sun'], 'lot.measure': ['Mesure d’humidité', 'droplets'], 'lot.operation': ['Opération de séchage', 'sun'],
  'lot.loss': ['Perte au séchage', 'trending-down'], 'lot.cost': ['Frais de séchage', 'receipt-text'], 'lot.finish': ['Fin de séchage', 'circle-check'], 'lot.status': ['État d’un lot', 'sun'],
  'stock.purchase_entry': ['Entrée en stock', 'arrow-down'], 'stock.exit': ['Sortie de stock', 'arrow-up'], 'stock.return': ['Retour en stock', 'undo-2'], 'stock.adjust': ['Correction de stock', 'square-pen'],
  'reservation.create': ['Réservation', 'bookmark'], 'transfer.create': ['Transfert', 'arrow-left-right'], 'transfer.status': ['État d’un transfert', 'arrow-left-right'], 'transfer.depart': ['Départ d’un transfert', 'truck'],
  'transfer.receive': ['Réception d’un transfert', 'arrow-down'], 'transfer.close': ['Clôture d’un transfert', 'circle-check'], 'transport.create': ['Transport', 'truck'], 'transport.update': ['Transport', 'truck'],
  'transport.allocate': ['Frais de transport', 'truck'], 'inventory.create': ['Inventaire', 'clipboard-list'], 'customer.create': ['Client', 'contact'], 'order.create': ['Commande', 'clipboard-list'],
  'order.status': ['État d’une commande', 'clipboard-list'], 'sale.create': ['Vente', 'handshake'], 'sale.validate': ['Validation d’une vente', 'handshake'], 'sale.payment': ['Paiement d’un client', 'banknote'],
  'delivery.create': ['Livraison', 'truck'], 'delivery.update': ['Livraison', 'truck'], 'return.create': ['Retour d’un client', 'undo-2'], 'finance.entry.create': ['Recette ou dépense', 'receipt-text'],
  'finance.entry.pay': ['Paiement', 'banknote'], 'finance.transfer.create': ['Transfert d’argent', 'arrow-right-left'], 'finance.obligation.create': ['Dette ou créance', 'scale'],
  'finance.obligation.pay': ['Remboursement', 'banknote'], 'finance.loan.repay': ['Remboursement d’emprunt', 'landmark'], 'finance.closing.submit': ['Clôture de caisse', 'lock'],
  'buyer.funds.create': ['Fonds d’un acheteur', 'wallet'], 'buyer.expense.create': ['Dépense de terrain', 'receipt-text'], 'buyer.report.create': ['Rapport d’activité', 'file-text'],
  'simulation.save': ['Simulation', 'calculator'], 'simulation.decision': ['Décision sur une simulation', 'calculator'], 'notification.update': ['Notification lue ou traitée', 'bell'], 'comment.create': ['Commentaire', 'message-circle'],
};

export default function SyncScreen() {
  const tr = t();
  const db = useSQLiteContext();
  const { session } = useSession();
  const { sync, isOnline, connection, version, lastLog, unsent } = useSync();
  const userId = session?.user.id ?? null;
  const query = useCallback(async (): Promise<{ ops: OpRow[]; logs: LogRow[] }> => {
    if (!userId) return { ops: [], logs: [] };
    void version; // relance après chaque synchronisation
    const ops = await db.getAllAsync<OpRow>(
      `SELECT id, type, status, created_at, attempts, last_error, server_message
         FROM outbox WHERE user_id = ? ORDER BY CASE status WHEN 'rejected' THEN 0 WHEN 'conflict' THEN 0 WHEN 'synced' THEN 2 ELSE 1 END, created_at DESC LIMIT 100`,
      [userId],
    );
    const logs = await db.getAllAsync<LogRow>('SELECT * FROM sync_log ORDER BY id DESC LIMIT 10');
    return { ops, logs };
  }, [db, userId, version]);
  const { ops, logs } = useLocalQuery(query, { ops: [], logs: [] });
  const refused = ops.filter((o) => o.status === 'rejected' || o.status === 'conflict').length;

  return (
    <Screen>
      <Card>
        {!isOnline ? <Banner kind="warning">{tr.sync.offlineHint}</Banner>
          : lastLog?.error ? <Banner kind="error">{`L’envoi n’a pas abouti : ${lastLog.error} Vos opérations sont gardées. Réessayez.`}</Banner>
            : unsent > 0 ? <Banner kind="info">{`${unsent} opération(s) en attente d’envoi. Elles ne sont pas encore vérifiées par le serveur.`}</Banner>
              : <Banner kind="success">Tout est envoyé et vérifié par le serveur.</Banner>}
        {refused ? <Banner kind="error">{`${refused} opération(s) refusée(s) ou en conflit : lisez le motif ci-dessous.`}</Banner> : null}
        <Button label={`🔄 ${tr.sync.now}`} onPress={() => void sync('manual')} loading={connection === 'syncing'} disabled={!isOnline} />
        <Muted>{tr.sync.lastRun} : {logs[0] ? formatDateTime(logs[0].finished_at) : tr.sync.never}</Muted>
      </Card>
      <Card>
        <Subtitle>{tr.sync.queue}</Subtitle>
        <Paged items={ops} empty={<Empty icon="cloud-check" title={tr.sync.nothing} />} render={(o) => {
          const [name, icon] = TYPES[o.type] ?? ['Opération', 'file-text'];
          return (
            <View key={o.id}>
              <ListItem icon={icon} title={name} subtitle={`${formatDateTime(o.created_at)}${o.attempts > 1 ? ` · ${o.attempts} essais` : ''}`} right={<Tag label={tr.sync[o.status]} tone={TONE[o.status]} />} />
              {o.server_message && o.status !== 'synced' ? <Banner kind="error">{`Motif : ${o.server_message}`}</Banner> : null}
            </View>
          );
        }} />
      </Card>
      <Card>
        <Subtitle>{tr.sync.history}</Subtitle>
        {logs.length === 0 ? <Muted>Aucun envoi pour l’instant.</Muted> : null}
        {logs.map((l) => (
          <ListItem key={l.id} icon={l.error ? 'cloud-alert' : 'cloud-check'} title={formatDateTime(l.finished_at)}
                    subtitle={l.error ? 'Échec de l’envoi' : [`${l.synced} envoyée(s)`, l.rejected ? `${l.rejected} refusée(s)` : '', l.conflicts ? `${l.conflicts} en conflit` : '', l.waiting ? `${l.waiting} en attente` : ''].filter(Boolean).join(' · ')} />
        ))}
      </Card>
    </Screen>
  );
}
