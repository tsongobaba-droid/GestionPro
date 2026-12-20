import { isPhoneLogin, loginEmailFromIdentifier } from '@cacao/core';
import { useState } from 'react';
import { authErrorMessage, validateEmail } from '../../auth/validation';
import { t } from '../../i18n';
import { supabase } from '../../lib/supabase';
import { Banner, Button, Card, Field, Screen, Title } from '../../ui/components';

export default function ResetPasswordScreen() {
  const tr = t();
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit() {
    const login = loginEmailFromIdentifier(email);
    if (login && isPhoneLogin(login)) return setFieldError(tr.identity.phoneReset);
    const e = validateEmail(email);
    setFieldError(e);
    if (e) return;
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim());
    setBusy(false);
    // Message neutre : on ne révèle pas si un compte existe pour cette adresse.
    if (err && !err.message.toLowerCase().includes('not found')) setError(authErrorMessage(err.message));
    else setSent(true);
  }

  return (
    <Screen>
      <Card>
        <Title>{tr.auth.resetTitle}</Title>
        {error ? <Banner kind="error">{error}</Banner> : null}
        {sent ? (
          <Banner kind="success">{tr.auth.resetSent}</Banner>
        ) : (
          <>
            <Field label={tr.identity.identifier} value={email} onChangeText={setEmail} autoCapitalize="none"
                   keyboardType="email-address" error={fieldError} />
            <Button label={tr.auth.resetSend} onPress={submit} loading={busy} />
          </>
        )}
      </Card>
    </Screen>
  );
}
