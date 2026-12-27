import { describe, expect, it } from 'vitest';
import { activeTab, ALL_PERMISSIONS, homeProfile, MENU, menuFor, plain, QUICK_ACTIONS, quickActionsFor, searchMenu, tabsFor, weightLabel } from '../src';

const as = (...p: string[]) => (x: string) => p.includes(x);
const owner = () => true;
const buyer = as('suppliers.read', 'suppliers.create', 'purchases.create', 'intelligence.simulate');
const depot = as('stock.read', 'stock.entries', 'stock.exits', 'stock.transfers', 'stock.inventory');
const viewer = as('company.read');
const keys = (can: (p: string) => boolean) => menuFor(can).flatMap((g) => g.items.map((i) => i.key));

describe('Prompt 15 — menus selon le rôle', () => {
  it('chaque menu et action utilise des permissions qui existent', () => {
    const known = new Set<string>(ALL_PERMISSIONS.map((p) => p.code));
    expect([...MENU, ...QUICK_ACTIONS].flatMap((m) => m.any).filter((p) => !known.has(p))).toEqual([]);
    expect(new Set(MENU.map((m) => m.key)).size).toBe(MENU.length);
  });
  it('le propriétaire voit tout, l’acheteur seulement son travail', () => {
    expect(keys(owner)).toHaveLength(MENU.length);
    expect(keys(buyer)).toEqual(expect.arrayContaining(['purchases', 'suppliers', 'advances', 'budgets', 'myspace', 'intelligence']));
    for (const hidden of ['finance', 'debts', 'receivables', 'staff', 'sales', 'stock', 'users', 'reports']) expect(keys(buyer)).not.toContain(hidden);
  });
  it('le magasinier voit ses stocks, pas les achats ni l’argent', () => {
    expect(keys(depot)).toEqual(['stock', 'transfers', 'transport', 'company', 'notifications', 'sync']);
    // Demande d'un utilisateur : créer une zone doit se trouver par la recherche et par « Nouvelle opération ».
    expect(searchMenu(owner, 'zone').map((m) => m.key)).toEqual(['zones']);
    expect(quickActionsFor(owner).map((a) => a.key)).toContain('zone');
    expect(quickActionsFor(depot).map((a) => a.key)).toEqual(['transfer']);
    expect(keys(viewer)).toEqual(['company', 'notifications', 'sync']);
  });
  it('une fonctionnalité absente de la formule disparaît aussi du propriétaire', () => {
    const starter = (p: string) => !p.startsWith('sales.') && !p.startsWith('customers.') && !p.startsWith('intelligence.');
    expect(keys(starter)).not.toContain('sales');
    expect(keys(starter)).not.toContain('intelligence');
    expect(tabsFor(starter).map((t) => t.key)).toEqual(['home', 'operations', 'reports', 'stock', 'profile']);
  });
});

describe('Prompt 15 — barre du bas, actions rapides et accueil', () => {
  it('cinq onglets adaptés à chacun', () => {
    expect(tabsFor(owner).map((t) => t.key)).toEqual(['home', 'operations', 'intelligence', 'reports', 'profile']);
    expect(tabsFor(buyer).map((t) => t.key)).toEqual(['home', 'operations', 'intelligence', 'purchases', 'profile']);
    expect(tabsFor(depot).map((t) => t.key)).toEqual(['home', 'operations', 'stock', 'notifications', 'profile']);
    expect(tabsFor(viewer)).toHaveLength(5);
  });
  it('allume le bon onglet, même dans un écran profond', () => {
    const t = tabsFor(owner);
    expect(['/', '/achats/123', '/intelligence/rentabilite', '/analyse', '/securite/donnees', '/profil'].map((p) => activeTab(t, p)))
      .toEqual(['home', 'operations', 'intelligence', 'reports', 'profile', 'profile']);
    expect(activeTab(tabsFor(depot), '/stock/transferts')).toBe('stock');
  });
  it('une seule sorte de dépense par personne', () => {
    const k = (c: (p: string) => boolean) => quickActionsFor(c).map((a) => a.key);
    expect(k(owner)).toContain('expense');
    expect(k(owner)).not.toContain('buyer_expense');
    expect(k(buyer)).toContain('buyer_expense');
  });
  it('accueil selon le profil', () => {
    expect([owner, buyer, depot, viewer, as('finance.read', 'purchases.read')].map(homeProfile)).toEqual(['manager', 'buyer', 'depot', 'viewer', 'finance']);
  });
  it('recherche sans accents et poids en tonnes', () => {
    expect(searchMenu(owner, 'sechage')[0]?.key).toBe('drying');
    expect(searchMenu(buyer, 'finances')).toEqual([]);
    expect(plain('  Créances ')).toBe('creances');
    expect(weightLabel('850')).toEqual({ value: '850', unit: 'kg' });
    expect(weightLabel('12500')).toEqual({ value: '12.5', unit: 't' });
    expect(weightLabel('1234.567')).toEqual({ value: '1.23', unit: 't' });
  });
});
