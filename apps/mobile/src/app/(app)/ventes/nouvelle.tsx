import {
  COCOA_QUALITIES, creditCheck, dec, indicativeSalePrice, newId, PAYMENT_METHODS, saleAmounts, salePriceNeedsApproval,
  selectSalePrice, toFixedString, type CocoaQuality, type CurrencyCode, type PaymentMethod,
} from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { useRefs } from '../../../purchases/refs';
import { salesLabel, useSalesData } from '../../../sales/components';
import { salesOp } from '../../../sales/store';
import { useStockData } from '../../../stock/components';
import { localAvailable } from '../../../stock/store';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, Screen, Stat, StatRow, Subtitle, Title, Toggle } from '../../../ui/components';
import { formatAmount, formatKg, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/**
 * Nouvelle vente (Prompt 7 §3). Le téléphone calcule les montants et prévient (stock, prix, crédit) ;
 * le serveur décide : si le stock ne suffit pas, la vente reste en BROUILLON avec le motif, jamais validée en silence.
 */
export default function NewSaleScreen() {
  const params = useLocalSearchParams<{ customer?: string; order?: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, can } = useActiveCompany();
  const { notifyChange, isOnline } = useSync();
  const d = useSalesData(companyId);
  const refs = useRefs(companyId);
  const stock = useStockData(companyId);
  const order = d.orders.find((o) => o.id === params.order);
  const firstCustomer = order?.customer_id ?? params.customer ?? '';
  const [f, setF] = useState({
    customer: firstCustomer, depot: order?.depot_id ?? refs.activeDepots[0]?.id ?? '', state: (order?.state ?? 'dry') as 'wet' | 'dry',
    quality: (order?.quality ?? '') as CocoaQuality | '', humidity: '', qty: order?.quantity_kg ?? '', price: order?.negotiated_price ?? '',
    currency: (order?.currency ?? d.customer(firstCustomer)?.currency ?? 'USD') as CurrencyCode, discount: '', fees: '', transport: '', notes: '',
    lot: '', validate: true, pay: false, payAmount: '', payMethod: 'especes' as PaymentMethod, payAccount: '', payRef: '',
  });
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K) => (v: (typeof f)[K]) => setF({ ...f, [k]: v });

  const customer = d.customer(f.customer);
  const depotId = f.depot || refs.activeDepots[0]?.id || '';
  const zoneId = refs.depots.find((x) => x.id === depotId)?.zone_id ?? null;
  const lv = stock.level(depotId);
  // Disponible : stock validé − réservations − ventes encore sur le téléphone (la réservation de la commande reste utilisable).
  let available = dec(localAvailable(lv, f.state, stock.pending));
  for (const op of d.pending) {
    if (op.type === 'sale.create' && op.status !== 'rejected' && op.payload.depot_id === depotId && (op.payload.state ?? 'dry') === f.state) {
      available = available.minus(dec(String(op.payload.quantity_kg ?? '0')));
    }
  }
  if (order?.reservation_id && order.depot_id === depotId) available = available.plus(dec(order.quantity_kg));
  const availableKg = toFixedString(available.lt(0) ? dec(0) : available, 3);

  const qty = parseAmount(f.qty, 3);
  const price = parseAmount(f.price, 4);
  const rules = d.prices.map((p) => ({ id: p.id, kind: p.kind, price: p.price, currency: p.currency, quality: p.quality, state: p.state,
    maxHumidity: p.max_humidity, zoneId: p.zone_id, customerId: p.customer_id, minKg: p.min_kg, validFrom: p.valid_from, validTo: p.valid_to }));
  const today = new Date().toISOString();
  const ref = selectSalePrice(rules, { currency: f.currency, date: today, quality: f.quality || null, state: f.state,
    humidity: f.humidity.trim() || null, zoneId, customerId: f.customer || null, quantityKg: qty ?? '0' });
  const indicative = indicativeSalePrice(rules, { currency: f.currency, date: today });
  let amounts: { gross: string; net: string } | null = null;
  let amountError: string | null = null;
  try {
    if (qty && price) amounts = saleAmounts(qty, price, parseAmount(f.discount || '0', 2) ?? 'x', parseAmount(f.fees || '0', 2) ?? 'x');
  } catch (e) {
    amountError = e instanceof Error ? e.message : String(e);
  }
  const lots = d.lots.filter((l) => l.depot_id === depotId && l.status !== 'cancelled');
  const lot = lots.find((l) => l.id === f.lot);
  const outstanding = d.sales.filter((s) => s.customer_id === f.customer && s.status === 'validated' && s.currency === f.currency)
    .reduce((a, s) => a + Number(s.balance), 0);
  const paidNow = f.pay ? parseAmount(f.payAmount || '0', 2) ?? '0' : '0';
  const credit = amounts && customer?.credit_limit
    ? creditCheck(customer.currency === f.currency ? customer.credit_limit : null, outstanding.toFixed(2), dec(amounts.net).minus(dec(paidNow)).toFixed(2))
    : null;
  const warnings: string[] = [];
  if (qty && dec(qty).gt(available)) warnings.push(`Stock insuffisant : ${formatKg(availableKg)} disponibles. La vente restera en brouillon.`);
  if (price && ref && salePriceNeedsApproval(price, ref.price)) warnings.push(`Prix inférieur au prix de référence (${formatAmount(ref.price, ref.currency)}/kg) : validation par un responsable nécessaire.`);
  if (credit?.exceeded) warnings.push(`Limite de crédit dépassée (encours après vente : ${formatAmount(credit.exposure, f.currency)}).`);
  if (customer && customer.status !== 'active') warnings.push('Client suspendu ou archivé : vente impossible.');
  if (lot && qty && dec(qty).gt(dec(lot.final_kg))) warnings.push(`Le lot ${lot.number ?? ''} ne contient que ${formatKg(lot.final_kg)}.`);
  const accounts = refs.accounts.filter((a) => a.status === 'active' && a.currency === f.currency);

  async function save() {
    if (!deviceId) return;
    setError(null);
    if (!f.customer || !customer) return setError('Choisissez le client.');
    if (!depotId) return setError('Choisissez le dépôt de sortie.');
    if (!qty || !price) return setError('Quantité et prix unitaire obligatoires.');
    if (amountError || !amounts) return setError(amountError ?? 'Montants invalides.');
    if (f.humidity.trim() && !parseAmount(f.humidity, 2)) return setError('Humidité invalide.');
    let payment: Record<string, unknown> | null = null;
    if (f.pay) {
      const amt = parseAmount(f.payAmount, 2);
      if (!amt || Number(amt) <= 0) return setError('Montant payé invalide.');
      if (dec(amt).gt(dec(amounts.net))) return setError('Le paiement dépasse le montant de la vente.');
      payment = { id: newId(), amount: amt, currency: f.currency, method: f.payMethod, account_id: f.payAccount || null, reference: f.payRef.trim() || null,
        paid_at: new Date().toISOString() };
    }
    const id = newId();
    await salesOp(db, { companyId, userId, deviceId }, 'sale.create', {
      id, customer_id: f.customer, depot_id: depotId, order_id: order?.id ?? null, state: f.state, quality: f.quality || null,
      humidity_pct: f.humidity.trim() ? parseAmount(f.humidity, 2) : null, quantity_kg: qty, unit_price: price, currency: f.currency,
      discount: parseAmount(f.discount || '0', 2), extra_fees: parseAmount(f.fees || '0', 2), transport_cost: parseAmount(f.transport || '0', 2),
      notes: f.notes.trim() || null, lots: lot ? [{ lot_id: lot.id, quantity_kg: qty }] : [], payment, validate: f.validate,
      sold_at: new Date().toISOString(),
    });
    notifyChange();
    router.replace({ pathname: '/ventes/[id]', params: { id } });
  }

  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>{order ? `Vente de la commande ${order.number}` : 'Nouvelle vente'}</Title>
        <Muted>Client</Muted>
        <Choice value={f.customer} onChange={(v) => setF({ ...f, customer: v, currency: d.customer(v)?.currency ?? f.currency })}
                options={d.customers.filter((c) => c.status === 'active').map((c) => ({ value: c.id, label: c.name }))} />
        <Button label="➕ Nouveau client" variant="link" onPress={() => router.push('/ventes/clients/nouveau')} />
        <Muted>Dépôt de sortie</Muted>
        <Choice value={depotId} onChange={set('depot')} options={refs.activeDepots.map((x) => ({ value: x.id, label: x.name }))} />
        <Choice value={f.state} onChange={set('state')} options={[{ value: 'dry', label: 'Cacao sec' }, { value: 'wet', label: 'Cacao humide' }]} />
        <StatRow>
          <Stat label="Disponible à la vente" value={formatKg(availableKg)} tone={available.gt(0) ? 'success' : 'warning'} />
        </StatRow>
        <Choice value={f.quality} onChange={set('quality')} options={[{ value: '', label: 'Qualité non précisée' }, ...COCOA_QUALITIES.map((q) => ({ value: q.value, label: q.label }))]} />
        <Field label="Humidité (%) — facultatif" value={f.humidity} onChangeText={set('humidity')} keyboardType="decimal-pad" />
        {lots.length > 0 ? (
          <>
            <Muted>Lot vendu (traçabilité, facultatif)</Muted>
            <Choice value={f.lot} onChange={set('lot')} options={[{ value: '', label: 'Sans lot précis' }, ...lots.map((l) => ({ value: l.id, label: `${l.number ?? 'Lot'} (${formatKg(l.final_kg)})` }))]} />
          </>
        ) : null}
      </Card>

      <Card>
        <Subtitle>Quantité et prix</Subtitle>
        <Field label="Quantité vendue (kg)" value={f.qty} onChangeText={set('qty')} keyboardType="decimal-pad" />
        <Choice value={f.currency} onChange={set('currency')} options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
        {ref ? (
          <Button label={`Prix de référence : ${formatAmount(ref.price, ref.currency)}/kg (${salesLabel.priceKind(ref.kind)}) — appliquer`} variant="link"
                  onPress={() => setF({ ...f, price: ref.price })} />
        ) : <Muted>Aucun prix de référence pour ces critères.</Muted>}
        {indicative ? <Muted>Prix indicatif du marché : {formatAmount(indicative.price, indicative.currency)}/kg</Muted> : null}
        <Field label="Prix unitaire appliqué (par kg)" value={f.price} onChangeText={set('price')} keyboardType="decimal-pad" />
        <Field label="Remise" value={f.discount} onChangeText={set('discount')} keyboardType="decimal-pad" />
        <Field label="Frais supplémentaires facturés" value={f.fees} onChangeText={set('fees')} keyboardType="decimal-pad" />
        <Field label="Transport à la charge de l’entreprise (non facturé)" value={f.transport} onChangeText={set('transport')} keyboardType="decimal-pad" />
        {amounts ? (
          <StatRow>
            <Stat label="Montant brut" value={formatAmount(amounts.gross, f.currency)} />
            <Stat label="Montant net" value={formatAmount(amounts.net, f.currency)} tone="info" />
          </StatRow>
        ) : null}
        {amountError ? <Banner kind="error">{amountError}</Banner> : null}
        <Muted>Le prix appliqué est figé sur la vente : un changement de prix futur ne la modifie pas.</Muted>
      </Card>

      <Card>
        <Subtitle>Paiement à la vente</Subtitle>
        <Toggle label="Le client paie maintenant" value={f.pay} onChange={set('pay')} hint="Sinon, une créance est créée automatiquement." />
        {f.pay ? (
          <>
            <Field label="Montant reçu" value={f.payAmount} onChangeText={set('payAmount')} keyboardType="decimal-pad" />
            {amounts ? <Button label={`Tout le montant (${formatAmount(amounts.net, f.currency)})`} variant="link" onPress={() => setF({ ...f, payAmount: amounts?.net ?? '' })} /> : null}
            <Choice value={f.payMethod} onChange={set('payMethod')} options={PAYMENT_METHODS.map((m) => ({ value: m.value, label: m.label }))} />
            {accounts.length > 0 ? <Choice value={f.payAccount} onChange={set('payAccount')} options={[{ value: '', label: 'Sans compte' }, ...accounts.map((a) => ({ value: a.id, label: a.name }))]} /> : null}
            <Field label="Référence (n° de transaction…)" value={f.payRef} onChangeText={set('payRef')} />
            {!can('sales.payments') && !can('finance.payments') ? <Muted>Vous n’avez pas le droit d’encaisser : le serveur refusera ce paiement.</Muted> : null}
          </>
        ) : null}
      </Card>

      <Card>
        {warnings.map((w) => <Banner key={w} kind="warning">{w}</Banner>)}
        <Field label="Observations" value={f.notes} onChangeText={set('notes')} />
        <Toggle label="Valider la vente (sortie du stock)" value={f.validate} onChange={set('validate')} hint="Décoché : la vente reste en brouillon." />
        <Button label={f.validate ? 'Enregistrer et valider la vente' : 'Enregistrer le brouillon'} onPress={() => void save()} />
        <Muted>{isOnline ? 'Le serveur vérifie le stock, le prix, le client, la devise et vos droits avant de valider.' : 'Hors connexion : la vente sera vérifiée et validée par le serveur au retour d’Internet.'}</Muted>
      </Card>
    </Screen>
  );
}
