import { COCOA_QUALITIES, SALE_PRICE_KINDS, type CocoaQuality, type CurrencyCode, type SalePriceKind } from '@cacao/core';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { useRefs } from '../../../purchases/refs';
import { salesLabel, useSalesData } from '../../../sales/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, OnlineOnly, Screen, Subtitle } from '../../../ui/components';
import { formatAmount, formatDate, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Prix de vente de référence (Prompt 7 §2) : indicatif, habituel, exceptionnel, négocié. */
export default function SalePricesScreen() {
  const { companyId, can } = useActiveCompany();
  const { isOnline, sync } = useSync();
  const d = useSalesData(companyId);
  const refs = useRefs(companyId);
  const [f, setF] = useState({ kind: 'usual' as SalePriceKind, price: '', currency: 'USD' as CurrencyCode, quality: '' as CocoaQuality | '', state: 'dry' as '' | 'wet' | 'dry',
    humidity: '', zone: '', customer: '', minKg: '', from: new Date().toISOString().slice(0, 10), to: '', notes: '' });
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const today = new Date().toISOString().slice(0, 10);
  const list = [...d.prices].sort((a, b) => a.kind.localeCompare(b.kind) || b.valid_from.localeCompare(a.valid_from));

  async function save() {
    setMessage(null);
    const price = parseAmount(f.price, 4);
    if (!price) return setMessage({ kind: 'error', text: 'Prix invalide.' });
    if (f.kind === 'negotiated' && !f.customer) return setMessage({ kind: 'error', text: 'Un prix négocié concerne un client.' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.from) || (f.to && !/^\d{4}-\d{2}-\d{2}$/.test(f.to))) return setMessage({ kind: 'error', text: 'Dates au format AAAA-MM-JJ.' });
    try {
      await rpc('save_sale_price', { p_company: companyId, p_data: { kind: f.kind, price, currency: f.currency, quality: f.quality || null, state: f.state || null,
        max_humidity: f.humidity.trim() ? parseAmount(f.humidity, 2) : null, zone_id: f.zone || null, customer_id: f.customer || null,
        min_kg: f.minKg.trim() ? parseAmount(f.minKg, 3) : null, valid_from: f.from, valid_to: f.to || null, notes: f.notes.trim() || null } });
      setMessage({ kind: 'success', text: 'Prix enregistré. Les ventes déjà faites gardent leur prix.' });
      setF({ ...f, price: '', notes: '' });
      void sync('manual');
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    }
  }
  async function cancel(id: string) {
    try {
      await rpc('cancel_sale_price', { p_price: id, p_reason: 'Retiré depuis le téléphone' });
      void sync('manual');
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    }
  }

  return (
    <Screen>
      <OnlineOnly />
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Subtitle>Prix en vigueur</Subtitle>
        {list.map((p) => (
          <ListItem key={p.id} title={`${salesLabel.priceKind(p.kind)} : ${formatAmount(p.price, p.currency)}/kg`}
                    subtitle={[p.state ? salesLabel.state(p.state) : null, p.quality ? salesLabel.quality(p.quality) : null, p.zone_id ? refs.zoneName(p.zone_id) : null,
                      p.customer_id ? d.customerName(p.customer_id) : null, p.min_kg ? `≥ ${p.min_kg} kg` : null, p.max_humidity ? `≤ ${p.max_humidity} %` : null,
                      `du ${formatDate(p.valid_from)}${p.valid_to ? ` au ${formatDate(p.valid_to)}` : ''}`, p.valid_to && p.valid_to < today ? 'expiré' : null].filter(Boolean).join(' · ')}
                    right={can('sales.prices') && isOnline ? <Button label="Retirer" variant="link" onPress={() => void cancel(p.id)} /> : null} />
        ))}
        {list.length === 0 ? <Muted>Aucun prix de vente défini.</Muted> : null}
        <Muted>Le prix le plus précis s’applique : client, puis période exceptionnelle, puis zone, qualité et quantité, puis prix habituel.</Muted>
      </Card>
      {can('sales.prices') ? (
        <Card>
          <Subtitle>Nouveau prix</Subtitle>
          <Choice value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={SALE_PRICE_KINDS.map((k) => ({ value: k.value, label: k.label }))} />
          <Field label="Prix par kg" value={f.price} onChangeText={(v) => setF({ ...f, price: v })} keyboardType="decimal-pad" />
          <Choice value={f.currency} onChange={(v) => setF({ ...f, currency: v })} options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
          <Choice value={f.state} onChange={(v) => setF({ ...f, state: v })} options={[{ value: 'dry', label: 'Sec' }, { value: 'wet', label: 'Humide' }, { value: '', label: 'Tous' }]} />
          <Choice value={f.quality} onChange={(v) => setF({ ...f, quality: v })} options={[{ value: '', label: 'Toute qualité' }, ...COCOA_QUALITIES.map((q) => ({ value: q.value, label: q.label }))]} />
          <Choice value={f.zone} onChange={(v) => setF({ ...f, zone: v })} options={[{ value: '', label: 'Toutes zones' }, ...refs.activeZones.map((z) => ({ value: z.id, label: z.name }))]} />
          <Choice value={f.customer} onChange={(v) => setF({ ...f, customer: v })} options={[{ value: '', label: 'Tous clients' }, ...d.customers.filter((c) => c.code !== 'à envoyer').map((c) => ({ value: c.id, label: c.name }))]} />
          <Field label="Humidité maximale (%)" value={f.humidity} onChangeText={(v) => setF({ ...f, humidity: v })} keyboardType="decimal-pad" />
          <Field label="Quantité minimale (kg)" value={f.minKg} onChangeText={(v) => setF({ ...f, minKg: v })} keyboardType="decimal-pad" />
          <Field label="Valable du (AAAA-MM-JJ)" value={f.from} onChangeText={(v) => setF({ ...f, from: v })} />
          <Field label="Jusqu’au (vide = sans fin)" value={f.to} onChangeText={(v) => setF({ ...f, to: v })} />
          <Field label="Notes" value={f.notes} onChangeText={(v) => setF({ ...f, notes: v })} />
          <Button label="Enregistrer le prix" disabled={!isOnline} onPress={() => void save()} />
        </Card>
      ) : null}
    </Screen>
  );
}
