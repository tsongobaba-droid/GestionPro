import { DEPOT_TYPES, type DepotType } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../../auth/session-context';
import { errorText, rpc } from '../../../../lib/api';
import { useRemote } from '../../../../lib/use-remote';
import { CacheAge, Levels, stockLabel, useStockData } from '../../../../stock/components';
import { useSync } from '../../../../sync/sync-context';
import { memberName, useMembers } from '../../../../team/types';
import { Banner, Button, Card, Choice, Field, ListItem, Loading, Muted, Screen, Subtitle, Title } from '../../../../ui/components';
import { formatDate, formatDateTime, formatKg } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

interface Origin {
  purchase_id: string; number: string; purchased_at: string; supplier_name: string; supplier_code: string | null; zone_name: string | null;
  buyer_name: string | null; entered_kg: string; in_lots_kg: string; lots: string | null; quality: string | null;
}

/** Fiche détaillée d'un dépôt (Prompt 6 §1, §4) : niveaux, responsable, achats d'origine, mouvements. */
export default function DepotScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { companyId, can } = useActiveCompany();
  const { isOnline, sync } = useSync();
  const s = useStockData(companyId);
  const d = s.level(id);
  const members = useMembers(companyId);
  const loadOrigin = useCallback(() => (isOnline ? rpc<Origin[]>('depot_stock_origin', { p_depot: id }) : Promise.resolve(null)), [id, isOnline]);
  const origin = useRemote(loadOrigin, null);
  const [edit, setEdit] = useState<{ code: string; type: DepotType; manager: string; phone: string; location: string } | null>(null);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  if (!d) return s.at ? <Screen><Muted>Dépôt introuvable ou non autorisé.</Muted></Screen> : <Loading />;
  const moves = s.movements.filter((m) => m.depot_id === id).slice(0, 30);
  const manager = (members.data ?? []).find((m) => m.user_id === d.manager_id);

  async function save() {
    if (!edit) return;
    setMessage(null);
    try {
      await rpc('update_depot_details', { p_depot: id, p_code: edit.code, p_type: edit.type, p_manager: edit.manager || null,
        p_manager_phone: edit.phone, p_location: edit.location });
      setEdit(null);
      setMessage({ kind: 'success', text: 'Fiche du dépôt mise à jour.' });
      void sync('manual');
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    }
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>{d.name}{d.code ? ` (${d.code})` : ''}</Title>
        <Muted>{stockLabel.depotType(d.type)} · {d.status === 'active' ? 'actif' : 'inactif'}{d.location ? ` · ${d.location}` : ''}</Muted>
        <Muted>Responsable : {manager ? memberName(manager) : d.manager_id ? '…' : 'non désigné'}{d.manager_phone ? ` · ${d.manager_phone}` : ''}</Muted>
        <Levels d={d} />
        <CacheAge at={s.at} />
        {can('depots.manage') && isOnline && !edit ? (
          <Button label="Modifier la fiche (code, type, responsable)" variant="link"
                  onPress={() => setEdit({ code: d.code ?? '', type: d.type as DepotType, manager: d.manager_id ?? '', phone: d.manager_phone ?? '', location: d.location ?? '' })} />
        ) : null}
        {edit ? (
          <>
            <Field label="Code unique (ex. OIC-01)" value={edit.code} onChangeText={(v) => setEdit({ ...edit, code: v.toUpperCase() })} autoCapitalize="characters" />
            <Choice value={edit.type} onChange={(v) => setEdit({ ...edit, type: v })} options={DEPOT_TYPES.map((t) => ({ ...t }))} />
            <Muted>Responsable</Muted>
            <Choice value={edit.manager} onChange={(v) => setEdit({ ...edit, manager: v })}
                    options={[{ value: '', label: 'Aucun' }, ...(members.data ?? []).filter((m) => m.status === 'active').map((m) => ({ value: m.user_id, label: memberName(m) }))]} />
            <Field label="Téléphone du responsable" value={edit.phone} onChangeText={(v) => setEdit({ ...edit, phone: v })} keyboardType="phone-pad" />
            <Field label="Adresse ou localisation" value={edit.location} onChangeText={(v) => setEdit({ ...edit, location: v })} />
            <Button label="Enregistrer" onPress={() => void save()} />
            <Button label="Annuler" variant="link" onPress={() => setEdit(null)} />
          </>
        ) : null}
      </Card>

      <Card>
        <Subtitle>Achats qui constituent ce stock</Subtitle>
        {!isOnline ? <Muted>Disponible avec Internet.</Muted> : null}
        {origin.error ? <Banner kind="error">{origin.error}</Banner> : null}
        {(origin.data ?? []).slice(0, 50).map((o) => (
          <ListItem key={o.purchase_id} title={`${o.number} · ${o.supplier_name}${o.supplier_code ? ` (${o.supplier_code})` : ''}`}
                    subtitle={`${formatDate(o.purchased_at)} · ${formatKg(o.entered_kg)} entrés${Number(o.in_lots_kg) > 0 ? ` · ${formatKg(o.in_lots_kg)} en lots (${o.lots ?? ''})` : ''} · ${o.zone_name ?? 'sans zone'} · acheteur ${o.buyer_name ?? '—'}`}
                    onPress={() => router.push({ pathname: '/achats/[id]', params: { id: o.purchase_id } })} />
        ))}
        {origin.data && origin.data.length === 0 ? <Muted>Aucun achat entré dans ce dépôt.</Muted> : null}
      </Card>

      <Card>
        <Subtitle>Derniers mouvements</Subtitle>
        {moves.map((m) => (
          <ListItem key={m.id} title={`${Number(m.quantity_kg) > 0 ? '+' : ''}${formatKg(m.quantity_kg)} · ${stockLabel.state(m.state)}`}
                    subtitle={`${stockLabel.kind(m.kind)} · ${formatDateTime(m.moved_at)}${m.reference ? ` · ${m.reference}` : ''}${m.reason ? ` · ${m.reason}` : ''}`} />
        ))}
        {moves.length === 0 ? <Muted>Aucun mouvement récent.</Muted> : null}
        <Button label="Tout le journal" variant="link" onPress={() => router.push({ pathname: '/stock/mouvements', params: { depot: id } })} />
      </Card>
    </Screen>
  );
}
