import { CUSTOMER_KINDS, dec, minusDecimals, sumDecimals } from '@cacao/core';
import { router } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../../auth/session-context';
import { errorText } from '../../../../lib/api';
import { salesLabel, useSalesData } from '../../../../sales/components';
import { shareCsv } from '../../../../sales/documents';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Subtitle, Tag } from '../../../../ui/components';
import { formatAmount } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

/** Liste des clients (Prompt 7 §1) : recherche, meilleurs clients, export pour Excel. */
export default function CustomersScreen() {
  const { companyId, can } = useActiveCompany();
  const d = useSalesData(companyId);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<string>('all');
  const [message, setMessage] = useState<string | null>(null);

  const stats = new Map<string, { count: number; revenue: Map<string, string>; balance: Map<string, string> }>();
  for (const s of d.sales) {
    if (s.status !== 'validated') continue;
    const st = stats.get(s.customer_id) ?? { count: 0, revenue: new Map(), balance: new Map() };
    st.count += 1;
    st.revenue.set(s.currency, sumDecimals([st.revenue.get(s.currency), minusDecimals(s.net_amount, s.credited_amount)]));
    st.balance.set(s.currency, sumDecimals([st.balance.get(s.currency), s.balance]));
    stats.set(s.customer_id, st);
  }
  const needle = q.trim().toLowerCase();
  const list = d.customers.filter((c) => (kind === 'all' || c.kind === kind)
    && (!needle || [c.name, c.code, c.phone, c.city].some((v) => v?.toLowerCase().includes(needle))));
  const best = [...stats.entries()].sort((a, b) => dec(b[1].revenue.get('USD') ?? '0').cmp(dec(a[1].revenue.get('USD') ?? '0'))).slice(0, 5);
  const fmt = (m: Map<string, string> | undefined) => (m && m.size ? [...m.entries()].map(([c, v]) => formatAmount(v, c)).join(' + ') : '—');

  async function exportCsv() {
    setMessage(null);
    try {
      await shareCsv('clients.csv', ['Code', 'Nom', 'Type', 'Téléphone', 'Ville', 'Pays', 'Devise', 'Délai (jours)', 'Limite de crédit', 'Statut', 'Ventes', 'Chiffre d’affaires', 'Solde dû'],
        list.map((c) => [c.code, c.name, salesLabel.customerKind(c.kind), c.phone ?? '', c.city ?? '', c.country ?? '', c.currency, String(c.payment_days),
          c.credit_limit ?? '', c.status, String(stats.get(c.id)?.count ?? 0), fmt(stats.get(c.id)?.revenue), fmt(stats.get(c.id)?.balance)]));
    } catch (e) {
      setMessage(errorText(e));
    }
  }

  return (
    <Screen>
      {message ? <Banner kind="error">{message}</Banner> : null}
      {can('customers.manage') || can('sales.create') ? <Button label="➕ Nouveau client" onPress={() => router.push('/ventes/clients/nouveau')} /> : null}
      {best.length > 0 ? (
        <Card>
          <Subtitle>Meilleurs clients</Subtitle>
          {best.map(([id, st]) => (
            <ListItem key={id} title={d.customerName(id)} subtitle={`${st.count} vente(s) · ${fmt(st.revenue)}`}
                      onPress={() => router.push({ pathname: '/ventes/clients/[id]', params: { id } })} />
          ))}
        </Card>
      ) : null}
      <Card>
        <Field label="Rechercher (nom, code, téléphone, ville)" value={q} onChangeText={setQ} />
        <Choice value={kind} onChange={setKind} options={[{ value: 'all', label: 'Tous' }, ...CUSTOMER_KINDS.map((k) => ({ value: k.value, label: k.label }))]} />
        {list.map((c) => (
          <ListItem key={c.id} title={`${c.name} (${c.code})`}
                    subtitle={`${salesLabel.customerKind(c.kind)}${c.city ? ` · ${c.city}` : ''}${c.phone ? ` · ${c.phone}` : ''} · solde ${fmt(stats.get(c.id)?.balance)}`}
                    right={c.status !== 'active' ? <Tag label={c.status === 'suspended' ? 'Suspendu' : 'Archivé'} tone="danger" /> : c.code === 'à envoyer' ? <Tag label="À envoyer" tone="warning" /> : null}
                    onPress={() => router.push({ pathname: '/ventes/clients/[id]', params: { id: c.id } })} />
        ))}
        {list.length === 0 ? <Muted>Aucun client.</Muted> : null}
        <Button label="Exporter pour Excel (CSV)" variant="secondary" onPress={() => void exportCsv()} />
      </Card>
    </Screen>
  );
}
