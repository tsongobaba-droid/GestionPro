import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { PendingList, useStockData } from '../../../stock/components';
import { stockOp } from '../../../stock/store';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Subtitle, Title } from '../../../ui/components';
import { formatDate, formatKg, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/**
 * Entrée en stock (Prompt 6 §4) : achat de terrain pas encore entré dans un dépôt, ou retour de cacao.
 * Un achat validé avec un dépôt entre automatiquement : rien à saisir.
 */
export default function EntryScreen() {
  const db = useSQLiteContext();
  const { companyId, userId, deviceId } = useActiveCompany();
  const { notifyChange, isOnline } = useSync();
  const s = useStockData(companyId);
  const active = s.depots.filter((d) => d.status === 'active');
  const [mode, setMode] = useState<'purchase' | 'return'>('purchase');
  const [depot, setDepot] = useState(active[0]?.depot_id ?? '');
  const [f, setF] = useState({ qty: '', state: 'dry' as 'wet' | 'dry', reason: '', reference: '' });
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const sentIds = new Set(s.pending.filter((p) => p.type === 'stock.purchase_entry').map((p) => String(p.payload.purchase_id)));
  const waiting = s.awaiting.filter((p) => !sentIds.has(p.purchase_id));
  const actor = deviceId ? { companyId, userId, deviceId } : null;
  const depotId = depot || active[0]?.depot_id || '';

  async function enter(purchaseId: string, number: string, net: string) {
    if (!actor) return;
    if (!depotId) return setMessage({ kind: 'error', text: 'Choisissez le dépôt.' });
    setMessage(null);
    await stockOp(db, actor, 'stock.purchase_entry', { purchase_id: purchaseId, depot_id: depotId });
    notifyChange();
    setMessage({ kind: 'success', text: `Achat ${number} : entrée de ${formatKg(net)}${isOnline ? '' : ' (envoi au retour d’Internet)'}.` });
  }

  async function saveReturn() {
    if (!actor) return;
    const qty = parseAmount(f.qty, 3);
    if (!depotId) return setMessage({ kind: 'error', text: 'Choisissez le dépôt.' });
    if (!qty || Number(qty) <= 0) return setMessage({ kind: 'error', text: 'Quantité invalide (kg).' });
    if (f.reason.trim().length < 3) return setMessage({ kind: 'error', text: 'Indiquez l’origine du retour.' });
    await stockOp(db, actor, 'stock.return', { depot_id: depotId, state: f.state, quantity_kg: qty, reason: f.reason.trim(),
      reference: f.reference.trim() || null, moved_at: new Date().toISOString() });
    notifyChange();
    setF({ ...f, qty: '', reason: '', reference: '' });
    setMessage({ kind: 'success', text: `Retour de ${formatKg(qty)} enregistré.` });
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>Entrée en stock</Title>
        <Muted>Dépôt</Muted>
        <Choice value={depotId} onChange={setDepot} options={active.map((d) => ({ value: d.depot_id, label: d.name }))} />
        {active.length === 0 ? <Muted>Aucun dépôt autorisé.</Muted> : null}
        <Choice value={mode} onChange={setMode} options={[{ value: 'purchase', label: 'Achat à entrer' }, { value: 'return', label: 'Retour de cacao' }]} />
      </Card>

      {mode === 'purchase' ? (
        <Card>
          <Subtitle>Achats validés pas encore dans un dépôt ({waiting.length})</Subtitle>
          <Muted>Le stock augmente du poids net validé. Un achat n’entre qu’une seule fois.</Muted>
          {waiting.map((p) => (
            <ListItem key={p.purchase_id} title={`${p.number} · ${p.supplier_name}`} subtitle={`${formatDate(p.purchased_at)} · ${formatKg(p.net_kg)}`}
                      right={<Button label="Entrer" variant="secondary" onPress={() => void enter(p.purchase_id, p.number, p.net_kg)} />} />
          ))}
          {waiting.length === 0 ? <Muted>Aucun achat en attente d’entrée. Les achats saisis avec un dépôt entrent automatiquement.</Muted> : null}
        </Card>
      ) : (
        <Card>
          <Subtitle>Retour de cacao</Subtitle>
          <Choice value={f.state} onChange={(v) => setF({ ...f, state: v })} options={[{ value: 'dry', label: 'Cacao sec' }, { value: 'wet', label: 'Cacao humide' }]} />
          <Field label="Quantité (kg)" value={f.qty} onChangeText={(v) => setF({ ...f, qty: v })} keyboardType="decimal-pad" />
          <Field label="Origine du retour (motif)" value={f.reason} onChangeText={(v) => setF({ ...f, reason: v })} placeholder="Ex. livraison refusée par le client" />
          <Field label="Référence (facultatif)" value={f.reference} onChangeText={(v) => setF({ ...f, reference: v })} />
          <Button label="Enregistrer le retour" onPress={() => void saveReturn()} />
        </Card>
      )}
      <PendingList ops={s.pending} filter={(op) => op.type === 'stock.purchase_entry' || op.type === 'stock.return'} />
    </Screen>
  );
}
