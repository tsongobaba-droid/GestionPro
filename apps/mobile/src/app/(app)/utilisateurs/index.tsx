import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { t } from '../../../i18n';
import { errorText, friendlyError, rpc } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import { useRemote } from '../../../lib/use-remote';
import { memberName, useMembers } from '../../../team/types';
import { Banner, Button, Card, Field, ListItem, Loading, Muted, OnlineOnly, Screen, Tag, Title } from '../../../ui/components';
import { formatDateTime } from '../../../ui/format';
import { isPhoneLogin, displayIdentifier } from '@cacao/core';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface PendingInvitation { id: string; login_email: string; job_title: string | null; expires_at: string; roles: { name: string } | null }

/** Liste des utilisateurs de l'entreprise (Prompt 3 §4). */
export default function UsersScreen() {
  const tr = t();
  const { companyId, can } = useActiveCompany();
  const members = useMembers(companyId);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const loadInv = useCallback(async () => {
    const { data, error: e } = await supabase.from('company_invitations')
      .select('id, login_email, job_title, expires_at, roles(name)').eq('company_id', companyId).eq('status', 'pending')
      .order('created_at', { ascending: false });
    if (e) throw new Error(friendlyError(e.message));
    return (data ?? []) as unknown as PendingInvitation[];
  }, [companyId]);
  const invitations = useRemote(loadInv, []);

  async function cancel(id: string) {
    try {
      await rpc('cancel_invitation', { p_invitation: id });
      invitations.reload();
    } catch (e) {
      setError(errorText(e));
    }
  }

  if (members.loading && members.data.length === 0) return <Loading />;
  const q = search.trim().toLowerCase();
  const list = members.data.filter((m) =>
    !q || [m.full_name, m.login_identifier, m.job_title, m.role_name].some((v) => v?.toLowerCase().includes(q)));

  return (
    <Screen>
      <OnlineOnly />
      {members.error || error ? <Banner kind="error">{members.error ?? error}</Banner> : null}
      {can('users.create') ? <Button label="Ajouter ou inviter un utilisateur" onPress={() => router.push('/utilisateurs/nouveau')} /> : null}
      <Card>
        <Title>{tr.team.users} ({members.data.length})</Title>
        <Field label="Rechercher" value={search} onChangeText={setSearch} placeholder="Nom, téléphone, fonction, rôle" />
        {list.map((m) => (
          <ListItem key={m.user_id}
                    title={memberName(m)}
                    subtitle={`${m.role_name}${m.job_title ? ` · ${m.job_title}` : ''}\n${m.login_identifier} · dernière connexion : ${formatDateTime(m.last_login_at)}`}
                    right={<Tag label={tr.labels.memberStatus[m.status]} tone={m.status === 'active' ? 'success' : 'danger'} />}
                    onPress={() => router.push({ pathname: '/utilisateurs/[id]', params: { id: m.user_id } })} />
        ))}
        {list.length === 0 ? <Muted>Aucun utilisateur trouvé.</Muted> : null}
      </Card>
      {invitations.data.length > 0 ? (
        <Card>
          <Title>Invitations en attente</Title>
          {invitations.data.map((i) => (
            <ListItem key={i.id}
                      title={isPhoneLogin(i.login_email) ? displayIdentifier(i.login_email) : i.login_email}
                      subtitle={`${i.roles?.name ?? ''}${i.job_title ? ` · ${i.job_title}` : ''} · expire le ${formatDateTime(i.expires_at)}`}
                      right={can('users.create') ? <Button label="Annuler" variant="link" onPress={() => void cancel(i.id)} /> : undefined} />
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}
