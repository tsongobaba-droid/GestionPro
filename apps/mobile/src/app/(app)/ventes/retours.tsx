import { PROVISIONAL_RETURN_DECISIONS, RETURN_DECISIONS, returnDecisionEffects, type ReturnDecision } from '@cacao/core';
import { router } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { PendingSalesList, salesLabel, useSalesData } from '../../../sales/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Subtitle, Tag } from '../../../ui/components';
import { formatAmount, formatDate, formatKg, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Retours clients (Prompt 7 §8) : contrôle puis décision ; jamais de remise en stock automatique. */
export default function ReturnsScreen() {
  const { companyId, can } = useActiveCompany();
  const { isOnline, sync } = useSync();
  const d = useSalesData(companyId);
  const [open, setOpen] = useState<string | null>(null);
  const [f, setF] = useState({ decision: 'reintegrate' as ReturnDecision, notes: '', amount: '' });
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const all = d.sales.flatMap((s) => s.returns.filter((r) => r.status === 'active').map((r) => ({ ...r, sale: s })))
    .sort((a, b) => b.returned_at.localeCompare(a.returned_at));
  const pending = all.filter((r) => PROVISIONAL_RETURN_DECISIONS.includes(r.decision));
  const done = all.filter((r) => !PROVISIONAL_RETURN_DECISIONS.includes(r.decision));
  const sel = all.find((r) => r.id === open);
  const effects = returnDecisionEffects(f.decision);

  async function decide() {
    if (!sel) return;
    setMessage(null);
    const amount = effects.needsAmount ? parseAmount(f.amount, 2) : null;
    if (effects.needsAmount && !amount) return setMessage({ kind: 'error', text: 'Montant de l’avoir ou du remboursement obligatoire.' });
    try {
      await rpc('decide_return', { p_return: sel.id, p_decision: f.decision, p_notes: f.notes.trim() || null, p_amount: amount });
      setMessage({ kind: 'success', text: `Décision « ${salesLabel.decision(f.decision)} » enregistrée.` });
      setOpen(null);
      setF({ decision: 'reintegrate', notes: '', amount: '' });
      void sync('manual');
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    }
  }
  const row = (r: (typeof all)[number]) => (
    <ListItem key={r.id} title={`${r.number} · ${formatKg(r.quantity_kg)} · ${d.customerName(r.sale.customer_id)}`}
              subtitle={`Vente ${r.sale.number} · ${formatDate(r.returned_at)} · ${salesLabel.reason(r.reason)}${r.condition ? ` · ${r.condition}` : ''}${r.amount ? ` · ${formatAmount(r.amount, r.sale.currency)}` : ''}`}
              right={<Tag label={salesLabel.decision(r.decision)} tone={PROVISIONAL_RETURN_DECISIONS.includes(r.decision) ? 'warning' : 'success'} />}
              onPress={() => (PROVISIONAL_RETURN_DECISIONS.includes(r.decision) && can('sales.validate') ? setOpen(r.id) : router.push({ pathname: '/ventes/[id]', params: { id: r.sale.id } }))} />
  );

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Subtitle>À contrôler ({pending.length})</Subtitle>
        {pending.map(row)}
        {pending.length === 0 ? <Muted>Aucun retour en attente.</Muted> : null}
        <Muted>Un retour reste hors stock tant qu’un responsable n’a pas décidé de le réintégrer.</Muted>
      </Card>
      {sel ? (
        <Card>
          <Subtitle>Décision pour {sel.number}</Subtitle>
          <Choice value={f.decision} onChange={(v) => setF({ ...f, decision: v })} options={RETURN_DECISIONS.filter((x) => x.value !== 'pending').map((x) => ({ value: x.value, label: x.label }))} />
          {effects.stockBack ? <Muted>Le cacao sera remis dans le stock du dépôt (mouvement de retour tracé).</Muted> : null}
          {effects.needsAmount ? <Field label={`Montant (${sel.sale.currency})`} value={f.amount} onChangeText={(v) => setF({ ...f, amount: v })} keyboardType="decimal-pad" /> : null}
          {f.decision === 'refund' ? <Muted>Le remboursement réduit ce que le client doit ; la sortie d’argent se fera dans la finance.</Muted> : null}
          <Field label="Observations du contrôle" value={f.notes} onChangeText={(v) => setF({ ...f, notes: v })} />
          <Button label="Enregistrer la décision" disabled={!isOnline} onPress={() => void decide()} />
          <Button label="Fermer" variant="link" onPress={() => setOpen(null)} />
          {!isOnline ? <Muted>Connexion Internet nécessaire.</Muted> : null}
        </Card>
      ) : null}
      <Card>
        <Subtitle>Retours traités ({done.length})</Subtitle>
        {done.map(row)}
      </Card>
      <PendingSalesList ops={d.pending} filter={(op) => op.type === 'return.create'} />
    </Screen>
  );
}
