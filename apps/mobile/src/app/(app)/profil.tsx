import Constants from 'expo-constants';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useActiveCompany } from '../../auth/session-context';
import type { PlatformMe } from '../../billing/admin';
import { useAction, useRpc } from '../../billing/components';
import { t } from '../../i18n';
import { LOCALES } from '../../i18n/translate';
import { friendlyError, rpc } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { useRemote } from '../../lib/use-remote';
import { useSync } from '../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Subtitle, Tag } from '../../ui/components';
import { Wordmark } from '../../ui/logo';
import { colors, font, spacing } from '../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../ui/error-screen';

interface Profile { full_name: string | null; phone: string | null; locale: string; avatar_path: string | null; url: string | null }

/** Profil et paramètres (Prompt 15 §13) : tout ce qui concerne la personne, au même endroit. */
export default function ProfileScreen() {
  const { session, userId, active, memberships, companyId, setActiveCompany, signOut } = useActiveCompany();
  const { isOnline, unsent } = useSync();
  const me = useRpc<PlatformMe>('platform_me').data;
  const [editing, setEditing] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const load = useCallback(async (): Promise<Profile> => {
    const { data, error } = await supabase.from('profiles').select('full_name, phone, locale, avatar_path').eq('id', userId).single();
    if (error) throw new Error(friendlyError(error.message));
    const p = data as Omit<Profile, 'url'>;
    const url = p.avatar_path ? (await supabase.storage.from('avatars').createSignedUrl(p.avatar_path, 3600)).data?.signedUrl ?? null : null;
    return { ...p, url };
  }, [userId]);
  const remote = useRemote(load, null as Profile | null);
  const p = remote.data;
  const name = p?.full_name ?? (session?.user.user_metadata?.full_name as string | undefined) ?? '';
  const login = session?.user.email ?? '';
  const go = (href: string) => () => router.push(href as Href);
  return (
    <Screen>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.lg }}>
          <Avatar name={name} url={p?.url ?? null} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: colors.text, fontSize: font.title - 2, fontWeight: '800' }}>{name || '—'}</Text>
            <Muted>{login.endsWith('.invalid') ? `+${login.split('@')[0]}` : login}</Muted>
            <Tag label={active.role_name} />
          </View>
        </View>
        {p && !editing ? <Button label="📝 Modifier mes informations" variant="secondary" onPress={() => setEditing(true)} disabled={!isOnline} /> : null}
        {p && editing ? <Edit p={p} userId={userId} done={() => { setEditing(false); remote.reload(); }} /> : null}
      </Card>

      <Card>
        <Subtitle>Mon entreprise</Subtitle>
        <ListItem icon="building-2" title={active.company_name} subtitle={t().company.types[active.company_type]} onPress={go('/entreprise')} />
        {memberships.length > 1 ? (
          <>
            <Muted>Changer d’entreprise :</Muted>
            <Choice value={companyId} onChange={(id) => void setActiveCompany(id)} options={memberships.map((m) => ({ value: m.company_id, label: m.company_name }))} />
          </>
        ) : null}
        <ListItem icon="settings" title="Gestion de l’entreprise" subtitle="Équipe, rôles, zones, taux" onPress={go('/gestion')} />
        <ListItem icon="gem" title="Abonnement" subtitle={active.subscription_status ? t().labels.subscription[active.subscription_status as keyof ReturnType<typeof t>['labels']['subscription']] : null} onPress={go('/abonnement')} />
      </Card>

      <Card>
        <Subtitle>Mon compte</Subtitle>
        <ListItem icon="shield-check" title="Sécurité et appareils" subtitle="Mot de passe, verrouillage, téléphones connectés" onPress={go('/securite')} />
        <ListItem icon="bell" title="Préférences de notification" subtitle="Ce que je reçois, heures calmes" onPress={go('/notifications/preferences')} />
        <ListItem icon="refresh-cw" title="Synchronisation" subtitle={unsent ? `${unsent} opération(s) en attente d’envoi` : 'Tout est envoyé'} onPress={go('/synchronisation')} />
        <ListItem icon="languages" title="Langue" subtitle={LOCALES.filter((l) => l.ready).map((l) => l.label).join(', ')} />
      </Card>

      <Card>
        <Subtitle>Aide et informations</Subtitle>
        <ListItem icon="life-buoy" title="Aide et assistance" subtitle="Questions fréquentes, nous joindre" onPress={go('/aide')} />
        <ListItem icon="file-text" title="Conditions d’utilisation" onPress={go('/legal/terms')} />
        <ListItem icon="file-text" title="Politique de confidentialité" onPress={go('/legal/privacy')} />
      </Card>

      {me?.permissions.length ? <Card><ListItem icon="crown" title="Espace KING TECH" subtitle="Clients, prix, paiements, sécurité" right={me.alerts ? <Tag label={String(me.alerts)} tone="danger" /> : undefined} onPress={go('/kts')} /></Card> : null}

      {blocked ? <Banner kind="error">{t().auth.unsyncedLogout}</Banner> : null}
      {unsent > 0 ? <Button label="Se déconnecter" variant="secondary" onPress={() => setBlocked(true)} />
        : <Button label="Se déconnecter" variant="secondary" confirm="Voulez-vous vous déconnecter de ce téléphone ? Il faudra Internet pour vous reconnecter." onPress={() => void signOut()} />}
      <View style={{ alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.md }}>
        <Wordmark size={40} signature />
        <Muted>Version {Constants.expoConfig?.version ?? ''}</Muted>
      </View>
    </Screen>
  );
}

