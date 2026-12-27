import { CUSTOMER_KINDS, type CustomerKind } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../../auth/session-context';
import { errorText, rpc } from '../../../../lib/api';
import { SaleStatusTag, salesLabel, useSalesData } from '../../../../sales/components';
import { sharePdf, statementHtml, type StatementData } from '../../../../sales/documents';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Stat, StatRow, Subtitle, Tag, Title } from '../../../../ui/components';
import { formatAmount, formatDate, formatKg, parseAmount } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

/** Fiche client (Prompt 7 §1) : coordonnées, historique, solde, relevé de compte, modification et statut. */
export default function CustomerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { companyId, can, active } = useActiveCompany();
  const { isOnline, sync } = useSync();
  const d = useSalesData(companyId);
  const c = d.customer(id);
  const [edit, setEdit] = useState<Record<string, string> | null>(null);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  if (!c) return <Screen><Banner kind="info">Client introuvable sur ce téléphone. Synchronisez puis réessayez.</Banner></Screen>;

  const sales = d.sales.filter((s) => s.customer_id === c.id);
  const orders = d.orders.filter((o) => o.customer_id === c.id);
  const sum = (key: 'net_amount' | 'paid_amount' | 'balance') => {
    const m = new Map<string, number>();
    for (const s of sales) if (s.status === 'validated') m.set(s.currency, (m.get(s.currency) ?? 0) + Number(s[key]) - (key === 'net_amount' ? Number(s.credited_amount) : 0));
    return [...m.entries()].map(([cur, v]) => formatAmount(v.toFixed(2), cur)).join(' + ') || '—';
  };
  const offline = c.code === 'à envoyer';
  const company = { name: active?.company_name ?? '', logoPath: active?.logo_path ?? null };

  async function run(fn: () => Promise<unknown>, ok: string) {
    setMessage(null);
    try {
      await fn();
      setMessage({ kind: 'success', text: ok });
      void sync('manual');
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    }
  }
  function startEdit() {
    if (!c) return;
    setEdit({ name: c.name, kind: c.kind, phone: c.phone ?? '', email: c.email ?? '', address: c.address ?? '', city: c.city ?? '', country: c.country ?? '',
      contact_person: c.contact_person ?? '', currency: c.currency, payment_terms: c.payment_terms ?? '', payment_days: String(c.payment_days),
      credit_limit: c.credit_limit ?? '', notes: c.notes ?? '' });
  }
  async function saveEdit() {
    if (!edit || !c) return;
    const limit = edit.credit_limit.trim() ? parseAmount(edit.credit_limit, 2) : null;
    if (edit.credit_limit.trim() && !limit) return setMessage({ kind: 'error', text: 'Limite de crédit invalide.' });
    await run(() => rpc('update_customer', { p_customer: c.id, p_data: { ...edit, credit_limit: limit } }), 'Fiche client mise à jour.');
    setEdit(null);
  }
  async function statement() {
    if (!c) return;
    await run(async () => {
      const st = await rpc<StatementData>('customer_statement', { p_customer: c.id });
      await sharePdf(statementHtml(company, c, st), `Relevé ${c.name}`);
    }, 'Relevé de compte généré.');
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>{c.name}</Title>
        <Muted>{c.code} · {salesLabel.customerKind(c.kind)} · devise {c.currency}</Muted>
        {c.status !== 'active' ? <Tag label={`${c.status === 'suspended' ? 'Suspendu' : 'Archivé'}${c.status_reason ? ` : ${c.status_reason}` : ''}`} tone="danger" /> : null}
        {offline ? <Banner kind="warning">Client créé hors connexion : il sera envoyé au retour d’Internet.</Banner> : null}
        <Muted>📞 {c.phone ?? '—'}{c.email ? ` · ✉️ ${c.email}` : ''}</Muted>
        <Muted>📍 {[c.address, c.city, c.country].filter(Boolean).join(', ') || '—'}</Muted>
        {c.contact_person ? <Muted>Contact : {c.contact_person}</Muted> : null}
        <Muted>Paiement : {c.payment_days > 0 ? `${c.payment_days} jours` : 'comptant'}{c.payment_terms ? ` — ${c.payment_terms}` : ''}</Muted>
        <Muted>Limite de crédit : {c.credit_limit ? formatAmount(c.credit_limit, c.currency) : 'aucune'}</Muted>
        {c.notes ? <Muted>{c.notes}</Muted> : null}
        <StatRow>
          <Stat label="Achats chez nous" value={sum('net_amount')} tone="info" />
          <Stat label="Payé" value={sum('paid_amount')} tone="success" />
          <Stat label="Solde dû" value={sum('balance')} tone="warning" />
        </StatRow>
      </Card>

      <Card>
        {can('sales.create') && c.status === 'active' ? <Button label="🧾 Nouvelle vente pour ce client" onPress={() => router.push({ pathname: '/ventes/nouvelle', params: { customer: c.id } })} /> : null}
        {can('sales.create') && c.status === 'active' ? <Button label="📝 Nouvelle commande" variant="secondary" onPress={() => router.push({ pathname: '/ventes/commandes/nouvelle', params: { customer: c.id } })} /> : null}
        {!offline ? <Button label="Relevé de compte (PDF)" variant="secondary" disabled={!isOnline} onPress={() => void statement()} /> : null}
        {can('customers.manage') && !offline && !edit ? <Button label="Modifier la fiche" variant="secondary" disabled={!isOnline} onPress={startEdit} /> : null}
        {!isOnline && !offline ? <Muted>Relevé et modification : connexion Internet nécessaire.</Muted> : null}
      </Card>

      {edit ? (
        <Card>
          <Subtitle>Modifier la fiche</Subtitle>
          <Field label="Nom" value={edit.name} onChangeText={(v) => setEdit({ ...edit, name: v })} />
          <Choice value={edit.kind as CustomerKind} onChange={(v) => setEdit({ ...edit, kind: v })} options={CUSTOMER_KINDS.map((k) => ({ value: k.value, label: k.label }))} />
          {(['phone', 'email', 'address', 'city', 'country', 'contact_person', 'payment_terms', 'notes'] as const).map((k) => (
            <Field key={k} label={{ phone: 'Téléphone', email: 'E-mail', address: 'Adresse', city: 'Ville', country: 'Pays', contact_person: 'Contact', payment_terms: 'Conditions de paiement', notes: 'Notes' }[k]}
                   value={edit[k]} onChangeText={(v) => setEdit({ ...edit, [k]: v })} />
          ))}
          <Choice value={edit.currency} onChange={(v) => setEdit({ ...edit, currency: v })} options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
          <Field label="Délai de paiement (jours)" value={edit.payment_days} onChangeText={(v) => setEdit({ ...edit, payment_days: v })} keyboardType="number-pad" />
          <Field label="Limite de crédit (vide = aucune)" value={edit.credit_limit} onChangeText={(v) => setEdit({ ...edit, credit_limit: v })} keyboardType="decimal-pad" />
          <Button label="Enregistrer" onPress={() => void saveEdit()} />
          <Button label="Annuler" variant="link" onPress={() => setEdit(null)} />
        </Card>
      ) : null}

      {can('customers.manage') && !offline ? (
        <Card>
          <Subtitle>{c.status === 'active' ? 'Suspendre le client' : 'Réactiver le client'}</Subtitle>
          <Field label="Motif (obligatoire)" value={reason} onChangeText={setReason} />
          <Button label={c.status === 'active' ? 'Suspendre (plus de nouvelles ventes)' : 'Réactiver'} variant="secondary" disabled={!isOnline || reason.trim().length < 3}
                  onPress={() => void run(() => rpc('set_customer_status', { p_customer: c.id, p_active: c.status !== 'active', p_reason: reason.trim() }), 'Statut modifié.').then(() => setReason(''))} />
        </Card>
      ) : null}

      <Card>
        <Subtitle>Historique des ventes ({sales.length})</Subtitle>
        {sales.map((s) => (
          <ListItem key={s.id} title={`${s.number} · ${formatKg(s.quantity_kg)}`} subtitle={`${formatDate(s.sold_at)} · ${formatAmount(s.net_amount, s.currency)} · reste ${formatAmount(s.balance, s.currency)}`}
                    right={<SaleStatusTag s={s} />} onPress={() => router.push({ pathname: '/ventes/[id]', params: { id: s.id } })} />
        ))}
        {sales.length === 0 ? <Muted>Aucune vente.</Muted> : null}
      </Card>
      {orders.length > 0 ? (
        <Card>
          <Subtitle>Commandes ({orders.length})</Subtitle>
          {orders.map((o) => (
            <ListItem key={o.id} title={`${o.number} · ${formatKg(o.quantity_kg)}`} subtitle={`${formatDate(o.ordered_at)} · ${salesLabel.order(o.status)}`}
                      onPress={() => router.push({ pathname: '/ventes/commandes/[id]', params: { id: o.id } })} />
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}
