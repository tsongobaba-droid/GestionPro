import { inventoryGap, STOCK_STATES, type StockState } from '@cacao/core';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../../auth/session-context';
import { useStockData } from '../../../../stock/components';
import { stockOp } from '../../../../stock/store';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, Screen, Subtitle, Title } from '../../../../ui/components';
import { formatKg, parseAmount } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

const COUNTED: StockState[] = ['wet', 'drying', 'dry'];

/** Comptage physique d'un dépôt (Prompt 6 §5). Le stock théorique est recalculé par le serveur à l'heure du comptage. */
export default function NewInventoryScreen() {
  const db = useSQLiteContext();
  const { companyId, userId, deviceId } = useActiveCompany();
  const { notifyChange } = useSync();
  const s = useStockData(companyId);
  const active = s.depots.filter((d) => d.status === 'active');
  const [depot, setDepot] = useState(active[0]?.depot_id ?? '');
  const [lines, setLines] = useState<Record<string, { counted: string; why: string }>>({});
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const depotId = depot || active[0]?.depot_id || '';
  const lv = s.level(depotId);

  async function save() {
    setError(null);
    if (!deviceId || !lv) return setError('Choisissez le dépôt.');
    const out: { state: StockState; counted_kg: string; justification: string | null }[] = [];
    for (const st of COUNTED) {
      const l = lines[st];
      if (!l || l.counted.trim() === '') continue;
      const kg = parseAmount(l.counted, 3);
      if (kg === null) return setError(`Quantité comptée invalide (${STOCK_STATES.find((x) => x.value === st)?.label}).`);
      const gap = inventoryGap(lv[st], kg);
      if (gap.needsJustification && l.why.trim().length < 3) return setError(`Justifiez l’écart sur « ${STOCK_STATES.find((x) => x.value === st)?.label} ».`);
      out.push({ state: st, counted_kg: kg, justification: l.why.trim() || null });
    }
    if (out.length === 0) return setError('Saisissez au moins une quantité comptée.');
    await stockOp(db, { companyId, userId, deviceId }, 'inventory.create', { depot_id: depotId, counted_at: new Date().toISOString(), lines: out, notes: notes.trim() || null });
    notifyChange();
    router.replace('/stock/inventaire');
  }

  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>Nouvel inventaire</Title>
        <Choice value={depotId} onChange={setDepot} options={active.map((d) => ({ value: d.depot_id, label: d.name }))} />
        <Muted>Pesez le cacao présent et saisissez les quantités. Laissez vide un état non compté.</Muted>
      </Card>
      {lv ? COUNTED.map((st) => {
        const l = lines[st] ?? { counted: '', why: '' };
        const kg = l.counted ? parseAmount(l.counted, 3) : null;
        const gap = kg !== null ? inventoryGap(lv[st], kg) : null;
        return (
          <Card key={st}>
            <Subtitle>{STOCK_STATES.find((x) => x.value === st)?.label}</Subtitle>
            <Muted>Stock théorique (dernière synchronisation) : {formatKg(lv[st])}</Muted>
            <Field label="Quantité comptée (kg)" value={l.counted} onChangeText={(v) => setLines({ ...lines, [st]: { ...l, counted: v } })} keyboardType="decimal-pad" />
            {gap?.needsJustification ? (
              <>
                <Banner kind="warning">Écart : {Number(gap.gapKg) > 0 ? '+' : ''}{formatKg(gap.gapKg)}</Banner>
                <Field label="Justification de l’écart" value={l.why} onChangeText={(v) => setLines({ ...lines, [st]: { ...l, why: v } })} />
              </>
            ) : null}
          </Card>
        );
      }) : null}
      <Card>
        <Field label="Observation" value={notes} onChangeText={setNotes} />
        <Button label="Enregistrer l’inventaire" onPress={() => void save()} />
      </Card>
    </Screen>
  );
}
