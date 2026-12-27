import { router } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { label, syncTag, useLocal, useRefs } from '../../../purchases/refs';
import { listSuppliers } from '../../../purchases/store';
import { Button, Card, Empty, Field, ListItem, Paged, Screen, Tag, Title } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Liste des fournisseurs (Prompt 4 §2) — disponible hors connexion. Recherche : nom, téléphone, code, zone. */
export default function SuppliersScreen() {
  const { companyId, can } = useActiveCompany();
  const { zoneName } = useRefs(companyId);
  const suppliers = useLocal((db) => listSuppliers(db, companyId), [], [companyId]);
  const [q, setQ] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const s = q.trim().toLowerCase();
  const list = suppliers.filter((x) =>
    (showInactive || x.status === 'active')
    && (!s || [x.name, x.phone, x.code, zoneName(x.zone_id)].some((v) => v?.toLowerCase().includes(s))));

  return (
    <Screen>
      {can('suppliers.create') ? <Button label="Nouveau fournisseur" onPress={() => router.push('/fournisseurs/nouveau')} /> : null}
      <Card>
        <Title>Fournisseurs ({list.length})</Title>
        <Field label="Rechercher" value={q} onChangeText={setQ} placeholder="Nom, téléphone, code ou zone" />
        <Button label={showInactive ? 'Masquer les inactifs' : 'Afficher aussi les inactifs'} variant="link"
                onPress={() => setShowInactive((v) => !v)} />
        <Paged items={list} empty={<Empty icon="users" title="Aucun fournisseur" text="Synchronisez ou ajoutez-en un." />} render={(x) => {
          const st = syncTag(x);
          return (
            <ListItem key={x.id} title={`${x.name}${x.code ? ` · ${x.code}` : ''}`}
                      subtitle={[label.category(x.category), zoneName(x.zone_id), x.phone].filter(Boolean).join(' · ')}
                      right={st ? <Tag label={st.label.slice(0, 22)} tone={st.tone} />
                        : x.status !== 'active' ? <Tag label="Inactif" tone="neutral" /> : undefined}
                      onPress={() => router.push({ pathname: '/fournisseurs/[id]', params: { id: x.id } })} />
          );
        }} />
      </Card>
    </Screen>
  );
}
