import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useActiveCompany } from '../../auth/session-context';
import { t } from '../../i18n';
import { errorText, friendlyError, rpc } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { useRemote } from '../../lib/use-remote';
import { useSync } from '../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Loading, Muted, OnlineOnly, Screen, Tag, Title } from '../../ui/components';
import { formatDate } from '../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../ui/error-screen';

interface Company {
  id: string; name: string; phone: string | null; email: string | null; address: string | null; city: string | null;
  country: string; manager_name: string | null; default_currency: 'USD' | 'CDF'; status: 'pending' | 'active' | 'suspended' | 'closed';
  logo_path: string | null; created_at: string; type: 'individuel' | 'professionnel' | 'entreprise';
}
interface Subscription { plan_code: string; status: string; current_period_end: string | null; plans: { name: string } | null }

function logoUrl(path: string | null): string | null {
  return path ? supabase.storage.from('company-logos').getPublicUrl(path).data.publicUrl : null;
}

/** Informations de l'entreprise (Prompt 3 §2) : consultation, modification selon permission, logo. */
export default function CompanyScreen() {
  const tr = t();
  const { companyId, can, refreshMemberships } = useActiveCompany();
  const { isOnline } = useSync();
  const canEdit = can('company.update');
  const load = useCallback(async () => {
    const [c, s] = await Promise.all([
      supabase.from('companies').select('*').eq('id', companyId).single(),
      supabase.from('company_subscriptions').select('plan_code, status, current_period_end, plans(name)').eq('company_id', companyId).maybeSingle(),
    ]);
    if (c.error) throw new Error(friendlyError(c.error.message));
    return { company: c.data as Company, subscription: (s.data ?? null) as Subscription | null };
  }, [companyId]);
  const { data, loading, error, reload } = useRemote(load, null);
  const [form, setForm] = useState<Company | null>(null);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (loading && !data) return <Loading />;
  if (!data) return <Screen><Banner kind="error">{error ?? 'Chargement impossible.'}</Banner><OnlineOnly /></Screen>;
  const c = data.company;
  const f = form ?? c;
  const set = (k: keyof Company) => (v: string) => setForm({ ...f, [k]: v });

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      await rpc('update_company', {
        p_company: companyId, p_name: f.name, p_phone: f.phone, p_email: f.email, p_address: f.address,
        p_city: f.city, p_country: f.country, p_manager_name: f.manager_name, p_default_currency: f.default_currency,
      });
      setForm(null);
      setMessage({ kind: 'success', text: 'Informations enregistrées.' });
      reload();
      await refreshMemberships();
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  async function pickLogo() {
    setMessage(null);
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.7 });
    const asset = res.assets?.[0];
    if (res.canceled || !asset) return;
    setBusy(true);
    try {
      const type = asset.mimeType ?? 'image/jpeg';
      const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
      const path = `${companyId}/logo-${Date.now()}.${ext}`;
      const body = await (await fetch(asset.uri)).arrayBuffer();
      const up = await supabase.storage.from('company-logos').upload(path, body, { contentType: type, upsert: true });
      if (up.error) throw new Error(friendlyError(up.error.message));
      const upd = await supabase.from('companies').update({ logo_path: path }).eq('id', companyId);
      if (upd.error) throw new Error(friendlyError(upd.error.message));
      setMessage({ kind: 'success', text: 'Logo mis à jour.' });
      reload();
      await refreshMemberships();
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  const logo = logoUrl(c.logo_path);
  return (
    <Screen>
      <OnlineOnly />
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          {logo ? <Image source={{ uri: logo }} style={{ width: 64, height: 64, borderRadius: 8 }} contentFit="cover" /> : null}
          <View style={{ flex: 1, gap: 4 }}>
            <Title>{c.name}</Title>
            <Tag label={tr.labels.companyStatus[c.status]} tone={c.status === 'active' ? 'success' : 'warning'} />
          </View>
        </View>
        <ListItem title="Identifiant de l’entreprise" subtitle={c.id} />
        <ListItem title="Type de compte" subtitle={tr.company.types[c.type]} />
        <ListItem title="Date de création du compte" subtitle={formatDate(c.created_at)} />
        <ListItem title="Formule d’abonnement"
                  subtitle={data.subscription
                    ? `${data.subscription.plans?.name ?? data.subscription.plan_code} · ${tr.labels.subscription[data.subscription.status as keyof typeof tr.labels.subscription] ?? data.subscription.status}${data.subscription.current_period_end ? ` · jusqu’au ${formatDate(data.subscription.current_period_end)}` : ''}`
                    : '—'} />
        {canEdit ? <Button label={logo ? 'Changer le logo' : 'Ajouter un logo'} variant="secondary" onPress={pickLogo} disabled={!isOnline || busy} /> : null}
      </Card>

      <Card>
        <Title>{canEdit ? 'Modifier les informations' : 'Informations'}</Title>
        {!canEdit ? <Muted>Votre rôle permet la consultation uniquement.</Muted> : null}
        <Field label="Nom de l’entreprise" value={f.name} onChangeText={set('name')} editable={canEdit} />
        <Field label="Téléphone" value={f.phone ?? ''} onChangeText={set('phone')} editable={canEdit} keyboardType="phone-pad" />
        <Field label="Adresse" value={f.address ?? ''} onChangeText={set('address')} editable={canEdit} />
        <Field label="Ville ou territoire" value={f.city ?? ''} onChangeText={set('city')} editable={canEdit} />
        <Field label="Pays (code)" value={f.country} onChangeText={set('country')} editable={canEdit} maxLength={2} autoCapitalize="characters" />
        <Field label="Nom du responsable principal" value={f.manager_name ?? ''} onChangeText={set('manager_name')} editable={canEdit} />
        <Field label="Adresse e-mail (si disponible)" value={f.email ?? ''} onChangeText={set('email')} editable={canEdit}
               autoCapitalize="none" keyboardType="email-address" />
        <Muted>{tr.company.currency}</Muted>
        <Muted>{tr.company.currencyHint}</Muted>
        {canEdit ? (
          <Choice value={f.default_currency} onChange={(v) => setForm({ ...f, default_currency: v })}
                  options={[{ value: 'USD', label: 'Dollar américain (USD)' }, { value: 'CDF', label: 'Franc congolais (FC)' }]} />
        ) : (
          <Muted>{f.default_currency === 'CDF' ? 'Franc congolais (FC)' : 'Dollar américain (USD)'}</Muted>
        )}
        {canEdit ? <Button label={tr.common.save} onPress={save} loading={busy} disabled={!isOnline || !form} /> : null}
      </Card>
    </Screen>
  );
}
