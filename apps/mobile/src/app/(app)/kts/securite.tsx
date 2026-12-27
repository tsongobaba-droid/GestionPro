import { backupHealth, DATA_REQUEST_STATUSES, DATA_REQUEST_TYPES, INCIDENT_SEVERITIES, INCIDENT_STATUSES } from '@cacao/core';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Chips } from '../../../analytics/components';
import { RemoteState, useAction, useRpc } from '../../../billing/components';
import { rpc } from '../../../lib/api';
import { EVENT_LABELS, SUPPORT_STATUS, type AppHealth, type DataRequestRow, type SecurityOverview, type SupportRow } from '../../../security/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Field, ListItem, Muted, Screen, Stat, StatRow, Subtitle, Tag } from '../../../ui/components';
import { formatDateTime } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

type Tab = 'incidents' | 'requests' | 'backups' | 'events' | 'sessions' | 'tech' | 'support';
const TABS: { value: Tab; label: string }[] = [
  { value: 'incidents', label: 'Incidents' }, { value: 'requests', label: 'Demandes' }, { value: 'backups', label: 'Sauvegardes' }, { value: 'events', label: 'Événements' },
  { value: 'sessions', label: 'Sessions' }, { value: 'tech', label: 'Alertes techniques' }, { value: 'support', label: 'Support' },
];
const nowDate = () => new Date();
const size = (b: number | null) => (b === null ? '' : b > 1_048_576 ? ` · ${(b / 1_048_576).toFixed(1).replace('.', ',')} Mo` : ` · ${Math.round(b / 1024)} Ko`);

/** Espace sécurité de KING TECH SOLUTIONS (Prompt 14 §14–15) : données techniques, jamais le contenu des clients. */
export default function KtsSecurity() {
  const { isOnline } = useSync();
  const remote = useRpc<SecurityOverview>('admin_security_overview');
  const [tab, setTab] = useState<Tab>('incidents');
  const act = useAction(remote.reload);
  if (!isOnline || !remote.data) return <RemoteState remote={remote} />;
  const d = remote.data;
  const health = backupHealth(d.last_backup, nowDate());
  const open = d.incidents.filter((i) => i.status !== 'closed' && i.status !== 'resolved').length;
  return (
    <Screen>
      {health !== 'ok' ? <Banner kind="error">{health === 'none' ? 'Aucune sauvegarde enregistrée.' : 'La dernière sauvegarde a plus de 2 jours.'} Lancez une sauvegarde sur l’ordinateur.</Banner> : null}
      <Card>
        <StatRow>
          <Stat label="Incidents ouverts" value={String(open)} tone={open ? 'danger' : 'success'} />
          <Stat label="Événements suspects (24 h)" value={String(d.suspicious_24h)} tone={d.suspicious_24h ? 'warning' : 'success'} />
        </StatRow>
        <StatRow>
          <Stat label="Mots de passe refusés (24 h)" value={String(d.failed_logins_24h)} />
          <Stat label="Comptes bloqués" value={String(d.blocked_accounts.length)} />
        </StatRow>
        <Chips options={TABS} value={tab} onChange={setTab} />
        <Button label="Actualiser" variant="link" onPress={remote.reload} />
      </Card>
      {act.banner}
      {tab === 'incidents' ? (
        <Card>
          <Subtitle>Incidents</Subtitle>
          <Button label="➕ Déclarer un incident" onPress={() => router.push('/kts/incident/nouveau' as Href)} />
          {d.incidents.length === 0 ? <Muted>Aucun incident déclaré.</Muted> : null}
          {d.incidents.map((i) => <ListItem key={i.id} title={`${i.number} · ${i.title}`} subtitle={`${INCIDENT_SEVERITIES[i.severity]} · ${formatDateTime(i.detected_at)}`}
            right={<Tag label={INCIDENT_STATUSES[i.status]} tone={i.status === 'open' ? 'danger' : i.status === 'contained' ? 'warning' : 'success'} />} onPress={() => router.push(`/kts/incident/${i.id}` as Href)} />)}
        </Card>
      ) : null}
      {tab === 'requests' ? (d.requests.length === 0 ? <Card><Muted>Aucune demande de client.</Muted></Card> : d.requests.map((r) => <RequestCard key={r.id} r={r} act={act} />)) : null}
      {tab === 'backups' ? (
        <Card>
          <Subtitle>Sauvegardes et restaurations</Subtitle>
          <Muted>Dernière restauration testée : {d.last_restore_test ? formatDateTime(d.last_restore_test) : 'jamais'}. Testez-en une chaque mois.</Muted>
          {d.backups.length === 0 ? <Muted>Rien pour l’instant.</Muted> : null}
          {d.backups.map((b) => <ListItem key={b.id} title={b.kind === 'backup' ? 'Sauvegarde' : b.kind === 'restore_test' ? 'Test de restauration' : 'Restauration'}
            subtitle={`${formatDateTime(b.finished_at)}${b.rows !== null ? ` · ${b.rows} lignes, ${b.tables} tables` : ''}${size(b.size_bytes)}${b.details ? `\n${b.details}` : ''}`}
            right={<Tag label={b.status === 'success' ? 'Réussi' : 'Échec'} tone={b.status === 'success' ? 'success' : 'danger'} />} />)}
        </Card>
      ) : null}
      {tab === 'events' ? (
        <Card>
          <Subtitle>Événements de sécurité</Subtitle>
          {d.events.length === 0 ? <Muted>Aucun événement.</Muted> : null}
          {d.events.map((e) => <ListItem key={e.id} title={EVENT_LABELS[e.kind] ?? e.kind} subtitle={[formatDateTime(e.created_at), e.user, e.company, e.ip].filter(Boolean).join(' · ')}
            right={e.severity === 'info' ? undefined : <Tag label={e.severity === 'critical' ? 'Critique' : 'À surveiller'} tone={e.severity === 'critical' ? 'danger' : 'warning'} />} />)}
        </Card>
      ) : null}
      {tab === 'sessions' ? <Sessions d={d} act={act} /> : null}
      {tab === 'tech' ? <Technical d={d} /> : null}
      {tab === 'support' ? <Support list={d.support} /> : null}
    </Screen>
  );
}

