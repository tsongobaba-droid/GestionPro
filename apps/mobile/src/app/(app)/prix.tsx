import { dec, evaluatePurchasePrice, newId, selectPriceRule, type MaxPricePolicy, type PriceRule } from '@cacao/core';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../auth/session-context';
import { cacheKey } from '../../db/cache';
import { enqueue } from '../../db/outbox-store';
import { useCached } from '../../db/use-cached';
import { useLocalQuery } from '../../db/use-local-query';
import { t } from '../../i18n';
import { errorText, rpc } from '../../lib/api';
import { useSync } from '../../sync/sync-context';
import { useMembers, useRoles, memberName } from '../../team/types';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Subtitle, Tag, Title } from '../../ui/components';
import { formatAmount, formatDate, formatDateTime, parseAmount } from '../../ui/format';
import type { ApprovalRow } from './index';

export { ErrorScreen as ErrorBoundary } from '../../ui/error-screen';

interface Zone { id: string; name: string; status: string }
const POLICY_TEXT: Record<MaxPricePolicy, string> = {
  approval: 'Au-delà du prix maximal, l’achat nécessite une approbation exceptionnelle.',
  block: 'Au-delà du prix maximal, l’achat est interdit.',
  warn: 'Au-delà du prix maximal, une alerte est affichée.',
};
const today = () => new Date().toISOString().slice(0, 10);

/** Prix indicatif et maximal autorisé, alertes et approbations exceptionnelles (Prompt 3 §11). */
export default function PricesScreen() {
  const tr = t();
  const db = useSQLiteContext();
  const { companyId, can, userId, active, deviceId } = useActiveCompany();
  const { isOnline, notifyChange, sync, version } = useSync();
  const rules = useCached<PriceRule[]>(cacheKey(companyId, 'price_rules'))?.value ?? [];
  const policy = useCached<MaxPricePolicy>(cacheKey(companyId, 'price_policy'))?.value ?? 'approval';
  const zones = (useCached<Zone[]>(cacheKey(companyId, 'zones'))?.value ?? []).filter((z) => z.status === 'active');
  const approvals = useCached<ApprovalRow[]>(cacheKey(companyId, 'approvals'))?.value ?? [];
  const [check, setCheck] = useState({ price: '', currency: active.default_currency as 'USD' | 'CDF', zoneId: '', justification: '', quantity: '' });
  const [message, setMessage] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Demandes encore dans la file du téléphone (hors connexion).
  const localQuery = useCallback(async () => {
    void version;
    return db.getAllAsync<{ id: string; payload: string; status: string; server_message: string | null }>(
      "SELECT id, payload, status, server_message FROM outbox WHERE company_id = ? AND type = 'price_approval.request' AND status <> 'synced' ORDER BY created_at DESC",
      [companyId]);
  }, [db, companyId, version]);
  const localRequests = useLocalQuery(localQuery, []);

  const price = parseAmount(check.price);
  const rule = selectPriceRule(rules, { currency: check.currency, userId, roleId: active.role_id, zoneId: check.zoneId || null, date: today() });
  const result = price ? evaluatePurchasePrice(price, rule, policy) : null;

  async function requestApproval() {
    if (!price || !deviceId || check.justification.trim().length < 3) {
      return setMessage({ kind: 'error', text: 'Indiquez le prix et une justification (3 caractères minimum).' });
    }
    setBusy(true);
    const id = newId();
    // Fonctionne hors connexion : la demande part à la prochaine synchronisation ;
    // le serveur recalcule le prix maximal et vérifie vos permissions.
    await enqueue(db, {
      id, companyId, userId, deviceId, type: 'price_approval.request',
      payload: { id, currency: check.currency, requested_price: price, zone_id: check.zoneId || null,
        quantity_kg: parseAmount(check.quantity, 3), justification: check.justification.trim(), client_created_at: new Date().toISOString() },
    });
    setBusy(false);
    setCheck({ ...check, justification: '' });
    setMessage({ kind: 'success', text: isOnline ? 'Demande envoyée.' : 'Demande enregistrée : elle sera envoyée au retour de la connexion.' });
    notifyChange();
  }

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage({ kind: 'success', text: success });
      await sync('manual');
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  const toDecide = approvals.filter((a) => a.status === 'pending' && a.requested_by !== userId);
  const mine = approvals.filter((a) => a.requested_by === userId);

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>Contrôler un prix d’achat</Title>
        <Muted>{POLICY_TEXT[policy]} Ce contrôle fonctionne aussi hors connexion.</Muted>
        <Field label="Prix par kg" value={check.price} onChangeText={(v) => setCheck({ ...check, price: v })} keyboardType="decimal-pad" placeholder="Ex. 3,20" />
        <Choice value={check.currency} onChange={(v) => setCheck({ ...check, currency: v })}
                options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
        {zones.length > 0 ? (
          <>
            <Muted>Zone</Muted>
            <Choice value={check.zoneId} onChange={(v) => setCheck({ ...check, zoneId: v })}
                    options={[{ value: '', label: 'Toutes zones' }, ...zones.map((z) => ({ value: z.id, label: z.name }))]} />
          </>
        ) : null}
        {result ? (
          <Banner kind={result.level === 'above_max' ? 'error' : result.level === 'ok' ? 'success' : result.level === 'no_rule' ? 'info' : 'warning'}>
            {tr.labels.priceLevel[result.level]}
            {result.maxPrice ? ` — indicatif ${formatAmount(result.indicativePrice, check.currency)}, maximal ${formatAmount(result.maxPrice, check.currency)}` : ''}
            {result.blocked ? '\nAchat interdit par la politique de l’entreprise.' : ''}
          </Banner>
        ) : null}
        {result?.level === 'above_max' && !result.blocked && can('purchases.create') ? (
          <>
            <Subtitle>Demander une approbation exceptionnelle</Subtitle>
            <Field label="Quantité prévue en kg (facultatif)" value={check.quantity} onChangeText={(v) => setCheck({ ...check, quantity: v })} keyboardType="decimal-pad" />
            <Field label="Justification" value={check.justification} onChangeText={(v) => setCheck({ ...check, justification: v })}
                   placeholder="Ex. Cacao très sec, concurrence sur le marché" />
            <Button label="Demander l’approbation" onPress={() => void requestApproval()} loading={busy} />
          </>
        ) : null}
      </Card>

      {localRequests.length > 0 || mine.length > 0 ? (
        <Card>
          <Title>Mes demandes</Title>
          {localRequests.map((r) => {
            const p = JSON.parse(r.payload) as { requested_price: string; currency: string; justification: string };
            return (
              <ListItem key={r.id} title={`${formatAmount(p.requested_price, p.currency)} / kg`}
                        subtitle={`${p.justification}${r.server_message ? `\n${r.server_message}` : ''}`}
                        right={<Tag label={r.status === 'rejected' ? 'Refusée par le serveur' : 'Pas encore envoyée'} tone={r.status === 'rejected' ? 'danger' : 'warning'} />} />
            );
          })}
          {mine.map((a) => (
            <ListItem key={a.id} title={`${formatAmount(a.requested_price, a.currency)} / kg (max. ${formatAmount(a.max_price, a.currency)})`}
                      subtitle={`${formatDateTime(a.created_at)} · ${a.justification}${a.decision_reason ? `\nDécision : ${a.decision_reason}` : ''}`}
                      right={<Tag label={tr.labels.approval[a.status]} tone={a.status === 'approved' ? 'success' : a.status === 'rejected' ? 'danger' : 'warning'} />} />
          ))}
        </Card>
      ) : null}

      {can('prices.approve') ? <Decisions approvals={toDecide} companyId={companyId} busy={busy} run={run} online={isOnline} /> : null}

      <Card>
        <Title>Prix autorisés en vigueur</Title>
        {rules.map((r) => (
          <RuleItem key={r.id} rule={r} zones={zones} canCancel={can('prices.manage') && isOnline}
                    onCancel={(reason) => void run(() => rpc('cancel_price_rule', { p_rule: r.id, p_reason: reason }), 'Règle annulée.')} />
        ))}
        {rules.length === 0 ? <Muted>Aucun prix autorisé défini.</Muted> : null}
      </Card>

      {can('prices.manage') ? <NewRule companyId={companyId} zones={zones} canListUsers={can('users.read')} online={isOnline}
                                        busy={busy} run={run} defaultCurrency={active.default_currency} /> : null}
    </Screen>
  );
}

