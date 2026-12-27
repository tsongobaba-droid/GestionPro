import { TICKET_CATEGORIES } from '@cacao/core';
import { useState } from 'react';
import { Chips, todayIso } from '../../../../analytics/components';
import { KeyValue, RemoteState, useRpc } from '../../../../billing/components';
import type { SupportStats } from '../../../../services/support';
import { useSync } from '../../../../sync/sync-context';
import { Card, Muted, Screen, Stat, StatRow, Subtitle } from '../../../../ui/components';
import { formatDate } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

const PERIODS = [{ value: '30', label: '30 jours' }, { value: '90', label: '3 mois' }, { value: '365', label: '1 an' }] as const;
const before = (days: number) => { const d = new Date(`${todayIso()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - days); return d.toISOString().slice(0, 10); };
const val = (v: number | null, unit: string) => (v === null ? 'pas encore de données' : `${String(v).replace('.', ',')} ${unit}`);

/** Indicateurs de l'assistance, calculés seulement à partir des demandes réelles. */
export default function KtsSupportStats() {
  const { isOnline } = useSync();
  const [days, setDays] = useState<'30' | '90' | '365'>('30');
  const from = before(Number(days));
  const remote = useRpc<SupportStats>('admin_support_dashboard', { p_from: from, p_to: todayIso() });
  const d = remote.data;
  if (!isOnline || !d) return <RemoteState remote={remote} />;
  return (
    <Screen>
      <Card>
        <Chips options={PERIODS} value={days} onChange={setDays} />
        <Muted>Demandes reçues depuis le {formatDate(from)}</Muted>
        <StatRow>
          <Stat label="Reçues" value={String(d.received)} />
          <Stat label="En attente" value={String(d.waiting)} tone={d.waiting ? 'warning' : 'neutral'} />
          <Stat label="Résolues" value={String(d.resolved)} tone="success" />
        </StatRow>
      </Card>
      <Card>
        <Subtitle>Qualité</Subtitle>
        <KeyValue label={`Première réponse, en moyenne (${d.replied} demande(s))`} value={val(d.first_reply_hours, 'h')} />
        <KeyValue label="Résolution, en moyenne" value={val(d.resolution_hours, 'h')} />
        <KeyValue label="Demandes rouvertes" value={val(d.reopen_pct, '%')} />
        <KeyValue label={`Satisfaction (${d.scores} note(s))`} value={val(d.score, 'sur 5')} />
      </Card>
      <Card>
        <Subtitle>Problèmes les plus fréquents</Subtitle>
        {d.categories.length === 0 ? <Muted>Aucune demande sur cette période.</Muted> : d.categories.map((c) => <KeyValue key={c.category} label={TICKET_CATEGORIES[c.category]} value={String(c.n)} />)}
      </Card>
      <Card>
        <Subtitle>Demandes par semaine</Subtitle>
        {d.weeks.length === 0 ? <Muted>Aucune demande sur cette période.</Muted> : d.weeks.map((w) => <KeyValue key={w.week} label={`Semaine du ${formatDate(w.week)}`} value={String(w.n)} />)}
      </Card>
    </Screen>
  );
}
