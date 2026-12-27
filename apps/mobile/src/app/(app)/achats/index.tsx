import { dec } from '@cacao/core';
import { router } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { PURCHASE_STATUS, syncTag, useLocal, useRefs } from '../../../purchases/refs';
import { listPurchases } from '../../../purchases/store';
import { Button, Card, Choice, Empty, Field, ListItem, Paged, Screen, Stat, StatRow, Tag, Title } from '../../../ui/components';
import { formatAmount, formatDateTime, formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

type Period = 'today' | 'week' | 'all';
type Pay = 'all' | 'unpaid' | 'partial' | 'paid' | 'pending' | 'local';

/** Liste des achats (Prompt 4 §12) avec filtres — copie locale, disponible hors connexion. */
export default function PurchasesScreen() {
  const { companyId, can, userId } = useActiveCompany();
  const { zoneName, activeZones } = useRefs(companyId);
  const purchases = useLocal((db) => listPurchases(db, companyId), [], [companyId]);
  const [period, setPeriod] = useState<Period>('today');
  const [pay, setPay] = useState<Pay>('all');
  const [zone, setZone] = useState('');
  const [mineOnly, setMineOnly] = useState<'all' | 'mine'>('all');
  const [q, setQ] = useState('');

  const now = new Date();
  const start = period === 'today' ? new Date(now.getFullYear(), now.getMonth(), now.getDate())
    : period === 'week' ? new Date(now.getTime() - 7 * 86400000) : null;
  const s = q.trim().toLowerCase();
  const list = purchases.filter((p) => {
    if (start && new Date(p.purchased_at) < start) return false;
    if (zone && p.zone_id !== zone) return false;
    if (mineOnly === 'mine' && p.buyer_id !== userId) return false;
    if (s && ![p.number, p.supplier_name].some((v) => v?.toLowerCase().includes(s))) return false;
    const paid = dec(p.balance).isZero() ? 'paid' : dec(p.paid_amount).plus(dec(p.advance_applied)).isZero() ? 'unpaid' : 'partial';
    if (pay === 'pending') return p.status === 'pending_approval';
    if (pay === 'local') return p.sync_state === 'local';
    return pay === 'all' || (p.status !== 'cancelled' && pay === paid);
  });
  const active = list.filter((p) => p.status !== 'cancelled' && p.status !== 'rejected');
  const kg = active.reduce((acc, p) => acc.plus(dec(p.net_kg)), dec(0)).toFixed();
  const total = (cur: 'USD' | 'CDF') => active.filter((p) => p.currency === cur).reduce((acc, p) => acc.plus(dec(p.total_amount)), dec(0)).toFixed(2);
  const due = (cur: 'USD' | 'CDF') => active.filter((p) => p.currency === cur).reduce((acc, p) => acc.plus(dec(p.balance)), dec(0)).toFixed(2);

  return (
    <Screen>
      {can('purchases.create') ? <Button label="➕ Nouvel achat" onPress={() => router.push('/achats/nouveau')} /> : null}
      {can('reports.operational') || can('purchases.read') ? (
        <Button label="Tableau de bord des achats" variant="secondary" onPress={() => router.push('/achats/tableau')} />
      ) : null}
      <Card>
        <Title>Achats ({list.length})</Title>
        <StatRow>
          <Stat label="Quantité" value={formatKg(kg)} />
          {!dec(total('USD')).isZero() ? <Stat label="Montant USD" value={formatAmount(total('USD'), 'USD')} /> : null}
          {!dec(total('CDF')).isZero() ? <Stat label="Montant FC" value={formatAmount(total('CDF'), 'CDF')} /> : null}
        </StatRow>
        <StatRow>
          {!dec(due('USD')).isZero() ? <Stat label="Reste à payer USD" value={formatAmount(due('USD'), 'USD')} tone="warning" /> : null}
          {!dec(due('CDF')).isZero() ? <Stat label="Reste à payer FC" value={formatAmount(due('CDF'), 'CDF')} tone="warning" /> : null}
        </StatRow>
      </Card>
      <Card>
        <Choice value={period} onChange={setPeriod} options={[{ value: 'today', label: 'Aujourd’hui' }, { value: 'week', label: '7 jours' }, { value: 'all', label: 'Tout' }]} />
        <Choice value={pay} onChange={setPay} options={[
          { value: 'all', label: 'Tous' }, { value: 'unpaid', label: 'Non payés' }, { value: 'partial', label: 'Partiels' },
          { value: 'paid', label: 'Payés' }, { value: 'pending', label: 'En attente' }, { value: 'local', label: 'Pas encore envoyés' }]} />
        {activeZones.length > 0 ? (
          <Choice value={zone} onChange={setZone} options={[{ value: '', label: 'Toutes zones' }, ...activeZones.map((z) => ({ value: z.id, label: z.name }))]} />
        ) : null}
        {can('purchases.read') ? (
          <Choice value={mineOnly} onChange={setMineOnly} options={[{ value: 'all', label: 'Tous les acheteurs' }, { value: 'mine', label: 'Mes achats' }]} />
        ) : null}
        <Field label="Rechercher" value={q} onChangeText={setQ} placeholder="Numéro ou fournisseur" />
        <Paged items={list} empty={<Empty icon="shopping-cart" title="Aucun achat ici" text="Changez la période ou les filtres, ou enregistrez un achat." />} render={(p) => {
          const st = syncTag(p);
          return (
            <ListItem key={p.id} title={`${p.supplier_name ?? '—'} · ${formatKg(p.net_kg)}`}
                      subtitle={`${p.number ?? 'Provisoire'} · ${formatDateTime(p.purchased_at)} · ${zoneName(p.zone_id)}\n${formatAmount(p.total_amount, p.currency)} · solde ${formatAmount(p.balance, p.currency)}`}
                      right={<Tag label={st?.label.slice(0, 16) ?? PURCHASE_STATUS[p.status].label} tone={st?.tone ?? PURCHASE_STATUS[p.status].tone} />}
                      onPress={() => router.push({ pathname: '/achats/[id]', params: { id: p.id } })} />
          );
        }} />
      </Card>
    </Screen>
  );
}
