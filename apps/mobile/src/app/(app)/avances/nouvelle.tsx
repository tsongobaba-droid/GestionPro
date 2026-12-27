import { PAYMENT_METHODS, type CurrencyCode, type PaymentMethod } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { today, useLocal } from '../../../purchases/refs';
import { createAdvance, listSuppliers } from '../../../purchases/store';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, Screen, Title } from '../../../ui/components';
import { parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Enregistrement d'une avance (hors connexion possible). */
export default function NewAdvanceScreen() {
  const params = useLocalSearchParams<{ supplier?: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, active } = useActiveCompany();
  const { notifyChange } = useSync();
  const suppliers = useLocal((d) => listSuppliers(d, companyId), [], [companyId]).filter((s) => s.status === 'active');
  const [f, setF] = useState({ supplierId: params.supplier ?? '', amount: '', currency: active.default_currency as CurrencyCode,
    method: 'especes' as PaymentMethod, methodLabel: '', date: today(), reason: '', receiptRef: '', notes: '' });
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = suppliers.filter((s) => !search || `${s.name} ${s.code ?? ''} ${s.phone ?? ''}`.toLowerCase().includes(search.toLowerCase())).slice(0, 30);

  async function save() {
    const amount = parseAmount(f.amount);
    if (!f.supplierId) return setError('Choisissez le fournisseur.');
    if (!amount || amount === '0' || /^0(\.0+)?$/.test(amount)) return setError('Montant positif requis (2 décimales max.).');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) return setError('Date au format AAAA-MM-JJ.');
    if (f.reason.trim().length < 3) return setError('Indiquez le motif.');
    if (!deviceId) return setError('Appareil non initialisé.');
    setBusy(true);
    try {
      const id = await createAdvance(db, { companyId, userId, deviceId }, { ...f, amount });
      notifyChange();
      router.replace({ pathname: '/avances/[id]', params: { id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>Nouvelle avance</Title>
        <Muted>L’argent remis avant la livraison est une créance sur le fournisseur : il sera déduit de ses prochaines livraisons.</Muted>
        <Field label="Rechercher le fournisseur" value={search} onChangeText={setSearch} placeholder="Nom, code ou téléphone" />
        <Choice value={f.supplierId} onChange={(v) => setF({ ...f, supplierId: v })}
                options={shown.map((s) => ({ value: s.id, label: `${s.name}${s.code ? ` (${s.code})` : ''}` }))} />
        <Field label="Montant" value={f.amount} onChangeText={(v) => setF({ ...f, amount: v })} keyboardType="decimal-pad" />
        <Choice value={f.currency} onChange={(v) => setF({ ...f, currency: v })} options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
        <Muted>Mode de remise</Muted>
        <Choice value={f.method} onChange={(v) => setF({ ...f, method: v })} options={PAYMENT_METHODS.map((m) => ({ ...m }))} />
        {f.method === 'autre' ? <Field label="Préciser le mode" value={f.methodLabel} onChangeText={(v) => setF({ ...f, methodLabel: v })} /> : null}
        <Field label="Date (AAAA-MM-JJ)" value={f.date} onChangeText={(v) => setF({ ...f, date: v })} />
        <Field label="Motif" value={f.reason} onChangeText={(v) => setF({ ...f, reason: v })} placeholder="Ex. Préfinancement de la récolte" />
        <Field label="Référence du reçu (facultatif)" value={f.receiptRef} onChangeText={(v) => setF({ ...f, receiptRef: v })} />
        <Field label="Observations" value={f.notes} onChangeText={(v) => setF({ ...f, notes: v })} multiline />
        <Button label="Enregistrer l’avance" onPress={save} loading={busy} />
      </Card>
    </Screen>
  );
}
