import { canTransferTransition, checkReceipt, dec, newId, GAP_DECISIONS, transferCanDepart, transferCanReceive, type GapDecision, type TransferStatus } from '@cacao/core';
import { useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../../auth/session-context';
import { PendingList, stockLabel, TRANSFER_TONE, useStockData } from '../../../../stock/components';
import { stockOp } from '../../../../stock/store';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Loading, Muted, Screen, Stat, StatRow, Subtitle, Tag, Title } from '../../../../ui/components';
import { formatDateTime, formatKg, parseAmount } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

/** Fiche d'un transfert (Prompt 6 §6–§8) : validation, préparation, départ, réception, clôture des écarts. */
export default function TransferScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, can } = useActiveCompany();
  const { notifyChange } = useSync();
  const s = useStockData(companyId);
  const t = s.transfers.find((x) => x.id === id);
  const [panel, setPanel] = useState<'' | 'depart' | 'receive' | 'close' | 'cancel'>('');
  const [f, setF] = useState({ kg: '', notes: '', reason: '', decision: 'loss' as GapDecision, vehicle: '', driver: '', carrier: '', cost: '', currency: 'USD' as 'USD' | 'CDF' });
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  if (!t) return s.at ? <Screen><Muted>Transfert introuvable (synchronisez s’il vient d’être créé).</Muted></Screen> : <Loading />;
  const name = (d: string) => s.depots.find((x) => x.depot_id === d)?.name ?? '—';
  const ops = s.pending.filter((op) => op.payload.transfer_id === t.id || op.id === t.id);
  const waiting = ops.some((op) => op.status === 'pending' || op.status === 'sending');
  const shipped = t.shipped_kg ?? t.quantity_kg;
  const gap = t.shipped_kg ? dec(t.shipped_kg).minus(dec(t.received_kg)) : dec(0);
  const actor = deviceId ? { companyId, userId, deviceId } : null;

  async function send(type: Parameters<typeof stockOp>[2], payload: Record<string, unknown>, ok: string) {
    if (!actor) return;
    await stockOp(db, actor, type, { transfer_id: t!.id, ...payload });
    notifyChange();
    setPanel('');
    setF({ ...f, kg: '', notes: '', reason: '' });
    setMessage({ kind: 'success', text: ok });
  }
  const status = (to: TransferStatus, ok: string, reason?: string) => send('transfer.status', { status: to, reason: reason ?? null }, ok);

  async function depart() {
    const kg = f.kg ? parseAmount(f.kg, 3) : t!.quantity_kg;
    if (!kg) return setMessage({ kind: 'error', text: 'Poids expédié invalide.' });
    const cost = f.cost ? parseAmount(f.cost, 2) : null;
    if (f.cost && !cost) return setMessage({ kind: 'error', text: 'Coût invalide.' });
    const transport = can('transport.manage') && (f.vehicle || f.driver || f.carrier || cost)
      ? { id: newId(), kind: f.carrier ? 'external' : 'internal', vehicle: f.vehicle || null, driver: f.driver || null, carrier: f.carrier || null, cost: cost ?? '0', extra_costs: '0', currency: f.currency }
      : null;
    await send('transfer.depart', { shipped_kg: kg, departed_at: new Date().toISOString(), transport }, `Départ enregistré : ${formatKg(kg)} en transit.`);
  }

  async function receive() {
    const kg = parseAmount(f.kg, 3);
    if (!kg) return setMessage({ kind: 'error', text: 'Poids reçu invalide.' });
    try { checkReceipt(shipped, t!.receipts.map((r) => r.received_kg), kg); } catch (e) { return setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) }); }
    await send('transfer.receive', { received_kg: kg, received_at: new Date().toISOString(), notes: f.notes || null }, `Réception de ${formatKg(kg)} enregistrée.`);
  }

  async function close() {
    if (gap.gt(0) && f.reason.trim().length < 3) return setMessage({ kind: 'error', text: 'Expliquez l’écart (motif obligatoire).' });
    await send('transfer.close', { gap_reason: f.reason.trim() || null, gap_decision: gap.gt(0) ? f.decision : null }, 'Transfert clôturé.');
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>{t.number}</Title>
        <Tag label={stockLabel.transfer(t.status)} tone={TRANSFER_TONE[t.status]} />
        <Muted>{name(t.from_depot_id)} → {name(t.to_depot_id)} · cacao {t.state === 'dry' ? 'sec' : 'humide'}</Muted>
        <StatRow>
          <Stat label="Demandé" value={formatKg(t.quantity_kg)} />
          <Stat label="Expédié" value={t.shipped_kg ? formatKg(t.shipped_kg) : '—'} />
          <Stat label="Reçu" value={formatKg(t.received_kg)} tone="success" />
          {t.shipped_kg ? <Stat label="Écart" value={formatKg(gap.toFixed(3))} tone={gap.gt(0) ? 'warning' : 'neutral'} /> : null}
        </StatRow>
        <Muted>Créé le {formatDateTime(t.created_at)}{t.departed_at ? ` · parti le ${formatDateTime(t.departed_at)}` : ''}{t.closed_at ? ` · clôturé le ${formatDateTime(t.closed_at)}` : ''}</Muted>
        {t.notes ? <Muted>Observation : {t.notes}</Muted> : null}
        {t.gap_reason ? <Muted>Écart : {t.gap_reason} ({stockLabel.decision(t.gap_decision)})</Muted> : null}
        {t.status_reason ? <Muted>Motif : {t.status_reason}</Muted> : null}
        {waiting ? <Banner kind="info">Une étape attend l’envoi au serveur : synchronisez avant la suivante.</Banner> : null}
      </Card>

      {!waiting ? (
        <Card>
          <Subtitle>Étape suivante</Subtitle>
          {t.status === 'draft' && can('stock.transfers') ? <Button label="Envoyer pour validation" onPress={() => void status('pending', 'Envoyé pour validation.')} /> : null}
          {t.status === 'pending' && can('stock.validate') ? <Button label="Valider le transfert" onPress={() => void status('validated', 'Transfert validé.')} /> : null}
          {t.status === 'pending' && !can('stock.validate') ? <Muted>En attente de validation par un responsable (permission stock.validate).</Muted> : null}
          {t.status === 'validated' && can('stock.transfers') ? <Button label="Mettre en préparation" variant="secondary" onPress={() => void status('preparing', 'Transfert en préparation.')} /> : null}
          {transferCanDepart(t.status) && can('stock.transfers') ? <Button label="Enregistrer le départ" onPress={() => setPanel('depart')} /> : null}
          {transferCanReceive(t.status) && (can('stock.transfers') || can('stock.entries')) ? <Button label="Enregistrer une réception" onPress={() => setPanel('receive')} /> : null}
          {['in_transit', 'partially_received', 'received'].includes(t.status) && can('stock.transfers') ? <Button label="Clôturer le transfert" variant="secondary" onPress={() => setPanel('close')} /> : null}
          {canTransferTransition(t.status, 'cancelled') && can('stock.transfers') ? <Button label="Annuler le transfert" confirm="Annuler ce transfert ? Le cacao reste dans le dépôt de départ." variant="link" onPress={() => setPanel('cancel')} /> : null}
          {['closed', 'cancelled'].includes(t.status) ? <Muted>Transfert terminé.</Muted> : null}

          {panel === 'depart' ? (
            <>
              <Field label={`Poids réellement chargé (kg) — par défaut ${formatKg(t.quantity_kg)}`} value={f.kg} onChangeText={(v) => setF({ ...f, kg: v })} keyboardType="decimal-pad" />
              {can('transport.manage') ? (<><Muted>Transport (facultatif)</Muted>
              <Field label="Véhicule / plaque" value={f.vehicle} onChangeText={(v) => setF({ ...f, vehicle: v })} />
              <Field label="Chauffeur" value={f.driver} onChangeText={(v) => setF({ ...f, driver: v })} />
              <Field label="Transporteur" value={f.carrier} onChangeText={(v) => setF({ ...f, carrier: v })} />
              <Field label="Coût du transport" value={f.cost} onChangeText={(v) => setF({ ...f, cost: v })} keyboardType="decimal-pad" />
              <Choice value={f.currency} onChange={(v) => setF({ ...f, currency: v })} options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} /></>) : null}
              <Banner kind="info">Au départ, la quantité quitte le stock du dépôt expéditeur et passe « en transit ».</Banner>
              <Button label="Confirmer le départ" onPress={() => void depart()} />
            </>
          ) : null}
          {panel === 'receive' ? (
            <>
              <Muted>Reste à recevoir : {formatKg(dec(shipped).minus(dec(t.received_kg)).toFixed(3))}</Muted>
              <Field label="Poids reçu (kg)" value={f.kg} onChangeText={(v) => setF({ ...f, kg: v })} keyboardType="decimal-pad" />
              <Field label="Observation" value={f.notes} onChangeText={(v) => setF({ ...f, notes: v })} />
              <Button label="Confirmer la réception" onPress={() => void receive()} />
            </>
          ) : null}
          {panel === 'close' ? (
            <>
              {gap.gt(0) ? (
                <>
                  <Banner kind="warning">{formatKg(gap.toFixed(3))} n’ont pas été reçus. Expliquez l’écart et décidez.</Banner>
                  <Field label="Motif de l’écart" value={f.reason} onChangeText={(v) => setF({ ...f, reason: v })} />
                  <Choice value={f.decision} onChange={(v) => setF({ ...f, decision: v })} options={GAP_DECISIONS.map((g) => ({ ...g }))} />
                </>
              ) : <Muted>Aucun écart : tout a été reçu.</Muted>}
              <Button label="Clôturer" onPress={() => void close()} />
            </>
          ) : null}
          {panel === 'cancel' ? (
            <>
              <Field label="Motif de l’annulation" value={f.reason} onChangeText={(v) => setF({ ...f, reason: v })} />
              <Button label="Confirmer l’annulation" variant="secondary" disabled={f.reason.trim().length < 3} onPress={() => void status('cancelled', 'Transfert annulé.', f.reason.trim())} />
            </>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <Subtitle>Réceptions</Subtitle>
        {t.receipts.map((r) => <ListItem key={r.id} title={formatKg(r.received_kg)} subtitle={`${formatDateTime(r.received_at)}${r.notes ? ` · ${r.notes}` : ''}`} />)}
        {t.receipts.length === 0 ? <Muted>Aucune réception.</Muted> : null}
        <PendingList ops={ops} />
      </Card>
    </Screen>
  );
}
