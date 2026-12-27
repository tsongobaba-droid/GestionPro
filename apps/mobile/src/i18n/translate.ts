import { Children, type ReactNode } from 'react';

/**
 * Traduction centralisée (Prompt 15 §12). Le texte français est la clé : les composants communs (titres, boutons,
 * champs, messages…) traduisent eux-mêmes ce qu'ils affichent. Ajouter une langue = ajouter un fichier de traductions,
 * sans toucher aux écrans. La liste des textes à traduire est produite par « npm run i18n:extract ».
 * Un texte sans traduction reste en français : rien n'est jamais vide.
 */
export type Locale = 'fr' | 'sw' | 'en';
export const LOCALES: { value: Locale; label: string; ready: boolean }[] = [
  { value: 'fr', label: 'Français', ready: true }, { value: 'sw', label: 'Kiswahili', ready: false }, { value: 'en', label: 'English', ready: false },
];
const catalogs: Partial<Record<Locale, Readonly<Record<string, string>>>> = {};
let current: Locale = 'fr';

export function registerCatalog(locale: Locale, texts: Readonly<Record<string, string>>): void {
  catalogs[locale] = texts;
}
export function setTexts(locale: Locale): void {
  current = locale;
}
/** Traduit un texte ; les espaces de bord sont conservés (« Total : » suivi d'un nombre). */
export function tx(text: string): string {
  const c = catalogs[current];
  if (!c) return text;
  const key = text.trim();
  const found = c[key];
  return found ? text.replace(key, found) : text;
}
/** Traduit les morceaux de texte d'un contenu, sans toucher aux nombres ni aux éléments. */
export function txNode(node: ReactNode): ReactNode {
  if (typeof node === 'string') return tx(node);
  if (Array.isArray(node)) return Children.map(node, (n) => (typeof n === 'string' ? tx(n) : n));
  return node;
}
