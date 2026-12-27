import { useState } from 'react';
import { Chips } from '../../../analytics/components';
import type { AdminMethod, Config, Settings } from '../../../billing/admin';
import { RemoteState, useAction, useRpc } from '../../../billing/components';
import { rpc } from '../../../lib/api';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Field, Muted, Screen, Subtitle, Toggle } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Essai, tolérance, coordonnées du vendeur (factures) et moyens de paiement (Prompt 13 §5, §6, §9, §11). */
export default function KtsSettings() {
  const { isOnline } = useSync();
  const remote = useRpc<Config>('admin_billing_config');
  const [adding, setAdding] = useState(false);
  if (!isOnline || !remote.data) return <RemoteState remote={remote} />;
  const c = remote.data;
  return (
    <Screen>
      <SettingsForm s={c.settings} plans={c.plans.filter((p) => p.active).map((p) => ({ value: p.code, label: p.name }))} reload={remote.reload} />
      <Banner kind="info">Écrivez dans « Instructions » vos numéros Mobile Money et comptes bancaires : les clients les verront au moment de payer. Aucun mot de passe ni clé secrète ici.</Banner>
      {c.methods.map((m) => <MethodForm key={m.code} m={m} reload={remote.reload} />)}
      {adding ? <MethodForm m={null} reload={() => { setAdding(false); remote.reload(); }} /> : <Button label="➕ Autre moyen de paiement" variant="secondary" onPress={() => setAdding(true)} />}
    </Screen>
  );
}

function SettingsForm({ s, plans, reload }: { s: Settings; plans: { value: string; label: string }[]; reload: () => void }) {
  const [f, setF] = useState({ trial_days: String(s.trial_days), trial_plan: s.trial_plan, grace_days: String(s.grace_days), notice_days: String(s.notice_days), seller_name: s.seller_name,
    seller_address: s.seller_address ?? '', seller_phone: s.seller_phone ?? '', seller_email: s.seller_email ?? '', seller_tax_id: s.seller_tax_id ?? '', invoice_footer: s.invoice_footer ?? '' });
  const act = useAction(reload);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const valid = [f.trial_days, f.grace_days, f.notice_days].every((x) => /^\d{1,3}$/.test(x));
  return (
    <>
      <Card>
        <Subtitle>Règles</Subtitle>
        <Field label="Essai gratuit (jours)" value={f.trial_days} onChangeText={set('trial_days')} keyboardType="number-pad" maxLength={3} />
        <Muted>Formule utilisée pendant l’essai :</Muted>
        <Chips options={plans} value={f.trial_plan} onChange={(v) => setF({ ...f, trial_plan: v })} />
        <Field label="Tolérance après l’échéance (jours)" value={f.grace_days} onChangeText={set('grace_days')} keyboardType="number-pad" maxLength={2} />
        <Muted>Ensuite, le client peut seulement consulter et exporter ses données. Rien n’est supprimé.</Muted>
        <Field label="Afficher « bientôt expiré » avant l’échéance (jours)" value={f.notice_days} onChangeText={set('notice_days')} keyboardType="number-pad" maxLength={2} />
      </Card>
      <Card>
        <Subtitle>Vos informations sur les factures</Subtitle>
        <Field label="Nom" value={f.seller_name} onChangeText={set('seller_name')} />
        <Field label="Adresse" value={f.seller_address} onChangeText={set('seller_address')} />
        <Field label="Téléphone" value={f.seller_phone} onChangeText={set('seller_phone')} keyboardType="phone-pad" />
        <Field label="E-mail" value={f.seller_email} onChangeText={set('seller_email')} keyboardType="email-address" autoCapitalize="none" />
        <Field label="N° RCCM / impôt" value={f.seller_tax_id} onChangeText={set('seller_tax_id')} />
        <Field label="Texte en bas de facture" value={f.invoice_footer} onChangeText={set('invoice_footer')} />
        <Muted>Les factures déjà émises ne changent pas.</Muted>
        {act.banner}
        <Button label="Enregistrer les réglages" loading={act.busy} disabled={!valid} onPress={() => void act.run(() => rpc('admin_settings_save', { p_data: f }))} />
      </Card>
    </>
  );
}

function MethodForm({ m, reload }: { m: AdminMethod | null; reload: () => void }) {
  const [f, setF] = useState({ code: m?.code ?? '', label: m?.label ?? '', instructions: m?.instructions ?? '', needs_reference: m?.needs_reference ?? true, active: m?.active ?? true });
  const act = useAction(reload);
  const valid = /^[a-z_]{2,}$/.test(f.code) && f.label.trim().length >= 2;
  return (
    <Card>
      <Subtitle>{m ? m.label : 'Nouveau moyen de paiement'}</Subtitle>
      {m ? null : <Field label="Code (minuscules, ex. western_union)" value={f.code} onChangeText={(v) => setF({ ...f, code: v })} autoCapitalize="none" />}
      <Field label="Nom affiché" value={f.label} onChangeText={(v) => setF({ ...f, label: v })} />
      <Field label="Instructions pour le client" value={f.instructions} onChangeText={(v) => setF({ ...f, instructions: v })} multiline maxLength={1000} />
      <Toggle label="Référence de transaction obligatoire" value={f.needs_reference} onChange={(v) => setF({ ...f, needs_reference: v })} />
      <Toggle label="Proposé aux clients" value={f.active} onChange={(v) => setF({ ...f, active: v })} />
      {act.banner}
      <Button label="Enregistrer" variant="secondary" loading={act.busy} disabled={!valid}
              onPress={() => void act.run(() => rpc('admin_method_save', { p_code: f.code, p_data: { ...f, kind: m?.kind ?? 'manual', provider: m?.provider ?? '', sort: m?.sort ?? 10 } }))} />
    </Card>
  );
}
