import { plain, type Can } from '../navigation/navigation';
import { ANSWERS, type HelpAnswer } from './answers';
import { MANUAL, type ManualArticle } from './manual';
import { EXERCISES, TRAINING, type Exercise, type TrainingPath } from './training';

const canRead = (a: { any: readonly string[] }, can: Can) => a.any.length === 0 || a.any.some((p) => can(p));
export const articlesFor = (can: Can): ManualArticle[] => MANUAL.filter((a) => canRead(a, can));
export const articleById = (id: string): ManualArticle | undefined => MANUAL.find((a) => a.id === id);

export interface HelpHit { type: 'article' | 'answer'; id: string; title: string; text: string; score: number }

// Mots vides : ils feraient ressortir tous les textes.
const EMPTY = new Set(['comment', 'faire', 'pour', 'dans', 'avec', 'mon', 'mes', 'les', 'des', 'une', 'est', 'pas', 'que', 'qui', 'sur', 'pourquoi', 'quoi', 'peux', 'veux', 'puis', 'son', 'ses', 'aux', 'par', 'cette']);
const words = (s: string) => plain(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !EMPTY.has(w)).map((w) => (w.length > 4 ? w.replace(/[sx]$/, '') : w));

interface Doc { type: HelpHit['type']; id: string; title: string; text: string; words: [string[], string[], string[]] }
const inside = (list: readonly string[], q: string) => list.some((w) => w.startsWith(q) || (w.length > 4 && q.startsWith(w)));
/** Titre, puis mots-clés, puis texte ; un mot présent partout (« achat ») compte moins qu'un mot rare. */
function rank(docs: readonly Doc[], query: readonly string[]): HelpHit[] {
  const rarity = query.map((q) => { const n = docs.filter((d) => d.words.some((w) => inside(w, q))).length; return n ? 1 + Math.log(docs.length / n) : 0; });
  return docs.map((d) => ({
    type: d.type, id: d.id, title: d.title, text: d.text,
    score: query.reduce((sum, q, i) => sum + rarity[i]! * (inside(d.words[0], q) ? 6 : inside(d.words[1], q) ? 4 : inside(d.words[2], q) ? 1 : 0), 0),
  }));
}
const bodyOf = (a: ManualArticle) => [a.purpose, a.when, a.access, ...a.steps, ...a.fields, a.result, ...a.mistakes].join(' ');

/** Recherche dans le manuel et les réponses, sans Internet. Les chapitres non permis à la personne n'apparaissent pas. */
export function searchHelp(can: Can, query: string, limit = 12): HelpHit[] {
  const q = words(query);
  if (!q.length) return [];
  const docs: Doc[] = [
    ...articlesFor(can).map((a): Doc => ({ type: 'article', id: a.id, title: a.title, text: a.purpose, words: [words(a.title), words(a.keywords ?? ''), words(bodyOf(a))] })),
    ...ANSWERS.map((a): Doc => ({ type: 'answer', id: a.id, title: a.q, text: a.a, words: [words(a.q), [], words(a.a)] })),
  ];
  return rank(docs, q).filter((h) => h.score > 0).sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit);
}

/** Aide de l'écran ouvert : le chapitre le plus précis d'abord, puis les erreurs et conseils de cet écran. */
export function helpForScreen(can: Can, path: string): { articles: ManualArticle[]; answers: HelpAnswer[] } {
  const fit = (screens: readonly string[] = []) => Math.max(0, ...screens.filter((s) => path === s || path.startsWith(`${s}/`)).map((s) => s.length));
  return {
    articles: articlesFor(can).map((a) => ({ a, n: fit(a.screens) })).filter((x) => x.n > 0).sort((x, y) => y.n - x.n).slice(0, 3).map((x) => x.a),
    answers: ANSWERS.filter((a) => fit(a.screens) > 0).slice(0, 5),
  };
}

/** Parcours conseillé d'après les droits réels ; la personne peut en choisir un autre. */
export function suggestedPath(can: Can, companyType: string | null): TrainingPath['id'] {
  if (companyType === 'individuel' && can('company.update')) return 'individual';
  if (can('company.update')) return 'owner';
  if (can('finance.read') || can('finance.balances')) return 'finance';
  if (can('purchases.create')) return 'buyer';
  if (can('stock.entries') || can('stock.transfers')) return 'depot';
  return 'manager';
}
/** Leçons et exercices du parcours, limités à ce que la personne peut vraiment faire. */
export function trainingFor(can: Can, id: TrainingPath['id']): { path: TrainingPath; lessons: ManualArticle[]; exercises: Exercise[] } {
  const path = TRAINING.find((t) => t.id === id) ?? TRAINING[0]!;
  return {
    path,
    lessons: path.lessons.map(articleById).filter((a): a is ManualArticle => !!a && canRead(a, can)),
    exercises: path.exercises.map((e) => EXERCISES.find((x) => x.id === e)).filter((e): e is Exercise => !!e && canRead(e, can)),
  };
}
