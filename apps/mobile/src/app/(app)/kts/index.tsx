import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Chips, todayIso } from '../../../analytics/components';
import { SUB_STATUS, type Dashboard, type PlatformMe } from '../../../billing/admin';
import { curLabel, type Cur } from '../../../billing/api';
import { KeyValue, RemoteState, useRpc } from '../../../billing/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, Muted, Screen, Stat, StatRow, Subtitle, Tile, TileGrid } from '../../../ui/components';
import { formatAmount, formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

type Preset = 'month' | 'prev' | 'year' | 'all';
const PRESETS: { value: Preset; label: string }[] = [
  { value: 'month', label: 'Ce mois' }, { value: 'prev', label: 'Mois dernier' }, { value: 'year', label: 'Cette année' }, { value: 'all', label: 'Depuis le début' },
];
function range(p: Preset): { from: string; to: string } {
  const today = todayIso();
  const [y = 2026, m = 1] = today.split('-').map(Number);
  if (p === 'year') return { from: `${y}-01-01`, to: today };
  if (p === 'all') return { from: '2020-01-01', to: today };
  if (p === 'prev') return { from: new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10), to: new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10) };
  return { from: `${today.slice(0, 7)}-01`, to: today };
}
const rate = (v: number | null) => (v === null ? 'pas encore de données' : `${String(v).replace('.', ',')} %`);

/** Tableau de bord commercial de KING TECH SOLUTIONS (Prompt 13 §12–13). */
export default function KtsHome() {
  const { isOnline } = useSync();
  const [preset, setPreset] = useState<Preset>('month');
  const [plan, setPlan] = useState('');
  const me = useRpc<PlatformMe>('platform_me');
  const remote = useRpc<Dashboard>('admin_billing_dashboard', { p_filters: { ...range(preset), plan } });
  const d = remote.data;
  if (!isOnline || !d || !me.data) return <RemoteState remote={remote} />;
  const go = (h: Href) => () => router.push(h);
  const st = (k: keyof typeof SUB_STATUS) => d.by_status[k] ?? 0;
  return (
    <Screen>
      <Banner kind="info">Espace KING TECH SOLUTIONS. Vous voyez les abonnements et paiements, jamais les achats, stocks ou ventes des clients.</Banner>
      {me.data.mfa === false ? <Banner kind="warning">Votre compte contrôle tous les clients : activez la double vérification dans Gestion → Sécurité.</Banner> : null}
      <TileGrid>
        <Tile icon="💳" label="Paiements" hint={d.pending_payments ? `${d.pending_payments} à vérifier` : 'Rien à vérifier'} badge={d.pending_payments ? String(d.pending_payments) : null}
              tone={d.pending_payments ? 'gold' : 'green'} onPress={go('/kts/paiements')} />
        <Tile icon="🏢" label="Clients" hint={`${d.customers} client(s)`} onPress={go('/kts/clients')} />
        <Tile icon="🏷️" label="Formules et prix" hint="Tarifs FC et USD, limites" onPress={go('/kts/formules')} />
        <Tile icon="🎁" label="Promotions" hint="Codes et réductions" onPress={go('/kts/promotions')} />
        <Tile icon="⚙️" label="Réglages" hint="Essai, tolérance, paiements" onPress={go('/kts/reglages')} />
        {me.data.permissions.includes('security.read') ? <Tile icon="🛡️" label="Sécurité" hint="Incidents, sessions, sauvegardes" badge={me.data.alerts ? String(me.data.alerts) : null} tone={me.data.alerts ? 'gold' : undefined} onPress={go('/kts/securite')} /> : null}
        {me.data.permissions.includes('support.manage') ? <Tile icon="💬" label="Assistance" hint={me.data.tickets ? `${me.data.tickets} nouvelle(s) demande(s)` : 'Demandes des clients'} badge={me.data.tickets ? String(me.data.tickets) : null} tone={me.data.tickets ? 'gold' : undefined} onPress={go('/kts/assistance')} /> : null}
        <Tile icon="📱" label="Versions" hint="Mises à jour et nouveautés" onPress={go('/kts/versions')} />
        <Tile icon="📜" label="Journal" hint="Actions des administrateurs" onPress={go('/kts/journal')} />
      </TileGrid>
      <Card>
        <Chips options={PRESETS} value={preset} onChange={setPreset} />
        <Muted>Du {formatDate(d.from)} au {formatDate(d.to)}</Muted>
        <StatRow>
          <Stat label="Abonnés actifs" value={String(st('active'))} tone="success" />
          <Stat label="En essai" value={String(st('trial'))} tone="info" />
        </StatRow>
        <StatRow>
          <Stat label="En tolérance" value={String(st('past_due'))} tone={st('past_due') ? 'warning' : 'neutral'} />
          <Stat label="Expirés" value={String(st('expired'))} tone={st('expired') ? 'danger' : 'neutral'} />
          <Stat label="Suspendus / annulés" value={String(st('suspended') + st('cancelled'))} />
        </StatRow>
      </Card>
      {(['USD', 'CDF'] as Cur[]).map((c) => (
        <Card key={c}>
          <Subtitle>Argent en {curLabel(c)}</Subtitle>
          <KeyValue label="Encaissé (paiements confirmés)" value={formatAmount(d.money[c].collected, c)} strong />
          <KeyValue label="En attente de vérification (pas encore encaissé)" value={formatAmount(d.money[c].pending, c)} />
          <KeyValue label="Remboursé" value={formatAmount(d.money[c].refunded, c)} />
          <KeyValue label="Revenu mensuel récurrent (MRR)" value={formatAmount(d.money[c].mrr, c)} />
          <KeyValue label="Revenu annuel récurrent (ARR)" value={formatAmount(d.money[c].arr, c)} />
        </Card>
      ))}
      <Card>
        <Subtitle>Activité de la période</Subtitle>
        <KeyValue label="Nouveaux abonnés" value={String(d.new_subscribers)} />
        <KeyValue label="Renouvellements" value={String(d.renewals)} />
        <KeyValue label={`Taux de renouvellement (${d.periods_due} échéance(s))`} value={rate(d.renewal_rate)} />
        <KeyValue label="Taux de résiliation" value={rate(d.churn_rate)} />
        <KeyValue label={`Essais devenus payants (${d.trials_ended} terminé(s))`} value={rate(d.trial_conversion_rate)} />
        <Muted>MRR et ARR : prix souscrits des abonnements actifs, ramenés au mois ou à l’année. Ce n’est pas de l’argent encaissé.</Muted>
      </Card>
      <Card>
        <Subtitle>Par formule</Subtitle>
        {plan ? <Chips options={[{ value: '', label: 'Voir toutes les formules' }]} value={plan} onChange={setPlan} /> : null}
        {d.by_plan.map((p) => (
          <KeyValue key={p.plan} label={`${p.name} : ${p.subscribers} abonné(s), ${p.trials} essai(s)`}
                    value={(Object.entries(p.revenue) as [Cur, string][]).map(([c, a]) => formatAmount(a, c)).join(' + ') || 'rien encaissé'} />
        ))}
        {!plan ? <Chips options={[{ value: '', label: 'Toutes' }, ...d.by_plan.map((p) => ({ value: p.plan, label: p.name }))]} value={plan} onChange={setPlan} /> : null}
      </Card>
      <Muted>Vos droits : {me.data.permissions.length} permission(s) d’administration.</Muted>
    </Screen>
  );
}
