import { useState } from 'react';
import { useSession } from '../auth/session-context';
import { errorText } from '../lib/api';
import { supabase } from '../lib/supabase';
import { Banner, Button, Card, Field, Muted, Screen, Title } from '../ui/components';

/** Code à 6 chiffres demandé après le mot de passe, si la double vérification est activée. */
export default function MfaScreen() {
  const { signOut } = useSession();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const f = await supabase.auth.mfa.listFactors();
      const factor = f.data?.totp[0];
      if (f.error || !factor) throw new Error('Connexion Internet indisponible : réessayez une fois connecté.');
      const { error: err } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
      if (err) throw new Error('Code incorrect ou expiré. Attendez le code suivant puis réessayez.');
      // La session vérifiée fait disparaître cet écran automatiquement.
    } catch (e) {
      setError(errorText(e));
      setCode('');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen>
      <Card>
        <Title>🔐 Double vérification</Title>
        <Muted>Ouvrez votre application d’authentification (Google Authenticator, par exemple) et recopiez le code de CACAO PROFIT.</Muted>
        {error ? <Banner kind="error">{error}</Banner> : null}
        <Field label="Code à 6 chiffres" value={code} onChangeText={(v) => setCode(v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={6} autoComplete="one-time-code" />
        <Button label="Vérifier" onPress={() => void submit()} loading={busy} disabled={code.length !== 6} />
        <Muted>Téléphone d’authentification perdu ? Votre responsable peut retirer la double vérification depuis votre fiche utilisateur.</Muted>
      </Card>
      <Button label="Se déconnecter" variant="link" onPress={() => void signOut()} />
    </Screen>
  );
}
