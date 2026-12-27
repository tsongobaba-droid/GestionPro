import { newId } from '@cacao/core';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { useRefs } from '../../../purchases/refs';
import { useStaffActor } from '../../../staff/components';
import { staffOp } from '../../../staff/store';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, Screen, Title } from '../../../ui/components';
import { parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Rapport d'activité du jour (hors connexion, date réelle conservée). */
export default function ActivityReport() {
  const db = useSQLiteContext();
  const actor = useStaffActor();
  const { companyId } = useActiveCompany();
  const { notifyChange } = useSync();
  const refs = useRefs(companyId);
  const [f, setF] = useState({ date: new Date().toISOString().slice(0, 10), zone: '', kg: '', summary: '', issues: '' });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  async function save() {
    setError(null);
    if (!actor) return;
    if (f.summary.trim().length < 3) return setError('Décrivez votre journée en quelques mots.');
    const kg = f.kg.trim() ? parseAmount(f.kg, 3) : null;
    if (f.kg.trim() && !kg) return setError('Quantité invalide.');
    await staffOp(db, actor, 'buyer.report.create', {
      id: newId(), report_date: f.date, zone_id: f.zone || null, kg_declared: kg, summary: f.summary.trim(), issues: f.issues.trim() || null,
    });
    notifyChange();
    router.back();
  }

  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>Rapport d’activité</Title>
        <Muted>Envoyé au responsable dès que le téléphone retrouve Internet.</Muted>
        <Field label="Date (AAAA-MM-JJ)" value={f.date} onChangeText={set('date')} />
        <Muted>Zone visitée</Muted>
        <Choice value={f.zone} onChange={set('zone')} options={[{ value: '', label: 'Aucune' }, ...refs.activeZones.map((z) => ({ value: z.id, label: z.name }))]} />
        <Field label="Quantité achetée (kg, facultatif)" value={f.kg} onChangeText={set('kg')} keyboardType="decimal-pad" />
        <Field label="Résumé de la journée" value={f.summary} onChangeText={set('summary')} multiline />
        <Field label="Difficultés rencontrées (facultatif)" value={f.issues} onChangeText={set('issues')} multiline />
        <Button label="Envoyer le rapport" onPress={() => void save()} />
      </Card>
    </Screen>
  );
}
