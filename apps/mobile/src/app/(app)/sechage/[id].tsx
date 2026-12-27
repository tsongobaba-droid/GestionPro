import { canTransition, dec, lotAcceptsPurchases, lotIsOpen, type LotStatus } from '@cacao/core';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { View } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import { lotLabel, lotSyncTag, pct, STATUS_TONE, YieldTable } from '../../../drying/components';
import { getLot, listAllocations, listEntries, setLotStatus } from '../../../drying/store';
import { errorText, rpc } from '../../../lib/api';
import { label, useLocal, useRefs } from '../../../purchases/refs';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Field, ListItem, Loading, Muted, Screen, Stat, StatRow, Subtitle, Tag, Title } from '../../../ui/components';
import { formatDate, formatDateTime, formatKg } from '../../../ui/format';
import { CommentsCard } from '../../../notifications/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const NEXT: { to: LotStatus; label: string; perm: string }[] = [
  { to: 'waiting', label: 'Mettre en attente de séchage', perm: 'drying.manage' },
  { to: 'preparation', label: 'Revenir en préparation', perm: 'drying.manage' },
  { to: 'drying', label: 'Mettre au séchage', perm: 'drying.manage' },
  { to: 'control', label: 'Passer en contrôle', perm: 'drying.manage' },
  { to: 'available', label: 'Déclarer disponible à la vente', perm: 'drying.close' },
  { to: 'closed', label: 'Clôturer le lot', perm: 'drying.close' },
];

