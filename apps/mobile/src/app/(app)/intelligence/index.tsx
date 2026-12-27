import { router, type Href } from 'expo-router';
import { useActiveCompany } from '../../../auth/session-context';
import { Availability, Explain } from '../../../intelligence/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, Muted, Screen, Tile, TileGrid, Title } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Accueil de CACAO PROFIT INTELLIGENCE (Prompt 11 §18) : calculateurs, analyses, assistant et rapports. */
export default function IntelligenceHome() {
  const { can } = useActiveCompany();
  const { isOnline } = useSync();
  const go = (path: string) => () => router.push(path as Href);
  const sim = can('intelligence.simulate') || can('intelligence.analyses');
  const ana = can('intelligence.analyses');
  const fin = can('finance.read') || can('reports.financial') || can('finance.balances');
  return (
    <Screen>
      <Card>
        <Title>CACAO PROFIT INTELLIGENCE</Title>
        <Muted>Calculez avant d’acheter : poids sec, coût réel, bénéfice, prix maximum et risques. Les estimations aident à décider ; elles ne sont jamais une garantie.</Muted>
        <Explain>Les calculateurs fonctionnent sans Internet. Les analyses demandent une connexion.</Explain>
        {!isOnline ? <Banner kind="info">Hors connexion : les calculateurs fonctionnent avec la dernière copie de votre historique.</Banner> : null}
      </Card>
      {!sim ? <Banner kind="warning">Votre rôle n’a pas accès aux simulations. Demandez la permission « Effectuer des simulations ».</Banner> : (
        <>
          <Card><Availability offline /></Card>
          <TileGrid>
            <Tile icon="🧮" label="Rentabilité d’achat" hint="Avant d’acheter" tone="green" onPress={go('/intelligence/rentabilite')} />
            <Tile icon="⚖️" label="Rendement" hint="Poids sec prévu" onPress={go('/intelligence/rendement')} />
            <Tile icon="🎯" label="Prix maximum" hint="À ne pas dépasser" tone="gold" onPress={go('/intelligence/prix-max')} />
            <Tile icon="🏷️" label="Prix de vente" hint="Comparer des prix" onPress={go('/intelligence/prix-vente')} />
            <Tile icon="🅰️" label="Scénarios" hint="Comparer A, B, C" onPress={go('/intelligence/scenarios')} />
            <Tile icon="⚠️" label="Risques" hint="Avant de décider" onPress={go('/intelligence/risques')} />
            <Tile icon="📉" label="Seuil de rentabilité" hint="Ni perte ni gain" onPress={go('/intelligence/seuil')} />
            <Tile icon="🥇" label="Opportunités" hint="Classer des offres" tone="green" onPress={go('/intelligence/opportunites')} />
            <Tile icon="🕘" label="Historique" hint="Simulations et précision" onPress={go('/intelligence/historique')} />
          </TileGrid>
          <Card><Availability offline={false} /></Card>
          <TileGrid>
            {ana ? <Tile icon="🗺️" label="Zones" hint="Où acheter" onPress={go('/intelligence/zones')} /> : null}
            {ana ? <Tile icon="👥" label="Fournisseurs" hint="Fiabilité" onPress={go('/intelligence/fournisseurs')} /> : null}
            {fin ? <Tile icon="🏦" label="Capacité d’achat" hint="Trésorerie" tone="gold" onPress={go('/intelligence/tresorerie')} /> : null}
            <Tile icon="💬" label="Assistant" hint="Posez une question" tone="green" onPress={go('/intelligence/assistant')} />
            <Tile icon="📄" label="Rapports" hint="PDF et Excel" onPress={go('/intelligence/rapports')} />
          </TileGrid>
        </>
      )}
    </Screen>
  );
}
