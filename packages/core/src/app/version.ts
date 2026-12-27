/** Compare deux versions « 1.2.10 » : négatif si a est plus ancienne, 0 si égales, positif si plus récente. */
export function compareVersions(a: string, b: string): number {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

export interface AppRelease {
  version: string;
  released_on: string;
  notes: string;
  important: boolean;
  download_url: string | null;
}
/** Dernière version publiée plus récente que celle du téléphone, ou null. Importante si une seule des versions manquées l'est. */
export function availableUpdate(current: string | null, releases: readonly AppRelease[]): AppRelease | null {
  if (!current || !/^\d+\.\d+\.\d+$/.test(current)) return null;
  const newer = releases.filter((r) => compareVersions(r.version, current) > 0).sort((a, b) => compareVersions(b.version, a.version));
  const last = newer[0];
  return last ? { ...last, important: newer.some((r) => r.important) } : null;
}
