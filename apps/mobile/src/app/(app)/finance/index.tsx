import { FINANCE_EXPLANATIONS } from '@cacao/core';
import { router, type Href } from 'expo-router';
import { useActiveCompany } from '../../../auth/session-context';
import { ACCOUNT_KIND_LABEL, BalanceTag, PendingFinanceList, ProvisionalNote, sumByCurrency, useFinanceData } from '../../../finance/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, Muted, Screen, Stat, StatRow, Subtitle, Tile, TileGrid, Title } from '../../../ui/components';
import { formatAmount, formatDateTime } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Accueil Finance (Prompt 8) : grandes tuiles, trésorerie par type de compte et par devise, saisies en attente. */
export default function FinanceHome() {
  const { companyId, can } = useActiveCompany();
  const { isOnline } = useSync();
  const d = useFinanceData(companyId);
  const go = (href: Href) => () => router.push(href);
  const visible = d.accounts.filter((a) => a.status === 'active' && a.balance !== null);
  const byKind = (kind: string) => sumByCurrency(visible.filter((a) => a.kind === kind), (a) => a.currency, (a) => d.balanceOf(a) ?? '0');
  const pendingEntries = d.entries.filter((e) => e.status === 'pending').length;
  const unpaid = d.entries.filter((e) => e.kind === 'expense' && e.status === 'validated' && Number(e.balance) > 0).length;
  const submitted = d.closings.filter((c) => c.status === 'submitted').length;
  const conflicts = d.accounts.reduce((n, a) => n + Number(a.conflicts ?? 0), 0);
  const read = can('finance.read');

  return (
    <Screen>
      {!isOnline ? <Banner kind="info">Hors connexion : recettes, dépenses, paiements, transferts et clôtures sont gardés sur le téléphone et envoyés au retour d’Internet. Les soldes affichés sont provisoires.</Banner> : null}
      {conflicts > 0 ? <Banner kind="warning">{conflicts} opération(s) ont rendu un solde négatif : vérifiez-les dans le détail des comptes.</Banner> : null}
      <TileGrid>
        {can('finance.receipts') ? <Tile icon="⬇️" label="Recette" hint="Argent qui entre" tone="green" onPress={go({ pathname: '/finance/operation', params: { kind: 'income' } })} /> : null}
        {can('finance.expenses') ? <Tile icon="⬆️" label="Dépense" hint="Argent qui sort" tone="gold" onPress={go({ pathname: '/finance/operation', params: { kind: 'expense' } })} /> : null}
        <Tile icon="💼" label="Caisses et comptes" hint="Caisse, banque, Mobile Money" onPress={go('/finance/comptes')} />
        {read || can('finance.expenses') || can('finance.receipts') ? <Tile icon="📒" label="Recettes et dépenses" hint="Payer, valider" badge={pendingEntries + unpaid ? String(pendingEntries + unpaid) : null} onPress={go('/finance/operations')} /> : null}
        {can('finance.payments') || read ? <Tile icon="🔁" label="Transferts" hint="Entre vos comptes" onPress={go('/finance/transferts')} /> : null}
        {can('finance.debts') || read ? <Tile icon="📕" label="Dettes" hint="Ce que vous devez" onPress={go('/finance/dettes')} /> : null}
        {can('finance.receivables') || read ? <Tile icon="📗" label="Créances" hint="Ce qu’on vous doit" onPress={go('/finance/creances')} /> : null}
        {can('finance.debts') || read ? <Tile icon="🏛️" label="Emprunts" hint="Capital et intérêts" onPress={go('/finance/emprunts')} /> : null}
        {can('finance.close') || can('finance.validate') || read ? <Tile icon="🔒" label="Clôtures" hint="Fin de journée" badge={submitted ? String(submitted) : null} onPress={go('/finance/clotures')} /> : null}
        {read || can('reports.financial') ? <Tile icon="📈" label="Résultats" hint="Bénéfice, marges" tone="green" onPress={go('/finance/resultats')} /> : null}
        {read || can('finance.balances') ? <Tile icon="📊" label="Tableau financier" hint="Soldes, alertes" onPress={go('/finance/tableau')} /> : null}
        {read || can('reports.financial') ? <Tile icon="🖨️" label="Rapports" hint="PDF et Excel" onPress={go('/finance/rapports')} /> : null}
        {can('exchange_rates.manage') || read ? <Tile icon="💱" label="Taux de change" hint="USD ↔ FC" onPress={go('/taux')} /> : null}
        {can('finance.update') || can('finance.validate') ? <Tile icon="⚙️" label="Réglages" hint="Seuils, catégories" tone="gold" onPress={go('/finance/reglages')} /> : null}
      </TileGrid>

      <Card>
        <Title>Trésorerie</Title>
        {(['caisse', 'banque', 'mobile_money'] as const).map((k) => byKind(k).map(([cur, v]) => (
          <StatRow key={`${k}-${cur}`}>
            <Stat label={`${ACCOUNT_KIND_LABEL[k]} (${cur})`} value={formatAmount(v, cur)} tone={Number(v) < 0 ? 'danger' : 'success'} onPress={go({ pathname: '/finance/comptes', params: { kind: k } })} />
          </StatRow>
        )))}
        {visible.length === 0 ? <Muted>Aucun solde visible. Créez une caisse ou demandez le droit de consulter les soldes.</Muted> : null}
        {visible.length > 0 ? <BalanceTag provisional={d.provisional} /> : null}
        <ProvisionalNote show={d.provisional} />
        <Muted>{FINANCE_EXPLANATIONS.treasury}</Muted>
        {d.at ? <Muted>Données du {formatDateTime(d.at)}</Muted> : null}
      </Card>

      {d.pending.length > 0 ? (
        <Card>
          <Subtitle>Saisies en attente ou refusées</Subtitle>
          <PendingFinanceList ops={d.pending} />
        </Card>
      ) : null}
    </Screen>
  );
}
