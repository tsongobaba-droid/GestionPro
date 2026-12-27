import { Stack } from 'expo-router';
import { View } from 'react-native';
import { BottomBar, HeaderActions } from '../../ui/navigation';
import { Wordmark } from '../../ui/logo';
import { colors } from '../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../ui/error-screen';

/** Navigation principale : une pile d'écrans, la même barre en bas partout, l'état de connexion et les alertes en haut. */
export default function AppLayout() {
  return (
    <View style={{ flex: 1, backgroundColor: colors.cream }}>
      <View style={{ flex: 1 }}>
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: colors.cacao },
            headerTintColor: colors.white,
            headerTitleStyle: { fontWeight: '700', fontSize: 18 },
            contentStyle: { backgroundColor: colors.cream },
            headerRight: () => <HeaderActions />,
          }}
        >
          <Stack.Screen name="index" options={{ title: 'CACAO PROFIT', headerTitle: () => <Wordmark size={34} onDark /> }} />
          <Stack.Screen name="operations" options={{ title: 'Opérations' }} />
          <Stack.Screen name="profil" options={{ title: 'Profil' }} />
          <Stack.Screen name="aide/index" options={{ title: 'Aide' }} />
          <Stack.Screen name="aide/[id]" options={{ title: 'Mode d’emploi' }} />
          <Stack.Screen name="aide/formation" options={{ title: 'Formation' }} />
          <Stack.Screen name="aide/nouveautes" options={{ title: 'Nouveautés' }} />
          <Stack.Screen name="assistance/index" options={{ title: 'Mes demandes' }} />
          <Stack.Screen name="assistance/nouvelle" options={{ title: 'Demander de l’aide' }} />
          <Stack.Screen name="assistance/[id]" options={{ title: 'Demande' }} />
          <Stack.Screen name="kts/assistance/index" options={{ title: 'Assistance' }} />
          <Stack.Screen name="kts/assistance/[id]" options={{ title: 'Demande' }} />
          <Stack.Screen name="kts/assistance/suivi" options={{ title: 'Suivi de l’assistance' }} />
          <Stack.Screen name="kts/assistance/reglages" options={{ title: 'Réglages de l’assistance' }} />
          <Stack.Screen name="gestion" options={{ title: 'Gestion' }} />
          <Stack.Screen name="securite/index" options={{ title: 'Sécurité' }} />
          <Stack.Screen name="securite/entreprise" options={{ title: 'Sécurité de l’entreprise' }} />
          <Stack.Screen name="securite/donnees" options={{ title: 'Mes données' }} />
          <Stack.Screen name="kts/securite" options={{ title: 'Sécurité de la plateforme' }} />
          <Stack.Screen name="kts/incident/[id]" options={{ title: 'Incident' }} />
          <Stack.Screen name="abonnement/index" options={{ title: 'Abonnement' }} />
          <Stack.Screen name="kts/index" options={{ title: 'KING TECH SOLUTIONS' }} />
          <Stack.Screen name="kts/paiements" options={{ title: 'Paiements des abonnements' }} />
          <Stack.Screen name="kts/clients" options={{ title: 'Clients' }} />
          <Stack.Screen name="kts/client/[id]" options={{ title: 'Client' }} />
          <Stack.Screen name="kts/formules" options={{ title: 'Formules et prix' }} />
          <Stack.Screen name="kts/formule/[code]" options={{ title: 'Formule' }} />
          <Stack.Screen name="kts/promotions" options={{ title: 'Promotions' }} />
          <Stack.Screen name="kts/versions" options={{ title: 'Versions' }} />
          <Stack.Screen name="kts/reglages" options={{ title: 'Réglages commerciaux' }} />
          <Stack.Screen name="kts/journal" options={{ title: 'Journal' }} />
          <Stack.Screen name="notifications/index" options={{ title: 'Notifications' }} />
          <Stack.Screen name="notifications/[id]" options={{ title: 'Notification' }} />
          <Stack.Screen name="notifications/preferences" options={{ title: 'Mes préférences' }} />
          <Stack.Screen name="notifications/reglages" options={{ title: 'Règles des notifications' }} />
          <Stack.Screen name="notifications/envois" options={{ title: 'Historique des envois' }} />
          <Stack.Screen name="finance/index" options={{ title: 'Finance' }} />
          <Stack.Screen name="finance/comptes" options={{ title: 'Caisses et comptes' }} />
          <Stack.Screen name="finance/compte-form" options={{ title: 'Compte' }} />
          <Stack.Screen name="finance/compte/[id]" options={{ title: 'Compte' }} />
          <Stack.Screen name="finance/operation" options={{ title: 'Recette ou dépense' }} />
          <Stack.Screen name="finance/operations" options={{ title: 'Recettes et dépenses' }} />
          <Stack.Screen name="finance/transferts" options={{ title: 'Transferts' }} />
          <Stack.Screen name="finance/dettes" options={{ title: 'Dettes' }} />
          <Stack.Screen name="finance/creances" options={{ title: 'Créances' }} />
          <Stack.Screen name="finance/emprunts" options={{ title: 'Emprunts' }} />
          <Stack.Screen name="finance/clotures" options={{ title: 'Clôtures de caisse' }} />
          <Stack.Screen name="finance/resultats" options={{ title: 'Résultats' }} />
          <Stack.Screen name="finance/tableau" options={{ title: 'Tableau financier' }} />
          <Stack.Screen name="finance/rapports" options={{ title: 'Rapports financiers' }} />
          <Stack.Screen name="finance/reglages" options={{ title: 'Réglages financiers' }} />
          <Stack.Screen name="personnel/index" options={{ title: 'Personnel et acheteurs' }} />
          <Stack.Screen name="personnel/mon-espace" options={{ title: 'Mon espace acheteur' }} />
          <Stack.Screen name="personnel/depense" options={{ title: 'Dépense' }} />
          <Stack.Screen name="personnel/rapport-activite" options={{ title: 'Rapport d’activité' }} />
          <Stack.Screen name="personnel/employes" options={{ title: 'Personnel' }} />
          <Stack.Screen name="personnel/employe-form" options={{ title: 'Fiche employé' }} />
          <Stack.Screen name="personnel/employe/[id]" options={{ title: 'Employé' }} />
          <Stack.Screen name="personnel/depenses" options={{ title: 'Dépenses des acheteurs' }} />
          <Stack.Screen name="personnel/commissions" options={{ title: 'Commissions et primes' }} />
          <Stack.Screen name="personnel/salaires" options={{ title: 'Salaires' }} />
          <Stack.Screen name="personnel/objectifs" options={{ title: 'Objectifs' }} />
          <Stack.Screen name="personnel/performances" options={{ title: 'Performances' }} />
          <Stack.Screen name="personnel/alertes" options={{ title: 'Alertes du personnel' }} />
          <Stack.Screen name="personnel/tableau" options={{ title: 'Tableau du personnel' }} />
          <Stack.Screen name="personnel/rapports" options={{ title: 'Rapports du personnel' }} />
          <Stack.Screen name="personnel/reglages" options={{ title: 'Réglages du personnel' }} />
          <Stack.Screen name="analyse/index" options={{ title: 'Tableau de bord général' }} />
          <Stack.Screen name="analyse/achats" options={{ title: 'Analyse des achats' }} />
          <Stack.Screen name="analyse/sechage" options={{ title: 'Séchage et rendement' }} />
          <Stack.Screen name="analyse/stocks" options={{ title: 'Analyse des stocks' }} />
          <Stack.Screen name="analyse/ventes" options={{ title: 'Analyse des ventes' }} />
          <Stack.Screen name="analyse/finance" options={{ title: 'Analyse financière' }} />
          <Stack.Screen name="analyse/rentabilite" options={{ title: 'Rentabilité' }} />
          <Stack.Screen name="analyse/acheteurs" options={{ title: 'Acheteurs de terrain' }} />
          <Stack.Screen name="analyse/zones" options={{ title: 'Comparaison des zones' }} />
          <Stack.Screen name="analyse/kpi" options={{ title: 'Indicateurs (KPI)' }} />
          <Stack.Screen name="analyse/comparaison" options={{ title: 'Comparer deux périodes' }} />
          <Stack.Screen name="analyse/alertes" options={{ title: 'Alertes' }} />
          <Stack.Screen name="analyse/qualite" options={{ title: 'Fiabilité des données' }} />
          <Stack.Screen name="analyse/rapports" options={{ title: 'Rapports de gestion' }} />
          <Stack.Screen name="analyse/reglages" options={{ title: 'Seuils et objectifs' }} />
          <Stack.Screen name="intelligence/index" options={{ title: 'CACAO PROFIT INTELLIGENCE' }} />
          <Stack.Screen name="intelligence/rentabilite" options={{ title: 'Rentabilité avant achat' }} />
          <Stack.Screen name="intelligence/rendement" options={{ title: 'Calculateur de rendement' }} />
          <Stack.Screen name="intelligence/prix-max" options={{ title: 'Prix maximum d’achat' }} />
          <Stack.Screen name="intelligence/prix-vente" options={{ title: 'Simulateur de prix de vente' }} />
          <Stack.Screen name="intelligence/scenarios" options={{ title: 'Scénarios A, B, C' }} />
          <Stack.Screen name="intelligence/zones" options={{ title: 'Zones : où acheter' }} />
          <Stack.Screen name="intelligence/fournisseurs" options={{ title: 'Analyse des fournisseurs' }} />
          <Stack.Screen name="intelligence/risques" options={{ title: 'Analyse des risques' }} />
          <Stack.Screen name="intelligence/seuil" options={{ title: 'Seuil de rentabilité' }} />
          <Stack.Screen name="intelligence/tresorerie" options={{ title: 'Capacité d’achat' }} />
          <Stack.Screen name="intelligence/opportunites" options={{ title: 'Comparer des offres' }} />
          <Stack.Screen name="intelligence/assistant" options={{ title: 'Assistant d’analyse' }} />
          <Stack.Screen name="intelligence/historique" options={{ title: 'Historique des simulations' }} />
          <Stack.Screen name="intelligence/rapports" options={{ title: 'Rapports intelligents' }} />
          <Stack.Screen name="taux" options={{ title: 'Taux de change' }} />
          <Stack.Screen name="synchronisation" options={{ title: 'Synchronisation' }} />
          <Stack.Screen name="entreprise" options={{ title: 'Entreprise' }} />
          <Stack.Screen name="utilisateurs/index" options={{ title: 'Utilisateurs' }} />
          <Stack.Screen name="utilisateurs/nouveau" options={{ title: 'Nouvel utilisateur' }} />
          <Stack.Screen name="utilisateurs/[id]" options={{ title: 'Utilisateur' }} />
          <Stack.Screen name="roles/index" options={{ title: 'Rôles et permissions' }} />
          <Stack.Screen name="roles/[id]" options={{ title: 'Rôle' }} />
          <Stack.Screen name="organisation" options={{ title: 'Zones et dépôts' }} />
          <Stack.Screen name="budgets" options={{ title: 'Budgets' }} />
          <Stack.Screen name="prix" options={{ title: 'Prix autorisés' }} />
          <Stack.Screen name="activite" options={{ title: 'Historique' }} />
          <Stack.Screen name="fournisseurs/index" options={{ title: 'Fournisseurs' }} />
          <Stack.Screen name="fournisseurs/nouveau" options={{ title: 'Nouveau fournisseur' }} />
          <Stack.Screen name="fournisseurs/[id]" options={{ title: 'Fournisseur' }} />
          <Stack.Screen name="avances/index" options={{ title: 'Avances' }} />
          <Stack.Screen name="avances/nouvelle" options={{ title: 'Nouvelle avance' }} />
          <Stack.Screen name="avances/[id]" options={{ title: 'Avance' }} />
          <Stack.Screen name="achats/index" options={{ title: 'Achats' }} />
          <Stack.Screen name="achats/nouveau" options={{ title: 'Nouvel achat' }} />
          <Stack.Screen name="achats/[id]" options={{ title: 'Achat' }} />
          <Stack.Screen name="achats/tableau" options={{ title: 'Tableau des achats' }} />
          <Stack.Screen name="sechage/index" options={{ title: 'Séchage et lots' }} />
          <Stack.Screen name="sechage/nouveau" options={{ title: 'Nouveau lot' }} />
          <Stack.Screen name="sechage/[id]" options={{ title: 'Lot de séchage' }} />
          <Stack.Screen name="sechage/ajouter" options={{ title: 'Ajouter un achat au lot' }} />
          <Stack.Screen name="sechage/humidite" options={{ title: 'Humidité' }} />
          <Stack.Screen name="sechage/journal" options={{ title: 'Journal du séchage' }} />
          <Stack.Screen name="sechage/final" options={{ title: 'Poids final' }} />
          <Stack.Screen name="sechage/pertes" options={{ title: 'Pertes' }} />
          <Stack.Screen name="sechage/couts" options={{ title: 'Coûts du lot' }} />
          <Stack.Screen name="sechage/historique" options={{ title: 'Historique des lots' }} />
          <Stack.Screen name="ventes/index" options={{ title: 'Ventes' }} />
          <Stack.Screen name="ventes/nouvelle" options={{ title: 'Nouvelle vente' }} />
          <Stack.Screen name="ventes/liste" options={{ title: 'Ventes' }} />
          <Stack.Screen name="ventes/[id]" options={{ title: 'Vente' }} />
          <Stack.Screen name="ventes/clients/index" options={{ title: 'Clients' }} />
          <Stack.Screen name="ventes/clients/nouveau" options={{ title: 'Nouveau client' }} />
          <Stack.Screen name="ventes/clients/[id]" options={{ title: 'Client' }} />
          <Stack.Screen name="ventes/commandes/index" options={{ title: 'Commandes' }} />
          <Stack.Screen name="ventes/commandes/nouvelle" options={{ title: 'Nouvelle commande' }} />
          <Stack.Screen name="ventes/commandes/[id]" options={{ title: 'Commande' }} />
          <Stack.Screen name="ventes/livraisons" options={{ title: 'Livraisons' }} />
          <Stack.Screen name="ventes/livraison/[id]" options={{ title: 'Livraison' }} />
          <Stack.Screen name="ventes/creances" options={{ title: 'Créances clients' }} />
          <Stack.Screen name="ventes/retours" options={{ title: 'Retours clients' }} />
          <Stack.Screen name="ventes/prix" options={{ title: 'Prix de vente' }} />
          <Stack.Screen name="ventes/tableau" options={{ title: 'Tableau commercial' }} />
          <Stack.Screen name="stock/index" options={{ title: 'Stocks' }} />
          <Stack.Screen name="stock/depot/[id]" options={{ title: 'Dépôt' }} />
          <Stack.Screen name="stock/mouvements" options={{ title: 'Journal des mouvements' }} />
          <Stack.Screen name="stock/entree" options={{ title: 'Entrée en stock' }} />
          <Stack.Screen name="stock/sortie" options={{ title: 'Sortie de stock' }} />
          <Stack.Screen name="stock/reservations" options={{ title: 'Réservations' }} />
          <Stack.Screen name="stock/transferts/index" options={{ title: 'Transferts' }} />
          <Stack.Screen name="stock/transferts/nouveau" options={{ title: 'Nouveau transfert' }} />
          <Stack.Screen name="stock/transferts/[id]" options={{ title: 'Transfert' }} />
          <Stack.Screen name="stock/transports/index" options={{ title: 'Transports' }} />
          <Stack.Screen name="stock/transports/nouveau" options={{ title: 'Nouveau transport' }} />
          <Stack.Screen name="stock/transports/[id]" options={{ title: 'Transport' }} />
          <Stack.Screen name="stock/inventaire/index" options={{ title: 'Inventaires' }} />
          <Stack.Screen name="stock/inventaire/nouveau" options={{ title: 'Nouvel inventaire' }} />
          <Stack.Screen name="stock/valorisation" options={{ title: 'Valeur du stock' }} />
          <Stack.Screen name="stock/reglages" options={{ title: 'Seuils d’alerte' }} />
        </Stack>
      </View>
      <BottomBar />
    </View>
  );
}
