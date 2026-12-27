import { COCOA_QUALITIES, newId, type CocoaQuality, type CurrencyCode } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../../auth/session-context';
import { useRefs } from '../../../../purchases/refs';
import { useSalesData } from '../../../../sales/components';
import { salesOp } from '../../../../sales/store';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, Screen, Title, Toggle } from '../../../../ui/components';
import { parseAmount } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

/** Nouvelle commande client (Prompt 7 §4), possible hors connexion. */
export default function NewOrderScreen() {
  const params = useLocalSearchParams<{ customer?: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId } = useActiveCompany();
  const { notifyChange } = useSync();
  const d = useSalesData(companyId);
  const refs = useRefs(companyId);
  const customers = d.customers.filter((c) => c.status === 'active');
  const [f, setF] = useState({
    customer: params.customer ?? '', depot: '', state: 'dry' as 'wet' | 'dry', quality: '' as CocoaQuality | '', qty: '', price: '',
    currency: (d.customer(params.customer)?.currency ?? 'USD') as CurrencyCode, expected: '', terms: '', notes: '', submit: true,
  });
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!deviceId) return;
    setError(null);
    if (!f.customer) return setError('Choisissez le client.');
    const qty = parseAmount(f.qty, 3);
    if (!qty || Number(qty) <= 0) return setError('Quantité demandée invalide.');
    const price = f.price.trim() ? parseAmount(f.price, 4) : null;
    if (f.price.trim() && !price) return setError('Prix négocié invalide.');
    if (f.expected && !/^\d{4}-\d{2}-\d{2}$/.test(f.expected)) return setError('Date de livraison au format AAAA-MM-JJ.');
    const id = newId();
    await salesOp(db, { companyId, userId, deviceId }, 'order.create', {
      id, customer_id: f.customer, depot_id: f.depot || null, state: f.state, quality: f.quality || null, quantity_kg: qty,
      negotiated_price: price, currency: f.currency, expected_delivery: f.expected || null, payment_terms: f.terms.trim() || null,
      notes: f.notes.trim() || null, submit: f.submit, ordered_at: new Date().toISOString(),
    });
    notifyChange();
    router.replace({ pathname: '/ventes/commandes/[id]', params: { id } });
  }

  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>Nouvelle commande</Title>
        <Muted>Client</Muted>
        <Choice value={f.customer} onChange={(v) => setF({ ...f, customer: v, currency: d.customer(v)?.currency ?? f.currency })}
                options={customers.map((c) => ({ value: c.id, label: c.name }))} />
        {customers.length === 0 ? <Button label="Créer d’abord un client" variant="link" onPress={() => router.push('/ventes/clients/nouveau')} /> : null}
        <Muted>Dépôt prévu (facultatif)</Muted>
        <Choice value={f.depot} onChange={(v) => setF({ ...f, depot: v })} options={[{ value: '', label: 'À décider' }, ...refs.activeDepots.map((x) => ({ value: x.id, label: x.name }))]} />
        <Choice value={f.state} onChange={(v) => setF({ ...f, state: v })} options={[{ value: 'dry', label: 'Cacao sec' }, { value: 'wet', label: 'Cacao humide' }]} />
        <Choice value={f.quality} onChange={(v) => setF({ ...f, quality: v })} options={[{ value: '', label: 'Qualité libre' }, ...COCOA_QUALITIES.map((q) => ({ value: q.value, label: q.label }))]} />
        <Field label="Quantité demandée (kg)" value={f.qty} onChangeText={(v) => setF({ ...f, qty: v })} keyboardType="decimal-pad" />
        <Choice value={f.currency} onChange={(v) => setF({ ...f, currency: v })} options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
        <Field label="Prix négocié par kg (facultatif)" value={f.price} onChangeText={(v) => setF({ ...f, price: v })} keyboardType="decimal-pad" />
        <Field label="Date de livraison prévue (AAAA-MM-JJ)" value={f.expected} onChangeText={(v) => setF({ ...f, expected: v })} />
        <Field label="Conditions de paiement" value={f.terms} onChangeText={(v) => setF({ ...f, terms: v })} />
        <Field label="Observations" value={f.notes} onChangeText={(v) => setF({ ...f, notes: v })} />
        <Toggle label="Envoyer pour confirmation" value={f.submit} onChange={(v) => setF({ ...f, submit: v })} hint="Sinon, la commande reste en brouillon." />
        <Button label="Enregistrer la commande" onPress={() => void save()} />
        <Muted>Une commande ne sort pas le cacao du stock. Une fois confirmée, elle peut réserver le stock.</Muted>
      </Card>
    </Screen>
  );
}
