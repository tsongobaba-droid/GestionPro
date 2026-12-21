import { router, type Href } from 'expo-router';
import { useActiveCompany } from '../../auth/session-context';
import { t } from '../../i18n';
import { Muted, Screen, Tile, TileGrid } from '../../ui/components';

/** Écran « Gestion » : réglages de l'entreprise et de l'équipe, regroupés pour alléger l'accueil. */
export default function GestionScreen() {
  const tr = t();
  const { can } = useActiveCompany();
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
        <Tile icon="📜" label={tr.team.activity} hint="Historique des actions" onPress={go('/activite')} />
      </TileGrid>
    </Screen>
  );
}
