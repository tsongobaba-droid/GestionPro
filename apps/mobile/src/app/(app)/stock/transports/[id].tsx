import { checkCostAllocation, COST_TARGETS, dec, type CostTarget } from '@cacao/core';
import { useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { View } from 'react-native';
import { useActiveCompany } from '../../../../auth/session-context';
import { errorText, rpc } from '../../../../lib/api';
import { useLocal } from '../../../../purchases/refs';
import { PendingList, stockLabel, useStockData } from '../../../../stock/components';
import { stockOp } from '../../../../stock/store';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Loading, Muted, Screen, Stat, StatRow, Subtitle, Tag, Title } from '../../../../ui/components';
import { formatAmount, formatDateTime, formatKg, parseAmount } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

/**
 * Fiche d'un transport (Prompt 6 §9–§10) : arrivée, écart de poids, et affectation du coût
 * à un achat, un lot, un transfert ou un client — jamais deux fois à la même opération.
 */
export default function TransportScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, can } = useActiveCompany();
  const { notifyChange, isOnline, sync } = useSync();
  const s = useStockData(companyId);
  const t = s.transports.find((x) => x.id === id);
  const [panel, setPanel] = useState<'' | 'arrive' | 'allocate' | 'cancel'>('');
  const [f, setF] = useState({ kg: '', reason: '', target: 'lot' as CostTarget, targetId: '', label: '', amount: '' });
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const choices = useLocal(async (d) => {
    if (f.target === 'lot') return d.getAllAsync<{ id: string; label: string }>(`SELECT id, coalesce(number, 'Lot non synchronisé') AS label FROM lots WHERE company_id = ? AND number IS NOT NULL ORDER BY created_at DESC LIMIT 40`, [companyId]);
    if (f.target === 'purchase') return d.getAllAsync<{ id: string; label: string }>(`SELECT id, number || ' · ' || net_kg || ' kg' AS label FROM purchases WHERE company_id = ? AND number IS NOT NULL ORDER BY purchased_at DESC LIMIT 40`, [companyId]);
    return [];
  }, [] as { id: string; label: string }[], [companyId, f.target]);
  if (!t) return s.at ? <Screen><Muted>Transport introuvable (synchronisez s’il vient d’être créé).</Muted></Screen> : <Loading />;
  const name = (d: string | null) => (d ? s.depots.find((x) => x.depot_id === d)?.name ?? '—' : null);
  const allocs = s.allocations.filter((a) => a.transport_id === t.id);
  const active = allocs.filter((a) => a.status === 'active');
  const total = dec(t.cost).plus(dec(t.extra_costs));
  const used = active.reduce((acc, a) => acc.plus(dec(a.amount)), dec(0));
  const ops = s.pending.filter((op) => op.payload.transport_id === t.id || op.id === t.id);
  const gap = t.departure_kg && t.arrival_kg ? dec(t.departure_kg).minus(dec(t.arrival_kg)) : null;
  const targetOptions = f.target === 'transfer'
    ? s.transfers.map((x) => ({ id: x.id, label: `${x.number} · ${formatKg(x.shipped_kg ?? x.quantity_kg)}` }))
    : choices;
  const actor = deviceId ? { companyId, userId, deviceId } : null;

  async function arrive() {
    if (!actor) return;
    const kg = f.kg ? parseAmount(f.kg, 3) : null;
    if (f.kg && !kg) return setMessage({ kind: 'error', text: 'Poids à l’arrivée invalide.' });
    await stockOp(db, actor, 'transport.update', { transport_id: t!.id, status: 'arrived', arrival_kg: kg, arrived_at: new Date().toISOString() });
    notifyChange(); setPanel(''); setMessage({ kind: 'success', text: 'Arrivée enregistrée.' });
  }
  async function cancel() {
    if (!actor) return;
    await stockOp(db, actor, 'transport.update', { transport_id: t!.id, status: 'cancelled', reason: f.reason.trim() });
    notifyChange(); setPanel(''); setMessage({ kind: 'success', text: 'Transport annulé.' });
  }
  async function allocate() {
    if (!actor) return;
    const amount = parseAmount(f.amount, 2);
    if (!amount) return setMessage({ kind: 'error', text: 'Montant invalide.' });
    const targetId = f.target === 'customer' ? '' : f.targetId;
    if (f.target !== 'customer' && !targetId) return setMessage({ kind: 'error', text: 'Choisissez l’opération concernée.' });
    if (f.target === 'customer' && f.label.trim().length < 2) return setMessage({ kind: 'error', text: 'Indiquez le client.' });
    try {
      checkCostAllocation(total.toFixed(2), active.map((a) => ({ targetType: a.target_type as CostTarget, targetId: a.target_id ?? a.target_label ?? '', amount: a.amount })),
        { targetType: f.target, targetId: targetId || f.label.trim(), amount });
    } catch (e) { return setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) }); }
    await stockOp(db, actor, 'transport.allocate', { transport_id: t!.id, target_type: f.target, target_id: targetId || null,
      target_label: f.target === 'customer' ? f.label.trim() : null, amount, method: 'manual' });
    notifyChange(); setPanel(''); setF({ ...f, amount: '', targetId: '', label: '' });
    setMessage({ kind: 'success', text: `${formatAmount(amount, t!.currency)} affectés.` });
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>{t.number}</Title>
        <Tag label={stockLabel.transport(t.status)} tone={t.status === 'arrived' ? 'success' : t.status === 'cancelled' ? 'danger' : 'warning'} />
        <Muted>{stockLabel.transportKind(t.kind)} · {name(t.from_depot_id) ?? 'terrain'} → {name(t.destination_depot_id) ?? t.destination ?? '—'}</Muted>
        <Muted>Véhicule : {t.vehicle ?? '—'} · chauffeur : {t.driver ?? '—'}{t.carrier ? ` · transporteur : ${t.carrier}` : ''}</Muted>
        <Muted>Départ : {formatDateTime(t.departure_at)} · arrivée : {formatDateTime(t.arrived_at)}</Muted>
        <StatRow>
          <Stat label="Poids au départ" value={t.departure_kg ? formatKg(t.departure_kg) : '—'} />
          <Stat label="Poids à l’arrivée" value={t.arrival_kg ? formatKg(t.arrival_kg) : '—'} />
          {gap ? <Stat label="Écart" value={formatKg(gap.toFixed(3))} tone={gap.gt(0) ? 'warning' : 'neutral'} /> : null}
        </StatRow>
        <StatRow>
          <Stat label="Coût total" value={formatAmount(total.toFixed(2), t.currency)} />
          <Stat label="Déjà affecté" value={formatAmount(used.toFixed(2), t.currency)} />
          <Stat label="Reste à affecter" value={formatAmount(total.minus(used).toFixed(2), t.currency)} tone={total.minus(used).gt(0) ? 'warning' : 'success'} />
        </StatRow>
        {t.transfer_id ? <Muted>Lié au transfert {s.transfers.find((x) => x.id === t.transfer_id)?.number ?? ''} : la marchandise suit le transfert.</Muted> : null}
        {t.notes ? <Muted>Observation : {t.notes}</Muted> : null}
        {t.status_reason ? <Muted>Motif : {t.status_reason}</Muted> : null}
      </Card>

      {can('transport.manage') ? (
        <Card>
          <View style={{ gap: 8 }}>
            {['planned', 'in_transit'].includes(t.status) ? <Button label="Enregistrer l’arrivée" onPress={() => setPanel('arrive')} /> : null}
            {t.status !== 'cancelled' && total.minus(used).gt(0) ? <Button label="Affecter le coût" variant="secondary" onPress={() => setPanel('allocate')} /> : null}
            {['planned', 'in_transit'].includes(t.status) && !t.transfer_id ? <Button label="Annuler le transport" confirm="Annuler ce transport ?" variant="link" onPress={() => setPanel('cancel')} /> : null}
          </View>
          {panel === 'arrive' ? (
            <>
              <Field label="Poids à l’arrivée (kg, facultatif)" value={f.kg} onChangeText={(v) => setF({ ...f, kg: v })} keyboardType="decimal-pad" />
              <Button label="Confirmer l’arrivée" onPress={() => void arrive()} />
            </>
          ) : null}
          {panel === 'cancel' ? (
            <>
              <Field label="Motif" value={f.reason} onChangeText={(v) => setF({ ...f, reason: v })} />
              <Button label="Confirmer l’annulation" variant="secondary" disabled={f.reason.trim().length < 3} onPress={() => void cancel()} />
            </>
          ) : null}
          {panel === 'allocate' ? (
            <>
              <Choice value={f.target} onChange={(v) => setF({ ...f, target: v, targetId: '' })} options={COST_TARGETS.map((c) => ({ ...c }))} />
              {f.target === 'customer' ? (
                <Field label="Client" value={f.label} onChangeText={(v) => setF({ ...f, label: v })} />
              ) : (
                <>
                  <Choice value={f.targetId} onChange={(v) => setF({ ...f, targetId: v })} options={targetOptions.map((o) => ({ value: o.id, label: o.label }))} />
                  {targetOptions.length === 0 ? <Muted>Aucune opération synchronisée de ce type.</Muted> : null}
                </>
              )}
              <Field label={`Montant (${t.currency === 'CDF' ? 'FC' : t.currency})`} value={f.amount} onChangeText={(v) => setF({ ...f, amount: v })} keyboardType="decimal-pad" />
              <Muted>Affecté à un lot, le coût s’ajoute automatiquement au coût du lot.</Muted>
              <Button label="Affecter" onPress={() => void allocate()} />
            </>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <Subtitle>Répartition du coût</Subtitle>
        {allocs.map((a) => (
          <View key={a.id}>
            <ListItem title={`${formatAmount(a.amount, a.currency)} · ${a.target_label ?? stockLabel.target(a.target_type)}`}
                      subtitle={`${stockLabel.target(a.target_type)}${a.cancel_reason ? ` · annulé : ${a.cancel_reason}` : ''}`}
                      right={a.status === 'active' ? undefined : <Tag label="Annulé" tone="neutral" />} />
            {a.status === 'active' && can('transport.manage') && isOnline ? (
              <Button label="Annuler cette affectation" variant="link"
                      onPress={() => rpc('cancel_transport_allocation', { p_allocation: a.id, p_reason: 'Erreur d’affectation' }).then(
                        () => { setMessage({ kind: 'success', text: 'Affectation annulée.' }); void sync('manual'); },
                        (e: unknown) => setMessage({ kind: 'error', text: errorText(e) }))} />
            ) : null}
          </View>
        ))}
        {allocs.length === 0 ? <Muted>Coût pas encore affecté.</Muted> : null}
        <PendingList ops={ops} />
      </Card>
    </Screen>
  );
}
