import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { addFailure, loginEmailFromIdentifier, loginWaitSeconds, NO_ATTEMPTS } from '@cacao/core';
import { authErrorMessage } from '../../auth/validation';
import { t } from '../../i18n';
import { supabase } from '../../lib/supabase';
import { KEYS, kvGet, kvPut, readAttempts } from '../../security/local';
import { Banner, Button, Card, Field, Muted, Screen, Title } from '../../ui/components';
import { Wordmark } from '../../ui/logo';

const nowDate = () => new Date();

export default function SignInScreen() {
  const db = useSQLiteContext();
  const [notice, setNotice] = useState<string | null>(null);
  const tr = t();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string | null; password?: string | null }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Message laissé par une déconnexion à distance.
  useEffect(() => {
    let alive = true;
    void kvGet<string | null>(db, KEYS.notice, null).then((n) => {
      if (alive) setNotice(n);
    });
    return () => {
      alive = false;
    };
  }, [db]);

  async function submit() {
    const login = loginEmailFromIdentifier(email);
    const e = {
      email: !email.trim() ? tr.common.required : login ? null : tr.identity.invalidIdentifier,
      password: password ? null : tr.common.required,
    };
    setErrors(e);
    if (e.email || e.password) return;
    // Essais répétés : attente croissante sur ce téléphone, en plus de la limite du serveur.
    const attempts = await readAttempts(db);
    const wait = loginWaitSeconds(attempts, nowDate());
    if (wait > 0) return setError(`Trop d’essais. Réessayez dans ${wait > 90 ? `${Math.ceil(wait / 60)} minutes` : `${wait} secondes`}.`);
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.signInWithPassword({ email: login ?? '', password });
    setBusy(false);
    if (err) {
      setError(authErrorMessage(err.message));
      if (err.message.toLowerCase().includes('invalid login credentials')) {
        await kvPut(db, KEYS.attempts, addFailure(attempts, nowDate()));
        void supabase.rpc('login_failed', { p_login: login });
      }
      return;
    }
    await kvPut(db, KEYS.attempts, NO_ATTEMPTS);
    await kvPut(db, KEYS.notice, null);
    // En cas de succès, la navigation change automatiquement (garde de session).
  }

  return (
    <Screen noHeader>
      <View style={{ alignItems: 'center', gap: 6, paddingVertical: 20 }}>
        <Wordmark size={68} signature />
        <Muted>{tr.tagline}</Muted>
      </View>
      <Card>
        <Title>{tr.auth.signInTitle}</Title>
        {notice && !error ? <Banner kind="warning">{notice}</Banner> : null}
        {error ? <Banner kind="error">{error}</Banner> : null}
        <Field label={tr.identity.identifier} placeholder={tr.identity.identifierHint} value={email} onChangeText={setEmail}
               autoCapitalize="none" keyboardType="email-address" autoComplete="username" error={errors.email} />
        <Field label={tr.auth.password} value={password} onChangeText={setPassword} secureTextEntry
               autoComplete="password" error={errors.password} />
        <Button label={tr.auth.signIn} onPress={submit} loading={busy} />
        <Button label={tr.auth.forgot} variant="link" onPress={() => router.push('/mot-de-passe')} />
      </Card>
      <Button label={tr.auth.noAccount} variant="secondary" onPress={() => router.push('/inscription')} />
      <Button label="Confidentialité" variant="link" onPress={() => router.push('/legal/privacy')} />
    </Screen>
  );
}
