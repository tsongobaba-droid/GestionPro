import { dec, newId, type CurrencyCode } from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../../../auth/session-context';
import { errorText, rpc } from '../../../../lib/api';
import { useRemote } from '../../../../lib/use-remote';
import { useRefs } from '../../../../purchases/refs';
import { CashBlock, CURRENCIES, STATUS_TONE, staffLabel, useEmployees, useStaffActor } from '../../../../staff/components';
import { staffOp, type BuyerSummary } from '../../../../staff/store';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Subtitle, Tag, Title, Toggle } from '../../../../ui/components';
import { formatAmount, formatDate, parseAmount } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

/** Fiche employé : informations, statut ; pour un acheteur : zones, budget, fonds remis / rendus, argent à justifier. */
export default function EmployeeDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const actor = useStaffActor();
  const { companyId, can } = useActiveCompany();
  const { isOnline, notifyChange, sync } = useSync();
  const refs = useRefs(companyId);
  const emps = useEmployees();
  const e = emps.list.find((x) => x.id === id);
  const isBuyer = e?.category === 'acheteur' && !!e.user_id;
  const load = useCallback(() => (isBuyer && isOnline ? rpc<BuyerSummary>('buyer_summary', { p_company: companyId, p_buyer: e?.user_id }) : Promise.resolve(null)),
    [companyId, e?.user_id, isBuyer, isOnline]);
  const summary = useRemote(load, null as BuyerSummary | null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [zone, setZone] = useState({ zone: '', primary: true, temporary: false, end: '', notes: '' });
  const [budget, setBudget] = useState({ amount: '', currency: (e?.work_currency ?? 'USD') as CurrencyCode, reason: '' });
  const [fund, setFund] = useState({ direction: 'remit' as 'remit' | 'return', amount: '', account: '', reason: '', reference: '' });

  async function run(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    setBusy(true);
    try {
      await fn();
      setMsg({ kind: 'success', text: ok });
      await sync('manual');
      summary.reload();
    } catch (err) {
      setMsg({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  async function sendFunds() {
    setMsg(null);
    if (!actor || !e?.user_id) return;
    const acc = refs.accounts.find((a) => a.id === fund.account);
    const amount = parseAmount(fund.amount, 2);
    if (!acc) return setMsg({ kind: 'error', text: 'Choisissez la caisse.' });
    if (!amount || dec(amount).lte(0)) return setMsg({ kind: 'error', text: 'Montant invalide.' });
    await staffOp(db, actor, 'buyer.funds.create', {
      id: newId(), buyer_id: e.user_id, direction: fund.direction, amount, currency: acc.currency, account_id: acc.id,
      reason: fund.reason.trim() || null, reference: fund.reference.trim() || null, moved_at: new Date().toISOString(),
    });
    notifyChange();
    setFund({ ...fund, amount: '', reason: '', reference: '' });
    setMsg({ kind: 'success', text: fund.direction === 'remit' ? 'Remise enregistrée : argent confié à justifier (pas une dépense). Elle part à la synchronisation.' : 'Retour de fonds enregistré.' });
  }

  if (!e) return <Screen><Muted>Fiche introuvable. Synchronisez puis réessayez.</Muted></Screen>;
  return (
    <Screen>
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      <Card>
        <Title>{e.full_name}</Title>
        <Tag label={staffLabel.status(e.status)} tone={STATUS_TONE[e.status]} />
        <Muted>{e.number} · {staffLabel.category(e.category)}{e.job_title ? ` · ${e.job_title}` : ''}</Muted>
        <Muted>Contrat : {staffLabel.contract(e.contract_type)}{e.hired_on ? ` · embauché le ${formatDate(e.hired_on)}` : ''}</Muted>
        {e.phone ? <Muted>Téléphone : {e.phone}</Muted> : null}
        {e.address ? <Muted>Adresse : {e.address}</Muted> : null}
        <Muted>Dépôt : {refs.depotName(e.depot_id)} · Zone : {refs.zoneName(e.zone_id)}</Muted>
        {e.manager_id ? <Muted>Responsable : {emps.list.find((x) => x.id === e.manager_id)?.full_name ?? '—'}</Muted> : null}
        {e.salary ? <Muted>Salaire : {formatAmount(e.salary, e.salary_currency)} ({e.pay_period === 'month' ? 'mois' : e.pay_period === 'week' ? 'semaine' : 'jour'})</Muted> : null}
        {e.status_reason ? <Muted>Motif du statut : {e.status_reason}</Muted> : null}
        {can('staff.update') ? <Button label="Modifier la fiche" variant="secondary" onPress={() => router.push({ pathname: '/personnel/employe-form', params: { id: e.id } })} /> : null}
      </Card>

      {can('staff.update') && isOnline ? (
        <Card>
          <Subtitle>Statut</Subtitle>
          <Field label="Motif (obligatoire pour suspendre ou désactiver)" value={reason} onChangeText={setReason} />
          {(['active', 'suspended', 'inactive'] as const).filter((s) => s !== e.status).map((s) => (
            <Button key={s} label={s === 'active' ? 'Réactiver' : s === 'suspended' ? 'Suspendre' : 'Désactiver'} variant="secondary" loading={busy}
                    onPress={() => void run(() => rpc('set_employee_status', { p_employee: e.id, p_status: s, p_reason: reason.trim() || null }), 'Statut modifié.')} />
          ))}
        </Card>
      ) : null}

      {isBuyer ? (
        <Card>
          <Title>Argent de l’acheteur</Title>
          {summary.data ? <CashBlock cash={summary.data.cash} /> : <Muted>{isOnline ? 'Chargement…' : 'Connexion nécessaire pour voir les montants à jour.'}</Muted>}
          <Button label="Déclarer une dépense pour lui" variant="link" onPress={() => router.push({ pathname: '/personnel/depense', params: { buyer: e.user_id ?? '' } })} />
        </Card>
      ) : null}

      {isBuyer && can('staff.funds') ? (
        <Card>
          <Subtitle>Remettre ou récupérer des fonds</Subtitle>
          <Choice value={fund.direction} onChange={(v) => setFund({ ...fund, direction: v })} options={[{ value: 'remit', label: 'Remettre des fonds' }, { value: 'return', label: 'Récupérer des fonds' }]} />
          <Muted>Caisse {fund.direction === 'remit' ? 'qui donne' : 'qui reçoit'}</Muted>
          <Choice value={fund.account} onChange={(v) => setFund({ ...fund, account: v })} options={refs.accounts.filter((a) => a.status === 'active').map((a) => ({ value: a.id, label: `${a.name} (${a.currency})` }))} />
          <Field label="Montant" value={fund.amount} onChangeText={(v) => setFund({ ...fund, amount: v })} keyboardType="decimal-pad" />
          <Field label="Motif" value={fund.reason} onChangeText={(v) => setFund({ ...fund, reason: v })} placeholder="Ex. fonds pour la semaine" />
          <Field label="Référence (bon, reçu…)" value={fund.reference} onChangeText={(v) => setFund({ ...fund, reference: v })} />
          <Button label="Enregistrer" onPress={() => void sendFunds()} />
          <Muted>Fonctionne hors connexion. La caisse baisse ; ce n’est pas une dépense de l’entreprise.</Muted>
        </Card>
      ) : null}

      {isBuyer && (can('budgets.manage') || can('staff.funds')) && isOnline ? (
        <Card>
          <Subtitle>Attribuer un budget</Subtitle>
          <Muted>Un budget est une autorisation de dépenser, pas une sortie d’argent.</Muted>
          <Field label="Montant" value={budget.amount} onChangeText={(v) => setBudget({ ...budget, amount: v })} keyboardType="decimal-pad" />
          <Choice value={budget.currency} onChange={(v) => setBudget({ ...budget, currency: v })} options={CURRENCIES} />
          <Field label="Motif" value={budget.reason} onChangeText={(v) => setBudget({ ...budget, reason: v })} />
          <Button label="Attribuer" loading={busy} onPress={() => void run(() => rpc('allocate_budget', { p_company: companyId, p_buyer: e.user_id,
            p_amount: parseAmount(budget.amount, 2), p_currency: budget.currency, p_reason: budget.reason.trim() || 'Budget d’achat' }), 'Budget attribué.')} />
        </Card>
      ) : null}

      {isBuyer && can('staff.assign') && isOnline ? (
        <Card>
          <Subtitle>Affectation de zone</Subtitle>
          {summary.data?.zones.map((z) => <ListItem key={z.zone_id} title={z.zone} subtitle={z.kind === 'temporary' ? `Temporaire jusqu’au ${formatDate(z.planned_end)}` : 'Permanente'} right={z.primary ? <Tag label="Principale" tone="info" /> : null} />)}
          <Choice value={zone.zone} onChange={(v) => setZone({ ...zone, zone: v })} options={refs.activeZones.map((z) => ({ value: z.id, label: z.name }))} />
          <Toggle label="Zone principale" value={zone.primary} onChange={(v) => setZone({ ...zone, primary: v })} />
          <Toggle label="Affectation temporaire" value={zone.temporary} onChange={(v) => setZone({ ...zone, temporary: v })} />
          {zone.temporary ? <Field label="Fin prévue (AAAA-MM-JJ)" value={zone.end} onChangeText={(v) => setZone({ ...zone, end: v })} /> : null}
          <Field label="Note" value={zone.notes} onChangeText={(v) => setZone({ ...zone, notes: v })} />
          <Button label="Affecter" loading={busy} onPress={() => void run(() => rpc('assign_buyer_zone', { p_company: companyId, p_user: e.user_id, p_zone: zone.zone,
            p_primary: zone.primary, p_supervisor: null, p_kind: zone.temporary ? 'temporary' : 'permanent', p_planned_end: zone.end || null, p_notes: zone.notes || null }), 'Zone affectée.')} />
          <Muted>Les achats gardent toujours la zone réellement utilisée ; l’historique des affectations est conservé.</Muted>
        </Card>
      ) : null}

      {summary.data?.funds.length ? (
        <Card>
          <Subtitle>Historique des fonds</Subtitle>
          {summary.data.funds.map((f) => (
            <ListItem key={f.id} title={`${f.direction === 'remit' ? 'Remis' : 'Rendu'} ${formatAmount(f.amount, f.currency)}`} subtitle={`${f.number} · ${formatDate(f.moved_at)} · ${f.reason}`}
                      right={can('staff.funds') ? <Button label="Annuler" variant="link" onPress={() => void run(() => rpc('cancel_buyer_funds', { p_id: f.id, p_reason: cancelReason.trim() || 'Erreur de saisie' }), 'Mouvement annulé.')} /> : null} />
          ))}
          {can('staff.funds') ? <Field label="Motif d’une annulation (sinon « Erreur de saisie »)" value={cancelReason} onChangeText={setCancelReason} /> : null}
        </Card>
      ) : null}

      {summary.data?.alerts.length ? (
        <Card>
          <Subtitle>Points à vérifier</Subtitle>
          {summary.data.alerts.map((a, i) => <Muted key={i}>• {a.text}</Muted>)}
        </Card>
      ) : null}
    </Screen>
  );
}
