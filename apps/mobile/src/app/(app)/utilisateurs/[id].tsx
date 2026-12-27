import { DEPOT_PERMISSIONS, PERMISSION_MODULES } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { t } from '../../../i18n';
import { errorText, friendlyError, manageUsers, rpc } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import { useRemote } from '../../../lib/use-remote';
import { useSync } from '../../../sync/sync-context';
import { memberName, useMembers, useRoles } from '../../../team/types';
import {
  Banner, Button, Card, Choice, Field, ListItem, Loading, Muted, OnlineOnly, Screen, Subtitle, Tag, Title, Toggle,
} from '../../../ui/components';
import { formatDate, formatDateTime } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Assignment { id: string; is_primary: boolean; assigned_at: string; status: string; ended_at: string | null; target: string; extra: string | null }

/** Fiche d'un utilisateur : informations, rôle, statut, accès, permissions, zones, dépôts. */
export default function UserDetailScreen() {
  const tr = t();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { companyId, can, active, userId: me } = useActiveCompany();
  const { isOnline } = useSync();
  const members = useMembers(companyId);
  const roles = useRoles(companyId);
  const m = members.data.find((x) => x.user_id === id);

  const loadOrg = useCallback(async () => {
    const [uz, ud, zones, depots] = await Promise.all([
      supabase.from('user_zones').select('id, is_primary, assigned_at, status, ended_at, supervisor_id, zones(name)')
        .eq('company_id', companyId).eq('user_id', id).order('assigned_at', { ascending: false }),
      supabase.from('user_depots').select('id, is_primary, assigned_at, status, ended_at, permissions, depots(name)')
        .eq('company_id', companyId).eq('user_id', id).order('assigned_at', { ascending: false }),
      supabase.from('zones').select('id, name').eq('company_id', companyId).eq('status', 'active').order('name'),
      supabase.from('depots').select('id, name').eq('company_id', companyId).eq('status', 'active').order('name'),
    ]);
    for (const r of [uz, ud, zones, depots]) if (r.error) throw new Error(friendlyError(r.error.message));
    type Z = { id: string; is_primary: boolean; assigned_at: string; status: string; ended_at: string | null; supervisor_id: string | null; zones: { name: string } | null };
    type DD = { id: string; is_primary: boolean; assigned_at: string; status: string; ended_at: string | null; permissions: string[] | null; depots: { name: string } | null };
    return {
      zones: ((uz.data ?? []) as unknown as Z[]).map((z): Assignment & { supervisor: string | null } => ({
        id: z.id, is_primary: z.is_primary, assigned_at: z.assigned_at, status: z.status, ended_at: z.ended_at,
        target: z.zones?.name ?? '?', extra: null, supervisor: z.supervisor_id })),
      depots: ((ud.data ?? []) as unknown as DD[]).map((d): Assignment => ({
        id: d.id, is_primary: d.is_primary, assigned_at: d.assigned_at, status: d.status, ended_at: d.ended_at,
        target: d.depots?.name ?? '?', extra: d.permissions ? `Limité à : ${d.permissions.join(', ')}` : 'Permissions de stock du rôle' })),
      allZones: (zones.data ?? []) as { id: string; name: string }[],
      allDepots: (depots.data ?? []) as { id: string; name: string }[],
    };
  }, [companyId, id]);
  const org = useRemote(loadOrg, { zones: [], depots: [], allZones: [], allDepots: [] });

  const [info, setInfo] = useState<{ fullName: string; phone: string; jobTitle: string } | null>(null);
  const [reason, setReason] = useState('');
  const [tempPassword, setTempPassword] = useState('');
  const [secReason, setSecReason] = useState('');
  const [overrides, setOverrides] = useState<{ granted: string[]; denied: string[] } | null>(null);
  const [zoneForm, setZoneForm] = useState({ zoneId: '', primary: false, supervisor: '' });
  const [depotForm, setDepotForm] = useState<{ depotId: string; primary: boolean; restrict: string[] | null }>({ depotId: '', primary: false, restrict: null });
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if ((members.loading && !m) || roles.loading) return <Loading />;
  if (!m) return <Screen><Banner kind="error">{members.error ?? 'Utilisateur introuvable.'}</Banner></Screen>;
  const isMe = m.user_id === me;
  const role = roles.data.find((r) => r.id === m.role_id);
  const rolePerms = new Set(role?.role_permissions.map((p) => p.permission_code) ?? []);
  const ov = overrides ?? { granted: m.granted_permissions, denied: m.denied_permissions };
  const effective = (code: string) => m.is_owner || ((rolePerms.has(code) && !ov.denied.includes(code)) || ov.granted.includes(code));
  const assignable = roles.data.filter((r) =>
    active.is_owner || (r.code !== 'proprietaire' && r.role_permissions.every((p) => active.permissions.includes(p.permission_code))));
  const editable = !isMe && isOnline;

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage({ kind: 'success', text: success });
      members.reload();
      org.reload();
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  function togglePerm(code: string, on: boolean) {
    const g = new Set(ov.granted);
    const d = new Set(ov.denied);
    if (rolePerms.has(code)) {
      if (on) d.delete(code); else d.add(code);
      g.delete(code);
    } else {
      if (on) g.add(code); else g.delete(code);
      d.delete(code);
    }
    setOverrides({ granted: [...g], denied: [...d] });
  }

  const i = info ?? { fullName: m.full_name ?? '', phone: m.phone ?? '', jobTitle: m.job_title ?? '' };
  const supervisors = members.data.filter((x) => x.status === 'active' && x.user_id !== m.user_id);

  return (
    <Screen>
      <OnlineOnly />
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>{memberName(m)}</Title>
        <Tag label={tr.labels.memberStatus[m.status]} tone={m.status === 'active' ? 'success' : 'danger'} />
        {m.status_reason ? <Muted>Motif : {m.status_reason}</Muted> : null}
        <ListItem title="Identifiant de connexion" subtitle={m.login_identifier} />
        <ListItem title="Rôle" subtitle={m.role_name} />
        <ListItem title="Date de création" subtitle={formatDate(m.joined_at)} />
        <ListItem title="Dernière connexion" subtitle={formatDateTime(m.last_login_at)} />
        <ListItem title={tr.team.activity}
                  onPress={() => router.push({ pathname: '/activite', params: { user: m.user_id, name: memberName(m) } })} />
        {isMe ? <Banner kind="info">Vous ne pouvez pas modifier votre propre rôle, statut ou permissions.</Banner> : null}
      </Card>

      {can('users.update') ? (
        <Card>
          <Subtitle>Informations</Subtitle>
          <Field label={tr.auth.fullName} value={i.fullName} onChangeText={(v) => setInfo({ ...i, fullName: v })} />
          <Field label="Téléphone de contact" value={i.phone} onChangeText={(v) => setInfo({ ...i, phone: v })} keyboardType="phone-pad" />
          <Field label="Fonction dans l’entreprise" value={i.jobTitle} onChangeText={(v) => setInfo({ ...i, jobTitle: v })} />
          <Button label={tr.common.save} disabled={!info || !isOnline} loading={busy}
                  onPress={() => void run(() => rpc('update_member', { p_company: companyId, p_user: m.user_id,
                    p_full_name: i.fullName, p_phone: i.phone, p_job_title: i.jobTitle }).then(() => setInfo(null)), 'Informations enregistrées.')} />
        </Card>
      ) : null}

      {can('users.update') && !isMe ? (
        <Card>
          <Subtitle>Rôle</Subtitle>
          <Choice value={m.role_id} options={assignable.map((r) => ({ value: r.id, label: r.name }))}
                  onChange={(roleId) => void run(() => rpc('set_member_role', { p_company: companyId, p_user: m.user_id, p_role: roleId }), 'Rôle modifié.')} />
        </Card>
      ) : null}

      {can('users.deactivate') && !isMe ? (
        <Card>
          <Subtitle>{m.status === 'active' ? 'Désactiver le compte' : 'Réactiver le compte'}</Subtitle>
          <Muted>Un compte désactivé ne peut plus accéder à l’entreprise. Ses opérations passées sont conservées.</Muted>
          <Field label={m.status === 'active' ? 'Motif (obligatoire)' : 'Motif (facultatif)'} value={reason} onChangeText={setReason} />
          <Button label={m.status === 'active' ? 'Désactiver' : 'Réactiver'} variant={m.status === 'active' ? 'secondary' : 'primary'}
                  disabled={!editable || (m.status === 'active' && reason.trim().length < 3)} loading={busy}
                  onPress={() => void run(() => rpc('set_member_status', { p_company: companyId, p_user: m.user_id,
                    p_status: m.status === 'active' ? 'suspended' : 'active', p_reason: reason }).then(() => setReason('')),
                    m.status === 'active' ? 'Compte désactivé.' : 'Compte réactivé.')} />
        </Card>
      ) : null}

      {can('users.update') && !isMe ? (
        <Card>
          <Subtitle>Réinitialiser l’accès</Subtitle>
          <Muted>Définissez un mot de passe provisoire à remettre à la personne ; elle devra le changer à sa prochaine connexion.</Muted>
          <Field label="Mot de passe provisoire" value={tempPassword} onChangeText={setTempPassword} autoCapitalize="none" />
          <Button label="Réinitialiser" variant="secondary" disabled={!editable || tempPassword.length < 8} loading={busy}
                  onPress={() => void run(() => manageUsers({ action: 'reset_password', company_id: companyId, user_id: m.user_id,
                    password: tempPassword }).then(() => setTempPassword('')), 'Accès réinitialisé : communiquez le mot de passe provisoire.')} />
        </Card>
      ) : null}

      {can('devices.manage') && !isMe ? (
        <Card>
          <Subtitle>Sécurité du compte</Subtitle>
          <Muted>Téléphone perdu ? Déconnectez la personne, puis réinitialisez son mot de passe. Pour bloquer un seul appareil : Gestion → Sécurité.</Muted>
          <Field label="Motif" value={secReason} onChangeText={setSecReason} maxLength={200} />
          <Button label="Déconnecter tous ses appareils" variant="secondary" disabled={!isOnline || secReason.trim().length < 3} loading={busy}
                  onPress={() => void run(() => rpc('sessions_close', { p_company: companyId, p_user: m.user_id }), 'Appareils déconnectés.')} />
          <Button label="Retirer sa double vérification (téléphone de codes perdu)" variant="link" disabled={!isOnline || busy || secReason.trim().length < 3}
                  onPress={() => void run(() => rpc('member_mfa_reset', { p_company: companyId, p_user: m.user_id, p_reason: secReason }), 'Double vérification retirée : la personne doit se reconnecter.')} />
        </Card>
      ) : null}

      {can('permissions.manage') && !isMe ? (
        <Card>
          <Subtitle>Permissions individuelles</Subtitle>
          {m.is_owner ? <Muted>Le propriétaire dispose de toutes les permissions.</Muted> : (
            <>
              <Muted>Activées par défaut selon le rôle « {m.role_name} ». Vous pouvez en ajouter ou en retirer pour cette personne.</Muted>
              {PERMISSION_MODULES.map((mod) => (
                <Card key={mod.key}>
                  <Subtitle>{mod.label}</Subtitle>
                  {mod.permissions.map((p) => (
                    <Toggle key={p.code} label={p.label} value={effective(p.code)} onChange={(v) => togglePerm(p.code, v)}
                            disabled={!active.permissions.includes(p.code) && !effective(p.code)}
                            hint={ov.granted.includes(p.code) ? 'Ajoutée pour cette personne' : ov.denied.includes(p.code) ? 'Retirée pour cette personne' : undefined} />
                  ))}
                </Card>
              ))}
              <Button label="Enregistrer les permissions" disabled={!overrides || !editable} loading={busy}
                      onPress={() => void run(() => rpc('set_member_permissions', { p_company: companyId, p_user: m.user_id,
                        p_granted: ov.granted, p_denied: ov.denied }).then(() => setOverrides(null)), 'Permissions enregistrées.')} />
            </>
          )}
        </Card>
      ) : null}

      <Card>
        <Subtitle>Zones d’affectation</Subtitle>
        {org.data.zones.map((z) => (
          <ListItem key={z.id} title={`${z.target}${z.is_primary ? ' (principale)' : ''}`}
                    subtitle={`Depuis le ${formatDate(z.assigned_at)}${z.status === 'ended' ? ` · terminée le ${formatDate(z.ended_at)}` : ''}${z.supervisor ? ` · supervisé par ${memberName(members.data.find((x) => x.user_id === z.supervisor) ?? { full_name: null, login_identifier: '?' })}` : ''}`}
                    right={z.status === 'active' && can('zones.manage') ? (
                      <Button label="Terminer" variant="link" onPress={() => void run(() => rpc('end_zone_assignment', { p_assignment: z.id, p_reason: 'Fin d’affectation' }), 'Affectation terminée (conservée dans l’historique).')} />
                    ) : <Tag label={z.status === 'active' ? 'Active' : 'Terminée'} tone={z.status === 'active' ? 'success' : 'neutral'} />} />
        ))}
        {org.data.zones.length === 0 ? <Muted>Aucune zone.</Muted> : null}
        {can('zones.manage') && m.status === 'active' ? (
          <>
            <Muted>Affecter à une zone</Muted>
            <Choice value={zoneForm.zoneId} onChange={(v) => setZoneForm({ ...zoneForm, zoneId: v })}
                    options={org.data.allZones.map((z) => ({ value: z.id, label: z.name }))} />
            <Toggle label="Zone principale" value={zoneForm.primary} onChange={(v) => setZoneForm({ ...zoneForm, primary: v })} />
            <Muted>Responsable de supervision (facultatif)</Muted>
            <Choice value={zoneForm.supervisor} onChange={(v) => setZoneForm({ ...zoneForm, supervisor: v })}
                    options={[{ value: '', label: 'Aucun' }, ...supervisors.map((s) => ({ value: s.user_id, label: `${memberName(s)} (${s.role_name})` }))]} />
            <Button label="Affecter" variant="secondary" disabled={!zoneForm.zoneId || !isOnline} loading={busy}
                    onPress={() => void run(() => rpc('assign_zone', { p_company: companyId, p_user: m.user_id, p_zone: zoneForm.zoneId,
                      p_primary: zoneForm.primary, p_supervisor: zoneForm.supervisor || null }), 'Zone affectée.')} />
            {org.data.allZones.length === 0 ? <Muted>Créez d’abord des zones dans « Zones et dépôts ».</Muted> : null}
          </>
        ) : null}
      </Card>

      <Card>
        <Subtitle>Dépôts autorisés</Subtitle>
        {org.data.depots.map((d) => (
          <ListItem key={d.id} title={`${d.target}${d.is_primary ? ' (principal)' : ''}`}
                    subtitle={`${d.extra ?? ''} · depuis le ${formatDate(d.assigned_at)}${d.status === 'ended' ? ` · terminée le ${formatDate(d.ended_at)}` : ''}`}
                    right={d.status === 'active' && can('depots.manage') ? (
                      <Button label="Terminer" variant="link" onPress={() => void run(() => rpc('end_depot_assignment', { p_assignment: d.id, p_reason: 'Fin d’affectation' }), 'Affectation terminée (conservée dans l’historique).')} />
                    ) : <Tag label={d.status === 'active' ? 'Active' : 'Terminée'} tone={d.status === 'active' ? 'success' : 'neutral'} />} />
        ))}
        {org.data.depots.length === 0 ? <Muted>Aucun dépôt : cette personne n’accède à aucun dépôt.</Muted> : null}
        {can('depots.manage') && m.status === 'active' ? (
          <>
            <Muted>Autoriser un dépôt</Muted>
            <Choice value={depotForm.depotId} onChange={(v) => setDepotForm({ ...depotForm, depotId: v })}
                    options={org.data.allDepots.map((d) => ({ value: d.id, label: d.name }))} />
            <Toggle label="Dépôt principal" value={depotForm.primary} onChange={(v) => setDepotForm({ ...depotForm, primary: v })} />
            <Toggle label="Limiter les permissions dans ce dépôt" value={depotForm.restrict !== null}
                    onChange={(v) => setDepotForm({ ...depotForm, restrict: v ? ['stock.read'] : null })} />
            {depotForm.restrict ? DEPOT_PERMISSIONS.map((p) => (
              <Toggle key={p.code} label={p.label} value={depotForm.restrict?.includes(p.code) ?? false}
                      onChange={(v) => setDepotForm({ ...depotForm, restrict: v ? [...(depotForm.restrict ?? []), p.code] : (depotForm.restrict ?? []).filter((c) => c !== p.code) })} />
            )) : null}
            <Button label="Autoriser" variant="secondary" disabled={!depotForm.depotId || !isOnline} loading={busy}
                    onPress={() => void run(() => rpc('assign_depot', { p_company: companyId, p_user: m.user_id, p_depot: depotForm.depotId,
                      p_primary: depotForm.primary, p_permissions: depotForm.restrict }), 'Dépôt autorisé.')} />
          </>
        ) : null}
      </Card>
    </Screen>
  );
}