/** Fiche détaillée d'un lot (Prompt 5 §15) : achats d'origine, humidité, rendement, journal, pertes, coûts. */
export default function LotScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, can } = useActiveCompany();
  const { isOnline, notifyChange, sync } = useSync();
  const { depotName, zoneName } = useRefs(companyId);
  const lot = useLocal((d) => getLot(d, id), null, [id]);
  const allocations = useLocal((d) => listAllocations(d, id), [], [id]);
  const entries = useLocal((d) => listEntries(d, id), [], [id]);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [removing, setRemoving] = useState<{ id: string; reason: string } | null>(null);

  if (!lot) return <Loading />;
  const st = lotSyncTag(lot);
  const active = allocations.filter((a) => a.status === 'active');
  const open = lotIsOpen(lot.status);
  const go = (path: string) => () => router.push({ pathname: path, params: { lot: lot.id } } as unknown as Href);
  const actor = deviceId ? { companyId, userId, deviceId } : null;
  const lossesKg = entries.filter((e) => e.entry === 'loss' && e.kind === 'actual' && e.status === 'active')
    .reduce((s, e) => s.plus(dec(e.quantity_kg ?? '0')), dec(0)).toFixed();
  const journal = entries.filter((e) => e.entry === 'operation').slice(-5).reverse();

  async function changeStatus(to: LotStatus, reason?: string) {
    if (!actor || !lot) return;
    setMessage(null);
    try {
      await setLotStatus(db, actor, lot, to, reason);
      notifyChange();
      setMessage({ kind: 'success', text: `Statut : ${lotLabel.status(to)}${isOnline ? '' : ' (sera envoyé au retour d’Internet)'}.` });
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    }
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>Lot {lot.number ?? 'provisoire'}</Title>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Tag label={lotLabel.status(lot.status)} tone={STATUS_TONE[lot.status]} />
          {st ? <Tag label={st.label} tone={st.tone} /> : null}
        </View>
        <ListItem title="Créé le" subtitle={formatDateTime(lot.created_at)} />
        <ListItem title="Dépôt · zone d’origine" subtitle={`${depotName(lot.depot_id)} · ${zoneName(lot.zone_id)}`} />
        <ListItem title="Méthode · qualité" subtitle={`${lotLabel.method(lot.method)} · ${label.quality(lot.quality)}`} />
        {lot.notes ? <ListItem title="Observations" subtitle={lot.notes} /> : null}
        {lot.status_reason ? <Muted>Motif : {lot.status_reason}</Muted> : null}
        <StatRow>
          <Stat label="Quantité initiale" value={formatKg(lot.initial_kg)} tone="info" />
          <Stat label="Poids final réel" value={lot.final_kg ? formatKg(lot.final_kg) : 'À mesurer'} tone={lot.final_kg ? 'success' : 'neutral'} />
          <Stat label="Humidité finale" value={pct(lot.final_moisture)} />
        </StatRow>
        {lot.finished_at ? <Muted>Séchage terminé le {formatDateTime(lot.finished_at)} · destination {depotName(lot.destination_depot_id)}{lot.final_notes ? ` · ${lot.final_notes}` : ''}</Muted> : null}
      </Card>

      <Card>
        <YieldTable lot={lot} allocations={allocations} entries={entries} />
        {!dec(lossesKg).isZero() ? <Muted>Pertes réelles enregistrées : {formatKg(lossesKg)}</Muted> : null}
      </Card>

      <Card>
        <Subtitle>Suivi du lot</Subtitle>
        <ListItem title="Mesures d’humidité" subtitle={`${entries.filter((e) => e.entry === 'measure' && e.status === 'active').length} mesure(s) · moyenne pondérée et rendement théorique`} onPress={go('/sechage/humidite')} />
        <ListItem title="Journal du séchage" subtitle={`${entries.filter((e) => e.entry === 'operation' && e.status === 'active').length} opération(s)`} onPress={go('/sechage/journal')} />
        {(lot.status === 'drying' || lot.status === 'control') && can('drying.close') ? (
          <ListItem title="Enregistrer le poids final" subtitle="Fin de séchage : poids et humidité réels" onPress={go('/sechage/final')} />
        ) : null}
        <ListItem title="Pertes" subtitle={`${entries.filter((e) => e.entry === 'loss' && e.status === 'active').length} perte(s) enregistrée(s)`} onPress={go('/sechage/pertes')} />
        {can('drying.costs') ? (
          <ListItem title="Coûts et coût du kg sec" subtitle={`${entries.filter((e) => e.entry === 'cost' && e.status === 'active').length} coût(s) affecté(s)`} onPress={go('/sechage/couts')} />
        ) : null}
        {journal.map((e) => (
          <Muted key={e.id}>{formatDateTime(e.at)} · {lotLabel.operation(e.kind)}{e.weight_kg ? ` · ${formatKg(e.weight_kg)}` : ''}{e.moisture_pct ? ` · ${pct(e.moisture_pct)}` : ''}{e.status === 'cancelled' ? ' · ANNULÉE' : ''}</Muted>
        ))}
      </Card>

      <Card>
        <Subtitle>Achats d’origine ({active.length}) — traçabilité</Subtitle>
        {allocations.map((a) => (
          <View key={a.id}>
            <ListItem title={`${a.purchase_number ?? 'Achat'} · ${a.supplier_name ?? '—'}${a.supplier_code ? ` (${a.supplier_code})` : ''}`}
                      subtitle={`${formatKg(a.quantity_kg)} apportés${a.purchase_net_kg ? ` sur ${formatKg(a.purchase_net_kg)}` : ''} · acheté le ${formatDate(a.purchased_at)}${a.humidity_pct ? ` · ${pct(a.humidity_pct)} à l’achat` : ''}${a.status === 'cancelled' ? ' · RETIRÉ' : ''}`}
                      right={a.sync_state === 'local' ? <Tag label="Pas encore envoyé" tone="warning" />
                        : a.status === 'active' && lotAcceptsPurchases(lot.status) && can('drying.manage') && isOnline
                          ? <Button label="Retirer" variant="link" onPress={() => setRemoving({ id: a.id, reason: '' })} /> : undefined}
                      onPress={() => router.push({ pathname: '/achats/[id]', params: { id: a.purchase_id } })} />
            {removing?.id === a.id ? (
              <>
                <Field label="Motif du retrait" value={removing.reason} onChangeText={(v) => setRemoving({ id: a.id, reason: v })} />
                <Button label="Confirmer le retrait" variant="secondary" disabled={removing.reason.trim().length < 3}
                        onPress={() => rpc('cancel_lot_allocation', { p_allocation: a.id, p_reason: removing.reason }).then(
                          () => { setRemoving(null); setMessage({ kind: 'success', text: 'Achat retiré du lot.' }); void sync('manual'); },
                          (e: unknown) => setMessage({ kind: 'error', text: errorText(e) }))} />
              </>
            ) : null}
          </View>
        ))}
        {allocations.length === 0 ? <Muted>Aucun achat dans ce lot.</Muted> : null}
        {lotAcceptsPurchases(lot.status) && can('drying.manage') ? (
          <Button label="Ajouter un achat au lot" variant="secondary" onPress={go('/sechage/ajouter')} />
        ) : !lotAcceptsPurchases(lot.status) ? <Muted>Le cacao est mélangé depuis la mise au séchage : la perte réelle est connue pour le lot entier, pas par fournisseur.</Muted> : null}
      </Card>

      {open && actor ? (
        <Card>
          <Subtitle>Statut du lot</Subtitle>
          {NEXT.filter((n) => canTransition(lot.status, n.to) && can(n.perm)).map((n) => (
            <Button key={n.to} label={n.label} variant="secondary" disabled={n.to === 'drying' && active.length === 0}
                    onPress={() => void changeStatus(n.to)} />
          ))}
          {lot.status === 'dried' && can('drying.close') ? (
            <>
              <Field label="Motif pour rouvrir le contrôle (efface le poids final)" value={reopenReason} onChangeText={setReopenReason} />
              <Button label="Rouvrir le contrôle" variant="link" disabled={reopenReason.trim().length < 3}
                      onPress={() => void changeStatus('control', reopenReason)} />
            </>
          ) : null}
          {canTransition(lot.status, 'cancelled') && can('drying.manage') ? (
            <>
              <Field label="Motif d’annulation du lot" value={cancelReason} onChangeText={setCancelReason} />
              <Button label="Annuler le lot (les achats redeviennent disponibles)" confirm="Annuler ce lot ? Le cacao redevient disponible dans le stock." variant="link" disabled={cancelReason.trim().length < 3}
                      onPress={() => void changeStatus('cancelled', cancelReason)} />
            </>
          ) : null}
        </Card>
      ) : null}
      <Card><CommentsCard refType="lot" refId={id} /></Card>
    </Screen>
  );
}
