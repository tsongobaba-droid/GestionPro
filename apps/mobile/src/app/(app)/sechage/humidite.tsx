import { dec, theoreticalYield, weightedAverageMoisture, lotIsOpen } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { View } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import { CancelEntry, entryTag, lotLabel, lotMoisture, pct } from '../../../drying/components';
import { addMeasure, getLot, listAllocations, listEntries, listLots } from '../../../drying/store';
import { useLocal } from '../../../purchases/refs';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Empty, Field, ListItem, Loading, Muted, Screen, Stat, StatRow, Subtitle, Tag, Title } from '../../../ui/components';
import { formatDateTime, formatKg, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const STAGES = [{ value: 'initial', label: 'Avant séchage' }, { value: 'intermediate', label: 'Pendant' }, { value: 'final', label: 'Après séchage' }] as const;

/** Mesures d'humidité individuelles et collectives, moyenne pondérée, rendement théorique (Prompt 5 §5-7). */
export default function MoistureScreen() {
  const { lot } = useLocalSearchParams<{ lot?: string }>();
  return lot ? <Moisture lotId={lot} /> : <PickLot />;
}

/** Choix du lot à mesurer, parmi les lots encore en cours. */
function PickLot() {
  const { companyId } = useActiveCompany();
  const lots = useLocal((d) => listLots(d, companyId), [], [companyId]).filter((l) => lotIsOpen(l.status));
  return (
    <Screen>
      <Card>
        <Subtitle>Quel lot mesurez-vous ?</Subtitle>
        {lots.map((l) => <ListItem key={l.id} icon="sun" title={l.number ?? 'Lot pas encore envoyé'} subtitle={formatKg(l.initial_kg)} onPress={() => router.setParams({ lot: l.id })} />)}
        {lots.length === 0 ? <Empty icon="sun" title="Aucun lot en séchage" text="Créez d’abord un lot avec le cacao à sécher." action="Créer un lot" onAction={() => router.replace('/sechage/nouveau')} /> : null}
      </Card>
    </Screen>
  );
}

function Moisture({ lotId }: { lotId: string }) {
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, can } = useActiveCompany();
  const { notifyChange } = useSync();
  const lot = useLocal((d) => getLot(d, lotId), null, [lotId]);
  const allocations = useLocal((d) => listAllocations(d, lotId), [], [lotId]);
  const entries = useLocal((d) => listEntries(d, lotId, 'measure'), [], [lotId]);
  const [f, setF] = useState({ kind: 'individual' as 'individual' | 'collective', stage: 'initial' as (typeof STAGES)[number]['value'],
    purchaseId: '', weight: '', moisture: '', notes: '' });
  const [sim, setSim] = useState({ weight: '', moisture: '', target: '' });
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  if (!lot) return <Loading />;
  const m = lotMoisture(lot, allocations, entries);
  const active = allocations.filter((a) => a.status === 'active');

  async function save() {
    setMessage(null);
    const moisture = parseAmount(f.moisture);
    const weight = f.weight ? parseAmount(f.weight, 3) : null;
    if (!moisture || dec(moisture).gte(100)) return setMessage({ kind: 'error', text: 'Humidité invalide (entre 0 et moins de 100 %).' });
    if (f.kind === 'individual' && (!weight || dec(weight).lte(0))) return setMessage({ kind: 'error', text: 'Indiquez le poids mesuré (kg).' });
    if (f.weight && !weight) return setMessage({ kind: 'error', text: 'Poids invalide.' });
    if (!deviceId || !lot) return;
    try {
      await addMeasure(db, { companyId, userId, deviceId }, lot, { kind: f.kind, stage: f.stage, purchaseId: f.kind === 'individual' ? f.purchaseId || null : null,
        weightKg: weight, moisturePct: moisture, notes: f.notes });
      notifyChange();
      setF({ ...f, weight: '', moisture: '', notes: '' });
      setMessage({ kind: 'success', text: 'Mesure enregistrée.' });
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
  }

  // Calculateur : rendement théorique pour n'importe quelles valeurs (par défaut celles du lot).
  let simResult: ReturnType<typeof theoreticalYield> | null = null;
  let simError: string | null = null;
  const sw = parseAmount(sim.weight || lot.initial_kg, 3);
  const sm = parseAmount(sim.moisture || (m?.value ?? ''));
  const st = parseAmount(sim.target || lot.target_moisture);
  if (sw && sm && st) {
    try { simResult = theoreticalYield(sw, sm, st); } catch (e) { simError = e instanceof Error ? e.message : String(e); }
  }
  const individualToday = entries.filter((e) => e.kind === 'individual' && e.stage === 'initial' && e.status === 'active' && e.weight_kg);

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>Humidité du lot {lot.number ?? 'provisoire'}</Title>
        <StatRow>
          <Stat label="Humidité initiale retenue" value={m ? pct(m.value) : '—'} tone="info" />
          <Stat label="Quantité du lot" value={formatKg(lot.initial_kg)} />
        </StatRow>
        <Muted>Provenance : {m ? lotLabel.source(m.source) : 'aucune donnée (rien n’est inventé)'}{m && m.source === 'weighted' ? ` · ${m.samples} mesure(s) couvrant ${formatKg(m.coveredKg)}` : ''}</Muted>
        {m && m.ignored > 0 ? <Banner kind="warning">{m.ignored} mesure(s) prise(s) un autre jour ne sont pas mélangées automatiquement à la moyenne.</Banner> : null}
        {individualToday.length > 1 ? (
          <Muted>Calcul : Σ(poids × humidité) / poids total = {weightedAverageMoisture(individualToday.map((e) => ({ weightKg: e.weight_kg ?? '0', moisturePct: e.moisture_pct ?? '0' }))).replace('.', ',')} % (toutes dates confondues)</Muted>
        ) : null}
      </Card>

      {lotIsOpen(lot.status) && can('drying.manage') ? (
        <Card>
          <Subtitle>Nouvelle mesure</Subtitle>
          <Choice value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={[{ value: 'individual', label: 'Individuelle (un achat ou une quantité)' }, { value: 'collective', label: 'Collective (tout le lot)' }]} />
          <Choice value={f.stage} onChange={(v) => setF({ ...f, stage: v })} options={STAGES.map((x) => ({ ...x }))} />
          {f.kind === 'individual' && active.length > 0 ? (
            <Choice value={f.purchaseId} onChange={(v) => {
              const a = active.find((x) => x.purchase_id === v);
              setF({ ...f, purchaseId: v, weight: a ? a.quantity_kg.replace(/\.?0+$/, '').replace('.', ',') : f.weight });
            }} options={[{ value: '', label: 'Quantité libre' }, ...active.map((a) => ({ value: a.purchase_id, label: `${a.supplier_name ?? '—'} (${formatKg(a.quantity_kg)})` }))]} />
          ) : null}
          <Field label={f.kind === 'individual' ? 'Poids mesuré (kg)' : 'Poids du lot au moment de la mesure (facultatif)'} value={f.weight}
                 onChangeText={(v) => setF({ ...f, weight: v })} keyboardType="decimal-pad" />
          <Field label="Humidité mesurée (%)" value={f.moisture} onChangeText={(v) => setF({ ...f, moisture: v })} keyboardType="decimal-pad" placeholder="Ex. 11,6" />
          <Field label="Conditions ou observations" value={f.notes} onChangeText={(v) => setF({ ...f, notes: v })} />
          <Button label="Enregistrer la mesure" onPress={() => void save()} />
        </Card>
      ) : null}

      <Card>
        <Subtitle>Calcul du rendement théorique</Subtitle>
        <Muted>Poids final théorique = Poids initial × (100 − Humidité initiale) / (100 − Humidité cible)</Muted>
        <Field label="Poids initial (kg)" value={sim.weight} onChangeText={(v) => setSim({ ...sim, weight: v })} placeholder={lot.initial_kg} keyboardType="decimal-pad" />
        <Field label="Humidité initiale (%)" value={sim.moisture} onChangeText={(v) => setSim({ ...sim, moisture: v })} placeholder={m?.value ?? '12'} keyboardType="decimal-pad" />
        <Field label="Humidité cible (%)" value={sim.target} onChangeText={(v) => setSim({ ...sim, target: v })} placeholder={lot.target_moisture} keyboardType="decimal-pad" />
        {simResult ? (
          <StatRow>
            <Stat label="Poids final théorique" value={formatKg(simResult.finalKg)} tone="success" />
            <Stat label="Perte théorique" value={formatKg(simResult.lossKg)} />
            <Stat label="Taux de perte" value={pct(simResult.lossPercent)} />
          </StatRow>
        ) : null}
        {simError ? <Banner kind="error">{simError}</Banner> : null}
        <Muted>Hypothèse : la matière sèche est conservée. Ce n’est pas la perte réelle, qui se mesure à la pesée finale.</Muted>
      </Card>

      <Card>
        <Subtitle>Mesures enregistrées ({entries.length})</Subtitle>
        {[...entries].reverse().map((e) => {
          const tag = entryTag(e);
          const supplier = active.find((a) => a.purchase_id === e.purchase_id)?.supplier_name;
          return (
            <View key={e.id}>
            <ListItem title={`${pct(e.moisture_pct)} · ${e.kind === 'collective' ? 'collective' : `individuelle${supplier ? ` (${supplier})` : ''}`}${e.weight_kg ? ` · ${formatKg(e.weight_kg)}` : ''}`}
                      subtitle={`${formatDateTime(e.at)} · ${STAGES.find((x) => x.value === e.stage)?.label ?? ''}${e.text ? ` · ${e.text}` : ''}${e.status === 'cancelled' ? ` · ANNULÉE (${e.cancel_reason ?? ''})` : ''}`}
                      right={tag ? <Tag label={tag.label.slice(0, 18)} tone={tag.tone} /> : undefined} />
            {can('drying.manage') && lotIsOpen(lot.status) ? <CancelEntry entry={e} kind="measure" onDone={(t) => setMessage({ kind: 'success', text: t })} /> : null}
            </View>
          );
        })}
        {entries.length === 0 ? <Muted>Aucune mesure : l’humidité notée lors des achats sert d’estimation si elle existe.</Muted> : null}
      </Card>
    </Screen>
  );
}