function Avatar({ name, url }: { name: string; url: string | null }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('');
  if (url) return <Image source={{ uri: url }} style={{ width: 76, height: 76, borderRadius: 38 }} contentFit="cover" accessibilityLabel="Photo de profil" />;
  return (
    <View style={{ width: 76, height: 76, borderRadius: 38, backgroundColor: colors.cacao, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: colors.white, fontSize: 28, fontWeight: '800' }}>{initials || '?'}</Text>
    </View>
  );
}

function Edit({ p, userId, done }: { p: Profile; userId: string; done: () => void }) {
  const [name, setName] = useState(p.full_name ?? '');
  const [phone, setPhone] = useState(p.phone ?? '');
  const [avatar, setAvatar] = useState(p.avatar_path);
  const act = useAction();
  const photo = () => act.run(async () => {
    const res = await ImagePicker.launchImageLibraryAsync({ quality: 0.4, allowsEditing: true, aspect: [1, 1] });
    const a = res.assets?.[0];
    if (res.canceled || !a) return 'Aucune photo choisie.';
    const type = a.mimeType ?? 'image/jpeg';
    const path = `${userId}/${Date.now()}.${type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg'}`;
    const up = await supabase.storage.from('avatars').upload(path, await (await fetch(a.uri)).arrayBuffer(), { contentType: type });
    if (up.error) throw new Error(/size|large/i.test(up.error.message) ? 'Photo trop lourde : choisissez-en une plus petite.' : friendlyError(up.error.message));
    setAvatar(path);
    return 'Photo ajoutée. Touchez « Enregistrer ».';
  });
  const save = () => act.run(async () => {
    await rpc('profile_save', { p_full_name: name, p_phone: phone, p_locale: p.locale || 'fr', p_avatar: avatar });
    await supabase.auth.updateUser({ data: { full_name: name.trim() } });
    if (p.avatar_path && p.avatar_path !== avatar) await supabase.storage.from('avatars').remove([p.avatar_path]);
  }, 'Profil enregistré.').then((ok) => { if (ok) done(); });
  return (
    <>
      <Field label="Nom complet" value={name} onChangeText={setName} autoComplete="name" maxLength={120} />
      <Field label="Téléphone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" maxLength={20} />
      <Button label="📷 Choisir une photo (facultatif)" variant="secondary" onPress={() => void photo()} disabled={act.busy} />
      {avatar ? <Button label="Retirer la photo" variant="link" onPress={() => setAvatar(null)} /> : null}
      {act.banner}
      <Button label="Enregistrer" onPress={() => void save()} loading={act.busy} disabled={name.trim().length < 2} />
      <Button label="Annuler" variant="link" onPress={done} />
    </>
  );
}
