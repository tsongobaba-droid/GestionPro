import {
  checkAllocation, COCOA_QUALITIES, DEFAULT_TARGET_MOISTURE, dec, DRYING_METHODS, lotQuantity, type DryingMethod,
} from '@cacao/core';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { cacheKey } from '../../../db/cache';
import { useCached } from '../../../db/use-cached';
import { createLot, type AllocatablePurchase } from '../../../drying/store';
import { useRefs } from '../../../purchases/refs';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Stat, StatRow, Subtitle, Title } from '../../../ui/components';
import { formatDate, formatKg, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Création d'un lot et regroupement d'achats (Prompt 5 §3-4) — hors connexion possible. */
export default function NewLotScreen() {
  const db = useSQLiteContext();
  const { companyId, userId, deviceId } = useActiveCompany();
  const { notifyChange, isOnline } = useSync();
  const { activeDepots, activeZones } = useRefs(companyId);
  const purchases = useCached<AllocatablePurchase[]>(cacheKey(companyId, 'allocatable'))?.value ?? [];
  const [f, setF] = useState({ depotId: '', zoneId: '', method: 'soleil' as DryingMethod, quality: '', target: DEFAULT_TARGET_MOISTURE, notes: '' });
  const [qty, setQty] = useState<Record<string, string>>({});
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const s = q.trim().toLowerCase();
  const shown = purchases.filter((p) => (!f.zoneId || p.zone_id === f.zoneId)
    && (!s || [p.number, p.supplier_name, p.supplier_code].some((v) => v?.toLowerCase().includes(s))));
  const chosen = purchases.filter((p) => qty[p.id] !== undefined);
  const parsed = chosen.map((p) => ({ p, q: parseAmount(qty[p.id] ?? '', 3) }));
  const total = lotQuantity(parsed.filter((x) => x.q).map((x) => ({ quantityKg: x.q ?? '0' })));

  async function save() {
    setError(null);
    const target = parseAmount(f.target);
    if (!target || dec(target).gte(100)) return setError('Humidité cible invalide (moins de 100 %).');
    for (const x of parsed) {
      if (!x.q) return setError(`Quantité invalide pour l’achat ${x.p.number ?? ''}.`);
      try {
        checkAllocation(x.p.available_kg, [], x.q);
      } catch (e) {
        return setError(`${x.p.number ?? 'Achat'} : ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (!deviceId) return setError('Appareil non initialisé.');
    setBusy(true);
    try {
      const id = await createLot(db, { companyId, userId, deviceId }, {
        depotId: f.depotId || null, zoneId: f.zoneId || null, method: f.method, quality: f.quality || null, targetMoisture: target,
        notes: f.notes, allocations: parsed.map((x) => ({ purchase: x.p, quantityKg: x.q ?? '0' })),
      });
      notifyChange();
      router.replace({ pathname: '/sechage/[id]', params: { id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      {!isOnline ? <Banner kind="info">Hors connexion : le lot sera envoyé au retour d’Internet. Le numéro LOT-… sera attribué à ce moment.</Banner> : null}
      <Card>
        <Title>Nouveau lot de séchage</Title>
        {activeDepots.length > 0 ? (
          <>
            <Muted>Dépôt de localisation</Muted>
            <Choice value={f.depotId} onChange={(v) => setF({ ...f, depotId: v })}
                    options={[{ value: '', label: 'Aucun' }, ...activeDepots.map((d) => ({ value: d.id, label: d.name }))]} />
          </>
        ) : null}
        {activeZones.length > 0 ? (
          <>
            <Muted>Zone d’origine</Muted>
            <Choice value={f.zoneId} onChange={(v) => setF({ ...f, zoneId: v })}
                    options={[{ value: '', label: 'Plusieurs / aucune' }, ...activeZones.map((z) => ({ value: z.id, label: z.name }))]} />
          </>
        ) : null}
        <Muted>Méthode de séchage</Muted>
        <Choice value={f.method} onChange={(v) => setF({ ...f, method: v })} options={DRYING_METHODS.map((m) => ({ ...m }))} />
        <Muted>Qualité du cacao</Muted>
        <Choice value={f.quality} onChange={(v) => setF({ ...f, quality: v })} options={[{ value: '', label: 'Non précisée' }, ...COCOA_QUALITIES.map((m) => ({ ...m }))]} />
        <Field label="Humidité cible (%)" value={f.target} onChangeText={(v) => setF({ ...f, target: v })} keyboardType="decimal-pad" />
        <Field label="Observations" value={f.notes} onChangeText={(v) => setF({ ...f, notes: v })} multiline />
      </Card>

      <Card>
        <Title>Achats du lot</Title>
        <StatRow>
          <Stat label="Achats choisis" value={String(chosen.length)} />
          <Stat label="Quantité totale du lot" value={formatKg(total)} tone="info" />
        </StatRow>
        <Field label="Rechercher un achat" value={q} onChangeText={setQ} placeholder="Numéro ou fournisseur" />
        {shown.map((p) => (
          <ListItem key={p.id} title={`${p.number ?? 'Achat'} · ${p.supplier_name}`}
                    subtitle={`${formatDate(p.purchased_at)} · disponible ${formatKg(p.available_kg)} sur ${formatKg(p.net_kg)}${p.humidity_pct ? ` · ${p.humidity_pct.replace('.', ',')} %` : ''}`}
                    right={qty[p.id] === undefined
                      ? <Button label="Ajouter" variant="link" onPress={() => setQty({ ...qty, [p.id]: p.available_kg.replace(/\.?0+$/, '').replace('.', ',') })} />
                      : <Button label="Retirer" variant="link" onPress={() => { const n = { ...qty }; delete n[p.id]; setQty(n); }} />} />
        ))}
        {chosen.map((p) => (
          <Field key={p.id} label={`Quantité prise sur ${p.number ?? 'l’achat'} (${p.supplier_name}) — kg`} value={qty[p.id] ?? ''}
                 onChangeText={(v) => setQty({ ...qty, [p.id]: v })} keyboardType="decimal-pad" />
        ))}
        {purchases.length === 0 ? <Muted>Aucun achat validé disponible. Synchronisez pour charger les achats (connexion nécessaire la première fois).</Muted> : null}
        <Muted>Vous pouvez ne prendre qu’une partie d’un achat : le reste pourra aller dans un autre lot.</Muted>
        <Subtitle>Total : {formatKg(total)}</Subtitle>
        <Button label="Créer le lot" onPress={save} loading={busy} />
      </Card>
    </Screen>
  );
}