function RequestCard({ r, act }: { r: DataRequestRow; act: ReturnType<typeof useAction> }) {
  const [answer, setAnswer] = useState('');
  const live = r.status === 'submitted' || r.status === 'in_review';
  const send = (s: string) => void act.run(() => rpc('admin_data_request_update', { p_id: r.id, p_status: s, p_answer: answer }));
  return (
    <Card>
      <ListItem title={`${r.company} · ${DATA_REQUEST_TYPES[r.type]}`} subtitle={`${r.number} · ${formatDateTime(r.created_at)}\n${r.details}${r.answer ? `\nRéponse : ${r.answer}` : ''}`} right={<Tag label={DATA_REQUEST_STATUSES[r.status]} tone={live ? 'warning' : 'neutral'} />} />
      {live ? (
        <>
          {r.type === 'closure' ? <Banner kind="warning">« Terminer » ferme l’espace du client (consultation seule).</Banner> : null}
          {r.type === 'deletion' ? <Banner kind="warning">Aucun bouton ne supprime les données. Vérifiez d’abord les obligations légales de conservation, puis faites l’opération avec un technicien.</Banner> : null}
          <Field label="Réponse au client" value={answer} onChangeText={setAnswer} multiline maxLength={2000} />
          <Button label="Mettre en examen" variant="secondary" disabled={answer.trim().length < 5 || act.busy} onPress={() => send('in_review')} />
          <Button label="Terminer" disabled={answer.trim().length < 5} loading={act.busy} onPress={() => send('done')} />
          <Button label="Refuser" variant="link" disabled={answer.trim().length < 5 || act.busy} onPress={() => send('refused')} />
        </>
      ) : null}
    </Card>
  );
}

function Sessions({ d, act }: { d: SecurityOverview; act: ReturnType<typeof useAction> }) {
  const [user, setUser] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  return (
    <Card>
      <Subtitle>Sessions ouvertes ({d.sessions.length})</Subtitle>
      {d.sessions.map((s, i) => (
        <ListItem key={i} title={`${s.name ?? 'Utilisateur'}${s.mfa ? ' 🔐' : ''}`} subtitle={[formatDateTime(s.last_used), s.ip, s.agent].filter(Boolean).join(' · ')} onPress={() => setUser(s.user_id)} />
      ))}
      {user ? (
        <>
          <Field label={`Motif pour déconnecter ${d.sessions.find((s) => s.user_id === user)?.name ?? ''}`} value={reason} onChangeText={setReason} maxLength={200} />
          <Button label="Fermer toutes ses sessions" loading={act.busy} disabled={reason.trim().length < 3} onPress={() => void act.run(() => rpc('admin_session_close', { p_user: user, p_reason: reason })).then((ok) => { if (ok) setUser(null); })} />
          <Button label="Annuler" variant="link" onPress={() => setUser(null)} />
        </>
      ) : <Muted>Touchez une personne pour la déconnecter à distance.</Muted>}
      {d.blocked_accounts.length ? <Subtitle>Comptes bloqués</Subtitle> : null}
      {d.blocked_accounts.map((b) => <ListItem key={b.user_id} title={b.name ?? 'Utilisateur'} subtitle="Désactivé par son entreprise" />)}
    </Card>
  );
}

