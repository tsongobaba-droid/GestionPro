import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useState } from 'react';
import { Linking, Text } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import { validatePassword } from '../../../auth/validation';
import { useAction, useRpc } from '../../../billing/components';
import { friendlyError, rpc } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import { useRemote } from '../../../lib/use-remote';
import { askUnlock, phoneCanLock } from '../../../security/app-lock';
import { KEYS, kvGet, kvPut } from '../../../security/local';
import type { CompanySecurity, DeviceRow } from '../../../security/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Field, ListItem, Muted, OnlineOnly, Screen, Subtitle, Tag, Toggle } from '../../../ui/components';
import { formatDateTime } from '../../../ui/format';
import { colors } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Sécurité de mon compte : verrouillage, double vérification, mot de passe, appareils (Prompt 14 §3, §7). */
export default function SecurityScreen() {
  const { companyId, can, policy } = useActiveCompany();
  const { isOnline } = useSync();
  const settings = useRpc<CompanySecurity>('company_security', { p_company: companyId });
  return (
    <Screen>
      <LockCard required={policy.app_lock_required} minutes={policy.app_lock_minutes} />
      {!isOnline ? <OnlineOnly /> : (
        <>
          {settings.error ? <Banner kind="error">{settings.error}</Banner> : null}
          {settings.data?.mfa_missing ? <Banner kind="warning">Votre entreprise exige la double vérification pour votre rôle. Activez-la ci-dessous pour continuer à enregistrer.</Banner> : null}
          <MfaCard />
          <PasswordCard companyId={companyId} />
          <Devices companyId={companyId} manage={can('devices.manage')} />
          <Card>
            <Subtitle>Entreprise et données</Subtitle>
            <Button label="🏢 Règles de sécurité de l’entreprise" variant="secondary" onPress={() => router.push('/securite/entreprise')} />
            {settings.data?.is_owner ? <Button label="📦 Mes données : exporter, corriger, fermer" variant="secondary" onPress={() => router.push('/securite/donnees')} /> : null}
          </Card>
        </>
      )}
      <Button label="Politique de confidentialité" variant="link" onPress={() => router.push('/legal/privacy')} />
      <Button label="Conditions d’utilisation" variant="link" onPress={() => router.push('/legal/terms')} />
    </Screen>
  );
}

function LockCard({ required, minutes }: { required: boolean; minutes: number }) {
  const db = useSQLiteContext();
  const [on, setOn] = useState(false);
  const [possible, setPossible] = useState(true);
  const act = useAction();
  useEffect(() => {
    let alive = true;
    void Promise.all([kvGet<boolean>(db, KEYS.lock, false), phoneCanLock()]).then(([v, p]) => {
      if (alive) { setOn(v); setPossible(p); }
    });
    return () => {
      alive = false;
    };
  }, [db]);
  const change = (v: boolean) => act.run(async () => {
    // L'empreinte est demandée aussi pour retirer le verrouillage.
    if (!(await askUnlock())) throw new Error('Déverrouillage annulé.');
    await kvPut(db, KEYS.lock, v);
    setOn(v);
  }, v ? 'Verrouillage activé.' : 'Verrouillage désactivé.');
  return (
    <Card>
      <Subtitle>🔒 Verrouiller l’application</Subtitle>
      {!possible ? <Banner kind="warning">Activez d’abord un code ou une empreinte dans les réglages de votre téléphone.</Banner> : null}
      <Toggle label="Demander l’empreinte ou le code du téléphone" value={required || on} onChange={(v) => void change(v)} disabled={required || !possible}
              hint={required ? 'Exigé par votre entreprise.' : `À l’ouverture et après ${minutes} minute(s) d’absence. Marche sans Internet.`} />
      {act.banner}
    </Card>
  );
}

