import { checkExit } from '@cacao/core';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { View } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { PendingList, useStockData } from '../../../stock/components';
import { localAvailable, stockOp } from '../../../stock/store';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Subtitle, Tag, Title } from '../../../ui/components';
import { formatDate, formatKg, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Réservations pour un client ou une commande (Prompt 6 §11) : jamais une sortie physique. */
export default function ReservationsScreen() {
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, can } = useActiveCompany();
  const { notifyChange, isOnline, sync } = useSync();
  const s = useStockData(companyId);
  const active = s.depots.filter((d) => d.status === 'active');
  const [f, setF] = useState({ depot: active[0]?.depot_id ?? '', state: 'dry' as 'wet' | 'dry', qty: '', customer: '', reference: '', expires: '' });
  const [release, setRelease] = useState<{ id: string; reason: string } | null>(null);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const depotId = f.depot || active[0]?.depot_id || '';
  const available = localAvailable(s.level(depotId), f.state, s.pending);
  const depotName = (id: string) => s.depots.find((d) => d.depot_id === id)?.name ?? '—';

  async function save() {
    if (!deviceId) return;
    setMessage(null);
    const qty = parseAmount(f.qty, 3);
    if (!qty) return setMessage({ kind: 'error', text: 'Quantité invalide (kg).' });
    if (f.customer.trim().length < 2) return setMessage({ kind: 'error', text: 'Indiquez le client.' });
    if (f.expires && !/^\d{4}-\d{2}-\d{2}$/.test(f.expires)) return setMessage({ kind: 'error', text: 'Date au format AAAA-MM-JJ.' });
    try { checkExit(available, qty); } catch (e) { return setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) }); }
    await stockOp(db, { companyId, userId, deviceId }, 'reservation.create', { depot_id: depotId, state: f.state, quantity_kg: qty,
      customer: f.customer.trim(), reference: f.reference.trim() || null, expires_on: f.expires || null });
    notifyChange();
    setF({ ...f, qty: '', customer: '', reference: '', expires: '' });
    setMessage({ kind: 'success', text: `Réservation de ${formatKg(qty)} enregistrée.` });
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      {can('stock.exits') ? (
        <Card>
          <Title>Réserver du cacao</Title>
          <Muted>Le cacao réservé reste physiquement en stock mais n’est plus disponible à la vente.</Muted>
          <Choice value={depotId} onChange={(v) => setF({ ...f, depot: v })} options={active.map((d) => ({ value: d.depot_id, label: d.name }))} />
          <Choice value={f.state} onChange={(v) => setF({ ...f, state: v })} options={[{ value: 'dry', label: 'Cacao sec' }, { value: 'wet', label: 'Cacao humide' }]} />
          <Muted>Disponible : {formatKg(available)}</Muted>
          <Field label="Quantité (kg)" value={f.qty} onChangeText={(v) => setF({ ...f, qty: v })} keyboardType="decimal-pad" />
          <Field label="Client" value={f.customer} onChangeText={(v) => setF({ ...f, customer: v })} />
          <Field label="Commande / référence (facultatif)" value={f.reference} onChangeText={(v) => setF({ ...f, reference: v })} />
          <Field label="Valable jusqu’au (AAAA-MM-JJ, facultatif)" value={f.expires} onChangeText={(v) => setF({ ...f, expires: v })} />
          <Button label="Réserver" onPress={() => void save()} />
        </Card>
      ) : null}
      <PendingList ops={s.pending} filter={(op) => op.type === 'reservation.create'} />
      <Card>
        <Subtitle>Réservations</Subtitle>
        {s.reservations.map((r) => (
          <View key={r.id}>
            <ListItem title={`${formatKg(r.quantity_kg)} · ${r.customer}`}
                      subtitle={`${depotName(r.depot_id)} · ${r.state === 'dry' ? 'sec' : 'humide'}${r.reference ? ` · ${r.reference}` : ''}${r.expires_on ? ` · jusqu’au ${formatDate(r.expires_on)}` : ''}${r.close_reason ? ` · ${r.close_reason}` : ''}`}
                      right={<Tag label={r.status === 'active' ? 'Active' : r.status === 'consumed' ? 'Livrée' : 'Libérée'} tone={r.status === 'active' ? 'warning' : 'neutral'} />} />
            {r.status === 'active' && can('stock.exits') ? (
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <Button label="Livrer (sortie)" variant="secondary" onPress={() => router.push({ pathname: '/stock/sortie', params: { reservation: r.id } })} />
                {isOnline ? <Button label="Libérer" variant="link" onPress={() => setRelease({ id: r.id, reason: '' })} /> : null}
              </View>
            ) : null}
            {release?.id === r.id ? (
              <>
                <Field label="Motif de la libération" value={release.reason} onChangeText={(v) => setRelease({ id: r.id, reason: v })} />
                <Button label="Confirmer" variant="secondary" disabled={release.reason.trim().length < 3}
                        onPress={() => rpc('release_reservation', { p_reservation: r.id, p_reason: release.reason }).then(
                          () => { setRelease(null); setMessage({ kind: 'success', text: 'Réservation libérée.' }); void sync('manual'); },
                          (e: unknown) => setMessage({ kind: 'error', text: errorText(e) }))} />
              </>
            ) : null}
          </View>
        ))}
        {s.reservations.length === 0 ? <Muted>Aucune réservation.</Muted> : null}
      </Card>
    </Screen>
  );
}
