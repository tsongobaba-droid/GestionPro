import { FINANCE_EXPLANATIONS } from '@cacao/core';
import { router } from 'expo-router';
import { useActiveCompany } from '../../../auth/session-context';
import { sumByCurrency, useFinanceData } from '../../../finance/components';
import { ObligationsScreen } from '../../../finance/obligations';
import { Button, Card, Muted, Subtitle } from '../../../ui/components';
import { formatAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Dettes (Prompt 8 §8) : fournisseurs (achats non soldés), dépenses non payées, emprunts et autres dettes. */
export default function DebtsScreen() {
  const { companyId } = useActiveCompany();
  const d = useFinanceData(companyId);
  const unpaid = d.entries.filter((e) => e.kind === 'expense' && e.status === 'validated' && Number(e.balance) > 0);
  const loans = d.loans.filter((l) => l.status === 'active' && l.source_kind !== 'equity' && Number(l.balance) > 0);
  return (
    <ObligationsScreen direction="payable" header={(
      <Card>
        <Subtitle>Toutes vos dettes</Subtitle>
        <Muted>{FINANCE_EXPLANATIONS.debts}</Muted>
        <Muted>Fournisseurs de cacao : le reste à payer de chaque achat se règle dans l’écran Achats (jamais en double ici).</Muted>
        <Button label="Achats à payer" variant="secondary" onPress={() => router.push('/achats')} />
        {sumByCurrency(unpaid, (e) => e.currency, (e) => e.balance).map(([c, v]) => <Muted key={c}>Dépenses non payées ({unpaid.filter((e) => e.currency === c).length}) : {formatAmount(v, c)}</Muted>)}
        {unpaid.length ? <Button label="Payer les dépenses" variant="secondary" onPress={() => router.push('/finance/operations')} /> : null}
        {sumByCurrency(loans, (l) => l.currency, (l) => l.balance).map(([c, v]) => <Muted key={c}>Emprunts (capital restant) : {formatAmount(v, c)}</Muted>)}
        {loans.length ? <Button label="Emprunts" variant="secondary" onPress={() => router.push('/finance/emprunts')} /> : null}
      </Card>
    )} />
  );
}
