import { SUPPLIER_CATEGORIES, type SupplierCategory } from '@cacao/core';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { useRefs } from '../../../purchases/refs';
import { createSupplier } from '../../../purchases/store';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, Screen, Title } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Création d'un fournisseur — fonctionne sans Internet ; le code F-xxxxx est attribué par le serveur. */
export default function NewSupplierScreen() {
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, can } = useActiveCompany();
  const { notifyChange, isOnline } = useSync();
  const { activeZones } = useRefs(companyId);
  const [f, setF] = useState({ name: '', phone: '', address: '', zoneId: '', category: 'producteur' as SupplierCategory, notes: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (f.name.trim().length < 2) return setError('Indiquez le nom du fournisseur.');
    if (f.phone && !/^[0-9+ ().-]{6,25}$/.test(f.phone.trim())) return setError('Numéro de téléphone invalide.');
    if (!deviceId) return setError('Appareil non initialisé : patientez quelques secondes.');
    setBusy(true);
    try {
      const id = await createSupplier(db, { companyId, userId, deviceId }, { ...f, zoneId: f.zoneId || null });
      notifyChange();
      router.replace({ pathname: '/fournisseurs/[id]', params: { id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      {!isOnline ? <Banner kind="info">Hors connexion : le fournisseur sera envoyé au retour d’Internet.</Banner> : null}
      <Card>
        <Title>Nouveau fournisseur</Title>
        <Field label="Nom complet ou raison sociale" value={f.name} onChangeText={(v) => setF({ ...f, name: v })} />
        <Field label="Téléphone" value={f.phone} onChangeText={(v) => setF({ ...f, phone: v })} keyboardType="phone-pad" />
        <Field label="Adresse ou localité" value={f.address} onChangeText={(v) => setF({ ...f, address: v })} />
        <Muted>Catégorie</Muted>
        <Choice value={f.category} onChange={(v) => setF({ ...f, category: v })} options={SUPPLIER_CATEGORIES.map((c) => ({ ...c }))} />
        <Muted>Zone d’approvisionnement</Muted>
        <Choice value={f.zoneId} onChange={(v) => setF({ ...f, zoneId: v })}
                options={[{ value: '', label: 'Aucune' }, ...activeZones.map((z) => ({ value: z.id, label: z.name }))]} />
        {can('zones.manage') ? <Button label="➕ Nouvelle zone" variant="link" onPress={() => router.push('/organisation')} /> : null}
        <Field label="Observations" value={f.notes} onChangeText={(v) => setF({ ...f, notes: v })} multiline />
        <Button label="Enregistrer" onPress={save} loading={busy} />
      </Card>
    </Screen>
  );
}
