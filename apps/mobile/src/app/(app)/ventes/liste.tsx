import { router } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText } from '../../../lib/api';
import { useRefs } from '../../../purchases/refs';
import { PendingSalesList, saleRemaining, SaleStatusTag, salesLabel, useSalesData } from '../../../sales/components';
import { shareCsv } from '../../../sales/documents';
import { Banner, Button, Card, Choice, Empty, Field, ListItem, Paged, Screen } from '../../../ui/components';
import { formatAmount, formatDate, formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Liste des ventes avec filtres simples et export pour Excel. */
export default function SalesListScreen() {
  const { companyId } = useActiveCompany();
  const d = useSalesData(companyId);
  const refs = useRefs(companyId);
  const [status, setStatus] = useState('all');
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const needle = q.trim().toLowerCase();
  const list = d.sales.filter((s) => {
    if (status === 'draft' && s.status !== 'draft') return false;
    if (status === 'unpaid' && !(s.status === 'validated' && Number(s.balance) > 0)) return false;
    if (status === 'to_deliver' && !(s.status === 'validated' && Number(saleRemaining(s)) > 0)) return false;
    if (status === 'cancelled' && s.status !== 'cancelled') return false;
    return !needle || [s.number, d.customerName(s.customer_id)].some((v) => v.toLowerCase().includes(needle));
  });
  async function exportCsv() {
    setError(null);
    try {
      await shareCsv('ventes.csv', ['Numéro', 'Date', 'Client', 'Dépôt', 'État', 'Qualité', 'Kg', 'Prix/kg', 'Devise', 'Brut', 'Remise', 'Frais', 'Net', 'Payé', 'Avoirs', 'Solde', 'Statut', 'Paiement'],
        list.map((s) => [s.number, formatDate(s.sold_at), d.customerName(s.customer_id), refs.depotName(s.depot_id), salesLabel.state(s.state), salesLabel.quality(s.quality),
          s.quantity_kg, s.unit_price, s.currency, s.gross_amount, s.discount, s.extra_fees, s.net_amount, s.paid_amount, s.credited_amount, s.balance,
          salesLabel.sale(s.status), salesLabel.payment(s.payment_status)]));
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Field label="Rechercher (numéro, client)" value={q} onChangeText={setQ} />
        <Choice value={status} onChange={setStatus} options={[{ value: 'all', label: 'Toutes' }, { value: 'unpaid', label: 'À encaisser' },
          { value: 'to_deliver', label: 'À livrer' }, { value: 'draft', label: 'Brouillons' }, { value: 'cancelled', label: 'Annulées' }]} />
        <Paged items={list} empty={<Empty icon="handshake" title="Aucune vente" />} render={(s) => (
          <ListItem key={s.id} title={`${s.number} · ${d.customerName(s.customer_id)}`}
                    subtitle={`${formatDate(s.sold_at)} · ${formatKg(s.quantity_kg)} · ${formatAmount(s.net_amount, s.currency)}${Number(s.balance) > 0 && s.status === 'validated' ? ` · reste ${formatAmount(s.balance, s.currency)}` : ''}${s.blocked_reason && s.status === 'draft' ? ` · ${s.blocked_reason}` : ''}`}
                    right={<SaleStatusTag s={s} />} onPress={() => router.push({ pathname: '/ventes/[id]', params: { id: s.id } })} />
        )} />
        <Button label="Exporter pour Excel (CSV)" variant="secondary" onPress={() => void exportCsv()} />
      </Card>
      <PendingSalesList ops={d.pending} filter={(op) => op.type === 'sale.create' || op.type === 'sale.validate'} />
    </Screen>
  );
}
