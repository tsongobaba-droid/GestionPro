import { securityRefusal, type SyncLogEntry } from '@cacao/core';
import { useNetworkState } from 'expo-network';
import { useSQLiteContext } from 'expo-sqlite';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSession } from '../auth/session-context';
import { countUnsent } from '../db/outbox-store';
import { runSync } from './sync-service';

export type ConnectionState = 'online' | 'offline' | 'syncing';

interface SyncState {
  connection: ConnectionState;
  isOnline: boolean;
  unsent: number;
  lastLog: SyncLogEntry | null;
  /** Lance une synchronisation (ignorée si une est déjà en cours). */
  sync: (trigger: 'auto' | 'manual') => Promise<SyncLogEntry | null>;
  /** À appeler après l'ajout d'une opération dans la file. */
  notifyChange: () => void;
  version: number;
}

const SyncContext = createContext<SyncState | null>(null);
const AUTO_SYNC_INTERVAL_MS = 60_000;

export function SyncProvider({ children }: { children: ReactNode }) {
  const db = useSQLiteContext();
  const { session, active, deviceId, refreshMemberships } = useSession();
  const network = useNetworkState();
  const isOnline = network.isConnected === true && network.isInternetReachable !== false;
  const [syncing, setSyncing] = useState(false);
  const [unsent, setUnsent] = useState(0);
  const [lastLog, setLastLog] = useState<SyncLogEntry | null>(null);
  const [version, setVersion] = useState(0);
  const running = useRef(false);
  const [again, setAgain] = useState(0);
  const asked = useRef(false);
  const userId = session?.user.id ?? null;

  const refreshCount = useCallback(async () => {
    setUnsent(userId ? await countUnsent(db, userId) : 0);
  }, [db, userId]);

  const sync = useCallback(
    async (trigger: 'auto' | 'manual') => {
      if (!deviceId || !userId) return null;
      if (running.current) {
        // Demande arrivée pendant un envoi (entreprise tout juste connue, nouvelle saisie) : refaite juste après, jamais oubliée.
        asked.current = true;
        return null;
      }
      running.current = true;
      setSyncing(true);
      try {
        const log = await runSync(db, { deviceId, userId, companyId: active?.company_id ?? null, permissions: active?.permissions ?? [], trigger, onPart: () => setVersion((v) => v + 1) });
        setLastLog(log);
        // Session fermée à distance ou code demandé : on le découvre aussi pendant une synchronisation.
        if (log.error && securityRefusal(log.error)) await refreshMemberships();
        return log;
      } catch (e) {
        const log: SyncLogEntry = {
          startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), trigger,
          sent: 0, synced: 0, rejected: 0, conflicts: 0, waiting: await countUnsent(db, userId),
          error: e instanceof Error ? e.message : String(e),
        };
        setLastLog(log);
        return log;
      } finally {
        running.current = false;
        setSyncing(false);
        await refreshCount();
        setVersion((v) => v + 1);
        if (asked.current) {
          asked.current = false;
          setAgain((n) => n + 1);
        }
      }
    },
    [db, deviceId, userId, active, refreshCount, refreshMemberships],
  );

  useEffect(() => {
    if (again > 0) void Promise.resolve().then(() => sync('auto'));
    // Relance unique après une demande arrivée trop tôt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [again]);

  const notifyChange = useCallback(() => {
    void refreshCount();
    setVersion((v) => v + 1);
    if (isOnline) void sync('auto');
  }, [refreshCount, isOnline, sync]);

  // Synchronisation automatique : au retour de la connexion, puis périodiquement.
  useEffect(() => {
    let alive = true;
    countUnsent(db, userId ?? '').then((n) => {
      if (alive) setUnsent(userId ? n : 0);
    });
    if (!isOnline || !userId) {
      return () => {
        alive = false;
      };
    }
    const first = setTimeout(() => void sync('auto'), 0);
    const timer = setInterval(() => void sync('auto'), AUTO_SYNC_INTERVAL_MS);
    return () => {
      alive = false;
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [db, isOnline, userId, sync]);

  const value = useMemo<SyncState>(
    () => ({
      connection: syncing ? 'syncing' : isOnline ? 'online' : 'offline',
      isOnline,
      unsent,
      lastLog,
      sync,
      notifyChange,
      version,
    }),
    [syncing, isOnline, unsent, lastLog, sync, notifyChange, version],
  );

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useSync(): SyncState {
  const ctx = useContext(SyncContext);
  if (!ctx) throw new Error('useSync doit être utilisé dans <SyncProvider>.');
  return ctx;
}
