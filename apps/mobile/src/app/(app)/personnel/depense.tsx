import { BUYER_EXPENSE_CATEGORIES, dec, newId, type CurrencyCode } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { useRefs } from '../../../purchases/refs';
import { CURRENCIES, useEmployees, useStaffActor } from '../../../staff/components';
import { staffOp } from '../../../staff/store';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, Screen, Title } from '../../../ui/components';
import { parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Déclarer une dépense d'acheteur (hors connexion). Elle reste « en attente » jusqu'à la validation d'un responsable. */
export default function BuyerExpenseForm() {
  const params = useLocalSearchParams<{ buyer?: string }>();
  const db = useSQLiteContext();
  const actor = useStaffActor();
  const { companyId, userId, can } = useActiveCompany();
  const { notifyChange } = useSync();
  const refs = useRefs(companyId);
  const emps = useEmployees();
  const forOther = !!params.buyer && params.buyer !== userId;
  const [f, setF] = useState({ category: 'transport', amount: '', currency: 'USD' as CurrencyCode, date: new Date().toISOString().slice(0, 10), zone: '', reason: '', attachment: '' });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  async function save() {
    setError(null);
    if (!actor) return;
    const amount = parseAmount(f.amount, 2);
    if (!amount || dec(amount).lte(0)) return setError('Montant invalide.');
    if (f.reason.trim().length < 3) return setError('Expliquez le motif de la dépense.');
    await staffOp(db, actor, 'buyer.expense.create', {
      id: newId(), buyer_id: forOther ? params.buyer : userId, category: f.category, amount, currency: f.currency, entry_date: f.date,
      zone_id: f.zone || null, reason: f.reason.trim(), attachment: f.attachment.trim() || null,
    });
    notifyChange();
    router.back();
  }

  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>{forOther ? `Dépense pour ${emps.name(params.buyer)}` : 'Nouvelle dépense'}</Title>
        <Muted>{forOther && can('staff.expenses') ? 'Saisie par un responsable : validée directement si le budget le permet.' : 'Elle sera vérifiée par un responsable. Une fois validée, elle justifie une partie des fonds reçus.'}</Muted>
        <Choice value={f.category} onChange={set('category')} options={BUYER_EXPENSE_CATEGORIES} />
        <Field label="Montant" value={f.amount} onChangeText={set('amount')} keyboardType="decimal-pad" />
        <Choice value={f.currency} onChange={(v) => setF({ ...f, currency: v })} options={CURRENCIES} />
        <Field label="Date (AAAA-MM-JJ)" value={f.date} onChangeText={set('date')} />
        <Muted>Zone</Muted>
        <Choice value={f.zone} onChange={set('zone')} options={[{ value: '', label: 'Aucune' }, ...refs.activeZones.map((z) => ({ value: z.id, label: z.name }))]} />
        <Field label="Motif" value={f.reason} onChangeText={set('reason')} placeholder="Ex. moto Oïcha → Beni" />
        <Field label="Pièce justificative (numéro du reçu, facultatif)" value={f.attachment} onChangeText={set('attachment')} />
        <Button label="Enregistrer la dépense" onPress={() => void save()} />
      </Card>
    </Screen>
  );
}
