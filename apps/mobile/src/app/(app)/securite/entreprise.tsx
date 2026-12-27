import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { RemoteState, useAction, useRpc } from '../../../billing/components';
import { rpc } from '../../../lib/api';
import { SUPPORT_STATUS, type CompanySecurity } from '../../../security/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Field, ListItem, Muted, Screen, Subtitle, Tag, Toggle } from '../../../ui/components';
import { formatDateTime } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const ROLES = [{ code: 'proprietaire', label: 'Propriétaire' }, { code: 'administrateur', label: 'Administrateur' }, { code: 'responsable_financier', label: 'Responsable financier' }, { code: 'gestionnaire', label: 'Gestionnaire' }];

/** Règles de sécurité de l'entreprise et accès de support (Prompt 14 §3, §7, §13). */
export default function CompanySecurityScreen() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const remote = useRpc<CompanySecurity>('company_security', { p_company: companyId });
  if (!isOnline || !remote.data) return <RemoteState remote={remote} />;
  return (
    <Screen>
      <Rules s={remote.data} companyId={companyId} />
      {remote.data.is_owner ? <Support s={remote.data} companyId={companyId} reload={remote.reload} /> : null}
    </Screen>
  );
}

function Rules({ s, companyId }: { s: CompanySecurity; companyId: string }) {
  const [roles, setRoles] = useState(s.mfa_roles);
  const [lock, setLock] = useState(s.app_lock_required);
  const [minutes, setMinutes] = useState(String(s.app_lock_minutes));
  const [days, setDays] = useState(String(s.offline_max_days));
  const act = useAction();
  const m = Number(minutes), d = Number(days);
  const valid = /^\d+$/.test(minutes) && /^\d+$/.test(days) && m <= 60 && d >= 3 && d <= 90;
  return (
    <>
      {!s.can_edit ? <Banner kind="info">Consultation seulement : seule une personne autorisée peut modifier ces règles.</Banner> : null}
      <Card>
        <Subtitle>Double vérification obligatoire pour</Subtitle>
        {ROLES.map((r) => <Toggle key={r.code} label={r.label} value={roles.includes(r.code)} disabled={!s.can_edit}
                                  onChange={(v) => setRoles(v ? [...roles, r.code] : roles.filter((x) => x !== r.code))} />)}
        <Muted>Les acheteurs et magasiniers ne sont pas concernés : ils travaillent souvent sans Internet. Activez d’abord votre propre double vérification.</Muted>
      </Card>
      <Card>
        <Subtitle>Téléphones de l’équipe</Subtitle>
        <Toggle label="Exiger l’empreinte ou le code du téléphone" value={lock} onChange={setLock} disabled={!s.can_edit} />
        <Field label="Verrouiller après (minutes, 0 à 60)" value={minutes} onChangeText={setMinutes} keyboardType="number-pad" maxLength={2} editable={s.can_edit} />
        <Field label="Durée maximale sans Internet (jours, 3 à 90)" value={days} onChangeText={setDays} keyboardType="number-pad" maxLength={2} editable={s.can_edit} />
        <Muted>Après cette durée, l’application demande une connexion. Les saisies en attente ne sont jamais perdues.</Muted>
      </Card>
      {act.banner}
      {s.can_edit ? <Button label="Enregistrer les règles" loading={act.busy} disabled={!valid}
                            onPress={() => void act.run(() => rpc('company_security_save', { p_company: companyId, p_data: { mfa_roles: roles, app_lock_required: lock, app_lock_minutes: m, offline_max_days: d } }))} /> : null}
    </>
  );
}

function Support({ s, companyId, reload }: { s: CompanySecurity; companyId: string; reload: () => void }) {
  const act = useAction(reload);
  const decide = (id: string, ok: boolean) => void act.run(() => rpc('support_access_decide', { p_company: companyId, p_id: id, p_approve: ok, p_hours: 24 }));
  return (
    <Card>
      <Subtitle>Accès de support KING TECH</Subtitle>
      <Muted>KING TECH ne voit pas vos opérations. Avec votre accord, il peut consulter pendant 24 h les erreurs de synchronisation et le nombre d’enregistrements, sans vos montants. Un message d’erreur peut citer une opération.</Muted>
      {act.banner}
      {s.support.length === 0 ? <Muted>Aucune demande.</Muted> : null}
      {s.support.map((x) => (
        <Card key={x.id}>
          <ListItem title={x.reason} subtitle={`Demandé le ${formatDateTime(x.created_at)}${x.status === 'approved' && x.expires_at ? ` · jusqu’au ${formatDateTime(x.expires_at)}` : ''}`}
                    right={<Tag label={SUPPORT_STATUS[x.status]} tone={x.status === 'approved' ? 'warning' : 'neutral'} />} />
          {x.status === 'pending' ? <Button label="Autoriser 24 heures" onPress={() => decide(x.id, true)} loading={act.busy} /> : null}
          {x.status === 'pending' ? <Button label="Refuser" variant="secondary" onPress={() => decide(x.id, false)} disabled={act.busy} /> : null}
          {x.status === 'approved' ? <Button label="Mettre fin à l’accès maintenant" variant="secondary" onPress={() => decide(x.id, false)} loading={act.busy} /> : null}
        </Card>
      ))}
    </Card>
  );
}
