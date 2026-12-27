import { useCallback, useState } from 'react';
import { type CompanyType, useSession } from '../auth/session-context';
import { t } from '../i18n';
import { errorText, rpc } from '../lib/api';
import { supabase } from '../lib/supabase';
import { useRemote } from '../lib/use-remote';
import { useSync } from '../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Title } from '../ui/components';

interface Invitation {
  id: string;
  company_name: string;
  role_name: string;
  job_title: string | null;
  invited_by_name: string | null;
  expires_at: string;
}

/** Inscription d'une entreprise (Prompt 3 §3) ou acceptation d'une invitation. */
export default function CreateCompanyScreen() {
  const tr = t();
  const { refreshMemberships, error: sessionError, session } = useSession();
  const { isOnline } = useSync();
  const [form, setForm] = useState({ name: '', phone: '', city: '', country: 'CD', manager: '', email: '', address: '' });
  const [type, setType] = useState<CompanyType>('individuel');
  const [currency, setCurrency] = useState<'USD' | 'CDF'>('USD');
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const loadInvitations = useCallback(() => rpc<Invitation[]>('my_invitations'), []);
  const invitations = useRemote(loadInvitations, []);

  async function respond(id: string, accept: boolean) {
    setError(null);
    try {
      await rpc('respond_invitation', { p_invitation: id, p_accept: accept });
      if (accept) await refreshMemberships();
      else invitations.reload();
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function submit() {
    if (form.name.trim().length < 2) return setNameError(tr.common.required);
    setNameError(null);
    setBusy(true);
    setError(null);
    try {
      // L'entreprise est créée côté serveur : abonnement d'essai, rôles de départ, créateur propriétaire.
      await rpc('create_company', {
        p_name: form.name.trim(),
        p_type: type,
        p_default_currency: currency,
        p_phone: form.phone,
        p_city: form.city,
        p_country: form.country,
        p_manager_name: form.manager || (session?.user.user_metadata?.full_name as string | undefined) || null,
        p_email: form.email,
        p_address: form.address,
      });
      await refreshMemberships(); // la navigation bascule vers l'application
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <Screen>
      {invitations.data.length > 0 ? (
        <Card>
          <Title>{tr.team.invitations}</Title>
          <Muted>{tr.team.joinIntro}</Muted>
          {invitations.data.map((i) => (
            <Card key={i.id}>
              <ListItem title={i.company_name}
                        subtitle={`${i.role_name}${i.job_title ? ` · ${i.job_title}` : ''}${i.invited_by_name ? ` · invité par ${i.invited_by_name}` : ''}`} />
              <Button label={tr.team.accept} onPress={() => void respond(i.id, true)} disabled={!isOnline} />
              <Button label={tr.team.decline} variant="link" onPress={() => void respond(i.id, false)} disabled={!isOnline} />
            </Card>
          ))}
        </Card>
      ) : null}

      <Card>
        <Title>{tr.company.createTitle}</Title>
        <Muted>{tr.company.createIntro}</Muted>
        {!isOnline ? <Banner kind="warning">{tr.company.needsOnline}</Banner> : null}
        {error || sessionError ? <Banner kind="error">{error ?? sessionError}</Banner> : null}
        <Field label={tr.company.name} value={form.name} onChangeText={set('name')} error={nameError} />
        <Muted>{tr.company.type}</Muted>
        <Choice
          value={type}
          onChange={setType}
          options={(['individuel', 'professionnel', 'entreprise'] as const).map((v) => ({ value: v, label: tr.company.types[v] }))}
        />
        <Muted>{tr.company.currency}</Muted>
        <Muted>{tr.company.currencyHint}</Muted>
        <Choice
          value={currency}
          onChange={setCurrency}
          options={[
            { value: 'USD', label: 'Dollar américain (USD)' },
            { value: 'CDF', label: 'Franc congolais (FC)' },
          ]}
        />
        <Field label="Téléphone" value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" />
        <Field label="Ville ou territoire" value={form.city} onChangeText={set('city')} />
        <Field label="Pays (code, ex. CD)" value={form.country} onChangeText={set('country')} autoCapitalize="characters" maxLength={2} />
        <Field label="Nom du responsable principal" value={form.manager} onChangeText={set('manager')}
               placeholder={(session?.user.user_metadata?.full_name as string | undefined) ?? ''} />
        <Field label="Adresse e-mail (si disponible)" value={form.email} onChangeText={set('email')}
               autoCapitalize="none" keyboardType="email-address" />
        <Field label="Adresse" value={form.address} onChangeText={set('address')} />
        <Button label={tr.company.create} onPress={submit} loading={busy} disabled={!isOnline} />
      </Card>
      <Button label={tr.auth.signOut} variant="link" onPress={() => void supabase.auth.signOut({ scope: 'local' })} />
    </Screen>
  );
}
