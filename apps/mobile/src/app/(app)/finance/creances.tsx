import { FINANCE_EXPLANATIONS } from '@cacao/core';
import { router } from 'expo-router';
import { useActiveCompany } from '../../../auth/session-context';
import { sumByCurrency } from '../../../finance/components';
import { ObligationsScreen } from '../../../finance/obligations';
import { useSalesData } from '../../../sales/components';
import { Button, Card, Muted, Subtitle } from '../../../ui/components';
import { formatAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Créances (Prompt 8 §9) : clients (ventes à crédit), avances fournisseurs, prêts accordés et autres créances. */
export default function ReceivablesScreen() {
  const { companyId } = useActiveCompany();
  const s = useSalesData(companyId);
  return (
    <ObligationsScreen direction="receivable" header={(
      <Card>
        <Subtitle>Tout ce qu’on vous doit</Subtitle>
        <Muted>{FINANCE_EXPLANATIONS.receivables}</Muted>
        {sumByCurrency(s.receivables, (r) => r.currency, (r) => r.balance).map(([c, v]) => <Muted key={c}>Clients ({s.receivables.filter((r) => r.currency === c).length}) : {formatAmount(v, c)}</Muted>)}
        <Button label="Créances clients (encaisser)" variant="secondary" onPress={() => router.push('/ventes/creances')} />
        <Muted>Avances aux fournisseurs : elles se régularisent sur les livraisons ou se remboursent en argent depuis la fiche de l’avance.</Muted>
        <Button label="Avances fournisseurs" variant="secondary" onPress={() => router.push('/avances')} />
      </Card>
    )} />
  );
}
