import { CONTRACT_TYPES, EMPLOYEE_CATEGORIES, PAY_PERIODS } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { useRefs } from '../../../purchases/refs';
import { CURRENCIES, useEmployees } from '../../../staff/components';
import { useSync } from '../../../sync/sync-context';
import { memberName, useMembers } from '../../../team/types';
import { Banner, Button, Card, Choice, Field, Muted, OnlineOnly, Screen, Subtitle, Title } from '../../../ui/components';
import { parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Créer ou modifier une fiche employé. Un acheteur doit être relié à un compte (il saisit lui-même ses achats). */
export default function EmployeeForm() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { companyId, can } = useActiveCompany();
  const { isOnline, sync } = useSync();
  const refs = useRefs(companyId);
  const emps = useEmployees();
  const members = useMembers(companyId).data;
  const e = emps.list.find((x) => x.id === id);
  const [f, setF] = useState({
    full_name: e?.full_name ?? '', category: e?.category ?? 'acheteur', user_id: e?.user_id ?? '', phone: e?.phone ?? '', address: e?.address ?? '',
    job_title: e?.job_title ?? '', hired_on: e?.hired_on ?? '', contract_type: e?.contract_type ?? 'cdi', salary: e?.salary ?? '',
    salary_currency: e?.salary_currency ?? 'USD', pay_period: e?.pay_period ?? 'month', depot_id: e?.depot_id ?? '', zone_id: e?.zone_id ?? '',
    manager_id: e?.manager_id ?? '', work_currency: e?.work_currency ?? 'USD', max_price: '', indicative_price: '', notes: e?.notes ?? '', photo_path: e?.photo_path ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const taken = new Set(emps.list.filter((x) => x.id !== id && x.user_id).map((x) => x.user_id));

  async function save() {
    setError(null);
    if (f.full_name.trim().length < 2) return setError('Nom obligatoire.');
    if (f.category === 'acheteur' && !f.user_id) return setError('Un acheteur doit être relié à un compte utilisateur.');
    const salary = f.salary.trim() ? parseAmount(f.salary, 2) : null;
    if (f.salary.trim() && !salary) return setError('Salaire invalide.');
    const max = f.max_price.trim() ? parseAmount(f.max_price, 4) : null;
    if (f.max_price.trim() && !max) return setError('Prix maximum invalide.');
    setBusy(true);
    try {
      const newId = await rpc<string>('save_employee', { p_company: companyId, p_employee: id ?? null, p_data: {
        ...f, user_id: f.user_id || null, salary, salary_currency: salary ? f.salary_currency : null, max_price: max,
        indicative_price: f.indicative_price.trim() ? parseAmount(f.indicative_price, 4) : null,
        work_currency: f.category === 'acheteur' ? f.work_currency : null,
      } });
      await sync('manual');
      router.replace({ pathname: '/personnel/employe/[id]', params: { id: newId } });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>{e ? `Modifier ${e.full_name}` : 'Nouvel employé'}</Title>
        <Field label="Nom complet" value={f.full_name} onChangeText={set('full_name')} />
        <Muted>Fonction</Muted>
        <Choice value={f.category} onChange={set('category')} options={EMPLOYEE_CATEGORIES} />
        <Field label="Intitulé du poste (facultatif)" value={f.job_title} onChangeText={set('job_title')} />
        <Muted>Compte utilisateur {f.category === 'acheteur' ? '(obligatoire pour un acheteur)' : '(facultatif)'}</Muted>
        <Choice value={f.user_id} onChange={set('user_id')} options={[{ value: '', label: 'Sans accès à l’application' },
          ...members.filter((m) => m.status === 'active' && !taken.has(m.user_id)).map((m) => ({ value: m.user_id, label: memberName(m) }))]} />
        <Field label="Téléphone" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" />
        <Field label="Adresse" value={f.address} onChangeText={set('address')} />
        <Field label="Photo (lien ou nom du fichier, facultatif)" value={f.photo_path} onChangeText={set('photo_path')} />
        <Field label="Date d’embauche (AAAA-MM-JJ)" value={f.hired_on} onChangeText={set('hired_on')} />
        <Muted>Type de contrat</Muted>
        <Choice value={f.contract_type} onChange={set('contract_type')} options={CONTRACT_TYPES} />
        <Muted>Dépôt</Muted>
        <Choice value={f.depot_id} onChange={set('depot_id')} options={[{ value: '', label: 'Aucun' }, ...refs.activeDepots.map((d) => ({ value: d.id, label: d.name }))]} />
        <Muted>Zone principale</Muted>
        <Choice value={f.zone_id} onChange={set('zone_id')} options={[{ value: '', label: 'Aucune' }, ...refs.activeZones.map((z) => ({ value: z.id, label: z.name }))]} />
        <Muted>Responsable</Muted>
        <Choice value={f.manager_id} onChange={set('manager_id')} options={[{ value: '', label: 'Aucun' }, ...emps.list.filter((x) => x.id !== id && x.status === 'active').map((x) => ({ value: x.id, label: x.full_name }))]} />
      </Card>
      <Card>
        <Subtitle>Salaire (facultatif)</Subtitle>
        <Field label="Salaire de base" value={f.salary} onChangeText={set('salary')} keyboardType="decimal-pad" />
        <Choice value={f.salary_currency} onChange={set('salary_currency')} options={CURRENCIES} />
        <Choice value={f.pay_period} onChange={set('pay_period')} options={PAY_PERIODS} />
      </Card>
      {f.category === 'acheteur' ? (
        <Card>
          <Subtitle>Fiche acheteur</Subtitle>
          <Muted>Devise de travail</Muted>
          <Choice value={f.work_currency} onChange={set('work_currency')} options={CURRENCIES} />
          {can('prices.manage') ? (
            <>
              <Field label="Prix maximum par kg (laisser vide pour ne pas changer)" value={f.max_price} onChangeText={set('max_price')} keyboardType="decimal-pad" />
              <Field label="Prix indicatif par kg (facultatif)" value={f.indicative_price} onChangeText={set('indicative_price')} keyboardType="decimal-pad" />
              <Muted>Le prix maximum devient une règle de prix propre à cet acheteur : au-delà, l’achat demande une autorisation.</Muted>
            </>
          ) : null}
          <Muted>Le budget, la remise de fonds et les zones se gèrent sur la fiche de l’acheteur.</Muted>
        </Card>
      ) : null}
      <Card>
        <Field label="Notes" value={f.notes} onChangeText={set('notes')} multiline />
        <Button label="Enregistrer" onPress={() => void save()} loading={busy} />
      </Card>
    </Screen>
  );
}
