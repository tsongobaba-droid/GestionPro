import { DRYING_OPERATIONS, lotIsOpen, type DryingOperation } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { View } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import { CancelEntry, entryTag, lotLabel, pct } from '../../../drying/components';
import { addOperation, getLot, listEntries } from '../../../drying/store';
import { useLocal } from '../../../purchases/refs';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Loading, Muted, Screen, Subtitle, Tag, Title } from '../../../ui/components';
import { formatDateTime, formatKg, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Journal des opérations de séchage (Prompt 5 §8) : suivre l'évolution du lot, hors connexion. */
export default function JournalScreen() {
  const { lot: lotId } = useLocalSearchParams<{ lot: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, can } = useActiveCompany();
  const { notifyChange } = useSync();
  const lot = useLocal((d) => getLot(d, lotId), null, [lotId]);
  const entries = useLocal((d) => listEntries(d, lotId, 'operation'), [], [lotId]);
  const [f, setF] = useState({ kind: 'brassage' as DryingOperation, weight: '', moisture: '', loss: '', notes: '' });
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  if (!lot) return <Loading />;

  async function save() {
    setMessage(null);
    const weight = f.weight ? parseAmount(f.weight, 3) : null;
    const moisture = f.moisture ? parseAmount(f.moisture) : null;
    const loss = f.loss ? parseAmount(f.loss, 3) : null;
    if ((f.weight && !weight) || (f.moisture && (!moisture || Number(moisture) >= 100)) || (f.loss && !loss)) {
      return setMessage({ kind: 'error', text: 'Valeur invalide (poids en kg, humidité entre 0 et moins de 100 %).' });
    }
    if (f.kind === 'mise_au_sechage' && Number(lot?.initial_kg ?? 0) <= 0) {
      return setMessage({ kind: 'error', text: 'Ajoutez au moins un achat avant la mise au séchage.' });
    }
    if (!deviceId || !lot) return;
    try {
      await addOperation(db, { companyId, userId, deviceId }, lot, { kind: f.kind, weightKg: weight, moisturePct: moisture, lossKg: loss, notes: f.notes });
      notifyChange();
      setF({ ...f, weight: '', moisture: '', loss: '', notes: '' });
      setMessage({ kind: 'success', text: `${lotLabel.operation(f.kind)} enregistré(e).` });
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>Journal du lot {lot.number ?? 'provisoire'}</Title>
        <Muted>Statut : {lotLabel.status(lot.status)} · quantité initiale {formatKg(lot.initial_kg)}</Muted>
      </Card>
      {lotIsOpen(lot.status) && can('drying.manage') ? (
        <Card>
          <Subtitle>Nouvelle opération</Subtitle>
          <Choice value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={DRYING_OPERATIONS.map((o) => ({ ...o }))} />
          {f.kind === 'fin_sechage' && can('drying.close') ? (
            <Banner kind="info">Pour terminer le séchage, enregistrez aussi le poids final réel.</Banner>
          ) : null}
          <Field label="Poids mesuré (kg, facultatif)" value={f.weight} onChangeText={(v) => setF({ ...f, weight: v })} keyboardType="decimal-pad" />
          <Field label="Humidité mesurée (%, facultatif)" value={f.moisture} onChangeText={(v) => setF({ ...f, moisture: v })} keyboardType="decimal-pad" />
          <Field label="Perte constatée (kg, facultatif)" value={f.loss} onChangeText={(v) => setF({ ...f, loss: v })} keyboardType="decimal-pad" />
          <Field label="Conditions ou observations" value={f.notes} onChangeText={(v) => setF({ ...f, notes: v })} placeholder="Ex. temps pluvieux, bâche n° 2" />
          <Button label="Enregistrer l’opération" onPress={() => void save()} />
          {(lot.status === 'drying' || lot.status === 'control') && can('drying.close') ? (
            <Button label="Enregistrer le poids final" variant="secondary" onPress={() => router.push({ pathname: '/sechage/final', params: { lot: lot.id } })} />
          ) : null}
        </Card>
      ) : null}
      <Card>
        <Subtitle>Évolution du lot ({entries.length})</Subtitle>
        {[...entries].reverse().map((e) => {
          const tag = entryTag(e);
          return (
            <View key={e.id}>
              <ListItem title={`${lotLabel.operation(e.kind)}${e.weight_kg ? ` · ${formatKg(e.weight_kg)}` : ''}${e.moisture_pct ? ` · ${pct(e.moisture_pct)}` : ''}`}
                        subtitle={`${formatDateTime(e.at)}${e.quantity_kg ? ` · perte ${formatKg(e.quantity_kg)}` : ''}${e.text ? ` · ${e.text}` : ''}${e.status === 'cancelled' ? ` · ANNULÉE (${e.cancel_reason ?? ''})` : ''}`}
                        right={tag ? <Tag label={tag.label.slice(0, 18)} tone={tag.tone} /> : undefined} />
              {can('drying.manage') && lotIsOpen(lot.status) ? <CancelEntry entry={e} kind="operation" onDone={(t) => setMessage({ kind: 'success', text: t })} /> : null}
            </View>
          );
        })}
        {entries.length === 0 ? <Muted>Aucune opération. Commencez par « Mise au séchage ».</Muted> : null}
      </Card>
    </Screen>
  );
}
