import { useSQLiteContext } from 'expo-sqlite';
import { useCallback } from 'react';
import { useSync } from '../sync/sync-context';
import { cacheGet } from './cache';
import { useLocalQuery } from './use-local-query';

/** Lit une donnée en cache et se met à jour après chaque synchronisation. */
export function useCached<T>(key: string | null): { at: string; value: T } | null {
  const db = useSQLiteContext();
  const { version } = useSync();
  const query = useCallback(async () => {
    void version;
    return key ? cacheGet<T>(db, key) : null;
  }, [db, key, version]);
  return useLocalQuery(query, null);
}
