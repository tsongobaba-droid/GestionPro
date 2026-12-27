import { budgetAlert, dec, selectPriceRule, unreadCount, type BudgetAlert, type PriceRule } from '@cacao/core';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { useActiveCompany } from '../../auth/session-context';
import { cacheKey } from '../../db/cache';
import { useCached } from '../../db/use-cached';
import { t } from '../../i18n';
import { useSync } from '../../sync/sync-context';
import { Banner, Button, Card, Choice, Muted, Screen, Stat, StatRow, Subtitle, Tag, Tile, TileGrid, Title } from '../../ui/components';
import { formatAmount, formatKg } from '../../ui/format';
import { useLocal } from '../../purchases/refs';
import { loadNotifications } from '../../notifications/store';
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
const nowDate = () => new Date();

/** Tableau de bord adapté au profil (Prompt 3 §13) : seules les informations autorisées sont affichées. */
export default function HomeScreen() {
  const tr = t();
  const { session, active, memberships, setActiveCompany, can, companyId, userId, mfaMissing, signOut: endSession } = useActiveCompany();
  const { unsent, isOnline, lastLog } = useSync();
  const [logoutBlocked, setLogoutBlocked] = useState(false);
  const [switching, setSwitching] = useState(false);
  const budgets = useCached<BudgetRow[]>(cacheKey(companyId, 'budgets'))?.value ?? [];
  const rules = useCached<PriceRule[]>(cacheKey(companyId, 'price_rules'))?.value ?? [];
  const approvals = useCached<ApprovalRow[]>(cacheKey(companyId, 'approvals'))?.value ?? [];
  const myPurchasesToday = useLocal((db) => db.getAllAsync<{ net_kg: string }>(
    "SELECT net_kg FROM purchases WHERE company_id = ? AND buyer_id = ? AND status IN ('validated','pending_approval') AND purchased_at >= ?",
    [companyId, userId, new Date(new Date().setHours(0, 0, 0, 0)).toISOString()]), [], [companyId, userId]);
  const notifs = useLocal((db) => loadNotifications(db, companyId, userId), { at: null, items: [] }, [companyId, userId]);
  const unread = unreadCount(notifs.items, nowDate());
  const criticalUnread = notifs.items.filter((n) => n.status === 'unread' && n.priority === 'critical').length;
  const name = (session?.user.user_metadata?.full_name as string | undefined) ?? session?.user.email ?? '';
  const go = (href: Href) => () => router.push(href);

  async function signOut() {
    // Ne jamais perdre une opération non synchronisée.
    if (unsent > 0) return setLogoutBlocked(true);
    await endSession();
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

      {mfaMissing ? <Button label="🔐 Votre entreprise exige la double vérification : l’activer" onPress={go('/securite')} /> : null}
      {!active.writable && !mfaMissing ? (
        <>
          <Banner kind="warning">{tr.labels.readOnly}</Banner>
          <Button label="💎 Voir mon abonnement" onPress={go('/abonnement')} />
        </>
      ) : null}
      {!isOnline ? <Banner kind="warning">{tr.sync.offlineHint}</Banner> : null}
      {criticalUnread ? (
        <Button label={`🚨 ${criticalUnread} alerte(s) critique(s) à lire`} onPress={go('/notifications')} />
      ) : null}

      {isBuyer ? (
        <Card>
          <Subtitle>Mon activité du jour</Subtitle>
          <StatRow>
            {myBudgets.length === 0 ? (
              <Stat label="Budget disponible" value="Aucun" tone="info" onPress={go('/budgets')} />
            ) : (
              myBudgets.map((b) => (
                <Stat key={b.currency} label={tr.labels.budgetAlert[budgetAlert({ amount: b.allocated, used: b.used })]}
                      value={fmt(b.remaining, b.currency)} tone={ALERT_TONE[b.alert]} onPress={go('/budgets')} />
              ))
            )}
            <Stat label="Prix max. / kg" value={myRule ? fmt(myRule.maxPrice, myRule.currency) : '—'} onPress={go('/prix')} />
          </StatRow>
          <StatRow>
            <Stat label="Achats du jour" value={String(todayCount)} onPress={go('/achats')} />
            <Stat label="Quantité du jour" value={formatKg(todayKg)} onPress={go('/achats')} />
          </StatRow>
        </Card>
      ) : null}

      <TileGrid>
        <Tile icon="🔔" label="Notifications" hint={unread ? `${unread} non lue(s)` : 'Alertes et rappels'} badge={unread ? String(unread) : null}
              tone={criticalUnread ? 'gold' : undefined} onPress={go('/notifications')} />
        {isBuyer ? <Tile icon="➕" label="Nouvel achat" hint="Acheter du cacao" tone="green" onPress={go('/achats/nouveau')} /> : null}
        {can('purchases.read') || isBuyer ? <Tile icon="🛒" label="Achats" hint="Liste et reçus" badge={todayCount ? String(todayCount) : null} onPress={go('/achats')} /> : null}
        {can('suppliers.read') || can('suppliers.create') ? <Tile icon="👥" label="Fournisseurs" hint="Planteurs, coopératives" onPress={go('/fournisseurs')} /> : null}
        {can('advances.manage') || can('purchases.read') ? <Tile icon="💵" label="Avances" hint="Argent avancé" onPress={go('/avances')} /> : null}
        {can('drying.read') || can('drying.manage') || can('drying.close') ? <Tile icon="☀️" label="Séchage" hint="Lots, humidité, rendement" onPress={go('/sechage')} /> : null}
        {['sales.read', 'sales.create', 'sales.validate', 'customers.manage', 'sales.deliveries', 'sales.payments'].some((p) => can(p)) ? <Tile icon="🤝" label="Ventes" hint="Clients, ventes, livraisons" tone="green" onPress={go('/ventes')} /> : null}
        {['finance.read', 'finance.balances', 'finance.payments', 'finance.expenses', 'finance.receipts', 'finance.cash', 'finance.banks', 'finance.mobile_money', 'finance.debts', 'finance.receivables', 'finance.close', 'finance.validate'].some((p) => can(p)) ? <Tile icon="🏦" label="Finance" hint="Caisses, dépenses, résultats" tone="gold" onPress={go('/finance')} /> : null}
        {isBuyer || ['staff.read', 'staff.performance', 'staff.payroll', 'staff.expenses', 'staff.commissions'].some((p) => can(p)) ? <Tile icon="🧑‍🌾" label="Personnel" hint={isBuyer && !can('staff.read') ? 'Mon espace acheteur' : 'Acheteurs, fonds, primes'} tone="green" onPress={go(isBuyer && !can('staff.read') ? '/personnel/mon-espace' : '/personnel')} /> : null}
        {['stock.read', 'stock.entries', 'stock.exits', 'stock.transfers', 'stock.inventory', 'stock.validate', 'transport.manage'].some((p) => can(p)) ? <Tile icon="🏬" label="Stocks" hint="Dépôts, transferts, transports" onPress={go('/stock')} /> : null}
        {['reports.dashboard', 'reports.operational', 'reports.financial', 'purchases.read', 'finance.read'].some((p) => can(p)) ? <Tile icon="📊" label="Tableau de bord" hint="Chiffres clés, analyses, rapports" onPress={go('/analyse')} /> : null}
        {['intelligence.simulate', 'intelligence.analyses', 'intelligence.recommendations'].some((p) => can(p)) ? <Tile icon="🧠" label="Intelligence" hint="Calculer avant d’acheter" tone="green" onPress={go('/intelligence')} /> : null}
        {can('budgets.read') || can('budgets.manage') || isBuyer ? <Tile icon="💰" label="Budgets" hint="Argent des acheteurs" badge={teamAlerts.length ? String(teamAlerts.length) : null} onPress={go('/budgets')} /> : null}
        {can('prices.manage') || can('prices.approve') || isBuyer ? <Tile icon="🏷️" label="Prix" hint="Prix maximum, approbations" badge={pendingApprovals.length ? String(pendingApprovals.length) : null} onPress={go('/prix')} /> : null}
        <Tile icon="🔄" label="Synchronisation" hint={lastLog ? `Dernière : ${new Date(lastLog.finishedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : 'Envoyer et recevoir'}
              badge={unsent > 0 ? String(unsent) : null} onPress={go('/synchronisation')} />
        <Tile icon="⚙️" label="Gestion" hint="Entreprise, équipe, taux" tone="gold" onPress={go('/gestion')} />
      </TileGrid>

      {logoutBlocked ? <Banner kind="error">{tr.auth.unsyncedLogout}</Banner> : null}
      <Button label={tr.auth.signOut} variant="link" onPress={signOut} />
    </Screen>
  );
}
