import type { OpStatus } from '@cacao/core';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback } from 'react';
import { Text } from 'react-native';
import { useSession } from '../../auth/session-context';
import { useLocalQuery } from '../../db/use-local-query';
import { t } from '../../i18n';
import { useSync } from '../../sync/sync-context';
import { Banner, Button, Card, Muted, Screen, Title } from '../../ui/components';
import { colors } from '../../ui/theme';

interface OpRow {
  id: string;
  type: string;
  status: OpStatus;
  created_at: string;
  attempts: number;
  last_error: string | null;
  server_message: string | null;
}

interface LogRow {
  id: number;
  finished_at: string;
  trigger: string;
  synced: number;
  rejected: number;
  conflicts: number;
  waiting: number;
  error: string | null;
}

const STATUS_COLOR: Record<OpStatus, string> = {
  pending: colors.warning,
  sending: colors.info,
  synced: colors.green,
  rejected: colors.danger,
  conflict: colors.warning,
};

const TYPE_LABEL: Record<string, string> = { 'exchange_rate.create': 'Nouveau taux de change' };

const fmt = (iso: string) => new Date(iso).toLocaleString('fr-FR');

export default function SyncScreen() {
  const tr = t();
  const db = useSQLiteContext();
  const { session } = useSession();
  const { sync, isOnline, connection, version, lastLog } = useSync();
  const userId = session?.user.id ?? null;
  const query = useCallback(async (): Promise<{ ops: OpRow[]; logs: LogRow[] }> => {
    if (!userId) return { ops: [], logs: [] };
    void version; // relance après chaque synchronisation
    const ops = await db.getAllAsync<OpRow>(
      `SELECT id, type, status, created_at, attempts, last_error, server_message
         FROM outbox WHERE user_id = ? ORDER BY created_at DESC LIMIT 100`,
      [userId],
    );
    const logs = await db.getAllAsync<LogRow>('SELECT * FROM sync_log ORDER BY id DESC LIMIT 10');
    return { ops, logs };
  }, [db, userId, version]);
  const { ops, logs } = useLocalQuery(query, { ops: [], logs: [] });

  const statusLabel = (s: OpStatus) => tr.sync[s];

  return (
    <Screen>
      <Card>
        <Title>{tr.sync.title}</Title>
        {!isOnline ? <Banner kind="warning">{tr.sync.offlineHint}</Banner> : null}
        {lastLog?.error ? <Banner kind="error">{lastLog.error}</Banner> : null}
        <Button
          label={tr.sync.now}
          onPress={() => void sync('manual')}
          loading={connection === 'syncing'}
          disabled={!isOnline}
        />
        <Muted>
          {tr.sync.lastRun} : {logs[0] ? fmt(logs[0].finished_at) : tr.sync.never}
        </Muted>
      </Card>

      <Title>{tr.sync.queue}</Title>
      {ops.length === 0 ? <Muted>{tr.sync.nothing}</Muted> : null}
      {ops.map((o) => (
        <Card key={o.id}>
          <Text style={{ fontWeight: '700', color: colors.text }}>{TYPE_LABEL[o.type] ?? o.type}</Text>
          <Text style={{ color: STATUS_COLOR[o.status], fontWeight: '600' }}>{statusLabel(o.status)}</Text>
          <Muted>
            {fmt(o.created_at)} · {o.attempts} tentative(s)
          </Muted>
          {o.server_message && o.status !== 'synced' ? <Muted>{o.server_message}</Muted> : null}
          {o.last_error && o.status === 'pending' ? <Muted>{o.last_error}</Muted> : null}
        </Card>
      ))}

      <Title>{tr.sync.history}</Title>
      {logs.map((l) => (
        <Muted key={l.id}>
          {fmt(l.finished_at)} — {l.trigger === 'manual' ? 'manuelle' : 'automatique'} · {l.synced} ok · {l.rejected}{' '}
          rejet(s) · {l.conflicts} conflit(s) · {l.waiting} en attente{l.error ? ` · ${l.error}` : ''}
        </Muted>
      ))}
    </Screen>
  );
}
