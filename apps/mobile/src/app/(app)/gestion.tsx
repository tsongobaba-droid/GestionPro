import { router, type Href } from 'expo-router';
import { useActiveCompany } from '../../auth/session-context';
import type { PlatformMe } from '../../billing/admin';
import { useRpc } from '../../billing/components';
import { t } from '../../i18n';
import { Muted, Screen, Tile, TileGrid } from '../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../ui/error-screen';

/** Écran « Gestion » : réglages de l'entreprise et de l'équipe, regroupés pour alléger l'accueil. */
export default function GestionScreen() {
  const tr = t();
  const { can } = useActiveCompany();
  // Visible seulement pour les administrateurs de KING TECH SOLUTIONS (le serveur revérifie chaque action).
  const me = useRpc<PlatformMe>('platform_me').data;
  const platform = me?.permissions ?? [];
  const go = (href: Href) => () => router.push(href);
  return (
    <Screen>
      <Muted>Réglages de l’entreprise et de l’équipe.</Muted>
      <TileGrid>
        {can('company.read') || can('company.update') ? <Tile icon="🏢" label={tr.team.company} hint="Nom, devise, informations" onPress={go('/entreprise')} /> : null}
        {can('users.read') ? <Tile icon="🧑‍🤝‍🧑" label={tr.team.users} hint="Inviter, rôles, accès" onPress={go('/utilisateurs')} /> : null}
        {can('roles.manage') || can('permissions.manage') ? <Tile icon="🔐" label={tr.team.roles} hint="Qui peut faire quoi" onPress={go('/roles')} /> : null}
        {can('zones.manage') || can('depots.manage') ? <Tile icon="🗺️" label={tr.team.organisation} hint="Zones et dépôts" onPress={go('/organisation')} /> : null}
        {can('exchange_rates.manage') || can('finance.read') ? <Tile icon="💱" label={tr.home.rates} hint="USD ↔ FC" onPress={go('/taux')} /> : null}
        <Tile icon="🔐" label="Sécurité" hint="Appareils, codes, mes données" onPress={go('/securite')} />
        <Tile icon="💎" label="Abonnement" hint="Formule, paiement, factures" tone="gold" onPress={go('/abonnement')} />
        <Tile icon="📜" label={tr.team.activity} hint="Historique des actions" onPress={go('/activite')} />
        {platform.length ? <Tile icon="👑" label="KING TECH" hint="Clients, prix, paiements" badge={me?.alerts ? String(me.alerts) : null} tone="green" onPress={go('/kts')} /> : null}
      </TileGrid>
    </Screen>
  );
}
