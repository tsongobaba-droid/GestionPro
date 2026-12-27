import { useCallback, useEffect, useState } from 'react';
import { errorText } from './api';

/**
 * Charge des données du serveur (écrans de gestion, connexion requise).
 * `load` doit être mémorisée (useCallback). `reload()` relance le chargement.
 */
export function useRemote<T>(load: () => Promise<T>, initial: T) {
  const [state, setState] = useState<{ data: T; loading: boolean; error: string | null }>({
    data: initial,
    loading: true,
    error: null,
  });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    load().then(
      (data) => alive && setState({ data, loading: false, error: null }),
      (e: unknown) => alive && setState((s) => ({ ...s, loading: false, error: errorText(e) })),
    );
    return () => {
      alive = false;
    };
  }, [load, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}
