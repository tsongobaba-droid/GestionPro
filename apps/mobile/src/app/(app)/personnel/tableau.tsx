import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { rpc } from '../../../lib/api';
import { useRemote } from '../../../lib/use-remote';
import { useRefs } from '../../../purchases/refs';
import { monthStart, todayIso } from '../../../staff/components';
import type { StaffAlert } from '../../../staff/store';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, Choice, Field, ListItem, Muted, OnlineOnly, Screen, Stat, StatRow, Subtitle, Tag, Title } from '../../../ui/components';
import { formatAmount, formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

type Amt = { currency: string; amount: string };
interface Dashboard {
  active_buyers: number; active_employees: number; budgets: Amt[]; funds_remitted: Amt[]; purchases: (Amt & { kg: string })[];
  expenses: { currency: string; validated: string; pending: string }[]; to_justify: Amt[]; advances_open: (Amt & { count: number })[];
  buyers: { buyer_id: string; name: string; rank: number; score: string; kg: string; by_currency: { currency: string; avg_price: string | null }[]; overrun: { currency: string; overrun: string }[] | null }[];
  alerts: StaffAlert[];
}
const list = (rows: Amt[]) => (rows.length ? rows.map((r) => formatAmount(r.amount, r.currency)).join(' + ') : '—');

/** Tableau de bord du responsable : acheteurs, budgets, fonds, achats, dépenses, à justifier, classement. */
export default function StaffDashboardScreen() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const refs = useRefs(companyId);
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayIso());
  const [zone, setZone] = useState('');
  const load = useCallback(() => rpc<Dashboard>('staff_dashboard', { p_company: companyId, p_from: from, p_to: to, p_filters: { zone_id: zone || null } }), [companyId, from, to, zone]);
  const d = useRemote(load, null as Dashboard | null);

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const x = d.data;
  return (
    <Screen>
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      <Card>
        <Field label="Du (AAAA-MM-JJ)" value={from} onChangeText={setFrom} />
        <Field label="Au (AAAA-MM-JJ)" value={to} onChangeText={setTo} />
        <Choice value={zone} onChange={setZone} options={[{ value: '', label: 'Toutes les zones' }, ...refs.activeZones.map((z) => ({ value: z.id, label: z.name }))]} />
      </Card>
      {x ? (
        <>
          <Card>
            <Title>Vue d’ensemble</Title>
            <StatRow>
              <Stat label="Acheteurs actifs" value={String(x.active_buyers)} />
              <Stat label="Employés actifs" value={String(x.active_employees)} />
            </StatRow>
            <Muted>Budgets attribués : {list(x.budgets)}</Muted>
            <Muted>Fonds remis sur la période : {list(x.funds_remitted)}</Muted>
            <Muted>Achats : {x.purchases.length ? x.purchases.map((p) => `${formatAmount(p.amount, p.currency)} (${formatKg(p.kg)})`).join(' + ') : '—'}</Muted>
            <Muted>Dépenses validées : {x.expenses.length ? x.expenses.map((e) => formatAmount(e.validated, e.currency)).join(' + ') : '—'}{x.expenses.some((e) => Number(e.pending) > 0) ? ` · en attente : ${x.expenses.map((e) => formatAmount(e.pending, e.currency)).join(' + ')}` : ''}</Muted>
            <Muted>Reste à justifier : {list(x.to_justify)}</Muted>
            <Muted>Avances non régularisées : {x.advances_open.length ? x.advances_open.map((a) => `${formatAmount(a.amount, a.currency)} (${a.count})`).join(' + ') : '—'}</Muted>
          </Card>
          <Card>
            <Subtitle>Acheteurs (classement)</Subtitle>
            {x.buyers.map((b) => (
              <ListItem key={b.buyer_id} title={`n° ${b.rank} · ${b.name}`}
                        subtitle={`${formatKg(b.kg)} · ${b.by_currency.map((c) => (c.avg_price ? `${formatAmount(c.avg_price, c.currency)}/kg` : '')).filter(Boolean).join(' · ') || '—'}${b.overrun ? ` · budget dépassé ${b.overrun.map((o) => formatAmount(o.overrun, o.currency)).join(' + ')}` : ''}`}
                        right={<Tag label={`${b.score}`} tone={b.overrun ? 'danger' : 'info'} />} onPress={() => router.push('/personnel/performances')} />
            ))}
          </Card>
          {x.alerts.length ? (
            <Card>
              <Subtitle>Points à vérifier ({x.alerts.length})</Subtitle>
              {x.alerts.slice(0, 8).map((a, i) => <Muted key={i}>• {a.text}</Muted>)}
            </Card>
          ) : null}
        </>
      ) : <Muted>{d.loading ? 'Chargement…' : ''}</Muted>}
    </Screen>
  );
}
