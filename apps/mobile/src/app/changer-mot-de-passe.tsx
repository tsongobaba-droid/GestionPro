import { useState } from 'react';
import { validatePassword } from '../auth/validation';
import { t } from '../i18n';
import { errorText } from '../lib/api';
import { setPassword as changePassword, signOutHere } from '../services/account';
import { Banner, Button, Card, Field, Muted, Screen, Title } from '../ui/components';

/** Obligatoire après un mot de passe provisoire (compte créé ou accès réinitialisé par un responsable). */
export default function ChangePasswordScreen() {
  const tr = t();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ password?: string | null; confirm?: string | null }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    const e = { password: validatePassword(password), confirm: confirm === password ? null : tr.identity.mismatch };
    setErrors(e);
    if (e.password || e.confirm) return;
    setBusy(true);
    setError(null);
    try {
      await changePassword(password, { firstLogin: true });
      // La session mise à jour fait disparaître cet écran automatiquement.
    } catch (x) {
      setError(errorText(x));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Card>
        <Title>{tr.identity.changeTitle}</Title>
        <Muted>{tr.identity.changeIntro}</Muted>
        {error ? <Banner kind="error">{error}</Banner> : null}
        <Field label={tr.identity.newPassword} value={password} onChangeText={setPassword} secureTextEntry error={errors.password} />
        <Field label={tr.identity.confirmPassword} value={confirm} onChangeText={setConfirm} secureTextEntry error={errors.confirm} />
        <Button label={tr.common.save} onPress={submit} loading={busy} />
      </Card>
      <Button label={tr.auth.signOut} variant="link" onPress={() => void signOutHere()} />
    </Screen>
  );
}
