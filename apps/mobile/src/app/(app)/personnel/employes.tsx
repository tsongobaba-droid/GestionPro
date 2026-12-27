import { EMPLOYEE_CATEGORIES } from '@cacao/core';
import { router } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { useRefs } from '../../../purchases/refs';
import { STATUS_TONE, staffLabel, useEmployees } from '../../../staff/components';
import { Button, Card, Choice, Field, ListItem, Muted, Screen, Tag, Title } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Liste du personnel : filtre par fonction, statut et recherche. */
export default function EmployeesScreen() {
  const { companyId, can } = useActiveCompany();
  const refs = useRefs(companyId);
  const { list } = useEmployees();
  const [cat, setCat] = useState('');
  const [status, setStatus] = useState('active');
  const [q, setQ] = useState('');
  const rows = list.filter((e) => (!cat || e.category === cat) && (!status || e.status === status)
    && (!q.trim() || `${e.full_name} ${e.number} ${e.phone ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())));

  return (
    <Screen>
      {can('staff.create') ? <Button label="➕ Nouvel employé" onPress={() => router.push('/personnel/employe-form')} /> : null}
      <Card>
        <Title>Personnel ({rows.length})</Title>
        <Field label="Rechercher (nom, numéro, téléphone)" value={q} onChangeText={setQ} />
        <Choice value={status} onChange={setStatus} options={[{ value: 'active', label: 'Actifs' }, { value: 'suspended', label: 'Suspendus' }, { value: 'inactive', label: 'Inactifs' }, { value: '', label: 'Tous' }]} />
        <Choice value={cat} onChange={setCat} options={[{ value: '', label: 'Toutes les fonctions' }, ...EMPLOYEE_CATEGORIES]} />
        {rows.map((e) => (
          <ListItem key={e.id} title={`${e.full_name} · ${e.number}`} subtitle={`${staffLabel.category(e.category)}${e.zone_id ? ` · ${refs.zoneName(e.zone_id)}` : ''}${e.phone ? ` · ${e.phone}` : ''}`}
                    right={<Tag label={staffLabel.status(e.status)} tone={STATUS_TONE[e.status]} />}
                    onPress={() => router.push({ pathname: '/personnel/employe/[id]', params: { id: e.id } })} />
        ))}
        {!rows.length ? <Muted>Aucun employé. Les données se mettent à jour à chaque synchronisation.</Muted> : null}
      </Card>
    </Screen>
  );
}
