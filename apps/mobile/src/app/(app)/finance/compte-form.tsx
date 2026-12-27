import { FINANCE_ACCOUNT_KINDS, MOBILE_MONEY_OPERATORS, type CurrencyCode } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { CURRENCIES, useFinanceData } from '../../../finance/components';
import { errorText, rpc } from '../../../lib/api';
import { memberName, useMembers } from '../../../team/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, OnlineOnly, Screen, Title } from '../../../ui/components';
import { parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/**
 * Création ou modification d'une caisse / d'un compte (Prompt 8 §2–§4). En ligne seulement.
 * Le type, la devise et le solde initial ne changent plus après création : une correction passe par un mouvement tracé.
 * Aucun identifiant ni mot de passe bancaire n'est demandé ni enregistré.
 */
export default function AccountFormScreen() {
  const params = useLocalSearchParams<{ id?: string; kind?: string }>();
  const { companyId } = useActiveCompany();
  const { isOnline, sync } = useSync();
  const d = useFinanceData(companyId);
  const members = useMembers(companyId).data;
  const existing = d.account(params.id);
  const [f, setF] = useState({
    name: existing?.name ?? '', code: existing?.code ?? '', kind: (existing?.kind ?? params.kind ?? 'caisse') as string,
    currency: (existing?.currency ?? 'USD') as CurrencyCode, opening: existing?.opening_balance ?? '0', openingDate: existing?.opening_date ?? new Date().toISOString().slice(0, 10),
    manager: existing?.manager_id ?? '', location: existing?.location ?? '', bank: existing?.bank_name ?? '', holder: existing?.holder_name ?? '',
    ref: existing?.account_ref ?? '', operator: existing?.operator ?? 'M-Pesa', low: existing?.low_balance ?? '', notes: existing?.notes ?? '',
    status: existing?.status ?? 'active',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  async function save() {
    setError(null);
    if (f.name.trim().length < 2) return setError('Nom du compte obligatoire.');
    const opening = parseAmount(f.opening || '0', 2);
    if (opening === null) return setError('Solde initial invalide.');
    const low = f.low.trim() ? parseAmount(f.low, 2) : null;
    if (f.low.trim() && low === null) return setError('Seuil d’alerte invalide.');
    const data: Record<string, unknown> = {
      name: f.name.trim(), code: f.code.trim() || null, manager_id: f.manager || null, location: f.location.trim() || null,
      bank_name: f.kind === 'banque' ? f.bank.trim() || null : null, holder_name: f.kind !== 'caisse' ? f.holder.trim() || null : null,
      account_ref: f.kind !== 'caisse' ? f.ref.trim() || null : null, operator: f.kind === 'mobile_money' ? f.operator : null,
      low_balance: low, notes: f.notes.trim() || null,
    };
    if (existing) data.status = f.status;
    else Object.assign(data, { kind: f.kind, currency: f.currency, opening_balance: opening, opening_date: f.openingDate });
    setBusy(true);
    try {
      const id = await rpc<string>('save_finance_account', { p_company: companyId, p_account: existing?.id ?? null, p_data: data });
      await sync('manual');
      router.replace({ pathname: '/finance/compte/[id]', params: { id } });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>{existing ? 'Modifier le compte' : 'Nouveau compte'}</Title>
        {!existing ? (
          <>
            <Muted>Type</Muted>
            <Choice value={f.kind} onChange={set('kind')} options={FINANCE_ACCOUNT_KINDS.map((k) => ({ value: k.value, label: k.label }))} />
            <Muted>Devise (une caisse en FC et une autre en USD si vous travaillez avec les deux)</Muted>
            <Choice value={f.currency} onChange={(v) => setF({ ...f, currency: v })} options={CURRENCIES} />
          </>
        ) : <Muted>Type et devise fixés à la création.</Muted>}
        <Field label="Nom" value={f.name} onChangeText={set('name')} placeholder={f.kind === 'caisse' ? 'Caisse principale' : f.kind === 'banque' ? 'Banque USD' : 'M-Pesa dépôt'} />
        <Field label="Code (optionnel)" value={f.code} onChangeText={set('code')} autoCapitalize="characters" />
        {f.kind === 'banque' ? <Field label="Banque" value={f.bank} onChangeText={set('bank')} /> : null}
        {f.kind === 'mobile_money' ? (
          <>
            <Muted>Opérateur</Muted>
            <Choice value={f.operator} onChange={set('operator')} options={MOBILE_MONEY_OPERATORS.map((o) => ({ value: o, label: o }))} />
          </>
        ) : null}
        {f.kind !== 'caisse' ? (
          <>
            <Field label="Titulaire" value={f.holder} onChangeText={set('holder')} />
            <Field label={f.kind === 'banque' ? 'Numéro de compte (masqué, ex. ****1234)' : 'Numéro de téléphone du compte'} value={f.ref} onChangeText={set('ref')} />
            <Muted>Ne saisissez jamais de mot de passe, code PIN ou identifiant de connexion bancaire.</Muted>
          </>
        ) : null}
        <Muted>Responsable</Muted>
        <Choice value={f.manager} onChange={set('manager')} options={[{ value: '', label: 'Aucun' }, ...members.filter((m) => m.status === 'active').map((m) => ({ value: m.user_id, label: memberName(m) }))]} />
        <Field label="Emplacement (dépôt, ville…)" value={f.location} onChangeText={set('location')} />
        {!existing ? (
          <>
            <Field label="Solde d’ouverture" value={f.opening} onChangeText={set('opening')} keyboardType="decimal-pad" />
            <Field label="Date d’ouverture (AAAA-MM-JJ)" value={f.openingDate} onChangeText={set('openingDate')} />
          </>
        ) : <Muted>Solde initial : {existing.opening_balance} {existing.currency} (non modifiable).</Muted>}
        <Field label="Alerte si le solde descend sous (optionnel)" value={f.low} onChangeText={set('low')} keyboardType="decimal-pad" />
        <Field label="Notes" value={f.notes} onChangeText={set('notes')} />
        {existing ? (
          <>
            <Muted>Statut</Muted>
            <Choice value={f.status} onChange={set('status')} options={[{ value: 'active', label: 'Actif' }, { value: 'suspended', label: 'Suspendu' }, { value: 'archived', label: 'Archivé' }]} />
          </>
        ) : null}
        <Button label="Enregistrer" onPress={() => void save()} loading={busy} />
      </Card>
    </Screen>
  );
}
