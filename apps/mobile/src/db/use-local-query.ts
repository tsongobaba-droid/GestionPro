import { useEffect, useState } from 'react';

/**
 * Exécute une requête locale asynchrone et renvoie son dernier résultat.
 * `query` doit être mémorisée (useCallback) : elle est relancée quand elle change.
 * Le résultat d'une requête devenue obsolète est ignoré.
 */
export function useLocalQuery<T>(query: () => Promise<T>, initial: T): T {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    let alive = true;
    query().then(
      (v) => {
        if (alive) setValue(v);
      },
      (e: unknown) => console.warn('[base locale]', e),
    );
    return () => {
      alive = false;
    };
  }, [query]);
  return value;
}
