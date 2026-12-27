import { PERMISSION_MODULES } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { Alert } from 'react-native';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { t } from '../../../i18n';
import { errorText, rpc } from '../../../lib/api';
import { useSync } from '../../../sync/sync-context';
import { useRoles } from '../../../team/types';
import { Banner, Button, Card, Field, Loading, Muted, OnlineOnly, Screen, Subtitle, Title, Toggle } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Création / modification d'un rôle et de ses permissions. */
export default function RoleEditScreen() {
  const tr = t();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { companyId, can, active } = useActiveCompany();
  const { isOnline } = useSync();
  const roles = useRoles(companyId);
  const isNew = id === 'nouveau';
  const role = roles.data.find((r) => r.id === id);
  const [form, setForm] = useState<{ name: string; description: string; perms: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (roles.loading && !role && !isNew) return <Loading />;
  if (!isNew && !role) return <Screen><Banner kind="error">{roles.error ?? 'Rôle introuvable.'}</Banner></Screen>;
  const locked = role?.code === 'proprietaire';
  const ownRole = role?.id === active.role_id;
  const f = form ?? { name: role?.name ?? '', description: role?.description ?? '', perms: role?.role_permissions.map((p) => p.permission_code) ?? [] };
  const canEdit = can('roles.manage') && !locked && !ownRole && isOnline;
  const canPerms = can('permissions.manage') && canEdit;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await rpc('save_role', { p_company: companyId, p_role: isNew ? null : id, p_name: f.name, p_description: f.description,
        p_permissions: canPerms ? f.perms : null });
      router.back();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  function remove() {
    Alert.alert('Supprimer ce rôle ?', 'Cette action est définitive. Un rôle attribué à des utilisateurs ne peut pas être supprimé.', [
      { text: tr.common.cancel, style: 'cancel' },
      { text: 'Supprimer', style: 'destructive', onPress: () => {
        rpc('delete_role', { p_role: id }).then(() => router.back(), (e: unknown) => setError(errorText(e)));
      } },
    ]);
  }

  return (
    <Screen>
      <OnlineOnly />
      {error ? <Banner kind="error">{error}</Banner> : null}
      {locked ? <Banner kind="info">Le rôle Propriétaire dispose de toutes les permissions et ne peut pas être modifié.</Banner> : null}
      {ownRole && !locked ? <Banner kind="info">Vous ne pouvez pas modifier votre propre rôle.</Banner> : null}
      <Card>
        <Title>{isNew ? 'Nouveau rôle' : f.name}</Title>
        <Field label="Nom du rôle" value={f.name} onChangeText={(v) => setForm({ ...f, name: v })} editable={canEdit}
               placeholder="Ex. Responsable du séchage" />
        <Field label="Description" value={f.description} onChangeText={(v) => setForm({ ...f, description: v })} editable={canEdit} />
      </Card>
      {PERMISSION_MODULES.map((mod) => (
        <Card key={mod.key}>
          <Subtitle>{mod.label}</Subtitle>
          {mod.permissions.map((p) => (
            <Toggle key={p.code} label={p.label} value={locked || f.perms.includes(p.code)}
                    disabled={!canPerms || !active.permissions.includes(p.code)}
                    onChange={(v) => setForm({ ...f, perms: v ? [...f.perms, p.code] : f.perms.filter((c) => c !== p.code) })} />
          ))}
        </Card>
      ))}
      {!can('permissions.manage') && canEdit ? <Muted>Votre rôle permet de renommer les rôles, pas de changer leurs permissions.</Muted> : null}
      {canEdit ? <Button label={tr.common.save} onPress={save} loading={busy} disabled={f.name.trim().length < 2} /> : null}
      {canEdit && role && !role.is_system ? <Button label="Supprimer ce rôle" variant="link" onPress={remove} /> : null}
    </Screen>
  );
}
