import { actualYield, dec, estimatedLossShares, isLargeLoss, LOSS_CAUSES, LOSS_KINDS, lotIsOpen, type LossCause, type LossKind } from '@cacao/core';
import { useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { View } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import { CancelEntry, entryTag, lotLabel } from '../../../drying/components';
import { addLoss, getLot, listAllocations, listEntries } from '../../../drying/store';
import { useLocal } from '../../../purchases/refs';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Loading, Muted, Screen, Stat, StatRow, Subtitle, Tag, Title } from '../../../ui/components';
import { formatDateTime, formatKg, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Gestion des pertes et anomalies (Prompt 5 §11) : estimées ou constatées, motif, alerte. */
export default function LossesScreen() {
  const { lot: lotId } = useLocalSearchParams<{ lot: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, can } = useActiveCompany();
  const { notifyChange } = useSync();
  const lot = useLocal((d) => getLot(d, lotId), null, [lotId]);
  const allocations = useLocal((d) => listAllocations(d, lotId), [], [lotId]);
  const entries = useLocal((d) => listEntries(d, lotId, 'loss'), [], [lotId]);
  const [f, setF] = useState({ kind: 'actual' as LossKind, cause: 'impuretes' as LossCause, qty: '', reason: '', justification: '' });
  const [message, setMessage] = useState<{ kind: 'success' | 'error' | 'warning'; text: string } | null>(null);
  if (!lot) return <Loading />;
  const active = entries.filter((e) => e.status === 'active');
  const sum = (k: string) => active.filter((e) => e.kind === k).reduce((s, e) => s.plus(dec(e.quantity_kg ?? '0')), dec(0)).toFixed(3);
  const real = lot.final_kg ? actualYield(lot.initial_kg, lot.final_kg) : null;
  const shares = real ? estimatedLossShares(allocations.filter((a) => a.status === 'active').map((a) => ({ ...a, quantityKg: a.quantity_kg })), real.lossKg) : [];

  async function save() {
    setMessage(null);
    const qty = parseAmount(f.qty, 3);
    if (!qty || dec(qty).lte(0)) return setMessage({ kind: 'error', text: 'Quantité invalide (kg).' });
    if (f.reason.trim().length < 3) return setMessage({ kind: 'error', text: 'Indiquez le motif.' });
    if (!deviceId || !lot) return;
    try {
      await addLoss(db, { companyId, userId, deviceId }, lot, { kind: f.kind, cause: f.cause, quantityKg: qty, reason: f.reason, justification: f.justification });
      notifyChange();
      setF({ ...f, qty: '', reason: '', justification: '' });
      setMessage(isLargeLoss(qty, lot.initial_kg)
        ? { kind: 'warning', text: `Perte importante enregistrée (${formatKg(qty)}, plus de 2 % du lot) : elle sera signalée au responsable.` }
        : { kind: 'success', text: 'Perte enregistrée.' });
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>Pertes du lot {lot.number ?? 'provisoire'}</Title>
        <StatRow>
          <Stat label="Pertes constatées" value={formatKg(sum('actual'))} tone="warning" />
          <Stat label="Pertes normales estimées" value={formatKg(sum('estimated'))} />
          <Stat label="Perte totale réelle (pesée)" value={real ? formatKg(real.lossKg) : 'À mesurer'} tone={real ? 'info' : 'neutral'} />
        </StatRow>
        {active.some((e) => isLargeLoss(e.quantity_kg ?? '0', lot.initial_kg))
          ? <Banner kind="warning">Une ou plusieurs pertes dépassent 2 % de la quantité du lot.</Banner> : null}
      </Card>

      {lotIsOpen(lot.status) && can('drying.manage') ? (
        <Card>
          <Subtitle>Enregistrer une perte</Subtitle>
          <Choice value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={LOSS_KINDS.map((k) => ({ ...k }))} />
          <Choice value={f.cause} onChange={(v) => setF({ ...f, cause: v })} options={LOSS_CAUSES.map((k) => ({ ...k }))} />
          <Field label="Quantité (kg)" value={f.qty} onChangeText={(v) => setF({ ...f, qty: v })} keyboardType="decimal-pad" />
          <Field label="Motif" value={f.reason} onChangeText={(v) => setF({ ...f, reason: v })} />
          <Field label="Justification (facultatif)" value={f.justification} onChangeText={(v) => setF({ ...f, justification: v })} multiline />
          <Button label="Enregistrer la perte" onPress={() => void save()} />
        </Card>
      ) : null}

      <Card>
        <Subtitle>Pertes enregistrées ({entries.length})</Subtitle>
        {[...entries].reverse().map((e) => {
          const tag = entryTag(e);
          return (
            <View key={e.id}>
              <ListItem title={`${formatKg(e.quantity_kg)} · ${lotLabel.cause(e.cause)} · ${e.kind === 'actual' ? 'constatée' : 'estimée'}`}
                        subtitle={`${formatDateTime(e.at)} · ${e.text ?? ''}${e.justification ? ` · ${e.justification}` : ''}${e.status === 'cancelled' ? ` · ANNULÉE (${e.cancel_reason ?? ''})` : ''}`}
                        right={tag ? <Tag label={tag.label.slice(0, 18)} tone={tag.tone} />
                          : isLargeLoss(e.quantity_kg ?? '0', lot.initial_kg) ? <Tag label="Importante" tone="danger" /> : undefined} />
              {can('drying.manage') && lotIsOpen(lot.status) ? <CancelEntry entry={e} kind="loss" onDone={(t) => setMessage({ kind: 'success', text: t })} /> : null}
            </View>
          );
        })}
        {entries.length === 0 ? <Muted>Aucune perte enregistrée.</Muted> : null}
      </Card>

      {real && shares.length > 1 ? (
        <Card>
          <Subtitle>Répartition ESTIMATIVE de la perte par fournisseur</Subtitle>
          <Banner kind="info">Estimation au prorata du poids apporté. Ce n’est PAS une mesure réelle : le cacao a été mélangé, la perte n’est connue que pour le lot entier.</Banner>
          {shares.map((s) => (
            <Muted key={s.id}>{s.supplier_name ?? '—'} ({s.purchase_number ?? 'achat'}) : {formatKg(s.quantity_kg)} apportés → environ {formatKg(s.estimatedLossKg)} (estimation)</Muted>
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}
