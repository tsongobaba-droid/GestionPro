import { agingBucket, daysOverdue, receivableStatus, sumDecimals } from '@cacao/core';
import { router } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { salesLabel, useSalesData } from '../../../sales/components';
import { shareCsv } from '../../../sales/documents';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Stat, StatRow, Subtitle, Tag } from '../../../ui/components';
import { formatAmount, formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Créances clients (Prompt 7 §7) : statut, ancienneté, relances, litiges. */
export default function ReceivablesScreen() {
  const { companyId, can } = useActiveCompany();
  const { isOnline, sync } = useSync();
  const d = useSalesData(companyId);
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState({ channel: 'appel', notes: '', reason: '' });
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const today = new Date().toISOString().slice(0, 10);
  const rows = d.receivables.map((r) => {
    const days = daysOverdue(r.due_date, today);
    return { ...r, days, bucket: agingBucket(days), status: receivableStatus({ balance: r.balance, paid: r.paid_amount, dueDate: r.due_date, disputed: r.disputed }, today),
      sale: d.sales.find((s) => s.id === r.sale_id) };
  }).sort((a, b) => b.days - a.days);
  const buckets = ['0', '1-30', '31-60', '61-90', '90+'] as const;
  const byCur = new Map<string, Record<string, string>>();
  for (const r of rows) {
    const m = byCur.get(r.currency) ?? Object.fromEntries(buckets.map((b) => [b, '0']));
    m[r.bucket] = sumDecimals([m[r.bucket], r.balance]);
    byCur.set(r.currency, m);
  }
  const canAct = can('sales.payments') || can('sales.validate') || can('finance.payments');

  async function act(fn: () => Promise<unknown>, ok: string) {
    setMessage(null);
    try {
      await fn();
      setMessage({ kind: 'success', text: ok });
      setForm({ channel: 'appel', notes: '', reason: '' });
      void sync('manual');
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    }
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Subtitle>Ancienneté des créances</Subtitle>
        {[...byCur.entries()].map(([cur, m]) => (
          <StatRow key={cur}>
            {buckets.map((b) => <Stat key={b} label={b === '0' ? 'Non échues' : `${b} j de retard`} value={formatAmount(m[b] ?? '0', cur)} tone={b === '0' ? 'neutral' : b === '90+' ? 'danger' : 'warning'} />)}
          </StatRow>
        ))}
        {rows.length === 0 ? <Muted>Aucune créance : tous les clients ont payé.</Muted> : null}
        <Button label="Exporter pour Excel (CSV)" variant="secondary" onPress={() => void shareCsv('creances.csv', ['Client', 'Vente', 'Montant initial', 'Payé', 'Avoirs', 'Solde', 'Devise', 'Échéance', 'Jours de retard', 'Statut'],
          rows.map((r) => [d.customerName(r.customer_id), r.sale?.number ?? '', r.initial_amount, r.paid_amount, r.credited_amount, r.balance, r.currency, r.due_date ?? '', String(r.days), salesLabel.receivable(r.status)]))
          .catch((e: unknown) => setMessage({ kind: 'error', text: errorText(e) }))} />
      </Card>
      <Card>
        {rows.map((r) => (
          <ListItem key={r.sale_id} title={`${d.customerName(r.customer_id)} · ${formatAmount(r.balance, r.currency)}`}
                    subtitle={`${r.sale?.number ?? ''} · échéance ${formatDate(r.due_date)}${r.days > 0 ? ` · ${r.days} j de retard` : ''}${r.reminders.length ? ` · ${r.reminders.length} relance(s)` : ''}${r.dispute_reason ? ` · litige : ${r.dispute_reason}` : ''}`}
                    right={<Tag label={salesLabel.receivable(r.status)} tone={r.status === 'overdue' || r.status === 'dispute' ? 'danger' : r.status === 'partial' ? 'info' : 'neutral'} />}
                    onPress={() => setOpen(open === r.sale_id ? null : r.sale_id)} />
        ))}
      </Card>
      {open ? (() => {
        const r = rows.find((x) => x.sale_id === open);
        if (!r) return null;
        const phone = d.customer(r.customer_id)?.phone;
        return (
          <Card>
            <Subtitle>{d.customerName(r.customer_id)} — {r.sale?.number}</Subtitle>
            {phone ? <Muted>📞 {phone}</Muted> : null}
            {r.reminders.map((m) => <Muted key={m.id}>Relance {m.channel} le {formatDate(m.reminded_at)}{m.notes ? ` : ${m.notes}` : ''}</Muted>)}
            <Button label="Ouvrir la vente (encaisser)" onPress={() => router.push({ pathname: '/ventes/[id]', params: { id: r.sale_id } })} />
            {canAct ? (
              <>
                <Choice value={form.channel} onChange={(v) => setForm({ ...form, channel: v })} options={[{ value: 'appel', label: 'Appel' }, { value: 'sms', label: 'SMS' }, { value: 'visite', label: 'Visite' }, { value: 'whatsapp', label: 'WhatsApp' }]} />
                <Field label="Note de relance" value={form.notes} onChangeText={(v) => setForm({ ...form, notes: v })} />
                <Button label="Enregistrer la relance" variant="secondary" disabled={!isOnline}
                        onPress={() => void act(() => rpc('add_receivable_reminder', { p_sale: r.sale_id, p_channel: form.channel, p_notes: form.notes.trim() || null }), 'Relance enregistrée.')} />
                <Field label={r.disputed ? 'Motif de la levée du litige' : 'Motif du litige'} value={form.reason} onChangeText={(v) => setForm({ ...form, reason: v })} />
                <Button label={r.disputed ? 'Lever le litige' : 'Marquer en litige'} variant="secondary" disabled={!isOnline || form.reason.trim().length < 3}
                        onPress={() => void act(() => rpc('set_receivable_dispute', { p_sale: r.sale_id, p_disputed: !r.disputed, p_reason: form.reason.trim() }), 'Litige mis à jour.')} />
                {!isOnline ? <Muted>Connexion Internet nécessaire.</Muted> : null}
              </>
            ) : null}
          </Card>
        );
      })() : null}
    </Screen>
  );
}
