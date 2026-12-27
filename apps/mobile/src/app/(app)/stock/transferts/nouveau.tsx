import { checkExit } from '@cacao/core';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../../auth/session-context';
import { useStockData } from '../../../../stock/components';
import { localAvailable, stockOp } from '../../../../stock/store';
import { useRefs } from '../../../../purchases/refs';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, Screen, Title } from '../../../../ui/components';
import { formatKg, parseAmount } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

/** Création d'une demande de transfert (Prompt 6 §6). Le stock ne bouge qu'au départ effectif. */
export default function NewTransferScreen() {
  const db = useSQLiteContext();
  const { companyId, userId, deviceId } = useActiveCompany();
  const { notifyChange } = useSync();
  const s = useStockData(companyId);
  const { activeDepots } = useRefs(companyId);
  const mine = s.depots.filter((d) => d.status === 'active');
  const [f, setF] = useState({ from: mine[0]?.depot_id ?? '', to: '', state: 'dry' as 'wet' | 'dry', qty: '', notes: '', submit: true });
  const [error, setError] = useState<string | null>(null);
  const from = f.from || mine[0]?.depot_id || '';
  const available = localAvailable(s.level(from), f.state, s.pending);

  async function save() {
    setError(null);
    const qty = parseAmount(f.qty, 3);
    if (!from || !f.to) return setError('Choisissez les dépôts de départ et d’arrivée.');
    if (from === f.to) return setError('Les deux dépôts doivent être différents.');
    if (!qty) return setError('Quantité invalide (kg).');
    try { checkExit(available, qty); } catch (e) { return setError(`${e instanceof Error ? e.message : String(e)} (vérifié de nouveau au départ)`); }
    if (!deviceId) return;
    await stockOp(db, { companyId, userId, deviceId }, 'transfer.create', { from_depot_id: from, to_depot_id: f.to, state: f.state,
      quantity_kg: qty, notes: f.notes.trim() || null, submit: f.submit });
    notifyChange();
    router.replace('/stock/transferts');
  }

  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>Nouveau transfert</Title>
        <Muted>Dépôt de départ</Muted>
        <Choice value={from} onChange={(v) => setF({ ...f, from: v })} options={mine.map((d) => ({ value: d.depot_id, label: d.name }))} />
        <Muted>Dépôt d’arrivée</Muted>
        <Choice value={f.to} onChange={(v) => setF({ ...f, to: v })} options={activeDepots.filter((d) => d.id !== from).map((d) => ({ value: d.id, label: d.name }))} />
        <Choice value={f.state} onChange={(v) => setF({ ...f, state: v })} options={[{ value: 'dry', label: 'Cacao sec' }, { value: 'wet', label: 'Cacao humide' }]} />
        <Muted>Disponible au départ : {formatKg(available)}</Muted>
        <Field label="Quantité à transférer (kg)" value={f.qty} onChangeText={(v) => setF({ ...f, qty: v })} keyboardType="decimal-pad" />
        <Field label="Observation" value={f.notes} onChangeText={(v) => setF({ ...f, notes: v })} />
        <Choice value={f.submit ? 'yes' : 'no'} onChange={(v) => setF({ ...f, submit: v === 'yes' })}
                options={[{ value: 'yes', label: 'Envoyer pour validation' }, { value: 'no', label: 'Garder en brouillon' }]} />
        <Button label="Créer le transfert" onPress={() => void save()} />
        <Muted>Étapes : demande → validation → préparation → départ (le stock passe « en transit ») → réception → clôture.</Muted>
      </Card>
    </Screen>
  );
}
