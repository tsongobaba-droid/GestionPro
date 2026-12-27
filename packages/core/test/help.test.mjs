import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  actualYield, ALL_PERMISSIONS, ANSWERS, articleById, EXERCISES, helpForScreen, looksSecret, MANUAL, netWeight, searchHelp, simulatePurchase, suggestedPath,
  theoreticalYield, TRAINING, trainingFor,
} from '../src/index';
import { manualMarkdown } from '../../../scripts/manual.mjs';

const root = join(import.meta.dirname, '..', '..', '..');
const app = join(root, 'apps/mobile/src/app');
const all = () => true;
const only = (...p) => (x) => p.includes(x);
const exercise = (id) => EXERCISES.find((e) => e.id === id);

describe('manuel', () => {
  it('couvre les 25 fonctions du cahier, avec toutes les rubriques', () => {
    expect(MANUAL).toHaveLength(25);
    for (const a of MANUAL) {
      expect([a.purpose, a.when, a.access, a.result].every((x) => x.length > 10), a.id).toBe(true);
      expect(a.steps.length, a.id).toBeGreaterThan(2);
      expect(a.fields.length * a.mistakes.length, a.id).toBeGreaterThan(0);
    }
    expect(new Set([...MANUAL, ...ANSWERS].map((a) => a.id)).size).toBe(MANUAL.length + ANSWERS.length);
  });
  it('ne cite que des permissions et des écrans qui existent', () => {
    const known = new Set(ALL_PERMISSIONS.map((p) => p.code ?? p));
    expect([...MANUAL, ...EXERCISES].flatMap((a) => a.any).filter((p) => !known.has(p))).toEqual([]);
    const missing = [...MANUAL, ...ANSWERS].flatMap((a) => a.screens ?? []).filter((s) => ![`(app)${s}.tsx`, `(app)${s}/index.tsx`, `(app)${s}`].some((f) => existsSync(join(app, f))));
    expect(missing).toEqual([]);
  });
  it('cite les vrais mots des écrans', () => {
    const files = [join(root, 'apps/mobile/src'), join(root, 'packages/core/src')].flatMap((d) => readdirSync(d, { recursive: true }).filter((f) => /\.tsx?$/.test(f) && !/[\\/]?help[\\/]/.test(f)).map((f) => readFileSync(join(d, f), 'utf8')));
    const source = files.join('\n').replace(/\\u2019|'/g, '’').toLowerCase();
    const free = new Set(['FORMATION', 'au cas où', 'perte', 'en route', 'résolue', 'en séchage', 'pas encore envoyée', 'Mes données']); // mots expliqués, pas des boutons
    const quoted = [...MANUAL.flatMap((a) => [a.access, ...a.steps, a.result, ...a.mistakes]), ...ANSWERS.map((a) => a.a), ...EXERCISES.flatMap((e) => [e.task, e.expected, ...e.checks])].flatMap((t) => [...t.matchAll(/« ([^»]+) »/g)].map((m) => m[1]));
    expect(quoted.length).toBeGreaterThan(80);
    expect([...new Set(quoted)].filter((q) => !free.has(q) && !source.includes(q.toLowerCase()))).toEqual([]);
  });
  it('le document du dépôt est à jour (npm run docs:manuel)', () => {
    expect(readFileSync(join(root, 'docs/manuel-utilisation.md'), 'utf8').replace(/\r\n/g, '\n')).toBe(manualMarkdown());
  });
});

describe('recherche et aide de l’écran', () => {
  it('trouve malgré les accents, le pluriel et les mots vides', () => {
    expect(searchHelp(all, 'Comment faire une avance ?')[0].id).toBe('avances');
    expect(searchHelp(all, 'achats refusés prix').map((h) => h.id)).toContain('err-prix');
    expect(searchHelp(all, 'SECHAGE')[0].id).toMatch(/sechage|rendement/);
    expect(searchHelp(all, 'telephone perdu').map((h) => h.id)).toContain('faq-perdu');
    expect(searchHelp(all, 'mot de passe oublié').slice(0, 3).map((h) => h.id)).toContain('compte');
    expect(searchHelp(all, 'Achat pas envoyé')[0].id).toBe('faq-envoi');
    expect(searchHelp(all, 'comment pour les')).toEqual([]);
    expect(searchHelp(all, 'xyzabc')).toEqual([]);
  });
  it('cache les chapitres interdits à la personne', () => {
    const buyer = only('purchases.create', 'suppliers.create');
    expect(searchHelp(buyer, 'abonnement').some((h) => h.type === 'article' && h.id === 'abonnement')).toBe(false);
    expect(searchHelp(buyer, 'achat')[0].type).toBeTruthy();
  });
  it('propose l’aide de l’écran, la plus précise d’abord', () => {
    expect(helpForScreen(all, '/stock/transferts/nouveau').articles[0].id).toBe('transferts');
    expect(helpForScreen(all, '/achats/nouveau').answers.map((a) => a.id)).toContain('err-zone');
    expect(helpForScreen(all, '/')).toEqual({ articles: [], answers: [] });
  });
});

describe('formation', () => {
  it('chaque parcours renvoie à des leçons et exercices existants, faisables par le profil', () => {
    expect(TRAINING).toHaveLength(6);
    for (const t of TRAINING) {
      expect(t.lessons.filter((l) => !articleById(l)), t.id).toEqual([]);
      expect(t.exercises.filter((e) => !exercise(e)), t.id).toEqual([]);
      expect(trainingFor(all, t.id).exercises).toHaveLength(t.exercises.length);
    }
    const buyer = only('suppliers.read', 'suppliers.create', 'purchases.create', 'intelligence.simulate');
    expect(suggestedPath(buyer, 'entreprise')).toBe('buyer');
    expect(trainingFor(buyer, 'buyer').lessons.map((l) => l.id)).not.toContain('humidite');
    expect(trainingFor(buyer, 'depot').exercises.map((e) => e.id)).toEqual(['hors-ligne']);
    expect(suggestedPath(all, 'individuel')).toBe('individual');
    expect(suggestedPath(only('stock.read', 'stock.entries'), 'entreprise')).toBe('depot');
  });
  it('les résultats attendus sont exacts', () => {
    expect(netWeight('510', '10')).toMatch(/^500(\.0+)?$/);
    expect(Number(theoreticalYield('500', '12', '8').finalKg)).toBeCloseTo(478.261, 3);
    expect(Number(Object.values(actualYield('500', '475')).find((v) => Number(v) === 95))).toBe(95);
    expect([500 * 2500 - 200000, 475 - 100, 370 - 375, 300 * 5 - 900, 475 * 3200 - 1250000 - 75000, 1000000 - 820000]).toEqual([1050000, 375, -5, 600, 195000, 180000]);
    const base = { wetKg: '500', moisturePct: '12', targetMoisturePct: '8', costs: { transport: '75000' }, salePrice: '3200' };
    const at = (unitPrice) => simulatePurchase({ ...base, unitPrice });
    expect(Math.round(Number(at('2500').profit))).toBe(205435);
    expect(Math.round(Number(at('3000').profit))).toBe(-44565);
    expect(Math.floor(Number(at('2500').maxPrice))).toBe(2910);
  });
});

it('repère un secret écrit par erreur, sans bloquer une phrase normale', () => {
  expect(['mon mot de passe est Cacao2026', 'mdp: abcd', 'sbp_0123456789abcdef', 'PIN = 1234'].every(looksSecret)).toBe(true);
  expect(['J’ai oublié mon mot de passe', 'Le mot de passe ne marche pas', 'Achat de 500 kg refusé'].some(looksSecret)).toBe(false);
});
