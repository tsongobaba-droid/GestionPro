import { checkAllocation, lotAcceptsPurchases } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { cacheKey } from '../../../db/cache';
import { useCached } from '../../../db/use-cached';
import { allocatePurchase, availableForPurchase, listLots, purchaseAllocations, type AllocatablePurchase } from '../../../drying/store';
import { useLocal } from '../../../purchases/refs';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Subtitle, Title } from '../../../ui/components';
import { formatDate, formatKg, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/**
 * Ajout d'un achat à un lot et répartition d'un achat entre plusieurs lots (Prompt 5 §4).
 * Paramètres : lot (ajouter à ce lot) et/ou purchase (répartir cet achat).
 */
export default function AllocateScreen() {
  const params = useLocalSearchParams<{ lot?: string; purchase?: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId } = useActiveCompany();
  const { notifyChange } = useSync();
  const purchases = useCached<AllocatablePurchase[]>(cacheKey(companyId, 'allocatable'))?.value ?? [];
  const lots = useLocal((d) => listLots(d, companyId), [], [companyId]).filter((l) => lotAcceptsPurchases(l.status));
  const [lotId, setLotId] = useState(params.lot ?? '');
  const [purchaseId, setPurchaseId] = useState(params.purchase ?? '');
  const [qty, setQty] = useState('');
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const purchase = purchases.find((p) => p.id === purchaseId);
  const lot = lots.find((l) => l.id === lotId);
  const available = useLocal((d) => (purchase ? availableForPurchase(d, purchase) : Promise.resolve(null)), null, [purchase?.id, purchase?.available_kg]);
  const distribution = useLocal((d) => (purchaseId ? purchaseAllocations(d, purchaseId) : Promise.resolve([])), [], [purchaseId]);
  const s = q.trim().toLowerCase();
  const shown = purchases.filter((p) => !s || [p.number, p.supplier_name, p.supplier_code].some((v) => v?.toLowerCase().includes(s))).slice(0, 30);

  async function save() {
    setError(null);
    setDone(null);
    if (!lot) return setError('Choisissez un lot en préparation ou en attente.');
    if (!purchase || available === null) return setError('Choisissez un achat disponible.');
    const quantity = parseAmount(qty, 3);
    if (!quantity) return setError('Quantité invalide (kg, 3 décimales au plus).');
    try {
      const c = checkAllocation(available, [], quantity);
      if (!deviceId) return setError('Appareil non initialisé.');
      setBusy(true);
      await allocatePurchase(db, { companyId, userId, deviceId }, lot, purchase, quantity);
      notifyChange();
      setQty('');
      setDone(`${formatKg(quantity)} ajoutés au lot ${lot.number ?? 'provisoire'}. Reste sur l’achat : ${formatKg(c.remainingKg)}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      {done ? <Banner kind="success">{done}</Banner> : null}
      <Card>
        <Title>Lot</Title>
        <Choice value={lotId} onChange={setLotId} options={lots.map((l) => ({ value: l.id, label: `${l.number ?? 'Provisoire'} (${formatKg(l.initial_kg)})` }))} />
        {lots.length === 0 ? <Muted>Aucun lot en préparation ou en attente. Créez d’abord un lot.</Muted> : null}
        <Button label="Nouveau lot" variant="link" onPress={() => router.push('/sechage/nouveau')} />
      </Card>
      <Card>
        <Title>Achat</Title>
        {purchase ? (
          <>
            <Subtitle>{purchase.number ?? 'Achat'} · {purchase.supplier_name}</Subtitle>
            <Muted>Acheté le {formatDate(purchase.purchased_at)} · poids net {formatKg(purchase.net_kg)} · disponible {available ? formatKg(available) : '…'}</Muted>
            {!params.purchase ? <Button label="Changer d’achat" variant="link" onPress={() => setPurchaseId('')} /> : null}
          </>
        ) : (
          <>
            <Field label="Rechercher" value={q} onChangeText={setQ} placeholder="Numéro ou fournisseur" />
            {shown.map((p) => (
              <ListItem key={p.id} title={`${p.number ?? 'Achat'} · ${p.supplier_name}`}
                        subtitle={`${formatDate(p.purchased_at)} · disponible ${formatKg(p.available_kg)} sur ${formatKg(p.net_kg)}`}
                        onPress={() => setPurchaseId(p.id)} />
            ))}
            {purchases.length === 0 ? <Muted>Aucun achat disponible (déjà entièrement mis en lot, ou à synchroniser).</Muted> : null}
          </>
        )}
        {distribution.length > 0 ? (
          <>
            <Subtitle>Répartition actuelle de cet achat</Subtitle>
            {distribution.map((a) => (
              <Muted key={a.id}>{a.lot_number ?? 'Lot provisoire'} : {formatKg(a.quantity_kg)}{a.status === 'cancelled' ? ' (retiré)' : ''}{a.sync_state === 'local' ? ' · non synchronisé' : ''}</Muted>
            ))}
          </>
        ) : null}
        <Field label="Quantité à mettre dans ce lot (kg)" value={qty} onChangeText={setQty} keyboardType="decimal-pad" />
        {available ? <Button label={`Tout le disponible (${formatKg(available)})`} variant="link" onPress={() => setQty(available.replace('.', ','))} /> : null}
        <Button label="Ajouter au lot" onPress={save} loading={busy} />
        <Muted>La quantité répartie ne peut jamais dépasser la quantité disponible de l’achat. Le serveur le revérifie.</Muted>
        {params.lot ? <Button label="Retour au lot" variant="link" onPress={() => router.back()} /> : null}
      </Card>
    </Screen>
  );
}
