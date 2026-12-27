import { BILLING_PERIODS, PERIOD_LABELS } from '@cacao/core';
import { useState } from 'react';
import { Chips } from '../../../analytics/components';
import { isOptInt, type AdminPromotion, type Config } from '../../../billing/admin';
import { curLabel, type Cur } from '../../../billing/api';
import { RemoteState, useAction, useRpc } from '../../../billing/components';
import { rpc } from '../../../lib/api';
import { useSync } from '../../../sync/sync-context';
import { Button, Card, Field, ListItem, Muted, Screen, Subtitle, Tag, Toggle } from '../../../ui/components';
import { formatAmount, formatDate, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const endOfDay = (d: string) => `${d}T23:59:59+02:00`;
const nowIso = () => new Date().toISOString();

/** Codes promotionnels (Prompt 13 §10) : dates, conditions, nombre maximum, une fois par client. */
export default function KtsPromotions() {
  const { isOnline } = useSync();
  const remote = useRpc<Config>('admin_billing_config');
  const [edit, setEdit] = useState<AdminPromotion | 'new' | null>(null);
  if (!isOnline || !remote.data) return <RemoteState remote={remote} />;
  const c = remote.data;
  if (edit) return <Screen><PromoForm key={edit === 'new' ? 'new' : edit.id} p={edit === 'new' ? null : edit} config={c} done={() => { remote.reload(); setEdit(null); }} /></Screen>;
  const ended = (p: AdminPromotion) => !!p.ends_at && p.ends_at < nowIso();
  return (
    <Screen>
      <Card>
        <Subtitle>Codes promotionnels</Subtitle>
        {c.promotions.length === 0 ? <Muted>Aucune promotion.</Muted> : null}
        {c.promotions.map((p) => (
          <ListItem key={p.id} title={`${p.code} · −${p.kind === 'percent' ? `${Number(p.value)} %` : formatAmount(p.value, p.currency)}`}
                    subtitle={`${p.description} · ${p.uses}${p.max_uses ? ` / ${p.max_uses}` : ''} utilisation(s) · ${p.ends_at ? `jusqu’au ${formatDate(p.ends_at)}` : 'sans fin'}`}
                    right={<Tag label={p.status === 'inactive' ? 'Arrêté' : ended(p) ? 'Terminé' : 'Actif'} tone={p.status === 'active' && !ended(p) ? 'success' : 'neutral'} />} onPress={() => setEdit(p)} />
        ))}
        <Button label="➕ Nouveau code" onPress={() => setEdit('new')} />
      </Card>
    </Screen>
  );
}

function PromoForm({ p, config, done }: { p: AdminPromotion | null; config: Config; done: () => void }) {
  const [f, setF] = useState({ code: p?.code ?? '', description: p?.description ?? '', kind: p?.kind ?? ('percent' as const), value: p ? String(Number(p.value)) : '', currency: p?.currency ?? ('USD' as Cur),
    start: p?.starts_at.slice(0, 10) ?? '', end: p?.ends_at?.slice(0, 10) ?? '', max: p?.max_uses ? String(p.max_uses) : '', first: p?.first_subscription_only ?? false, active: p ? p.status === 'active' : true });
  const [plans, setPlans] = useState<string[]>(p?.plans ?? []);
  const [periods, setPeriods] = useState<string[]>(p?.periods ?? []);
  const act = useAction();
  const value = parseAmount(f.value);
  const valid = /^[A-Za-z0-9_-]{3,30}$/.test(f.code.trim()) && f.description.trim().length >= 2 && !!value && (f.kind === 'fixed' || Number(value) <= 100)
    && (f.start === '' || DATE.test(f.start)) && (f.end === '' || DATE.test(f.end)) && isOptInt(f.max);
  const flip = (l: string[], v: string, on: boolean) => (on ? [...l, v] : l.filter((x) => x !== v));
  const save = () => act.run(() => rpc('admin_promotion_save', { p_id: p?.id ?? null, p_data: {
    code: f.code, description: f.description, kind: f.kind, value, currency: f.currency, starts_at: p && f.start === p.starts_at.slice(0, 10) ? p.starts_at : f.start ? `${f.start}T00:00:00+02:00` : '',
    ends_at: f.end ? endOfDay(f.end) : '', max_uses: f.max, per_company_uses: p?.per_company_uses ?? 1, plans, periods, companies: p?.companies ?? [], first_subscription_only: f.first, status: f.active ? 'active' : 'inactive' } }), 'Code enregistré.')
    .then((ok) => { if (ok) done(); });
  return (
    <Card>
      <Subtitle>{p ? `Code ${p.code}` : 'Nouveau code'}</Subtitle>
      {p ? null : <Field label="Code (ex. LANCEMENT20)" value={f.code} onChangeText={(v) => setF({ ...f, code: v })} autoCapitalize="characters" maxLength={30} />}
      <Field label="Description" value={f.description} onChangeText={(v) => setF({ ...f, description: v })} maxLength={300} />
      <Chips options={[{ value: 'percent', label: 'Pourcentage' }, { value: 'fixed', label: 'Montant fixe' }]} value={f.kind} onChange={(v) => setF({ ...f, kind: v })} />
      {f.kind === 'fixed' ? <Chips options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} value={f.currency} onChange={(v) => setF({ ...f, currency: v })} /> : null}
      <Field label={f.kind === 'percent' ? 'Réduction en %' : `Réduction en ${curLabel(f.currency)}`} value={f.value} onChangeText={(v) => setF({ ...f, value: v })} keyboardType="decimal-pad" />
      <Field label="Début (AAAA-MM-JJ, vide = maintenant)" value={f.start} onChangeText={(v) => setF({ ...f, start: v })} maxLength={10} />
      <Field label="Fin (AAAA-MM-JJ, vide = sans fin)" value={f.end} onChangeText={(v) => setF({ ...f, end: v })} maxLength={10} />
      <Field label="Nombre maximum d’utilisations (vide = illimité)" value={f.max} onChangeText={(v) => setF({ ...f, max: v })} keyboardType="number-pad" />
      <Muted>Durées concernées (aucune cochée = toutes) :</Muted>
      {BILLING_PERIODS.map((x) => <Toggle key={x} label={PERIOD_LABELS[x]} value={periods.includes(x)} onChange={(v) => setPeriods(flip(periods, x, v))} />)}
      <Muted>Formules concernées (aucune cochée = toutes) :</Muted>
      {config.plans.filter((x) => x.is_public).map((x) => <Toggle key={x.code} label={x.name} value={plans.includes(x.code)} onChange={(v) => setPlans(flip(plans, x.code, v))} />)}
      <Toggle label="Premier abonnement seulement" value={f.first} onChange={(v) => setF({ ...f, first: v })} />
      <Toggle label="Code actif" value={f.active} onChange={(v) => setF({ ...f, active: v })} />
      <Muted>Chaque client ne peut utiliser un code qu’une seule fois.</Muted>
      {act.banner}
      <Button label="Enregistrer" loading={act.busy} disabled={!valid} onPress={() => void save()} />
      <Button label="Retour" variant="link" onPress={done} />
    </Card>
  );
}
