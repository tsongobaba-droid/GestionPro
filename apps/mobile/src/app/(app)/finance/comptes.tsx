import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { ACCOUNT_KIND_ICON, ACCOUNT_KIND_LABEL, ACCOUNT_KIND_PERMISSION, BalanceTag, ProvisionalNote, useFinanceData } from '../../../finance/components';
import { Button, Card, Choice, ListItem, Muted, Screen, Tag, Title } from '../../../ui/components';
import { formatAmount, formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Liste des caisses, comptes bancaires et comptes Mobile Money avec leur solde (Prompt 8 §2–§4). */
export default function AccountsScreen() {
  const params = useLocalSearchParams<{ kind?: string }>();
  const { companyId, can } = useActiveCompany();
  const d = useFinanceData(companyId);
  const [kind, setKind] = useState(params.kind ?? 'all');
  const list = d.accounts.filter((a) => kind === 'all' || a.kind === kind);
  const canCreate = ['finance.cash', 'finance.banks', 'finance.mobile_money'].some((p) => can(p));

  return (
    <Screen>
      <Card>
        <Title>Caisses et comptes</Title>
        <Choice value={kind} onChange={setKind} options={[{ value: 'all', label: 'Tous' }, { value: 'caisse', label: '💵 Caisses' },
          { value: 'banque', label: '🏦 Banques' }, { value: 'mobile_money', label: '📱 Mobile Money' }]} />
        {canCreate ? <Button label="Ajouter un compte" variant="secondary" onPress={() => router.push({ pathname: '/finance/compte-form', params: kind === 'all' ? {} : { kind } })} /> : null}
        <ProvisionalNote show={d.provisional} />
      </Card>
      <Card>
        {list.map((a) => {
          const bal = d.balanceOf(a);
          return (
            <ListItem key={a.id} title={`${ACCOUNT_KIND_ICON[a.kind]} ${a.name}${a.code ? ` (${a.code})` : ''}`}
                      subtitle={`${ACCOUNT_KIND_LABEL[a.kind]} · ${a.currency}${a.operator ? ` · ${a.operator}` : ''}${a.bank_name ? ` · ${a.bank_name}` : ''}${bal !== null ? ` · solde ${formatAmount(bal, a.currency)}` : ''}${a.last_closing ? ` · clôturé au ${formatDate(a.last_closing)}` : ''}`}
                      right={a.status !== 'active' ? <Tag label="Inactif" /> : Number(a.conflicts) > 0 ? <Tag label="Conflit" tone="danger" />
                        : bal !== null && Number(bal) < 0 ? <Tag label="Négatif" tone="danger" />
                        : bal !== null && a.low_balance && Number(bal) < Number(a.low_balance) ? <Tag label="Solde faible" tone="warning" />
                        : bal !== null ? <BalanceTag provisional={d.provisional} /> : null}
                      onPress={() => router.push({ pathname: '/finance/compte/[id]', params: { id: a.id } })} />
          );
        })}
        {list.length === 0 ? <Muted>Aucun compte. {can(ACCOUNT_KIND_PERMISSION[kind] ?? 'finance.cash') ? 'Ajoutez-en un avec le bouton ci-dessus.' : ''}</Muted> : null}
      </Card>
    </Screen>
  );
}
