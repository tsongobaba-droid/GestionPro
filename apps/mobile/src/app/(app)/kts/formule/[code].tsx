import { BILLING_PERIODS, PERIOD_LABELS, type BillingPeriod } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Chips } from '../../../../analytics/components';
import { isOptInt, optInt, type Config } from '../../../../billing/admin';
import { curLabel, type Cur, type Plan } from '../../../../billing/api';
import { KeyValue, RemoteState, useAction, useRpc } from '../../../../billing/components';
import { rpc } from '../../../../lib/api';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Field, Muted, Screen, Subtitle, Toggle } from '../../../../ui/components';
import { formatAmount, parseAmount } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

const EMPTY: Plan = {
  code: '', name: '', description: null, sort: 10, active: true, is_public: true, audience: 'all', max_users: null, max_depots: null, max_zones: null,
  max_purchases_month: null, features: null, excluded_features: [], conditions: null, support_level: 'standard', prices: [],
};
const str = (n: number | null) => (n === null ? '' : String(n));

/** Modifier une formule sans toucher au code : prix, limites et fonctionnalités (Prompt 13 §2, §4, §8). */
export default function KtsPlan() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const { isOnline } = useSync();
  const remote = useRpc<Config>('admin_billing_config');
  if (!isOnline || !remote.data) return <RemoteState remote={remote} />;
  const isNew = code === 'nouvelle';
  const plan = isNew ? EMPTY : remote.data.plans.find((p) => p.code === code);
  if (!plan) return <Screen><Banner kind="error">Formule introuvable.</Banner></Screen>;
  return (
    <Screen>
      {isNew ? <Banner kind="info">Enregistrez d’abord la formule ; vous fixerez ses prix ensuite.</Banner> : <Prices plan={plan} reload={remote.reload} />}
      <PlanForm key={plan.code} plan={plan} isNew={isNew} features={remote.data.features} reload={remote.reload} />
    </Screen>
  );
}

function Prices({ plan, reload }: { plan: Plan; reload: () => void }) {
  const [period, setPeriod] = useState<BillingPeriod>('month');
  const [currency, setCurrency] = useState<Cur>('USD');
  const [amount, setAmount] = useState('');
  const act = useAction(reload);
  const value = parseAmount(amount);
  const save = (p: BillingPeriod, c: Cur, a: string, active: boolean) =>
    act.run(() => rpc('admin_price_save', { p_plan: plan.code, p_period: p, p_currency: c, p_amount: a, p_active: active })).then((ok) => { if (ok) setAmount(''); });
  return (
    <Card>
      <Subtitle>Prix de {plan.name}</Subtitle>
      {plan.prices.length === 0 ? <Muted>Aucun prix : cette formule ne peut pas encore être achetée.</Muted> : null}
      {plan.prices.map((x) => (
        <View key={`${x.period}${x.currency}`}>
          <KeyValue label={`${PERIOD_LABELS[x.period]} · ${curLabel(x.currency)}`} value={`${formatAmount(x.amount, x.currency)}${x.active ? '' : ' (retiré)'}`} />
          <Button label={x.active ? 'Retirer de la vente' : 'Remettre en vente'} variant="link" disabled={act.busy} onPress={() => void save(x.period, x.currency, x.amount, !x.active)} />
        </View>
      ))}
      <Muted>Ajouter ou modifier un prix :</Muted>
      <Chips options={BILLING_PERIODS.map((p) => ({ value: p, label: PERIOD_LABELS[p] }))} value={period} onChange={setPeriod} />
      <Chips options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} value={currency} onChange={setCurrency} />
      <Field label={`Prix en ${curLabel(currency)}`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
      <Button label="Enregistrer ce prix" loading={act.busy} disabled={!value} onPress={() => { if (value) void save(period, currency, value, true); }} />
      {act.banner}
      <Muted>Les abonnements déjà souscrits gardent leur ancien prix jusqu’à leur échéance.</Muted>
    </Card>
  );
}