function Decisions(props: { approvals: ApprovalRow[]; companyId: string; busy: boolean; online: boolean;
  run: (a: () => Promise<unknown>, s: string) => Promise<void> }) {
  const tr = t();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  return (
    <Card>
      <Title>Demandes à traiter ({props.approvals.length})</Title>
      {props.approvals.map((a) => (
        <Card key={a.id}>
          <ListItem title={`${formatAmount(a.requested_price, a.currency)} / kg (max. ${formatAmount(a.max_price, a.currency)})`}
                    subtitle={`${formatDateTime(a.created_at)} · ${a.justification}`} right={<Tag label={tr.labels.approval[a.status]} tone="warning" />} />
          <Field label="Motif de la décision (obligatoire en cas de refus)" value={reasons[a.id] ?? ''}
                 onChangeText={(v) => setReasons({ ...reasons, [a.id]: v })} />
          <Button label="Approuver" loading={props.busy} disabled={!props.online}
                  onPress={() => void props.run(() => rpc('decide_price_approval', { p_approval: a.id, p_approve: true, p_reason: reasons[a.id] ?? null }), 'Demande approuvée.')} />
          <Button label="Refuser" variant="secondary" disabled={!props.online || (reasons[a.id] ?? '').trim().length < 3}
                  onPress={() => void props.run(() => rpc('decide_price_approval', { p_approval: a.id, p_approve: false, p_reason: reasons[a.id] }), 'Demande refusée.')} />
        </Card>
      ))}
      {props.approvals.length === 0 ? <Muted>Aucune demande en attente.</Muted> : null}
    </Card>
  );
}

