import type { SubscriptionStatus } from '@cacao/core';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Chips } from '../../../analytics/components';
import { SUB_STATUS, SUB_TONE, type CustomerRow } from '../../../billing/admin';
import { RemoteState, useAction, useRpc } from '../../../billing/components';
import { shareCsv } from '../../../sales/documents';
import { useSync } from '../../../sync/sync-context';
import { Button, Card, Field, ListItem, Muted, Screen, Subtitle, Tag } from '../../../ui/components';
import { formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const TYPES = [{ value: '', label: 'Tous' }, { value: 'individuel', label: 'Individuels' }, { value: 'professionnel', label: 'Professionnels' }, { value: 'entreprise', label: 'Entreprises' }] as const;

/** Clients de CACAO PROFIT : informations commerciales uniquement. */
export default function KtsCustomers() {
  const { isOnline } = useSync();
  const [status, setStatus] = useState<SubscriptionStatus | ''>('');
  const [type, setType] = useState<(typeof TYPES)[number]['value']>('');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const remote = useRpc<CustomerRow[]>('admin_customers', { p_filters: { status, type, search } });
  const act = useAction();
  if (!isOnline || !remote.data) return <RemoteState remote={remote} />;
  const list = remote.data;
  return (
    <Screen>
      <Card>
        <Field label="Rechercher un client" value={text} onChangeText={setText} onSubmitEditing={() => setSearch(text.trim())} returnKeyType="search" />
        <Button label="Rechercher" variant="secondary" onPress={() => setSearch(text.trim())} />
        <Chips options={TYPES} value={type} onChange={setType} />
        <Chips options={[{ value: '', label: 'Tous statuts' }, ...(Object.keys(SUB_STATUS) as SubscriptionStatus[]).map((s) => ({ value: s, label: SUB_STATUS[s] }))]} value={status} onChange={setStatus} />
      </Card>
      <Card>
        <Subtitle>{list.length} client(s)</Subtitle>
        {list.length === 0 ? <Muted>Aucun client ne correspond.</Muted> : null}
        {list.map((c) => (
          <ListItem key={c.id} title={c.name} subtitle={`${c.plan_name} · ${c.users} utilisateur(s)${c.current_period_end ? ` · échéance ${formatDate(c.current_period_end)}` : ''}${c.has_pending_order ? ' · demande en attente' : ''}`}
                    right={<Tag label={SUB_STATUS[c.status]} tone={SUB_TONE[c.status]} />} onPress={() => router.push(`/kts/client/${c.id}` as Href)} />
        ))}
        {list.length ? <Button label="📊 Exporter pour Excel" variant="link" onPress={() => void act.run(() => shareCsv('clients-cacao-profit.csv',
          ['Client', 'Type', 'Ville', 'Téléphone', 'Formule', 'Statut', 'Échéance', 'Utilisateurs', 'Inscrit le'],
          list.map((c) => [c.name, c.type, c.city ?? '', c.phone ?? '', c.plan_name, SUB_STATUS[c.status], formatDate(c.current_period_end), String(c.users), formatDate(c.created_at)])), 'Fichier prêt.')} /> : null}
        {act.banner}
      </Card>
    </Screen>
  );
}
