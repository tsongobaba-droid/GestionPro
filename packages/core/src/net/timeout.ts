/**
 * Délai d'attente maximal de chaque échange avec le serveur (Prompt 16 §7). Sans lui, une connexion très lente
 * laisse un écran tourner sans fin. Les lectures échouées sont déjà refaites par supabase-js ; les écritures ne sont
 * jamais renvoyées automatiquement ici : seule la file hors connexion le fait, sans doublon grâce à son identifiant.
 */
export const TIMEOUT_MS = { read: 20_000, write: 45_000, file: 120_000 } as const;
export const TIMEOUT_MESSAGE = 'Délai dépassé';

/** Une fonction RPC passe par POST : elle a le délai d'une écriture, car elle peut enregistrer. */
export function timeoutFor(url: string, method: string): number {
  if (url.includes('/storage/v1/object')) return TIMEOUT_MS.file;
  return method.toUpperCase() === 'GET' || method.toUpperCase() === 'HEAD' ? TIMEOUT_MS.read : TIMEOUT_MS.write;
}

interface Aborter {
  readonly signal: unknown;
  abort(): void;
}
interface Clock {
  set(fn: () => void, ms: number): unknown;
  clear(id: unknown): void;
}

/**
 * Exécute `run` avec une limite de temps. L'annulation demandée par l'appelant reste respectée.
 * L'horloge et l'annulation sont fournies par l'application : ce module reste testable sans téléphone.
 */
export async function withTimeout<T>(run: (signal: unknown) => Promise<T>, ms: number, aborter: Aborter, clock: Clock): Promise<T> {
  let timer: unknown;
  const limit = new Promise<never>((_, reject) => {
    timer = clock.set(() => {
      reject(new Error(TIMEOUT_MESSAGE));
      aborter.abort();
    }, ms);
  });
  try {
    return await Promise.race([run(aborter.signal), limit]);
  } finally {
    clock.clear(timer);
  }
}

/** Panne passagère (réseau ou délai) : l'opération reste en attente et repartira, elle n'est pas refusée. */
export function isNetworkFailure(message: string): boolean {
  return /failed to fetch|network request failed|networkerror|load failed|timed? ?out|délai dépassé|aborted/i.test(message);
}
