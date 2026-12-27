import { actualYield, dec } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { YieldTable } from '../../../drying/components';
import { finishLot, getLot, listAllocations, listEntries } from '../../../drying/store';
import { useLocal, useRefs } from '../../../purchases/refs';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Loading, Muted, Screen, Title } from '../../../ui/components';
import { formatKg, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Poids final réel (Prompt 5 §9) : perte, taux de perte et rendement réels calculés automatiquement. */
export default function FinalWeightScreen() {
  const { lot: lotId } = useLocalSearchParams<{ lot: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, session } = useActiveCompany();
  const { notifyChange, isOnline } = useSync();
  const { activeDepots } = useRefs(companyId);
  const lot = useLocal((d) => getLot(d, lotId), null, [lotId]);
  const allocations = useLocal((d) => listAllocations(d, lotId), [], [lotId]);
  const entries = useLocal((d) => listEntries(d, lotId), [], [lotId]);
  const [f, setF] = useState({ finalKg: '', moisture: '', depot: '', notes: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!lot) return <Loading />;

  const finalKg = f.finalKg ? parseAmount(f.finalKg, 3) : null;
  let preview: ReturnType<typeof actualYield> | null = null;
  let previewError: string | null = null;
  if (finalKg) {
    try { preview = actualYield(lot.initial_kg, finalKg); } catch (e) { previewError = e instanceof Error ? e.message : String(e); }
  }

  async function save() {
    setError(null);
    if (!lot) return;
    if (lot.status !== 'drying' && lot.status !== 'control') return setError('Le lot doit être en séchage ou en contrôle.');
    if (!finalKg || !preview) return setError(previewError ?? 'Indiquez le poids final réel (kg).');
    const moisture = f.moisture ? parseAmount(f.moisture) : null;
    if (f.moisture && (!moisture || dec(moisture).gte(100))) return setError('Humidité finale invalide.');
    if (!deviceId) return setError('Appareil non initialisé.');
    setBusy(true);
    try {
      await finishLot(db, { companyId, userId, deviceId }, lot, { finalKg, finalMoisture: moisture, destinationDepotId: f.depot || lot.depot_id, notes: f.notes });
      notifyChange();
      router.replace({ pathname: '/sechage/[id]', params: { id: lot.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      {!isOnline ? <Banner kind="info">Hors connexion : la pesée sera envoyée au retour d’Internet.</Banner> : null}
      <Card>
        <Title>Poids final du lot {lot.number ?? 'provisoire'}</Title>
        <Muted>Quantité initiale : {formatKg(lot.initial_kg)} · responsable de la pesée : {(session?.user.user_metadata?.full_name as string | undefined) ?? 'vous'}</Muted>
        <Field label="Poids final réel (kg)" value={f.finalKg} onChangeText={(v) => setF({ ...f, finalKg: v })} keyboardType="decimal-pad" />
        <Field label="Humidité finale réelle (%)" value={f.moisture} onChangeText={(v) => setF({ ...f, moisture: v })} keyboardType="decimal-pad" />
        {activeDepots.length > 0 ? (
          <>
            <Muted>Dépôt de destination</Muted>
            <Choice value={f.depot || lot.depot_id || ''} onChange={(v) => setF({ ...f, depot: v })}
                    options={[{ value: '', label: 'Aucun' }, ...activeDepots.map((d) => ({ value: d.id, label: d.name }))]} />
          </>
        ) : null}
        <Field label="Observations" value={f.notes} onChangeText={(v) => setF({ ...f, notes: v })} multiline />
        {preview ? (
          <Banner kind="info">Perte réelle {formatKg(preview.lossKg)} · taux de perte {preview.lossPercent.replace('.', ',')} % · rendement réel {preview.yieldPercent.replace('.', ',')} %</Banner>
        ) : null}
        {previewError ? <Banner kind="error">{previewError}</Banner> : null}
        <Button label="Enregistrer le poids final" onPress={() => void save()} loading={busy} />
      </Card>
      <Card>
        <YieldTable lot={finalKg && preview ? { ...lot, final_kg: finalKg } : lot} allocations={allocations} entries={entries} />
      </Card>
    </Screen>
  );
}
