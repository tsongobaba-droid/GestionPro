import { router, type Href } from 'expo-router';
import { useActiveCompany } from '../../../auth/session-context';
import { useBuyerSpace } from '../../../staff/components';
import { Muted, Screen, Tile, TileGrid } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Accueil Personnel et acheteurs (Prompt 9) : grandes tuiles selon les droits. */
export default function StaffHome() {
  const { can } = useActiveCompany();
  const { summary } = useBuyerSpace();
  const go = (href: Href) => () => router.push(href);
  const manager = can('staff.read') || can('staff.performance');
  const alerts = summary?.alerts.length ?? 0;

  return (
    <Screen>
      <TileGrid>
        {summary?.employee || can('purchases.create') ? <Tile icon="🧑‍🌾" label="Mon espace" hint="Budget, fonds, dépenses" tone="green" badge={alerts ? String(alerts) : null} onPress={go('/personnel/mon-espace')} /> : null}
        {can('staff.read') ? <Tile icon="👥" label="Employés" hint="Fiches, acheteurs" onPress={go('/personnel/employes')} /> : null}
        {can('staff.expenses') || can('finance.validate') ? <Tile icon="🧾" label="Dépenses à valider" hint="Dépenses des acheteurs" tone="gold" onPress={go('/personnel/depenses')} /> : null}
        {can('staff.commissions') || manager ? <Tile icon="🎯" label="Commissions et primes" hint="Calcul et validation" onPress={go('/personnel/commissions')} /> : null}
        {can('staff.payroll') ? <Tile icon="💼" label="Salaires" hint="Fiches de paie" onPress={go('/personnel/salaires')} /> : null}
        {can('staff.update') || manager ? <Tile icon="📌" label="Objectifs" hint="Kg, prix, qualité" onPress={go('/personnel/objectifs')} /> : null}
        {manager ? <Tile icon="🏆" label="Performances" hint="Classement multicritère" onPress={go('/personnel/performances')} /> : null}
        {manager ? <Tile icon="🔔" label="Alertes" hint="À vérifier" onPress={go('/personnel/alertes')} /> : null}
        {manager ? <Tile icon="📊" label="Tableau de bord" hint="Vue du responsable" tone="green" onPress={go('/personnel/tableau')} /> : null}
        {manager || can('staff.payroll') ? <Tile icon="🖨️" label="Rapports" hint="PDF et Excel" onPress={go('/personnel/rapports')} /> : null}
        {can('staff.update') ? <Tile icon="⚙️" label="Réglages" hint="Alertes, zones" tone="gold" onPress={go('/personnel/reglages')} /> : null}
      </TileGrid>
      <Muted>Budget attribué ≠ argent remis ≠ dépense. Une remise de fonds à un acheteur n’est pas une dépense : c’est de l’argent confié, à justifier par des achats, des avances ou des dépenses validées.</Muted>
    </Screen>
  );
}
