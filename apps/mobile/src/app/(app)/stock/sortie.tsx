import { checkExit, EXIT_KINDS, MOVEMENT_KINDS, type ExitKind, sumDecimals } from '@cacao/core';
import { useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { PendingList, useStockData } from '../../../stock/components';
import { localAvailable, stockOp } from '../../../stock/store';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, Screen, Stat, StatRow, Title } from '../../../ui/components';
import { formatKg, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/**
 * Sortie de stock (vente, transport, perte) et ajustement autorisé (Prompt 6 §3, §9).
 * Le téléphone prévient si la quantité dépasse le disponible ; le serveur bloque toujours.
 */
export default function ExitScreen() {
  const params = useLocalSearchParams<{ mode?: string; reservation?: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, can } = useActiveCompany();
  const { notifyChange, isOnline } = useSync();
  const s = useStockData(companyId);
  const adjust = params.mode === 'adjust';
  const active = s.depots.filter((d) => d.status === 'active');
  const reservation = s.reservations.find((r) => r.id === params.reservation && r.status === 'active');
  const [depot, setDepot] = useState(reservation?.depot_id ?? active[0]?.depot_id ?? '');
  const [f, setF] = useState({
    kind: 'sale_out' as ExitKind, state: (reservation?.state ?? 'dry') as 'wet' | 'dry', qty: reservation ? reservation.quantity_kg : '',
    sign: '-' as '+' | '-', reason: '', reference: reservation ? `Réservation ${reservation.customer}` : '', notes: '',
  });
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const depotId = depot || active[0]?.depot_id || '';
  const lv = s.level(depotId);
  const available = localAvailable(lv, f.state, s.pending);
  const reservedFree = reservation ? sumDecimals([available, reservation.quantity_kg], 3) : available;

  async function save() {
    if (!deviceId) return;
    setMessage(null);
    const qty = parseAmount(f.qty, 3);
    if (!depotId) return setMessage({ kind: 'error', text: 'Choisissez le dépôt.' });
    if (!qty || Number(qty) <= 0) return setMessage({ kind: 'error', text: 'Quantité invalide (kg, 3 décimales au plus).' });
    const actor = { companyId, userId, deviceId };
    if (adjust) {
      if (f.reason.trim().length < 3) return setMessage({ kind: 'error', text: 'Motif de l’ajustement obligatoire.' });
      if (f.sign === '-' && Number(qty) > Number(lv?.[f.state] ?? 0)) return setMessage({ kind: 'error', text: 'Le stock deviendrait négatif.' });
      await stockOp(db, actor, 'stock.adjust', { depot_id: depotId, state: f.state, quantity_kg: f.sign === '-' ? `-${qty}` : qty,
        reason: f.reason.trim(), moved_at: new Date().toISOString() });
    } else {
      try {
        checkExit(reservedFree, qty);
      } catch (e) {
        return setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
      }
      if (f.kind === 'loss' && f.reason.trim().length < 3) return setMessage({ kind: 'error', text: 'Motif de la perte obligatoire.' });
      await stockOp(db, actor, 'stock.exit', { depot_id: depotId, state: f.state, kind: f.kind, quantity_kg: qty,
        reason: f.reason.trim() || null, reference: f.reference.trim() || null, notes: f.notes.trim() || null,
        reservation_id: reservation?.id ?? null, moved_at: new Date().toISOString() });
    }
    notifyChange();
    setF({ ...f, qty: '', reason: '', reference: '', notes: '' });
    setMessage({ kind: 'success', text: `${adjust ? 'Ajustement' : 'Sortie'} de ${formatKg(qty)} enregistré(e)${isOnline ? '' : ' (envoi au retour d’Internet)'}.` });
  }

  if (adjust && !can('stock.validate')) return <Screen><Banner kind="error">Permission « stock.validate » requise pour ajuster le stock.</Banner></Screen>;

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>{adjust ? 'Ajustement de stock (correction autorisée)' : reservation ? `Livraison réservée : ${reservation.customer}` : 'Sortie de stock'}</Title>
        <Muted>Dépôt</Muted>
        <Choice value={depotId} onChange={setDepot} options={active.map((d) => ({ value: d.depot_id, label: d.name }))} />
        <Choice value={f.state} onChange={(v) => setF({ ...f, state: v })} options={[{ value: 'dry', label: 'Cacao sec' }, { value: 'wet', label: 'Cacao humide' }]} />
        <StatRow>
          <Stat label="Stock validé" value={formatKg(lv?.[f.state] ?? '0')} />
          <Stat label="Disponible, réservations déduites" value={formatKg(reservedFree)} tone={Number(reservedFree) > 0 ? 'success' : 'warning'} />
        </StatRow>
        {adjust ? (
          <>
            <Choice value={f.sign} onChange={(v) => setF({ ...f, sign: v })} options={[{ value: '-', label: 'Retirer du stock' }, { value: '+', label: 'Ajouter au stock' }]} />
            <Banner kind="info">L’ajustement crée un mouvement de régularisation tracé. Il ne modifie jamais l’historique.</Banner>
          </>
        ) : (
          <Choice value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={EXIT_KINDS.map((k) => ({ value: k, label: MOVEMENT_KINDS.find((m) => m.value === k)?.label ?? k }))} />
        )}
        <Field label="Quantité (kg)" value={f.qty} onChangeText={(v) => setF({ ...f, qty: v })} keyboardType="decimal-pad" />
        <Field label={adjust || f.kind === 'loss' ? 'Motif (obligatoire)' : 'Motif (facultatif)'} value={f.reason} onChangeText={(v) => setF({ ...f, reason: v })} />
        {!adjust ? <Field label="Référence (client, bon, véhicule…)" value={f.reference} onChangeText={(v) => setF({ ...f, reference: v })} /> : null}
        {!adjust ? <Field label="Observation" value={f.notes} onChangeText={(v) => setF({ ...f, notes: v })} /> : null}
        <Button label={adjust ? 'Enregistrer l’ajustement' : 'Enregistrer la sortie'} onPress={() => void save()} />
        <Muted>Le serveur refuse toute sortie supérieure au stock réellement disponible.</Muted>
      </Card>
      <PendingList ops={s.pending} filter={(op) => op.type === (adjust ? 'stock.adjust' : 'stock.exit')} />
    </Screen>
  );
}
