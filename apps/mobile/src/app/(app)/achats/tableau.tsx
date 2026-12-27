import { type CurrencyCode } from '@cacao/core';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { rpc } from '../../../lib/api';
import { useRemote } from '../../../lib/use-remote';
import { today, useRefs } from '../../../purchases/refs';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, Choice, ListItem, Loading, Muted, OnlineOnly, Screen, Stat, StatRow, Subtitle, Title } from '../../../ui/components';
import { formatAmount, formatKg, formatPrice } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Dashboard {
  count: number; quantity_kg: string; pending_approval: number;
  by_currency: { currency: CurrencyCode; count: number; quantity_kg: string; total: string; paid: string; advance: string; balance: string; average_price: string | null }[];
  advances_outstanding: { currency: CurrencyCode; amount: string }[];
  by_zone: { id: string | null; name: string; quantity_kg: string }[];
  by_supplier: { id: string; name: string; quantity_kg: string }[];
  by_buyer: { id: string; name: string; quantity_kg: string }[];
  price_trend: { day: string; currency: CurrencyCode; average_price: string }[];
}
type Period = 'today' | 'week' | 'month' | 'year';

const from = (p: Period) => {
  const d = new Date();
  if (p === 'week') d.setDate(d.getDate() - 6);
  if (p === 'month') d.setDate(1);
  if (p === 'year') { d.setMonth(0); d.setDate(1); }
  return p === 'today' ? today() : d.toISOString().slice(0, 10);
};

/** Tableau de bord des achats (Prompt 4 §12) — calculé par le serveur selon les droits de l'utilisateur. */
export default function PurchaseDashboardScreen() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const { activeZones } = useRefs(companyId);
  const [period, setPeriod] = useState<Period>('today');
  const [zone, setZone] = useState('');
  const [currency, setCurrency] = useState<'' | CurrencyCode>('');
  const [payStatus, setPayStatus] = useState('');
  const load = useCallback(() => (isOnline ? rpc<Dashboard>('purchase_dashboard', {
    p_company: companyId, p_from: from(period), p_to: today(), p_zone: zone || null, p_supplier: null, p_buyer: null,
    p_depot: null, p_currency: currency || null, p_payment_status: payStatus || null,
  }) : Promise.resolve(null)), [companyId, isOnline, period, zone, currency, payStatus]);
  const { data, error, loading } = useRemote(load, null);

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  return (
    <Screen>
      <Card>
        <Choice value={period} onChange={setPeriod} options={[{ value: 'today', label: 'Aujourd’hui' }, { value: 'week', label: '7 jours' },
          { value: 'month', label: 'Ce mois' }, { value: 'year', label: 'Cette année' }]} />
        {activeZones.length > 0 ? (
          <Choice value={zone} onChange={setZone} options={[{ value: '', label: 'Toutes zones' }, ...activeZones.map((z) => ({ value: z.id, label: z.name }))]} />
        ) : null}
        <Choice value={currency} onChange={setCurrency} options={[{ value: '', label: 'Toutes devises' }, { value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
        <Choice value={payStatus} onChange={setPayStatus} options={[{ value: '', label: 'Tous' }, { value: 'unpaid', label: 'Non payés' },
          { value: 'partial', label: 'Partiels' }, { value: 'paid', label: 'Payés' }]} />
      </Card>
      {error ? <Banner kind="error">{error}</Banner> : null}
      {loading && !data ? <Loading /> : null}
      {data ? (
        <>
          <Card>
            <Title>Synthèse</Title>
            <StatRow>
              <Stat label="Achats" value={String(data.count)} />
              <Stat label="Quantité achetée" value={formatKg(data.quantity_kg)} tone="info" />
              <Stat label="En attente d’approbation" value={String(data.pending_approval)} tone={data.pending_approval ? 'warning' : 'success'} />
            </StatRow>
          </Card>
          {data.by_currency.map((c) => (
            <Card key={c.currency}>
              <Subtitle>En {c.currency === 'CDF' ? 'FC' : 'USD'} ({c.count} achats)</Subtitle>
              <StatRow>
                <Stat label="Montant des achats" value={formatAmount(c.total, c.currency)} />
                <Stat label="Prix moyen / kg" value={formatPrice(c.average_price, c.currency)} />
              </StatRow>
              <StatRow>
                <Stat label="Payé" value={formatAmount(c.paid, c.currency)} tone="success" />
                <Stat label="Avances imputées" value={formatAmount(c.advance, c.currency)} />
                <Stat label="Reste à payer" value={formatAmount(c.balance, c.currency)} tone="warning" />
              </StatRow>
            </Card>
          ))}
          {data.advances_outstanding.length > 0 ? (
            <Card>
              <Subtitle>Avances non régularisées</Subtitle>
              <StatRow>
                {data.advances_outstanding.map((a) => <Stat key={a.currency} label={a.currency === 'CDF' ? 'FC' : 'USD'} value={formatAmount(a.amount, a.currency)} tone="info" />)}
              </StatRow>
            </Card>
          ) : null}
          <Card>
            <Subtitle>Achats par zone</Subtitle>
            {data.by_zone.map((z) => <ListItem key={z.id ?? 'none'} title={z.name} right={<Muted>{formatKg(z.quantity_kg)}</Muted>} />)}
            {data.by_zone.length === 0 ? <Muted>Aucun achat.</Muted> : null}
          </Card>
          <Card>
            <Subtitle>Principaux fournisseurs</Subtitle>
            {data.by_supplier.map((s) => <ListItem key={s.id} title={s.name} right={<Muted>{formatKg(s.quantity_kg)}</Muted>} />)}
            {data.by_supplier.length === 0 ? <Muted>Aucun achat.</Muted> : null}
          </Card>
          {data.by_buyer.length > 1 ? (
            <Card>
              <Subtitle>Performance des acheteurs</Subtitle>
              {data.by_buyer.map((b) => <ListItem key={b.id} title={b.name} right={<Muted>{formatKg(b.quantity_kg)}</Muted>} />)}
            </Card>
          ) : null}
          <Card>
            <Subtitle>Évolution du prix moyen</Subtitle>
            {data.price_trend.slice(-14).map((p) => (
              <ListItem key={`${p.day}-${p.currency}`} title={new Date(p.day).toLocaleDateString('fr-FR')} right={<Muted>{formatPrice(p.average_price, p.currency)} / kg</Muted>} />
            ))}
            {data.price_trend.length === 0 ? <Muted>Aucune donnée.</Muted> : null}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
