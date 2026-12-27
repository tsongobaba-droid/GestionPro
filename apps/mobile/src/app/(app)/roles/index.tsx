import { router } from 'expo-router';
import { useActiveCompany } from '../../../auth/session-context';
import { useRoles } from '../../../team/types';
import { Banner, Button, Card, ListItem, Loading, Muted, OnlineOnly, Screen, Tag, Title } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Rôles de l'entreprise (Prompt 3 §5 et §6) : rôles de départ modifiables + rôles personnalisés. */
export default function RolesScreen() {
  const { companyId, can } = useActiveCompany();
  const roles = useRoles(companyId);
  if (roles.loading && roles.data.length === 0) return <Loading />;
  return (
    <Screen>
      <OnlineOnly />
      {roles.error ? <Banner kind="error">{roles.error}</Banner> : null}
      {can('roles.manage') ? (
        <Button label="Créer un rôle personnalisé"
                onPress={() => router.push({ pathname: '/roles/[id]', params: { id: 'nouveau' } })} />
      ) : null}
      <Card>
        <Title>Rôles</Title>
        <Muted>Chaque rôle est un ensemble de permissions, vérifiées par le serveur.</Muted>
        {roles.data.map((r) => (
          <ListItem key={r.id} title={r.name}
                    subtitle={`${r.code === 'proprietaire' ? 'Toutes les permissions' : `${r.role_permissions.length} permission(s)`}${r.description ? ` · ${r.description}` : ''}`}
                    right={<Tag label={r.is_system ? 'De départ' : 'Personnalisé'} tone={r.is_system ? 'neutral' : 'info'} />}
                    onPress={() => router.push({ pathname: '/roles/[id]', params: { id: r.id } })} />
        ))}
      </Card>
    </Screen>
  );
}