function RuleItem({ rule, zones, canCancel, onCancel }: { rule: PriceRule; zones: Zone[]; canCancel: boolean; onCancel: (r: string) => void }) {
  const [reason, setReason] = useState<string | null>(null);
  const target = rule.userId ? 'Un utilisateur' : rule.roleId ? 'Un rôle' : 'Toute l’entreprise';
  const zone = rule.zoneId ? zones.find((z) => z.id === rule.zoneId)?.name ?? 'Une zone' : 'Toutes zones';
  return (
    <>
      <ListItem title={`Indicatif ${formatAmount(rule.indicativePrice, rule.currency)} · maximal ${formatAmount(rule.maxPrice, rule.currency)}`}
                subtitle={`${target} · ${zone} · du ${formatDate(rule.validFrom)}${rule.validTo ? ` au ${formatDate(rule.validTo)}` : ''}`}
                right={canCancel && reason === null ? <Button label="Annuler" variant="link" onPress={() => setReason('')} /> : undefined} />
      {reason !== null ? (
        <>
          <Field label="Motif de l’annulation" value={reason} onChangeText={setReason} />
          <Button label="Confirmer l’annulation" variant="secondary" disabled={reason.trim().length < 3} onPress={() => onCancel(reason)} />
        </>
      ) : null}
    </>
  );
}

function NewRule(props: { companyId: string; zones: Zone[]; canListUsers: boolean; online: boolean; busy: boolean;
  defaultCurrency: 'USD' | 'CDF'; run: (a: () => Promise<unknown>, s: string) => Promise<void> }) {
  const roles = useRoles(props.companyId);
  const members = useMembers(props.companyId);
  const [f, setF] = useState({ currency: props.defaultCurrency, indicative: '', max: '', zoneId: '', target: 'all', roleId: '', userId: '', from: today(), to: '', note: '' });
  const indicative = parseAmount(f.indicative);
  const max = parseAmount(f.max);
  const valid = indicative && max && dec(max).gte(dec(indicative)) && /^\d{4}-\d{2}-\d{2}$/.test(f.from)
    && (f.to === '' || /^\d{4}-\d{2}-\d{2}$/.test(f.to)) && (f.target !== 'role' || f.roleId) && (f.target !== 'user' || f.userId);
  return (
    <Card>
      <Title>Définir un prix autorisé</Title>
      {!props.online ? <Banner kind="warning">Connexion Internet requise.</Banner> : null}
      <Choice value={f.currency} onChange={(v) => setF({ ...f, currency: v })} options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
      <Field label="Prix indicatif par kg" value={f.indicative} onChangeText={(v) => setF({ ...f, indicative: v })} keyboardType="decimal-pad" />
      <Field label="Prix maximal autorisé par kg" value={f.max} onChangeText={(v) => setF({ ...f, max: v })} keyboardType="decimal-pad" />
      <Muted>Zone concernée</Muted>
      <Choice value={f.zoneId} onChange={(v) => setF({ ...f, zoneId: v })}
              options={[{ value: '', label: 'Toutes zones' }, ...props.zones.map((z) => ({ value: z.id, label: z.name }))]} />
      <Muted>Personnes concernées</Muted>
      <Choice value={f.target} onChange={(v) => setF({ ...f, target: v })}
              options={[{ value: 'all', label: 'Tous les acheteurs' }, { value: 'role', label: 'Un groupe (rôle)' },
                ...(props.canListUsers ? [{ value: 'user', label: 'Un utilisateur' }] : [])]} />
      {f.target === 'role' ? (
        <Choice value={f.roleId} onChange={(v) => setF({ ...f, roleId: v })}
                options={roles.data.filter((r) => r.code !== 'proprietaire').map((r) => ({ value: r.id, label: r.name }))} />
      ) : null}
      {f.target === 'user' ? (
        <Choice value={f.userId} onChange={(v) => setF({ ...f, userId: v })}
                options={members.data.filter((m) => m.status === 'active').map((m) => ({ value: m.user_id, label: `${memberName(m)} (${m.role_name})` }))} />
      ) : null}
      <Field label="Début de validité (AAAA-MM-JJ)" value={f.from} onChangeText={(v) => setF({ ...f, from: v })} />
      <Field label="Fin de validité (facultatif)" value={f.to} onChangeText={(v) => setF({ ...f, to: v })} placeholder="AAAA-MM-JJ" />
      <Field label="Note" value={f.note} onChangeText={(v) => setF({ ...f, note: v })} />
      {indicative && max && dec(max).lt(dec(indicative)) ? <Banner kind="error">Le prix maximal doit être supérieur ou égal au prix indicatif.</Banner> : null}
      <Button label="Enregistrer le prix autorisé" loading={props.busy} disabled={!valid || !props.online}
              onPress={() => void props.run(() => rpc('create_price_rule', {
                p_company: props.companyId, p_currency: f.currency, p_indicative: indicative, p_max: max,
                p_zone: f.zoneId || null, p_user: f.target === 'user' ? f.userId : null, p_role: f.target === 'role' ? f.roleId : null,
                p_valid_from: f.from, p_valid_to: f.to || null, p_note: f.note || null,
              }).then(() => setF({ ...f, indicative: '', max: '', note: '' })), 'Prix autorisé enregistré.')} />
    </Card>
  );
}
