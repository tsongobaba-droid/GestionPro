import { useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { useActiveCompany } from '../../auth/session-context';
import { rpc } from '../../lib/api';
import { useRemote } from '../../lib/use-remote';
import { Banner, Button, Card, ListItem, Loading, Muted, OnlineOnly, Screen, Title } from '../../ui/components';
import { formatDateTime } from '../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../ui/error-screen';

interface Activity {
  id: number; created_at: string; actor_id: string | null; actor_name: string | null; table_name: string;
  action: 'insert' | 'update' | 'delete' | 'login'; record_id: string; changed_fields: string[] | null; reason: string | null; device_id: string | null;
}

const SUBJECT: Record<string, string> = {
  sessions: 'Connexion', companies: 'Entreprise', company_settings: 'Paramètres', company_subscriptions: 'Abonnement',
  company_users: 'Utilisateur', roles: 'Rôle', role_permissions: 'Permissions d’un rôle', user_devices: 'Appareil',
  exchange_rates: 'Taux de change', zones: 'Zone', depots: 'Dépôt', user_zones: 'Affectation à une zone',
  user_depots: 'Affectation à un dépôt', buyer_budgets: 'Budget', price_rules: 'Prix autorisé',
  price_approvals: 'Approbation de prix', company_invitations: 'Invitation', access_reset: 'Réinitialisation d’accès',
};
const ACTION: Record<Activity['action'], string> = { insert: 'création', update: 'modification', delete: 'suppression', login: '' };

/** Historique des activités (Prompt 3 §12) : chaque action avec son auteur et sa date. */
export default function ActivityScreen() {
  const { user, name } = useLocalSearchParams<{ user?: string; name?: string }>();
  const { companyId, can, userId } = useActiveCompany();
  // Sans audit.read, chacun ne consulte que sa propre activité (le serveur l'impose).
  const target = user ?? (can('audit.read') ? null : userId);
  const load = useCallback(() => rpc<Activity[]>('member_activity', { p_company: companyId, p_user: target, p_limit: 200 }), [companyId, target]);
  const { data, loading, error, reload } = useRemote(load, []);

  if (loading && data.length === 0) return <Loading />;
  return (
    <Screen>
      <OnlineOnly />
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>{target === null ? 'Toutes les activités' : target === userId ? 'Mon activité' : `Activité de ${name ?? 'l’utilisateur'}`}</Title>
        <Button label="Actualiser" variant="link" onPress={reload} />
        {data.map((a) => {
          const subject = SUBJECT[a.table_name] ?? a.table_name;
          const fields = a.changed_fields?.filter((f) => !['updated_at', 'updated_by'].includes(f)).join(', ');
          return (
            <ListItem key={a.id}
                      title={a.action === 'login' ? subject : `${subject} : ${ACTION[a.action]}`}
                      subtitle={`${formatDateTime(a.created_at)} · ${a.actor_name ?? (a.actor_id ? 'Utilisateur' : 'Système')}${fields ? `\nChamps : ${fields}` : ''}${a.reason ? `\nMotif : ${a.reason}` : ''}`} />
          );
        })}
        {data.length === 0 ? <Muted>Aucune activité enregistrée.</Muted> : null}
      </Card>
    </Screen>
  );
}
