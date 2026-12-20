import { router } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { loginEmailFromIdentifier } from '@cacao/core';
import { authErrorMessage } from '../../auth/validation';
import { t } from '../../i18n';
import { supabase } from '../../lib/supabase';
import { Banner, Button, Card, Field, Muted, Screen, Title } from '../../ui/components';
import { colors } from '../../ui/theme';

export default function SignInScreen() {
  const tr = t();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string | null; password?: string | null }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    const login = loginEmailFromIdentifier(email);
    const e = {
      email: !email.trim() ? tr.common.required : login ? null : tr.identity.invalidIdentifier,
      password: password ? null : tr.common.required,
    };
    setErrors(e);
    if (e.email || e.password) return;
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.signInWithPassword({ email: login ?? '', password });
    setBusy(false);
    if (err) setError(authErrorMessage(err.message));
    // En cas de succès, la navigation change automatiquement (garde de session).
  }

  return (
    <Screen>
      <Text style={{ fontSize: 28, fontWeight: '800', color: colors.cacao, marginTop: 16 }}>{tr.appName}</Text>
      <Muted>{tr.tagline}</Muted>
      <Card>
        <Title>{tr.auth.signInTitle}</Title>
        {error ? <Banner kind="error">{error}</Banner> : null}
        <Field label={tr.identity.identifier} placeholder={tr.identity.identifierHint} value={email} onChangeText={setEmail}
               autoCapitalize="none" keyboardType="email-address" autoComplete="username" error={errors.email} />
        <Field label={tr.auth.password} value={password} onChangeText={setPassword} secureTextEntry
               autoComplete="password" error={errors.password} />
        <Button label={tr.auth.signIn} onPress={submit} loading={busy} />
        <Button label={tr.auth.forgot} variant="link" onPress={() => router.push('/mot-de-passe')} />
      </Card>
      <Button label={tr.auth.noAccount} variant="secondary" onPress={() => router.push('/inscription')} />
    </Screen>
  );
}
