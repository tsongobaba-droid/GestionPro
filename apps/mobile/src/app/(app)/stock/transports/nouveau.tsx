import { TRANSPORT_KINDS, type TransportKind } from '@cacao/core';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../../auth/session-context';
import { useRefs } from '../../../../purchases/refs';
import { stockOp } from '../../../../stock/store';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, Screen, Title } from '../../../../ui/components';
import { parseAmount } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

/** Enregistrement d'un transport (Prompt 6 §9) : véhicule, chauffeur, poids, coûts. */
export default function NewTransportScreen() {
  const db = useSQLiteContext();
  const { companyId, userId, deviceId } = useActiveCompany();
  const { notifyChange } = useSync();
  const { activeDepots } = useRefs(companyId);
  const [f, setF] = useState({
    kind: 'internal' as TransportKind, from: '', to: '', destination: '', vehicle: '', driver: '', carrier: '', kg: '',
    cost: '', extra: '', currency: 'USD' as 'USD' | 'CDF', notes: '', started: true,
  });
  const [error, setError] = useState<string | null>(null);
  const kinds = TRANSPORT_KINDS;

  async function save() {
    setError(null);
    if (!deviceId) return;
    const kg = f.kg ? parseAmount(f.kg, 3) : null;
    const cost = f.cost ? parseAmount(f.cost, 2) : '0';
    const extra = f.extra ? parseAmount(f.extra, 2) : '0';
    if (f.kg && !kg) return setError('Poids invalide.');
    if (cost === null || extra === null) return setError('Montant invalide.');
    if (!f.to && !f.destination.trim()) return setError('Indiquez la destination (dépôt ou lieu).');
    await stockOp(db, { companyId, userId, deviceId }, 'transport.create', {
      kind: f.kind, from_depot_id: f.from || null, destination_depot_id: f.to || null, destination: f.destination.trim() || null,
      vehicle: f.vehicle.trim() || null, driver: f.driver.trim() || null, carrier: f.carrier.trim() || null,
      loaded_kg: kg, departure_kg: f.started ? kg : null, departure_at: f.started ? new Date().toISOString() : null,
      status: f.started ? 'in_transit' : 'planned', cost, extra_costs: extra, currency: f.currency, notes: f.notes.trim() || null,
    });
    notifyChange();
    router.replace('/stock/transports');
  }

  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>Nouveau transport</Title>
        <Choice value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={kinds.map((k) => ({ ...k }))} />
        <Muted>Départ</Muted>
        <Choice value={f.from} onChange={(v) => setF({ ...f, from: v })} options={[{ value: '', label: 'Terrain / autre' }, ...activeDepots.map((d) => ({ value: d.id, label: d.name }))]} />
        <Muted>Destination</Muted>
        <Choice value={f.to} onChange={(v) => setF({ ...f, to: v })} options={[{ value: '', label: 'Autre lieu' }, ...activeDepots.map((d) => ({ value: d.id, label: d.name }))]} />
        {!f.to ? <Field label="Lieu de destination (client, port…)" value={f.destination} onChangeText={(v) => setF({ ...f, destination: v })} /> : null}
        <Field label="Véhicule / plaque" value={f.vehicle} onChangeText={(v) => setF({ ...f, vehicle: v })} />
        <Field label="Chauffeur" value={f.driver} onChangeText={(v) => setF({ ...f, driver: v })} />
        <Field label="Transporteur" value={f.carrier} onChangeText={(v) => setF({ ...f, carrier: v })} />
        <Field label="Quantité chargée (kg)" value={f.kg} onChangeText={(v) => setF({ ...f, kg: v })} keyboardType="decimal-pad" />
        <Field label="Coût du transport" value={f.cost} onChangeText={(v) => setF({ ...f, cost: v })} keyboardType="decimal-pad" />
        <Field label="Frais supplémentaires (manutention, péage…)" value={f.extra} onChangeText={(v) => setF({ ...f, extra: v })} keyboardType="decimal-pad" />
        <Choice value={f.currency} onChange={(v) => setF({ ...f, currency: v })} options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
        <Choice value={f.started ? 'go' : 'plan'} onChange={(v) => setF({ ...f, started: v === 'go' })} options={[{ value: 'go', label: 'Parti maintenant' }, { value: 'plan', label: 'Prévu plus tard' }]} />
        <Field label="Observation" value={f.notes} onChangeText={(v) => setF({ ...f, notes: v })} />
        <Button label="Enregistrer le transport" onPress={() => void save()} />
        <Muted>Le transport n’ajoute ni ne retire de stock : utilisez une sortie ou un transfert pour bouger la marchandise.</Muted>
      </Card>
    </Screen>
  );
}
