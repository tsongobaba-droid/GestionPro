import { fr, type Dictionary } from './fr';

/**
 * Point d'entrée unique des textes. Pour ajouter une langue :
 * créer `sw.ts` / `en.ts` typés `Dictionary` et les enregistrer ici.
 */
const dictionaries: Record<'fr', Dictionary> = { fr };
let current: keyof typeof dictionaries = 'fr';

export function setLocale(locale: string): void {
  if (locale in dictionaries) current = locale as keyof typeof dictionaries;
}

export function t(): Dictionary {
  return dictionaries[current];
}