function PlanForm({ plan, isNew, features, reload }: { plan: Plan; isNew: boolean; features: Config['features']; reload: () => void }) {
  const [f, setF] = useState({
    code: plan.code, name: plan.name, description: plan.description ?? '', users: str(plan.max_users), depots: str(plan.max_depots), zones: str(plan.max_zones),
    purchases: str(plan.max_purchases_month), conditions: plan.conditions ?? '', active: plan.active, is_public: plan.is_public, audience: plan.audience, priority: plan.support_level === 'priority',
  });
  const [on, setOn] = useState<string[]>(() => features.map((x) => x.code).filter((c) => (plan.features === null || plan.features.includes(c)) && !plan.excluded_features.includes(c)));
  const [showFeatures, setShowFeatures] = useState(false);
  const act = useAction(reload);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const valid = f.name.trim().length >= 2 && [f.users, f.depots, f.zones, f.purchases].every(isOptInt) && (!isNew || /^[a-z_]+$/.test(f.code));
  async function save() {
    const off = features.map((x) => x.code).filter((c) => !on.includes(c));
    // Une formule « tout sauf… » reste ouverte aux fonctionnalités ajoutées plus tard ; une liste choisie reste limitée à ses choix.
    const lists = plan.features === null ? { features: null, excluded_features: off } : { features: on, excluded_features: [] };
    const ok = await act.run(() => rpc('admin_plan_save', { p_code: f.code, p_data: {
      name: f.name, description: f.description, sort: plan.sort, active: f.active, is_public: f.is_public, audience: f.audience, max_users: optInt(f.users), max_depots: optInt(f.depots),
      max_zones: optInt(f.zones), max_purchases_month: optInt(f.purchases), conditions: f.conditions, support_level: f.priority ? 'priority' : 'standard', ...lists } }));
    if (ok && isNew) router.replace(`/kts/formule/${f.code}`);
  }
  const modules = [...new Set(features.map((x) => x.module))];
  return (
    <>
      <Card>
        <Subtitle>Description et limites</Subtitle>
        {isNew ? <Field label="Code (minuscules, ex. cooperative)" value={f.code} onChangeText={set('code')} autoCapitalize="none" maxLength={30} /> : null}
        <Field label="Nom" value={f.name} onChangeText={set('name')} maxLength={60} />
        <Field label="Description" value={f.description} onChangeText={set('description')} multiline maxLength={300} />
        <Muted>Laissez une limite vide pour « illimité ».</Muted>
        <Field label="Utilisateurs maximum" value={f.users} onChangeText={set('users')} keyboardType="number-pad" />
        <Field label="Dépôts maximum" value={f.depots} onChangeText={set('depots')} keyboardType="number-pad" />
        <Field label="Zones maximum" value={f.zones} onChangeText={set('zones')} keyboardType="number-pad" />
        <Field label="Achats par mois maximum" value={f.purchases} onChangeText={set('purchases')} keyboardType="number-pad" />
        <Field label="Conditions particulières" value={f.conditions} onChangeText={set('conditions')} multiline maxLength={2000} />
        <Chips options={[{ value: 'all', label: 'Tous les clients' }, { value: 'individual', label: 'Individuels' }, { value: 'company', label: 'Entreprises' }]} value={f.audience} onChange={(v) => setF({ ...f, audience: v })} />
        <Toggle label="Assistance prioritaire" value={f.priority} onChange={(v) => setF({ ...f, priority: v })} />
        <Toggle label="Proposée aux clients" value={f.is_public} onChange={(v) => setF({ ...f, is_public: v })} />
        <Toggle label="Formule active" value={f.active} onChange={(v) => setF({ ...f, active: v })} hint="Désactivée : plus de nouvelles souscriptions." />
      </Card>
      <Card>
        <Subtitle>Fonctionnalités incluses ({on.length} sur {features.length})</Subtitle>
        <Button label={showFeatures ? 'Masquer la liste' : 'Afficher et modifier la liste'} variant="link" onPress={() => setShowFeatures(!showFeatures)} />
        {showFeatures ? modules.map((m) => (
          <View key={m}>
            <Subtitle>{m}</Subtitle>
            {features.filter((x) => x.module === m).map((x) => (
              <Toggle key={x.code} label={x.label} value={on.includes(x.code)} disabled={x.code === 'company.read' || x.code === 'subscription.manage'}
                      onChange={(v) => setOn(v ? [...on, x.code] : on.filter((c) => c !== x.code))} />
            ))}
          </View>
        )) : null}
        <Muted>Les limites et fonctionnalités s’appliquent tout de suite à tous les clients de cette formule. Seul le prix souscrit est figé.</Muted>
      </Card>
      {act.banner}
      <Button label="Enregistrer la formule" loading={act.busy} disabled={!valid} onPress={() => void save()} />
    </>
  );
}
