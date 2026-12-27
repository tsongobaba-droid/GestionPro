import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../auth/session-context';
import { errorText, friendlyError } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { useRemote } from '../../lib/use-remote';
import { useSync } from '../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Loading, Muted, OnlineOnly, Screen, Tag, Title } from '../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../ui/error-screen';

interface Zone { id: string; name: string; territory: string | null; description: string | null; status: 'active' | 'suspended' | 'archived' }
interface Depot { id: string; name: string; location: string | null; zone_id: string | null; status: 'active' | 'suspended' | 'archived' }

/** Zones d'approvisionnement et dépôts (Prompt 3 §8-9 ; détail des zones au Prompt 4). Jamais supprimés : archivés. */
export default function OrganisationScreen() {
  const { companyId, can, userId } = useActiveCompany();
  const { isOnline, notifyChange } = useSync();
  const load = useCallback(async () => {
    const [z, d] = await Promise.all([
      supabase.from('zones').select('id, name, territory, description, status').eq('company_id', companyId).order('name'),
      supabase.from('depots').select('id, name, location, zone_id, status').eq('company_id', companyId).order('name'),
    ]);
    if (z.error) throw new Error(friendlyError(z.error.message));
    if (d.error) throw new Error(friendlyError(d.error.message));
    return { zones: (z.data ?? []) as Zone[], depots: (d.data ?? []) as Depot[] };
  }, [companyId]);
  const { data, loading, error, reload } = useRemote(load, { zones: [], depots: [] });
  const [zone, setZone] = useState({ id: '', name: '', territory: '', description: '' });
  const [depot, setDepot] = useState({ id: '', name: '', location: '', zoneId: '' });
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => PromiseLike<{ error: { message: string } | null }>, success: string, after: () => void) {
    setBusy(true);
    setMessage(null);
    try {
      const { error: e } = await action();
      if (e) throw new Error(friendlyError(e.message));
      setMessage({ kind: 'success', text: success });
      after();
      reload();
      // La copie du téléphone est mise à jour : la zone apparaît aussitôt dans l'achat et la fiche fournisseur.
      notifyChange();
    } catch (x) {
      setMessage({ kind: 'error', text: errorText(x) });
    } finally {
      setBusy(false);
    }
  }

  const saveZone = () => run(
    () => zone.id
      ? supabase.from('zones').update({ name: zone.name.trim(), territory: zone.territory || null, description: zone.description || null }).eq('id', zone.id)
      : supabase.from('zones').insert({ company_id: companyId, name: zone.name.trim(), territory: zone.territory || null,
          description: zone.description || null, created_by: userId }),
    zone.id ? 'Zone modifiée.' : 'Zone créée.', () => setZone({ id: '', name: '', territory: '', description: '' }));

  const saveDepot = () => run(
    () => depot.id
      ? supabase.from('depots').update({ name: depot.name.trim(), location: depot.location || null, zone_id: depot.zoneId || null }).eq('id', depot.id)
      : supabase.from('depots').insert({ company_id: companyId, name: depot.name.trim(), location: depot.location || null,
          zone_id: depot.zoneId || null, created_by: userId }),
    depot.id ? 'Dépôt modifié.' : 'Dépôt créé.', () => setDepot({ id: '', name: '', location: '', zoneId: '' }));

  if (loading && data.zones.length === 0 && data.depots.length === 0) return <Loading />;
  const zoneName = (id: string | null) => data.zones.find((z) => z.id === id)?.name;

  return (
    <Screen>
      <OnlineOnly />
      {error ? <Banner kind="error">{error}</Banner> : null}
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}

      <Card>
        <Title>Zones d’approvisionnement</Title>
        {data.zones.map((z) => (
          <ListItem key={z.id} title={z.name} subtitle={[z.territory, z.description].filter(Boolean).join(' · ') || null}
                    right={<Tag label={z.status === 'active' ? 'Active' : 'Archivée'} tone={z.status === 'active' ? 'success' : 'neutral'} />}
                    onPress={can('zones.manage') ? () => setZone({ id: z.id, name: z.name, territory: z.territory ?? '', description: z.description ?? '' }) : undefined} />
        ))}
        {data.zones.length === 0 ? <Muted>Aucune zone.</Muted> : null}
        {can('zones.manage') ? (
          <>
            <Title>{zone.id ? 'Modifier la zone' : 'Nouvelle zone'}</Title>
            <Field label="Nom" value={zone.name} onChangeText={(v) => setZone({ ...zone, name: v })} placeholder="Ex. Zone Oicha" />
            <Field label="Territoire" value={zone.territory} onChangeText={(v) => setZone({ ...zone, territory: v })} placeholder="Ex. Beni" />
            <Field label="Description" value={zone.description} onChangeText={(v) => setZone({ ...zone, description: v })} />
            <Button label={zone.id ? 'Enregistrer' : 'Créer la zone'} onPress={() => void saveZone()} loading={busy}
                    disabled={zone.name.trim().length < 2 || !isOnline} />
            {zone.id ? (
              <>
                <Button label={data.zones.find((z) => z.id === zone.id)?.status === 'active' ? 'Archiver' : 'Réactiver'} variant="secondary"
                        onPress={() => void run(() => supabase.from('zones').update({ status: data.zones.find((z) => z.id === zone.id)?.status === 'active' ? 'archived' : 'active' }).eq('id', zone.id),
                          'Statut de la zone modifié.', () => setZone({ id: '', name: '', territory: '', description: '' }))} />
                <Button label="Annuler" variant="link" onPress={() => setZone({ id: '', name: '', territory: '', description: '' })} />
              </>
            ) : null}
          </>
        ) : null}
      </Card>

      <Card>
        <Title>Dépôts</Title>
        {data.depots.map((d) => (
          <ListItem key={d.id} title={d.name} subtitle={[d.location, zoneName(d.zone_id)].filter(Boolean).join(' · ') || null}
                    right={<Tag label={d.status === 'active' ? 'Actif' : 'Archivé'} tone={d.status === 'active' ? 'success' : 'neutral'} />}
                    onPress={can('depots.manage') ? () => setDepot({ id: d.id, name: d.name, location: d.location ?? '', zoneId: d.zone_id ?? '' }) : undefined} />
        ))}
        {data.depots.length === 0 ? <Muted>Aucun dépôt.</Muted> : null}
        {can('depots.manage') ? (
          <>
            <Title>{depot.id ? 'Modifier le dépôt' : 'Nouveau dépôt'}</Title>
            <Field label="Nom" value={depot.name} onChangeText={(v) => setDepot({ ...depot, name: v })} placeholder="Ex. Dépôt central Beni" />
            <Field label="Emplacement" value={depot.location} onChangeText={(v) => setDepot({ ...depot, location: v })} />
            <Muted>Zone (facultatif)</Muted>
            <Choice value={depot.zoneId} onChange={(v) => setDepot({ ...depot, zoneId: v })}
                    options={[{ value: '', label: 'Aucune' }, ...data.zones.filter((z) => z.status === 'active').map((z) => ({ value: z.id, label: z.name }))]} />
            <Button label={depot.id ? 'Enregistrer' : 'Créer le dépôt'} onPress={() => void saveDepot()} loading={busy}
                    disabled={depot.name.trim().length < 2 || !isOnline} />
            {depot.id ? (
              <>
                <Button label={data.depots.find((d) => d.id === depot.id)?.status === 'active' ? 'Archiver' : 'Réactiver'} variant="secondary"
                        onPress={() => void run(() => supabase.from('depots').update({ status: data.depots.find((d) => d.id === depot.id)?.status === 'active' ? 'archived' : 'active' }).eq('id', depot.id),
                          'Statut du dépôt modifié.', () => setDepot({ id: '', name: '', location: '', zoneId: '' }))} />
                <Button label="Annuler" variant="link" onPress={() => setDepot({ id: '', name: '', location: '', zoneId: '' })} />
              </>
            ) : null}
          </>
        ) : null}
        <Muted>Les affectations des personnes aux zones et aux dépôts se font depuis leur fiche, dans « Utilisateurs ».</Muted>
      </Card>
    </Screen>
  );
}
