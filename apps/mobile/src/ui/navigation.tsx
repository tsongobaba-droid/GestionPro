import { activeTab, quickActionsFor, tabsFor, unreadCount } from '@cacao/core';
import { router, usePathname, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useActiveCompany } from '../auth/session-context';
import { tx } from '../i18n/translate';
import { loadNotifications } from '../notifications/store';
import { useLocal } from '../purchases/refs';
import { ConnectionBadge } from './components';
import { Icon } from './icon';
import { Sheet } from './pickers';
import { colors, font, radius, shadow, spacing, TOUCH } from './theme';

const nowDate = () => new Date();
export function useUnread() {
  const { companyId, userId } = useActiveCompany();
  const notifs = useLocal((db) => loadNotifications(db, companyId, userId), { at: null, items: [] }, [companyId, userId]);
  return { unread: unreadCount(notifs.items, nowDate()), critical: notifs.items.filter((n) => n.status === 'unread' && n.priority === 'critical'), items: notifs.items };
}

/** À droite du titre : état de connexion et notifications, sur tous les écrans. */
export function HeaderActions() {
  const { unread } = useUnread();
  const path = usePathname();
  const showHelp = path !== '/' && !/^\/(aide|assistance|kts)(\/|$)/.test(path);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
      <ConnectionBadge compact />
      {showHelp ? (
        <Pressable accessibilityRole="button" accessibilityLabel={tx('Aide de cet écran')} onPress={() => router.push(`/aide?ecran=${encodeURIComponent(path)}`)} style={styles.bell}>
          <Icon name="circle-help" color={colors.white} />
        </Pressable>
      ) : null}
      <Pressable accessibilityRole="button" accessibilityLabel={`${tx('Notifications')}${unread ? `, ${unread}` : ''}`} onPress={() => router.push('/notifications')} style={styles.bell}>
        <Icon name="bell" color={colors.white} />
        {unread ? <View style={styles.bellBadge}><Text style={{ color: colors.white, fontSize: 11, fontWeight: '800' }}>{unread > 99 ? '99+' : unread}</Text></View> : null}
      </Pressable>
    </View>
  );
}

/** « Nouvelle opération » : les saisies fréquentes à deux touches de l'accueil, selon les droits de la personne. */
export function QuickActions() {
  const { can, active } = useActiveCompany();
  const [open, setOpen] = useState(false);
  const actions = active.writable ? quickActionsFor(can) : [];
  if (!actions.length) return null;
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={tx('Nouvelle opération')} onPress={() => setOpen(true)} style={({ pressed }) => [styles.plus, pressed && { opacity: 0.85 }]}>
        <Icon name="plus" size={26} color={colors.white} width={2.6} />
        <Text style={{ color: colors.white, fontWeight: '800', fontSize: font.large }}>{tx('Nouvelle opération')}</Text>
      </Pressable>
      <Sheet visible={open} title="Que voulez-vous enregistrer ?" onClose={() => setOpen(false)}>
        <View style={styles.actions}>
          {actions.map((a) => (
            <Pressable key={a.key} accessibilityRole="button" onPress={() => { setOpen(false); router.push(a.href as Href); }} style={({ pressed }) => [styles.action, pressed && { backgroundColor: colors.cacaoSoft }]}>
              <View style={styles.actionIcon}><Icon name={a.icon} size={26} color={colors.white} /></View>
              <Text style={{ color: colors.text, fontSize: font.body, fontWeight: '600', textAlign: 'center' }}>{tx(a.label)}</Text>
            </Pressable>
          ))}
        </View>
      </Sheet>
    </>
  );
}

/** Barre du bas : cinq onglets adaptés au rôle. */
export function BottomBar() {
  const { can } = useActiveCompany();
  const path = usePathname();
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    // Le clavier prend la moitié de l'écran : la barre s'efface pendant la saisie.
    const a = Keyboard.addListener('keyboardDidShow', () => setTyping(true));
    const b = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => { a.remove(); b.remove(); };
  }, []);
  const tabs = tabsFor(can);
  const current = activeTab(tabs, path);
  if (typing) return null;
  const go = (href: string) => (href === '/' ? router.dismissTo('/') : router.navigate(href as Href));
  const tab = (t: (typeof tabs)[number]) => {
    const on = t.key === current;
    return (
      <Pressable key={t.key} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={tx(t.label)} onPress={() => go(t.href)} style={styles.tab}>
        <View style={[styles.tabIcon, on && { backgroundColor: colors.cacaoSoft }]}><Icon name={t.icon} size={22} color={on ? colors.cacao : colors.muted} width={on ? 2.4 : 2} /></View>
        <Text style={{ fontSize: 12, fontWeight: on ? '700' : '500', letterSpacing: on ? -0.2 : 0, color: on ? colors.cacao : colors.muted }} numberOfLines={1} maxFontSizeMultiplier={1.2}>{tx(t.label)}</Text>
      </Pressable>
    );
  };
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.bar}>
      <View accessibilityRole="tablist" style={styles.tabs}>
        {tabs.map(tab)}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: colors.white, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, ...shadow },
  tabs: { flexDirection: 'row', width: '100%', maxWidth: 720, alignSelf: 'center' },
  tab: { flex: 1, minHeight: 58, alignItems: 'center', justifyContent: 'center', gap: 2, paddingVertical: 6 },
  tabIcon: { width: 52, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  plus: { minHeight: 58, borderRadius: radius.md, backgroundColor: colors.green, flexDirection: 'row', gap: spacing.sm, alignItems: 'center', justifyContent: 'center', ...shadow },
  bell: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  bellBadge: { position: 'absolute', top: 6, right: 4, minWidth: 20, height: 20, borderRadius: 10, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', padding: spacing.md, columnGap: '3%', rowGap: spacing.sm },
  action: { width: '31.3%', minHeight: 108, borderRadius: 16, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.sm },
  actionIcon: { width: 54, height: 54, borderRadius: 27, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' },
});
