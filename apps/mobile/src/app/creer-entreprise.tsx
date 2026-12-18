import { useState } from 'react';
import { type CompanyType, useSession } from '../auth/session-context';
import { t } from '../i18n';
import { supabase } from '../lib/supabase';
import { useSync } from '../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, Screen, Title } from '../ui/components';

export default function CreateCompanyScreen() {
  const tr = t();
  const { refreshMemberships, error: sessionError } = useSession();
  const { isOnline } = useSync();
  const [name, setName] = useState('');
  const [type, setType] = useState<CompanyType>('individuel');
  const [currency, setCurrency] = useState<'USD' | 'CDF'>('USD');
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    const n = name.trim();
    if (n.length < 2) return setNameError(tr.common.required);
    setNameError(null);
    setBusy(true);
    setError(null);
    // L'entreprise est créée côté serveur ; le créateur en devient propriétaire.
    const { error: err } = await supabase.rpc('create_company', {
      p_name: n,
      p_type: type,
      p_default_currency: currency,
    });
    if (err) {
      setBusy(false);
      return setError(err.message);
    }
    await refreshMemberships(); // la navigation bascule vers l'application
  }

  return (
    <Screen>
      <Card>
        <Title>{tr.company.createTitle}</Title>
        <Muted>{tr.company.createIntro}</Muted>
        {!isOnline ? <Banner kind="warning">{tr.company.needsOnline}</Banner> : null}
        {error || sessionError ? <Banner kind="error">{error ?? sessionError}</Banner> : null}
        <Field label={tr.company.name} value={name} onChangeText={setName} error={nameError} />
        <Muted>{tr.company.type}</Muted>
        <Choice
          value={type}
          onChange={setType}
          options={(['individuel', 'professionnel', 'entreprise'] as const).map((v) => ({
            value: v,
            label: tr.company.types[v],
          }))}
        />
        <Muted>{tr.company.currency}</Muted>
        <Choice
          value={currency}
          onChange={setCurrency}
          options={[
            { value: 'USD', label: 'Dollar américain (USD)' },
            { value: 'CDF', label: 'Franc congolais (FC)' },
          ]}
        />
        <Button label={tr.company.create} onPress={submit} loading={busy} disabled={!isOnline} />
      </Card>
      <Button label={t().auth.signOut} variant="link" onPress={() => void supabase.auth.signOut()} />
    </Screen>
  );
}
