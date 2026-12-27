import { allowed, homeProfile, MENU, type BudgetAlert } from '@cacao/core';
import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useActiveCompany } from '../../auth/session-context';
import { cacheKey } from '../../db/cache';
import { useCached } from '../../db/use-cached';
import { BuyerHome, DepotHome, ManagerHome } from '../../home/sections';
import { HOME_CACHE, type HomeSummary } from '../../home/store';
import { t } from '../../i18n';
import { tx } from '../../i18n/translate';
import { useSync } from '../../sync/sync-context';
import { Banner, Button, Card, ListItem, Muted, Screen, Subtitle, Tile, TileGrid } from '../../ui/components';
import { Icon } from '../../ui/icon';
import { QuickActions, useUnread } from '../../ui/navigation';
import { UpdateNotice } from '../../ui/update-notice';
import { colors, font, radius, shadow, spacing } from '../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../ui/error-screen';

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

const SHORTCUTS: Record<ReturnType<typeof homeProfile>, readonly string[]> = {
  manager: ['purchases', 'suppliers', 'drying', 'stock', 'sales', 'finance'], finance: ['finance', 'expenses', 'debts', 'receivables', 'sales', 'reports'],
  buyer: ['purchases', 'suppliers', 'advances', 'myspace'], depot: ['stock', 'transfers', 'transport', 'drying'], viewer: ['company', 'notifications'],
};
const greeting = () => (new Date().getHours() < 17 ? 'Bonjour' : 'Bonsoir');

/** Accueil adapté au profil (Prompt 15 §4) : l'essentiel d'abord, seulement ce que la personne a le droit de voir. */
export default function HomeScreen() {
  const { session, active, can, companyId, userId, mfaMissing } = useActiveCompany();
  const { isOnline, sync, connection } = useSync();
  const { items } = useUnread();
  const cached = useCached<HomeSummary>(cacheKey(companyId, HOME_CACHE));
  const approvals = (useCached<ApprovalRow[]>(cacheKey(companyId, 'approvals'))?.value ?? []).filter((a) => a.status === 'pending' && a.requested_by !== userId);
  const profile = homeProfile(can);
  const name = (session?.user.user_metadata?.full_name as string | undefined) ?? '';
  const go = (href: string) => () => router.push(href as Href);
  const urgent = items.filter((n) => n.status === 'unread' && (n.priority === 'important' || n.priority === 'critical'));
  const important = urgent.slice(0, 3);
  const shortcuts = SHORTCUTS[profile].map((k) => MENU.find((m) => m.key === k)).filter((m) => m !== undefined && allowed(m, can));
  return (
    <Screen onRefresh={isOnline ? () => void sync('manual') : undefined} refreshing={connection === 'syncing'}>
      <View>
        <Text style={{ color: colors.text, fontSize: font.title, fontWeight: '800' }}>{tx(greeting())}{name ? `, ${name.split(' ')[0]}` : ''}</Text>
        <Muted>{active.company_name} · {active.role_name}</Muted>
      </View>

      <QuickActions />
      <UpdateNotice />

      {mfaMissing ? <Button label="🔐 Activer la double vérification exigée par l’entreprise" onPress={go('/securite')} /> : null}
      {!active.writable && !mfaMissing ? (
        <>
          <Banner kind="warning">{t().labels.readOnly}</Banner>
          <Button label="💎 Voir mon abonnement" onPress={go('/abonnement')} />
        </>
      ) : null}
      {!isOnline ? <Banner kind="info">{t().sync.offlineHint}</Banner> : null}

      {important.length || approvals.length ? (
        <Card>
          <Subtitle>À voir maintenant</Subtitle>
          {approvals.length && can('prices.approve') ? <ListItem icon="tag" title={`${approvals.length} ${tx('prix à approuver')}`} onPress={go('/prix')} /> : null}
          {important.map((n) => <ListItem key={n.id} icon={n.priority === 'critical' ? 'siren' : 'triangle-alert'} title={n.title} subtitle={n.body.length > 90 ? `${n.body.slice(0, 88)}…` : n.body} onPress={go(`/notifications/${n.id}`)} />)}
          {urgent.length > 3 ? <Button label="Voir toutes les alertes" variant="link" onPress={go('/notifications')} /> : null}
        </Card>
      ) : null}

      {profile === 'buyer' ? <BuyerHome /> : profile === 'depot' ? <DepotHome s={cached?.value ?? null} at={cached?.at ?? null} />
        : profile === 'viewer' ? <Card><Muted>Votre rôle permet seulement de consulter les informations générales de l’entreprise.</Muted></Card>
          : <ManagerHome s={cached?.value ?? null} at={cached?.at ?? null} />}

      <Subtitle>Accès rapides</Subtitle>
      <TileGrid>
        {shortcuts.map((m) => (m ? <Tile key={m.key} icon={m.icon} label={m.label} hint={m.hint} onPress={go(m.href)} /> : null))}
      </TileGrid>
      <Space icon="layout-grid" title="CACAO PROFIT GESTION" text="Toutes les opérations, par catégorie" color={colors.cacao} onPress={go('/operations')} />
      {['intelligence.simulate', 'intelligence.analyses', 'intelligence.recommendations'].some((p) => can(p))
        ? <Space icon="brain" title="CACAO PROFIT INTELLIGENCE" text="Calculer et décider avant d’acheter" color={colors.green} onPress={go('/intelligence')} /> : null}
    </Screen>
  );
}

/** Les deux espaces de l'application (Prompt 15 §3) : mêmes données, deux usages. */
function Space({ icon, title, text, color, onPress }: { icon: string; title: string; text: string; color: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${title}. ${tx(text)}`} onPress={onPress} style={({ pressed }) => [styles.space, { backgroundColor: color }, pressed && { opacity: 0.85 }]}>
      <Icon name={icon} size={30} color={colors.white} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.white, fontWeight: '800', fontSize: font.body }}>{title}</Text>
        <Text style={{ color: colors.white, fontSize: font.small + 1 }}>{tx(text)}</Text>
      </View>
      <Icon name="chevron-right" color={colors.white} />
    </Pressable>
  );
}
const styles = StyleSheet.create({
  space: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderRadius: radius.md, padding: spacing.lg, minHeight: 76, ...shadow },
});
