import { dec, SUPPLIER_CATEGORIES, toFixedString, type CurrencyCode, type SupplierCategory } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { useRemote } from '../../../lib/use-remote';
import { label, PURCHASE_STATUS, syncTag, useLocal, useRefs } from '../../../purchases/refs';
import { getSupplier, listAdvances, listPurchases, type PaymentRow } from '../../../purchases/store';
import { useSync } from '../../../sync/sync-context';
import {
  Banner, Button, Card, Choice, Field, ListItem, Loading, Muted, Screen, Stat, StatRow, Subtitle, Tag, Title,
} from '../../../ui/components';
import { formatAmount, formatDate, formatDateTime, formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Summary {
  currency: CurrencyCode; deliveries: number; quantity_kg: string; total_amount: string; advance_applied: string;
  paid_amount: string; balance: string; advances_given: string; advances_outstanding: string;
}

/** Fiche fournisseur (Prompt 4 §2) : totaux, soldes, avances et historiques. */
export default function SupplierScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { companyId, can } = useActiveCompany();
  const { isOnline, sync } = useSync();
  const { zoneName, activeZones } = useRefs(companyId);
  const supplier = useLocal((db) => getSupplier(db, id), null, [id]);
  const purchases = useLocal((db) => listPurchases(db, companyId, id), [], [companyId, id]);
  const advances = useLocal((db) => listAdvances(db, companyId, id), [], [companyId, id]);
  const payments = useLocal((db) => db.getAllAsync<PaymentRow & { number: string | null }>(
    `SELECT x.*, p.number FROM payments x JOIN purchases p ON p.id = x.purchase_id WHERE p.supplier_id = ? ORDER BY x.paid_at DESC`, [id]),
  [], [id]);
  const loadSummary = useCallback(async () => (isOnline && supplier?.sync_state === 'synced'
    ? rpc<Summary[]>('supplier_summary', { p_supplier: id }).then((r) => r.map((x) => ({ ...x, quantity_kg: String(x.quantity_kg),
        total_amount: String(x.total_amount), advance_applied: String(x.advance_applied), paid_amount: String(x.paid_amount),
        balance: String(x.balance), advances_given: String(x.advances_given), advances_outstanding: String(x.advances_outstanding) })))
    : null), [id, isOnline, supplier?.sync_state]);
  const remote = useRemote(loadSummary, null);
  const [edit, setEdit] = useState<{ name: string; phone: string; address: string; zoneId: string; category: SupplierCategory; notes: string } | null>(null);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!supplier) return <Loading />;

  // Totaux calculés localement (hors connexion) ; remplacés par ceux du serveur quand disponibles.
  const local: Summary[] = (['USD', 'CDF'] as const).map((cur) => {
    const ps = purchases.filter((p) => p.currency === cur && p.status !== 'cancelled');
    const as = advances.filter((a) => a.currency === cur && a.status === 'active');
    const sum = (vals: string[]) => toFixedString(vals.reduce((s, v) => s.plus(dec(v)), dec(0)), 2);
    return {
      currency: cur, deliveries: ps.length, quantity_kg: toFixedString(ps.reduce((s, p) => s.plus(dec(p.net_kg)), dec(0)), 3),
      total_amount: sum(ps.map((p) => p.total_amount)), advance_applied: sum(ps.map((p) => p.advance_applied)),
      paid_amount: sum(ps.map((p) => p.paid_amount)), balance: sum(ps.map((p) => p.balance)),
      advances_given: sum(as.map((a) => a.amount)), advances_outstanding: sum(as.map((a) => a.remaining_amount)),
    };
  }).filter((x) => x.deliveries > 0 || !dec(x.advances_given).isZero());
  const summary = remote.data ?? local;
  const st = syncTag(supplier);

  async function run(action: () => Promise<unknown>, ok: string) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage({ kind: 'success', text: ok });
      await sync('manual');
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>{supplier.name}</Title>
        <Muted>{supplier.code ?? 'Code attribué à la synchronisation'} · {label.category(supplier.category)}</Muted>
        {st ? <Tag label={st.label} tone={st.tone} /> : supplier.status !== 'active' ? <Tag label="Inactif" tone="neutral" /> : null}
        <ListItem title="Téléphone" subtitle={supplier.phone ?? '—'} />
        <ListItem title="Adresse ou localité" subtitle={supplier.address ?? '—'} />
        <ListItem title="Zone d’approvisionnement" subtitle={zoneName(supplier.zone_id)} />
        <ListItem title="Date d’enregistrement" subtitle={formatDate(supplier.created_at)} />
        {supplier.notes ? <ListItem title="Observations" subtitle={supplier.notes} /> : null}
        {supplier.status === 'active' && can('purchases.create') ? (
          <Button label="Nouvel achat" onPress={() => router.push({ pathname: '/achats/nouveau', params: { supplier: supplier.id } })} />
        ) : null}
        {supplier.status === 'active' && can('advances.manage') ? (
          <Button label="Remettre une avance" variant="secondary"
                  onPress={() => router.push({ pathname: '/avances/nouvelle', params: { supplier: supplier.id } })} />
        ) : null}
      </Card>

      {summary.map((s) => (
        <Card key={s.currency}>
          <Subtitle>Situation en {s.currency === 'CDF' ? 'FC' : 'USD'}{remote.data ? '' : ' (calcul local)'}</Subtitle>
          <StatRow>
            <Stat label="Quantité achetée" value={formatKg(s.quantity_kg)} />
            <Stat label="Livraisons" value={String(s.deliveries)} />
            <Stat label="Montant des achats" value={formatAmount(s.total_amount, s.currency)} />
          </StatRow>
          <StatRow>
            <Stat label="Déjà payé" value={formatAmount(s.paid_amount, s.currency)} tone="success" />
            <Stat label="Avances imputées" value={formatAmount(s.advance_applied, s.currency)} />
            <Stat label="Solde à payer" value={formatAmount(s.balance, s.currency)} tone={dec(s.balance).gt(0) ? 'warning' : 'success'} />
          </StatRow>
          <StatRow>
            <Stat label="Avances reçues" value={formatAmount(s.advances_given, s.currency)} />
            <Stat label="Avances non régularisées" value={formatAmount(s.advances_outstanding, s.currency)}
                  tone={dec(s.advances_outstanding).gt(0) ? 'info' : 'neutral'} />
          </StatRow>
        </Card>
      ))}

      <Card>
        <Subtitle>Historique des livraisons ({purchases.length})</Subtitle>
        {purchases.map((p) => (
          <ListItem key={p.id} title={`${p.number ?? 'Provisoire'} · ${formatKg(p.net_kg)} · ${formatAmount(p.total_amount, p.currency)}`}
                    subtitle={`${formatDateTime(p.purchased_at)} · solde ${formatAmount(p.balance, p.currency)}`}
                    right={<Tag label={syncTag(p)?.label.slice(0, 16) ?? PURCHASE_STATUS[p.status].label} tone={syncTag(p)?.tone ?? PURCHASE_STATUS[p.status].tone} />}
                    onPress={() => router.push({ pathname: '/achats/[id]', params: { id: p.id } })} />
        ))}
        {purchases.length === 0 ? <Muted>Aucune livraison.</Muted> : null}
      </Card>

      <Card>
        <Subtitle>Historique des paiements ({payments.length})</Subtitle>
        {payments.map((x) => (
          <ListItem key={x.id} title={`${formatAmount(x.amount, x.currency)} · ${label.method(x.method)}`}
                    subtitle={`${formatDateTime(x.paid_at)} · achat ${x.number ?? 'provisoire'}${x.status === 'cancelled' ? ' · ANNULÉ' : ''}`} />
        ))}
        {payments.length === 0 ? <Muted>Aucun paiement.</Muted> : null}
      </Card>

      <Card>
        <Subtitle>Historique des avances ({advances.length})</Subtitle>
        {advances.map((a) => (
          <ListItem key={a.id} title={`${a.number ?? 'Provisoire'} · ${formatAmount(a.amount, a.currency)}`}
                    subtitle={`${formatDate(a.advance_date)} · reste ${formatAmount(a.remaining_amount, a.currency)} · ${a.reason}`}
                    right={a.status === 'cancelled' ? <Tag label="Annulée" tone="neutral" /> : dec(a.remaining_amount).isZero()
                      ? <Tag label="Régularisée" tone="success" /> : <Tag label="En cours" tone="info" />}
                    onPress={() => router.push({ pathname: '/avances/[id]', params: { id: a.id } })} />
        ))}
        {advances.length === 0 ? <Muted>Aucune avance.</Muted> : null}
      </Card>

      {can('suppliers.update') && supplier.sync_state === 'synced' ? (
        <Card>
          <Subtitle>Modifier la fiche</Subtitle>
          {!isOnline ? <Banner kind="warning">Connexion Internet requise.</Banner> : null}
          {edit ? (
            <>
              <Field label="Nom" value={edit.name} onChangeText={(v) => setEdit({ ...edit, name: v })} />
              <Field label="Téléphone" value={edit.phone} onChangeText={(v) => setEdit({ ...edit, phone: v })} keyboardType="phone-pad" />
              <Field label="Adresse ou localité" value={edit.address} onChangeText={(v) => setEdit({ ...edit, address: v })} />
              <Choice value={edit.category} onChange={(v) => setEdit({ ...edit, category: v })} options={SUPPLIER_CATEGORIES.map((c) => ({ ...c }))} />
              <Choice value={edit.zoneId} onChange={(v) => setEdit({ ...edit, zoneId: v })}
                      options={[{ value: '', label: 'Aucune zone' }, ...activeZones.map((z) => ({ value: z.id, label: z.name }))]} />
              <Field label="Observations" value={edit.notes} onChangeText={(v) => setEdit({ ...edit, notes: v })} multiline />
              <Button label="Enregistrer" loading={busy} disabled={!isOnline || edit.name.trim().length < 2}
                      onPress={() => void run(() => rpc('update_supplier', { p_supplier: id, p_name: edit.name, p_phone: edit.phone,
                        p_address: edit.address, p_zone: edit.zoneId || null, p_category: edit.category, p_notes: edit.notes })
                        .then(() => setEdit(null)), 'Fiche modifiée.')} />
              <Button label="Annuler" variant="link" onPress={() => setEdit(null)} />
            </>
          ) : (
            <Button label="Modifier" variant="secondary" onPress={() => setEdit({ name: supplier.name, phone: supplier.phone ?? '',
              address: supplier.address ?? '', zoneId: supplier.zone_id ?? '', category: supplier.category, notes: supplier.notes ?? '' })} />
          )}
        </Card>
      ) : null}

      {can('suppliers.archive') && supplier.sync_state === 'synced' ? (
        <Card>
          <Subtitle>{supplier.status === 'active' ? 'Désactiver le fournisseur' : 'Réactiver le fournisseur'}</Subtitle>
          <Muted>L’historique commercial est toujours conservé.</Muted>
          <Field label="Motif" value={reason} onChangeText={setReason} />
          <Button label={supplier.status === 'active' ? 'Désactiver' : 'Réactiver'} variant="secondary" loading={busy}
                  disabled={!isOnline || (supplier.status === 'active' && reason.trim().length < 3)}
                  onPress={() => void run(() => rpc('set_supplier_status', { p_supplier: id,
                    p_status: supplier.status === 'active' ? 'archived' : 'active', p_reason: reason }).then(() => setReason('')),
                    supplier.status === 'active' ? 'Fournisseur désactivé.' : 'Fournisseur réactivé.')} />
        </Card>
      ) : null}
    </Screen>
  );
}
