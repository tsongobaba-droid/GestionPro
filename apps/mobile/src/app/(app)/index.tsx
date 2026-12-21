import { budgetAlert, dec, selectPriceRule, type BudgetAlert, type PriceRule } from '@cacao/core';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { useActiveCompany } from '../../auth/session-context';
import { cacheKey } from '../../db/cache';
import { useCached } from '../../db/use-cached';
import { t } from '../../i18n';
import { supabase } from '../../lib/supabase';
import { useSync } from '../../sync/sync-context';
import { Banner, Button, Card, Choice, ListItem, Muted, Screen, Stat, StatRow, Subtitle, Tag, Title } from '../../ui/components';
import { formatAmount, formatKg } from '../../ui/format';
import { useLocal } from '../../purchases/refs';
import { colors } from '../../ui/theme';

export interface BudgetRow {
  buyer_id: string;
  buyer_name: string | null;
  currency: 'USD' | 'CDF' | null;
  allocated: string;
  used: string;
  remaining: string;
  alert: BudgetAlert;
}
export interface ApprovalRow {
  id: string;
  requested_by: string;
  currency: 'USD' | 'CDF';
  requested_price: string;
  max_price: string;
  justification: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  decision_reason: string | null;
  created_at: string;
  zone_id?: string | null;
  context?: { purchase_id?: string } | null;
}

const ALERT_TONE: Record<BudgetAlert, 'success' | 'warning' | 'danger' | 'info'> = {
  ok: 'success', low: 'warning', exhausted: 'danger', exceeded: 'danger', needs_allocation: 'info',
};
const fmt = formatAmount;

