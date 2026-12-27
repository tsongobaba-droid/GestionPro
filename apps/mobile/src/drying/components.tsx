import {
  actualYield, compareYields, DRYING_METHODS, DRYING_OPERATIONS, LOSS_CAUSES, LOT_COST_CATEGORIES, LOT_STATUSES,
  MOISTURE_SOURCE_LABELS, theoreticalYield, type LotStatus, type MoistureSource,
} from '@cacao/core';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { errorText, rpc } from '../lib/api';
import { useSync } from '../sync/sync-context';
import { Banner, Button, Field, Muted, Subtitle } from '../ui/components';
import { formatKg } from '../ui/format';
import { colors } from '../ui/theme';
import { localInitialMoisture, type AllocationRow, type EntryKind, type EntryRow, type LotRow } from './store';

export const lotLabel = {
  status: (v: string) => LOT_STATUSES.find((s) => s.value === v)?.label ?? v,
  method: (v: string) => DRYING_METHODS.find((s) => s.value === v)?.label ?? v,
  operation: (v: string) => DRYING_OPERATIONS.find((s) => s.value === v)?.label ?? v,
  cause: (v: string | null) => LOSS_CAUSES.find((s) => s.value === v)?.label ?? v ?? '—',
  cost: (v: string) => LOT_COST_CATEGORIES.find((s) => s.value === v)?.label ?? v,
  source: (v: string | null) => (v ? MOISTURE_SOURCE_LABELS[v as MoistureSource] ?? v : '—'),
};

export const STATUS_TONE: Record<LotStatus, 'neutral' | 'info' | 'warning' | 'success' | 'danger'> = {
  preparation: 'neutral', waiting: 'info', drying: 'warning', control: 'warning', dried: 'success', available: 'success',
  closed: 'neutral', cancelled: 'danger',
};

export const pct = (v: string | null | undefined) => (v === null || v === undefined || v === '' ? '—' : `${v.replace('.', ',')} %`);

/** État de synchronisation d'un lot (jamais présenté comme confirmé tant que des envois sont en attente). */
export function lotSyncTag(lot: LotRow): { label: string; tone: 'warning' | 'danger' } | null {
  if (lot.rejected_message) return { label: `Refusé par le serveur : ${lot.rejected_message}`, tone: 'danger' };
  if (lot.sync_state === 'local' || lot.pending_ops > 0) return { label: 'Pas encore envoyé', tone: 'warning' };
  return null;
}

export function entryTag(e: EntryRow): { label: string; tone: 'warning' | 'danger' } | null {
  if (e.op_status === 'rejected' || e.op_status === 'conflict') return { label: `Refusé : ${e.server_message ?? ''}`, tone: 'danger' };
  if (e.sync_state === 'local' && e.op_status !== 'synced') return { label: 'Pas encore envoyé', tone: 'warning' };
  return null;
}

/** Humidité initiale retenue : valeur figée par le serveur, sinon calcul local (même règle). */
export function lotMoisture(lot: LotRow, allocations: AllocationRow[], entries: EntryRow[]) {
  if (lot.initial_moisture && lot.initial_moisture_source && lot.final_kg) {
    return { value: lot.initial_moisture, source: lot.initial_moisture_source as MoistureSource, samples: 0, ignored: 0, coveredKg: '0' };
  }
  return localInitialMoisture(allocations, entries);
}

function Row({ cells, bold }: { cells: string[]; bold?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', paddingVertical: 6, borderBottomWidth: 1, borderColor: colors.border }}>
      {cells.map((c, i) => (
        <Text key={i} style={{ flex: i === 0 ? 1.3 : 1, color: colors.text, fontWeight: bold ? '700' : '400', textAlign: i === 0 ? 'left' : 'right' }}>{c}</Text>
      ))}
    </View>
  );
}

/** Tableau comparatif théorique / réel (Prompt 5 §10). Le réel n'est jamais inventé. */
export function YieldTable({ lot, allocations, entries }: { lot: LotRow; allocations: AllocationRow[]; entries: EntryRow[] }) {
  const m = lotMoisture(lot, allocations, entries);
  const initial = lot.initial_kg;
  let theo: ReturnType<typeof theoreticalYield> | null = null;
  let theoError: string | null = null;
  if (m && Number(initial) > 0) {
    try {
      theo = theoreticalYield(initial, m.value, lot.target_moisture);
    } catch (e) {
      theoError = e instanceof Error ? e.message : String(e);
    }
  }
  const real = lot.final_kg ? actualYield(initial, lot.final_kg) : null;
  const cmp = theo && real ? compareYields(theo, real) : null;
  const toMeasure = 'À mesurer';
  return (
    <View style={{ gap: 6 }}>
      <Subtitle>Rendement théorique et réel</Subtitle>
      <Muted>
        Humidité initiale : {m ? `${pct(m.value)} — ${lotLabel.source(m.source)}` : 'aucune mesure ni humidité d’achat'}
        {m && m.ignored > 0 ? ` (${m.ignored} mesure(s) d’un autre jour non mélangée(s))` : ''} · humidité cible {pct(lot.target_moisture)}
      </Muted>
      <Row cells={['Indicateur', 'Théorique', 'Réel']} bold />
      <Row cells={['Poids initial', formatKg(initial), formatKg(initial)]} />
      <Row cells={['Poids final', theo ? formatKg(theo.finalKg) : '—', real ? formatKg(real.finalKg) : toMeasure]} />
      <Row cells={['Perte', theo ? formatKg(theo.lossKg) : '—', real ? formatKg(real.lossKg) : toMeasure]} />
      <Row cells={['Taux de perte', theo ? pct(theo.lossPercent) : '—', real ? pct(real.lossPercent) : toMeasure]} />
      <Row cells={['Rendement', theo ? pct(theo.yieldPercent) : '—', real ? pct(real.yieldPercent) : toMeasure]} />
      {cmp ? <Row cells={['Écart (réel − théorique)', '', `${formatKg(cmp.gapKg)} · ${pct(cmp.gapPoints)}`]} bold /> : null}
      {cmp?.alert ? <Banner kind="error">Pertes réelles anormalement élevées : {pct(cmp.gapPoints)} de plus que la théorie. Vérifiez les pesées et les pertes.</Banner> : null}
      {theoError ? <Banner kind="info">{theoError}</Banner> : null}
      <Muted>Le calcul théorique suppose que la matière sèche est conservée ; il ne représente pas forcément les pertes réelles du séchage.</Muted>
    </View>
  );
}

/** Annulation en ligne d'une mesure, opération, perte ou coût (erreur de saisie), avec motif. */
export function CancelEntry({ entry, kind, onDone }: { entry: EntryRow; kind: EntryKind; onDone: (msg: string) => void }) {
  const { isOnline, sync } = useSync();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (entry.status !== 'active' || entry.sync_state !== 'synced') return null;
  if (!open) return <Button label="Annuler cette saisie" variant="link" disabled={!isOnline} onPress={() => setOpen(true)} />;
  return (
    <View>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Field label="Motif de l’annulation" value={reason} onChangeText={setReason} />
      <Button label="Confirmer l’annulation" variant="secondary" disabled={reason.trim().length < 3}
              onPress={() => rpc('cancel_drying_entry', { p_kind: kind, p_id: entry.id, p_reason: reason }).then(
                () => { setOpen(false); onDone('Saisie annulée.'); void sync('manual'); },
                (e: unknown) => setError(errorText(e)))} />
    </View>
  );
}
