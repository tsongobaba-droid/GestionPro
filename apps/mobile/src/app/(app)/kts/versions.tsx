import Constants from 'expo-constants';
import { useCallback, useEffect, useState } from 'react';
import { useAction } from '../../../billing/components';
import { errorText, rpc } from '../../../lib/api';
import { listReleases, type AdminRelease } from '../../../services/releases';
import { Banner, Button, Card, Field, ListItem, Muted, Screen, Subtitle, Tag, Toggle } from '../../../ui/components';
import { formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Versions de l'application et nouveautés (Prompt 17 §19), publiées par KING TECH SOLUTIONS. */
export default function KtsVersions() {
  const [list, setList] = useState<AdminRelease[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<AdminRelease | 'new' | null>(null);
  const load = useCallback(() => listReleases().then((r) => { setList(r); setError(null); }, (x) => setError(errorText(x))), []);
  useEffect(() => { void load(); }, [load]);
  if (edit) return <Screen><ReleaseForm r={edit === 'new' ? null : edit} done={() => { setEdit(null); void load(); }} /></Screen>;
  return (
    <Screen>
      {error ? <><Banner kind="error">{error}</Banner><Button label="Réessayer" variant="secondary" onPress={() => void load()} /></> : null}
      <Card>
        <Subtitle>Versions de l’application</Subtitle>
        <Muted>Ce téléphone utilise la version {Constants.expoConfig?.version ?? 'inconnue'}. Publiez une version seulement quand son fichier d’installation est prêt et testé.</Muted>
        {list?.length === 0 ? <Muted>Aucune version annoncée.</Muted> : null}
        {list?.map((r) => (
          <ListItem key={r.version} title={`Version ${r.version}${r.important ? ' · importante' : ''}`} subtitle={`${formatDate(r.released_on)} · ${r.notes}`}
                    right={<Tag label={r.published ? 'Publiée' : 'Brouillon'} tone={r.published ? 'success' : 'neutral'} />} onPress={() => setEdit(r)} />
        ))}
        <Button label="➕ Nouvelle version" onPress={() => setEdit('new')} />
      </Card>
    </Screen>
  );
}

function ReleaseForm({ r, done }: { r: AdminRelease | null; done: () => void }) {
  const [f, setF] = useState({ version: r?.version ?? '', notes: r?.notes ?? '', url: r?.download_url ?? '', important: r?.important ?? false, published: r?.published ?? false });
  const act = useAction();
  const valid = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(f.version.trim()) && f.notes.trim().length >= 3 && (f.url.trim() === '' || /^https:\/\/\S+$/.test(f.url.trim()));
  const save = () => act.run(() => rpc('admin_release_save', { p_data: { version: f.version.trim(), notes: f.notes, download_url: f.url, important: f.important, published: f.published, released_on: r?.released_on ?? '' } }), 'Version enregistrée.')
    .then((ok) => { if (ok) done(); });
  return (
    <Card>
      <Subtitle>{r ? `Version ${r.version}` : 'Nouvelle version'}</Subtitle>
      {r ? null : <Field label="Numéro (ex. 1.0.0)" value={f.version} onChangeText={(v) => setF({ ...f, version: v })} maxLength={14} />}
      <Field label="Nouveautés et corrections, en français simple" value={f.notes} onChangeText={(v) => setF({ ...f, notes: v })} multiline maxLength={4000} />
      <Field label="Lien de téléchargement (https://…, facultatif)" value={f.url} onChangeText={(v) => setF({ ...f, url: v })} autoCapitalize="none" maxLength={500} />
      <Toggle label="Mise à jour importante" value={f.important} onChange={(v) => setF({ ...f, important: v })} />
      <Toggle label="Publiée : visible par tous les utilisateurs" value={f.published} onChange={(v) => setF({ ...f, published: v })} />
      {act.banner}
      <Button label="Enregistrer" loading={act.busy} disabled={!valid} onPress={() => void save()} />
      <Button label="Retour" variant="link" onPress={done} />
    </Card>
  );
}
