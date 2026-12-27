import { router } from 'expo-router';
import { useState } from 'react';
import { authErrorMessage, validateEmail, validatePassword } from '../../auth/validation';
import { t } from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LEGAL_VERSION } from '../../security/legal';
import { Banner, Button, Card, Field, Muted, Screen, Title } from '../../ui/components';

export default function SignUpScreen() {
  const tr = t();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit() {
    const e = {
      fullName: fullName.trim().length >= 2 ? null : tr.common.required,
      email: validateEmail(email),
      password: validatePassword(password),
    };
    setErrors(e);
    if (e.fullName || e.email || e.password) return;
    setBusy(true);
    setError(null);
    const { data, error: err } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { full_name: fullName.trim() } },
    });
    setBusy(false);
    if (err) return setError(authErrorMessage(err.message));
    // Si la confirmation d'e-mail est active, aucune session n'est ouverte tout de suite.
    if (!data.session) return setDone(true);
    // Accord donné à l'inscription, enregistré avec la version des textes.
    for (const doc of ['privacy', 'terms']) await supabase.rpc('legal_accept', { p_document: doc, p_version: LEGAL_VERSION });
  }

  return (
    <Screen>
      <Card>
        <Title>{tr.auth.signUpTitle}</Title>
        {error ? <Banner kind="error">{error}</Banner> : null}
        {done ? (
          <>
            <Banner kind="success">{tr.auth.checkEmail}</Banner>
            <Button label={tr.auth.signIn} onPress={() => router.replace('/')} />
          </>
        ) : (
          <>
            <Field label={tr.auth.fullName} value={fullName} onChangeText={setFullName} autoComplete="name"
                   error={errors.fullName} />
            <Field label={tr.auth.email} value={email} onChangeText={setEmail} autoCapitalize="none"
                   keyboardType="email-address" autoComplete="email" error={errors.email} />
            <Field label={tr.auth.password} value={password} onChangeText={setPassword} secureTextEntry
                   autoComplete="new-password" error={errors.password} placeholder={tr.auth.passwordRule} />
            <Muted>En créant un compte, vous acceptez les conditions d’utilisation et la politique de confidentialité.</Muted>
            <Button label="Lire les conditions" variant="link" onPress={() => router.push('/legal/terms')} />
            <Button label="Lire la politique de confidentialité" variant="link" onPress={() => router.push('/legal/privacy')} />
            <Button label={tr.auth.signUp} onPress={submit} loading={busy} />
          </>
        )}
      </Card>
      <Button label={tr.auth.haveAccount} variant="link" onPress={() => router.back()} />
    </Screen>
  );
}
