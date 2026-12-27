import { loginEmailFromIdentifier } from '@cacao/core';
import { router } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { t } from '../../../i18n';
import { errorText, manageUsers, rpc } from '../../../lib/api';
import { useSync } from '../../../sync/sync-context';
import { useRoles } from '../../../team/types';
import { Banner, Button, Card, Choice, Field, Muted, OnlineOnly, Screen, Title } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/**
 * Ajout d'un utilisateur (Prompt 3 §4) :
 *  - « Créer le compte » : identifiant (téléphone ou e-mail) + mot de passe provisoire remis en main propre ;
 *  - « Inviter » : la personne a (ou créera) son propre compte et accepte l'invitation.
 */
export default function NewUserScreen() {
  const tr = t();
  const { companyId, active } = useActiveCompany();
  const { isOnline } = useSync();
  const roles = useRoles(companyId);
  const [mode, setMode] = useState<'create' | 'invite'>('create');
  const [form, setForm] = useState({ identifier: '', fullName: '', jobTitle: '', password: '' });
  const [roleId, setRoleId] = useState<string>('');
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  // Seuls les rôles dont les permissions sont incluses dans les miennes peuvent être attribués (le serveur le revérifie).
  const assignable = roles.data.filter((r) =>
    active.is_owner || (r.code !== 'proprietaire' && r.role_permissions.every((p) => active.permissions.includes(p.permission_code))));

  async function submit() {
    const e: Record<string, string | null> = {
      identifier: loginEmailFromIdentifier(form.identifier) ? null : tr.identity.invalidIdentifier,
      role: roleId ? null : 'Choisissez un rôle.',
      fullName: mode === 'create' && form.fullName.trim().length < 2 ? tr.common.required : null,
      password: mode === 'create' && form.password.length < 8 ? tr.auth.passwordRule : null,
    };
    setErrors(e);
    if (Object.values(e).some(Boolean)) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === 'create') {
        const r = await manageUsers<{ login: string }>({
          action: 'create_user', company_id: companyId, identifier: form.identifier, password: form.password,
          full_name: form.fullName, job_title: form.jobTitle, role_id: roleId,
        });
        setDone(`Compte créé. Communiquez à la personne son identifiant « ${r.login} » et son mot de passe provisoire : elle devra le changer à sa première connexion.`);
      } else {
        await rpc('invite_member', {
          p_company: companyId, p_login_email: loginEmailFromIdentifier(form.identifier), p_role: roleId, p_job_title: form.jobTitle,
        });
        setDone('Invitation enregistrée. La personne la verra en se connectant à CACAO PROFIT avec cet identifiant (valable 14 jours).');
      }
      setForm({ identifier: '', fullName: '', jobTitle: '', password: '' });
    } catch (x) {
      setError(errorText(x));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <OnlineOnly />
      {done ? <Banner kind="success">{done}</Banner> : null}
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>Nouvel utilisateur</Title>
        <Choice value={mode} onChange={setMode} options={[
          { value: 'create', label: 'Créer son compte (ex. acheteur sans e-mail)' },
          { value: 'invite', label: 'Inviter une personne qui a déjà un compte' },
        ]} />
        <Field label={tr.identity.identifier} placeholder={tr.identity.identifierHint} value={form.identifier}
               onChangeText={set('identifier')} autoCapitalize="none" keyboardType="email-address" error={errors.identifier} />
        {mode === 'create' ? (
          <>
            <Field label={tr.auth.fullName} value={form.fullName} onChangeText={set('fullName')} error={errors.fullName} />
            <Field label="Mot de passe provisoire" value={form.password} onChangeText={set('password')}
                   autoCapitalize="none" error={errors.password} />
            <Muted>Au moins 8 caractères. La personne le remplacera à sa première connexion.</Muted>
          </>
        ) : null}
        <Field label="Fonction dans l’entreprise" value={form.jobTitle} onChangeText={set('jobTitle')} placeholder="Ex. Acheteur Oicha" />
        <Muted>Rôle</Muted>
        {errors.role ? <Banner kind="error">{errors.role}</Banner> : null}
        <Choice value={roleId} onChange={setRoleId} options={assignable.map((r) => ({ value: r.id, label: r.name }))} />
        <Button label={mode === 'create' ? 'Créer le compte' : 'Envoyer l’invitation'} onPress={submit} loading={busy} disabled={!isOnline} />
        {done ? <Button label="Retour à la liste" variant="link" onPress={() => router.back()} /> : null}
      </Card>
    </Screen>
  );
}