/** Tableau de bord adapté au profil (Prompt 3 §13) : seules les informations autorisées sont affichées. */
export default function HomeScreen() {
  const tr = t();
  const { session, active, memberships, setActiveCompany, can, companyId, userId } = useActiveCompany();
  const { unsent, isOnline, lastLog } = useSync();
  const [logoutBlocked, setLogoutBlocked] = useState(false);
  const [switching, setSwitching] = useState(false);
  const budgets = useCached<BudgetRow[]>(cacheKey(companyId, 'budgets'))?.value ?? [];
  const rules = useCached<PriceRule[]>(cacheKey(companyId, 'price_rules'))?.value ?? [];
  const approvals = useCached<ApprovalRow[]>(cacheKey(companyId, 'approvals'))?.value ?? [];
  const myPurchasesToday = useLocal((db) => db.getAllAsync<{ net_kg: string }>(
    "SELECT net_kg FROM purchases WHERE company_id = ? AND buyer_id = ? AND status IN ('validated','pending_approval') AND purchased_at >= ?",
    [companyId, userId, new Date(new Date().setHours(0, 0, 0, 0)).toISOString()]), [], [companyId, userId]);
  const name = (session?.user.user_metadata?.full_name as string | undefined) ?? session?.user.email ?? '';
  const go = (href: Href) => () => router.push(href);

  async function signOut() {
    // Ne jamais perdre une opération non synchronisée.
    if (unsent > 0) return setLogoutBlocked(true);
    await supabase.auth.signOut();
  }

  const isBuyer = can('purchases.create');
  const myBudgets = budgets.filter((b) => b.buyer_id === userId && b.currency);
  const myRule = selectPriceRule(rules, {
    currency: active.default_currency, userId, roleId: active.role_id, zoneId: null,
    date: new Date().toISOString().slice(0, 10),
  });
  const teamAlerts = budgets.filter((b) => b.buyer_id !== userId && b.alert !== 'ok');
  const todays = myPurchasesToday;
  const todayCount = todays.length;
  const todayKg = todays.reduce((acc, p) => acc.plus(dec(p.net_kg)), dec(0)).toFixed();
  const pendingApprovals = approvals.filter((a) => a.status === 'pending' && a.requested_by !== userId);

  return (
    <Screen>
      <Card>
        <Muted>{tr.home.welcome},</Muted>
        <Title>{name}</Title>
        <Text style={{ color: colors.text }}>
          {tr.home.company} : <Text style={{ fontWeight: '700' }}>{active.company_name}</Text> · {tr.company.types[active.company_type]}
        </Text>
        <Text style={{ color: colors.text }}>
          {tr.home.role} : <Text style={{ fontWeight: '700' }}>{active.role_name}</Text>
        </Text>
        <StatRow>
          <Tag label={tr.labels.companyStatus[active.company_status]} tone={active.company_status === 'active' ? 'success' : 'warning'} />
          {active.subscription_status ? (
            <Tag label={`Abonnement : ${tr.labels.subscription[active.subscription_status as keyof typeof tr.labels.subscription] ?? active.subscription_status}`}
                 tone={active.writable ? 'info' : 'danger'} />
          ) : null}
        </StatRow>
        {memberships.length > 1 ? (
          switching ? (
            <Choice value={companyId}
                    onChange={(id) => { void setActiveCompany(id); setSwitching(false); }}
                    options={memberships.map((m) => ({ value: m.company_id, label: `${m.company_name} (${m.role_name})` }))} />
          ) : (
            <Button label={tr.team.switchCompany} variant="link" onPress={() => setSwitching(true)} />
          )
        ) : null}
      </Card>

      {!active.writable ? <Banner kind="warning">{tr.labels.readOnly}</Banner> : null}
      {!isOnline ? <Banner kind="warning">{tr.sync.offlineHint}</Banner> : null}

      {isBuyer ? (
        <Card>
          <Subtitle>Mon activité d’achat</Subtitle>
          <StatRow>
            {myBudgets.length === 0 ? (
              <Stat label="Budget disponible" value="Aucun" tone="info" onPress={go('/budgets')} />
            ) : (
              myBudgets.map((b) => (
                <Stat key={b.currency} label={tr.labels.budgetAlert[budgetAlert({ amount: b.allocated, used: b.used })]}
                      value={fmt(b.remaining, b.currency)} tone={ALERT_TONE[b.alert]} onPress={go('/budgets')} />
              ))
            )}
            <Stat label="Prix maximal autorisé / kg" value={myRule ? fmt(myRule.maxPrice, myRule.currency) : '—'}
                  onPress={go('/prix')} />
            <Stat label="Opérations à synchroniser" value={String(unsent)} tone={unsent > 0 ? 'warning' : 'success'}
                  onPress={go('/synchronisation')} />
          </StatRow>
          <StatRow>
            <Stat label="Achats du jour" value={String(todayCount)} onPress={go('/achats')} />
            <Stat label="Quantité du jour" value={formatKg(todayKg)} onPress={go('/achats')} />
          </StatRow>
          <Button label="Nouvel achat" onPress={go('/achats/nouveau')} />
        </Card>
      ) : null}

      {can('budgets.read') || can('prices.approve') ? (
        <Card>
          <Subtitle>Supervision</Subtitle>
          <StatRow>
            {can('budgets.read') ? (
              <Stat label="Alertes de budget" value={String(teamAlerts.length)} tone={teamAlerts.length ? 'warning' : 'success'}
                    onPress={go('/budgets')} />
            ) : null}
            {can('prices.approve') ? (
              <Stat label="Approbations de prix en attente" value={String(pendingApprovals.length)}
                    tone={pendingApprovals.length ? 'warning' : 'success'} onPress={go('/prix')} />
            ) : null}
          </StatRow>
        </Card>
      ) : null}

      {can('finance.read') ? (
        <Card>
          <Subtitle>Finances</Subtitle>
          <Muted>Recettes, dépenses, caisses, banques, dettes, créances et paiements en attente : disponibles avec le module financier.</Muted>
        </Card>
      ) : null}

      {can('stock.read') ? (
        <Card>
          <Subtitle>Stocks</Subtitle>
          <Muted>Stock de vos dépôts, entrées, sorties, transferts et alertes : disponibles avec le module de stock.</Muted>
        </Card>
      ) : null}

      <Card>
        <Title>{tr.home.gestion}</Title>
        {can('purchases.read') || isBuyer ? <ListItem title="Achats de cacao" onPress={go('/achats')} /> : null}
        {can('suppliers.read') || can('suppliers.create') ? <ListItem title="Fournisseurs" onPress={go('/fournisseurs')} /> : null}
        {can('advances.manage') || can('purchases.read') ? <ListItem title="Avances aux fournisseurs" onPress={go('/avances')} /> : null}
        {can('reports.operational') || can('purchases.read') ? <ListItem title="Tableau de bord des achats" onPress={go('/achats/tableau')} /> : null}
        {can('drying.read') || can('drying.manage') || can('drying.close') ? <ListItem title="Séchage et lots" onPress={go('/sechage')} /> : null}
        {can('company.read') || can('company.update') ? <ListItem title={tr.team.company} onPress={go('/entreprise')} /> : null}
        {can('users.read') ? <ListItem title={tr.team.users} onPress={go('/utilisateurs')} /> : null}
        {can('roles.manage') || can('permissions.manage') ? <ListItem title={tr.team.roles} onPress={go('/roles')} /> : null}
        {can('zones.manage') || can('depots.manage') ? <ListItem title={tr.team.organisation} onPress={go('/organisation')} /> : null}
        {can('budgets.read') || can('budgets.manage') || isBuyer ? <ListItem title={tr.team.budgets} onPress={go('/budgets')} /> : null}
        {can('prices.manage') || can('prices.approve') || isBuyer ? <ListItem title={tr.team.prices} onPress={go('/prix')} /> : null}
        {can('exchange_rates.manage') || can('finance.read') ? <ListItem title={tr.home.rates} onPress={go('/taux')} /> : null}
        <ListItem title={tr.team.activity} onPress={go('/activite')} />
        <ListItem title={`${tr.home.sync}${unsent > 0 ? ` (${unsent} ${tr.sync.waiting})` : ''}`}
                  subtitle={lastLog ? `${tr.sync.lastRun} : ${new Date(lastLog.finishedAt).toLocaleString('fr-FR')}` : null}
                  onPress={go('/synchronisation')} />
      </Card>

      {can('intelligence.simulate') || can('intelligence.analyses') ? (
        <Card>
          <Title>{tr.home.intelligence}</Title>
          <Muted>{tr.home.comingSoon}</Muted>
        </Card>
      ) : null}

      {logoutBlocked ? <Banner kind="error">{tr.auth.unsyncedLogout}</Banner> : null}
      <Button label={tr.auth.signOut} variant="link" onPress={signOut} />
    </Screen>
  );
}