function MfaCard() {
  const load = useCallback(async () => {
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) throw new Error(friendlyError(error.message));
    return data.all.map((f) => ({ id: f.id, verified: f.status === 'verified' }));
  }, []);
  const factors = useRemote(load, null as { id: string; verified: boolean }[] | null);
  const act = useAction(factors.reload);
  const [enroll, setEnroll] = useState<{ id: string; secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [removing, setRemoving] = useState(false);
  const active = factors.data?.find((f) => f.verified);

  const start = () => act.run(async () => {
    // Une activation commencée puis abandonnée est nettoyée.
    for (const f of factors.data ?? []) if (!f.verified) await supabase.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Téléphone', issuer: 'CACAO PROFIT' });
    if (error) throw new Error(friendlyError(error.message));
    setEnroll({ id: data.id, secret: data.totp.secret, uri: data.totp.uri });
  }, 'Ajoutez maintenant le compte dans votre application d’authentification.');
  const confirm = () => act.run(async () => {
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: enroll!.id, code });
    if (error) throw new Error('Code incorrect ou expiré. Attendez le code suivant puis réessayez.');
    await rpc('mfa_changed');
    setEnroll(null);
    setCode('');
  }, 'Double vérification activée. Le code sera demandé à chaque nouvelle connexion.');
  const remove = () => act.run(async () => {
    const { error } = await supabase.auth.mfa.unenroll({ factorId: active!.id });
    if (error) throw new Error(friendlyError(error.message));
    await supabase.auth.refreshSession();
    await rpc('mfa_changed');
    setRemoving(false);
  }, 'Double vérification retirée.');
  const open = () => act.run(async () => {
    await Linking.openURL(enroll!.uri).catch(() => {
      throw new Error('Aucune application d’authentification trouvée : installez Google Authenticator, puis réessayez.');
    });
  }, 'Compte ajouté ? Revenez ici avec le code.');

  return (
    <Card>
      <Subtitle>🔐 Double vérification</Subtitle>
      <Tag label={active ? 'Activée' : 'Désactivée'} tone={active ? 'success' : 'warning'} />
      <Muted>Un code à 6 chiffres est demandé en plus du mot de passe. Conseillé pour le propriétaire, les administrateurs et la finance.</Muted>
      {act.banner}
      {!active && !enroll ? <Button label="Activer" onPress={() => void start()} loading={act.busy} disabled={!factors.data} /> : null}
      {enroll ? (
        <>
          <Muted>1. Installez Google Authenticator. 2. Touchez le bouton ci-dessous, ou recopiez cette clé dans l’application :</Muted>
          <Text selectable style={{ color: colors.text, fontWeight: '700', fontSize: 16, letterSpacing: 1 }}>{enroll.secret}</Text>
          <Muted>Notez cette clé sur papier et gardez-la en lieu sûr : elle permet de retrouver vos codes si vous perdez le téléphone.</Muted>
          <Button label="Ajouter à mon application" variant="secondary" onPress={() => void open()} />
          <Field label="3. Code à 6 chiffres affiché" value={code} onChangeText={(v) => setCode(v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={6} />
          <Button label="Confirmer l’activation" onPress={() => void confirm()} loading={act.busy} disabled={code.length !== 6} />
          <Button label="Annuler" variant="link" onPress={() => setEnroll(null)} />
        </>
      ) : null}
      {active && !removing ? <Button label="Retirer la double vérification" variant="link" onPress={() => setRemoving(true)} /> : null}
      {removing ? (
        <>
          <Banner kind="warning">Votre compte ne sera plus protégé que par le mot de passe.</Banner>
          <Button label="Oui, retirer" variant="secondary" onPress={() => void remove()} loading={act.busy} />
          <Button label="Garder la protection" variant="link" onPress={() => setRemoving(false)} />
        </>
      ) : null}
    </Card>
  );
}

function PasswordCard({ companyId }: { companyId: string }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const act = useAction();
  const save = () => act.run(async () => {
    const bad = validatePassword(password);
    if (bad) throw new Error(bad);
    if (password !== again) throw new Error('Les deux mots de passe sont différents.');
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw new Error(/same|different from the old/i.test(error.message) ? 'Choisissez un mot de passe différent de l’ancien.' : friendlyError(error.message));
    await rpc('sessions_close', { p_company: companyId });
    setPassword('');
    setAgain('');
    setOpen(false);
  }, 'Mot de passe changé. Vos autres appareils ont été déconnectés.');
  return (
    <Card>
      <Subtitle>Mot de passe</Subtitle>
      {act.banner}
      {!open ? <Button label="Changer mon mot de passe" variant="secondary" onPress={() => setOpen(true)} /> : (
        <>
          <Field label="Nouveau mot de passe (8 caractères minimum)" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" />
          <Field label="Répéter le mot de passe" value={again} onChangeText={setAgain} secureTextEntry autoComplete="new-password" />
          <Button label="Enregistrer" onPress={() => void save()} loading={act.busy} />
          <Button label="Annuler" variant="link" onPress={() => setOpen(false)} />
        </>
      )}
    </Card>
  );
}

function Devices({ companyId, manage }: { companyId: string; manage: boolean }) {
  const { userId } = useActiveCompany();
  const list = useRpc<DeviceRow[]>('company_devices', { p_company: companyId });
  const act = useAction(list.reload);
  const [target, setTarget] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  return (
    <Card>
      <Subtitle>{manage ? '📱 Appareils de l’équipe' : '📱 Mes appareils'}</Subtitle>
      <Muted>Téléphone perdu ou volé ? Révoquez-le : il ne peut plus ni lire ni envoyer de données. Changez aussi le mot de passe.</Muted>
      {list.error ? <Banner kind="error">{list.error}</Banner> : null}
      {act.banner}
      {(list.data ?? []).map((d) => (
        <Card key={d.id}>
          <ListItem title={`${d.label ?? 'Téléphone'}${d.current ? ' (celui-ci)' : ''}`} subtitle={`${d.user_id === userId ? 'Moi' : d.user_name} · vu le ${formatDateTime(d.last_seen_at)}${d.revoke_reason ? ` · ${d.revoke_reason}` : ''}`}
                    right={<Tag label={d.revoked_at ? 'Révoqué' : d.connected ? 'Connecté' : 'Déconnecté'} tone={d.revoked_at ? 'danger' : d.connected ? 'success' : 'neutral'} />} />
          {target === d.id ? (
            <>
              <Field label="Motif (ex. téléphone volé)" value={reason} onChangeText={setReason} maxLength={200} />
              <Button label="Révoquer cet appareil" loading={act.busy} disabled={reason.trim().length < 3}
                      onPress={() => void act.run(() => rpc('device_revoke', { p_company: companyId, p_device: d.id, p_reason: reason })).then((ok) => { if (ok) { setTarget(null); setReason(''); } })} />
              <Button label="Annuler" variant="link" onPress={() => setTarget(null)} />
            </>
          ) : d.revoked_at ? (manage ? <Button label="Autoriser de nouveau" variant="link" onPress={() => void act.run(() => rpc('device_restore', { p_company: companyId, p_device: d.id }))} /> : null)
            : d.current ? null : <Button label="Révoquer" variant="link" onPress={() => setTarget(d.id)} />}
        </Card>
      ))}
      <Button label="Déconnecter tous mes autres appareils" variant="secondary" loading={act.busy} onPress={() => void act.run(() => rpc('sessions_close', { p_company: companyId }))} />
    </Card>
  );
}
