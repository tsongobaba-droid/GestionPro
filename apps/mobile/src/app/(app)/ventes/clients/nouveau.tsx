import { CUSTOMER_KINDS, newId, type CustomerKind, type CurrencyCode } from '@cacao/core';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../../auth/session-context';
import { salesOp } from '../../../../sales/store';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, Screen, Title } from '../../../../ui/components';
import { parseAmount } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

/** Création d'un client, même hors connexion (Prompt 7 §1). Le code CLI-… est attribué par le serveur. */
export default function NewCustomerScreen() {
  const db = useSQLiteContext();
  const { companyId, userId, deviceId } = useActiveCompany();
  const { notifyChange, isOnline } = useSync();
  const [f, setF] = useState({ name: '', kind: 'exportateur' as CustomerKind, phone: '', email: '', address: '', city: '', country: 'RDC',
    contact: '', currency: 'USD' as CurrencyCode, terms: '', days: '0', limit: '', notes: '' });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  async function save() {
    if (!deviceId) return;
    setError(null);
    if (f.name.trim().length < 2) return setError('Nom du client obligatoire.');
    const days = Number(f.days || '0');
    if (!Number.isInteger(days) || days < 0 || days > 365) return setError('Délai de paiement : nombre de jours entre 0 et 365.');
    const limit = f.limit.trim() ? parseAmount(f.limit, 2) : null;
    if (f.limit.trim() && !limit) return setError('Limite de crédit invalide.');
    const id = newId();
    await salesOp(db, { companyId, userId, deviceId }, 'customer.create', {
      id, name: f.name.trim(), kind: f.kind, phone: f.phone.trim() || null, email: f.email.trim() || null, address: f.address.trim() || null,
      city: f.city.trim() || null, country: f.country.trim() || null, contact_person: f.contact.trim() || null, currency: f.currency,
      payment_terms: f.terms.trim() || null, payment_days: String(days), credit_limit: limit, notes: f.notes.trim() || null,
    });
    notifyChange();
    router.replace({ pathname: '/ventes/clients/[id]', params: { id } });
  }

  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>Nouveau client</Title>
        <Field label="Nom ou raison sociale" value={f.name} onChangeText={set('name')} />
        <Muted>Type de client</Muted>
        <Choice value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={CUSTOMER_KINDS.map((k) => ({ value: k.value, label: k.label }))} />
        <Field label="Téléphone" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" />
        <Field label="E-mail" value={f.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" />
        <Field label="Adresse" value={f.address} onChangeText={set('address')} />
        <Field label="Ville" value={f.city} onChangeText={set('city')} />
        <Field label="Pays" value={f.country} onChangeText={set('country')} />
        <Field label="Personne de contact" value={f.contact} onChangeText={set('contact')} />
        <Muted>Devise habituelle</Muted>
        <Choice value={f.currency} onChange={(v) => setF({ ...f, currency: v })} options={[{ value: 'USD', label: 'Dollar (USD)' }, { value: 'CDF', label: 'Franc congolais (FC)' }]} />
        <Field label="Conditions de paiement (texte)" value={f.terms} onChangeText={set('terms')} />
        <Field label="Délai de paiement (jours, 0 = comptant)" value={f.days} onChangeText={set('days')} keyboardType="number-pad" />
        <Field label="Limite de crédit (vide = pas de limite)" value={f.limit} onChangeText={set('limit')} keyboardType="decimal-pad" />
        <Field label="Notes" value={f.notes} onChangeText={set('notes')} />
        <Button label="Enregistrer le client" onPress={() => void save()} />
        {!isOnline ? <Muted>Hors connexion : le client est utilisable tout de suite et sera envoyé au retour d’Internet.</Muted> : null}
      </Card>
    </Screen>
  );
}