function Support({ list }: { list: SupportRow[] }) {
  const act = useAction();
  const [diag, setDiag] = useState<{ id: string; counts: Record<string, number>; sync_errors: { type: string; message: string | null; at: string }[] } | null>(null);
  return (
    <Card>
      <Subtitle>Accès de support</Subtitle>
      <Muted>Demandez un accès depuis la fiche d’un client. Il ne s’ouvre qu’avec l’accord du propriétaire.</Muted>
      {act.banner}
      {list.length === 0 ? <Muted>Aucune demande.</Muted> : null}
      {list.map((x) => (
        <Card key={x.id}>
          <ListItem title={x.company ?? ''} subtitle={`${x.reason}${x.expires_at ? ` · jusqu’au ${formatDateTime(x.expires_at)}` : ''}`} right={<Tag label={SUPPORT_STATUS[x.status]} tone={x.status === 'approved' ? 'success' : 'neutral'} />} />
          {x.status === 'approved' ? <Button label="Voir le diagnostic technique" variant="secondary" loading={act.busy}
            onPress={() => void act.run(async () => setDiag({ id: x.id, ...(await rpc<{ counts: Record<string, number>; sync_errors: { type: string; message: string | null; at: string }[] }>('admin_support_diagnostics', { p_company: x.company_id })) }), 'Consultation journalisée.')} /> : null}
          {diag?.id === x.id ? (
            <>
              <Muted>{Object.entries(diag.counts).map(([k, v]) => `${k} : ${v}`).join(' · ')}</Muted>
              {diag.sync_errors.length === 0 ? <Muted>Aucune erreur de synchronisation.</Muted> : diag.sync_errors.map((e, i) => <ListItem key={i} title={e.type} subtitle={`${formatDateTime(e.at)} · ${e.message ?? ''}`} />)}
            </>
          ) : null}
        </Card>
      ))}
    </Card>
  );
}

/** Santé technique : pannes de l'application (sans donnée personnelle), tâches automatiques et synchronisation. */
function Technical({ d }: { d: SecurityOverview }) {
  const health = useRpc<AppHealth>('admin_app_health');
  const h = health.data;
  return (
    <>
      {h ? (
        <Card>
          <Subtitle>Santé de l’application</Subtitle>
          <StatRow>
            <Stat label="Pannes (24 h)" value={String(h.errors_24h)} tone={h.errors_24h ? 'warning' : 'success'} />
            <Stat label="Taille de la base" value={`${h.database_mb} Mo`} />
          </StatRow>
          <StatRow>
            <Stat label="Notifications non remises (7 j)" value={String(h.notifications_failed_7d)} tone={h.notifications_failed_7d ? 'warning' : 'success'} />
            <Stat label="Paiements à vérifier (+ 2 j)" value={String(h.payments_waiting)} tone={h.payments_waiting ? 'warning' : 'success'} />
          </StatRow>
          {h.errors.length === 0 ? <Muted>✅ Aucune panne signalée.</Muted> : h.errors.map((e, i) => <ListItem key={i} title={`${e.screen} · ${e.occurrences} fois`}
            subtitle={`${e.message}\n${[formatDateTime(e.last_at), e.app_version ? `version ${e.app_version}` : null, e.platform].filter(Boolean).join(' · ')}`} />)}
          {h.slow_queries.map((q) => <ListItem key={q.query} title={`Requête lente : ${q.query}`} subtitle={`${q.ms} ms en moyenne · ${q.calls} appels`} />)}
        </Card>
      ) : health.error ? <Banner kind="error">{health.error}</Banner> : <Muted>Lecture de l’état technique…</Muted>}
      <Card>
        <Subtitle>Tâches automatiques (7 jours)</Subtitle>
        {d.technical_alerts.length === 0 ? <Muted>✅ Aucune tâche en échec.</Muted> : d.technical_alerts.map((a) => <ListItem key={a.job} title={a.job} subtitle={`${a.failures} échec(s) · ${formatDateTime(a.last)}`} />)}
        <Subtitle>Erreurs de synchronisation (30 jours)</Subtitle>
        {d.sync_errors.length === 0 ? <Muted>✅ Aucune erreur.</Muted> : d.sync_errors.map((x, i) => <ListItem key={i} title={`${x.company} · ${x.type}`} subtitle={`${x.count} ${x.status === 'conflict' ? 'conflit(s)' : 'refus'} · ${formatDateTime(x.last)}`} />)}
      </Card>
    </>
  );
}
