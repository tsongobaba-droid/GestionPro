import { describe, expect, it } from 'vitest';
import {
  ALL_PERMISSIONS,
  budgetAlert,
  budgetRemaining,
  canDo,
  checkBudgetForPurchase,
  displayIdentifier,
  evaluatePurchasePrice,
  isPhoneLogin,
  loginEmailFromIdentifier,
  normalizePhone,
  selectPriceRule,
  type PriceRule,
} from '../src';

describe('Identifiant de connexion (e-mail ou téléphone)', () => {
  it('normalise les numéros de RDC dans tous les formats courants', () => {
    for (const n of ['0812345678', '+243 81 234 5678', '00243812345678', '812345678', '243-812-345-678']) {
      expect(normalizePhone(n)).toBe('243812345678');
    }
  });
  it('accepte un numéro international étranger', () => {
    expect(normalizePhone('+256 772 123456')).toBe('256772123456');
  });
  it('refuse un numéro trop court ou du texte', () => {
    expect(normalizePhone('1234')).toBeNull();
    expect(normalizePhone('abc')).toBeNull();
  });
  it('convertit un téléphone en identifiant technique sans e-mail réel', () => {
    const login = loginEmailFromIdentifier('0812345678');
    expect(login).toBe('243812345678@tel.cacaoprofit.invalid');
    expect(isPhoneLogin(login)).toBe(true);
    expect(displayIdentifier(login)).toBe('+243812345678');
  });
  it('garde une adresse e-mail telle quelle (en minuscules)', () => {
    expect(loginEmailFromIdentifier(' Jean@Exemple.CD ')).toBe('jean@exemple.cd');
    expect(isPhoneLogin('jean@exemple.cd')).toBe(false);
    expect(loginEmailFromIdentifier('jean@')).toBeNull();
  });
});

describe('Permissions', () => {
  it('codes uniques au format module.action', () => {
    const codes = ALL_PERMISSIONS.map((p) => p.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of codes) expect(c).toMatch(/^[a-z_]+\.[a-z_]+$/);
  });
  it('couvre toutes les catégories du Prompt 3', () => {
    const codes = ALL_PERMISSIONS.map((p) => p.code);
    for (const c of ['company.update', 'users.deactivate', 'permissions.manage', 'suppliers.archive', 'purchases.validate',
      'finance.validate', 'stock.inventory', 'sales.cancel', 'reports.export', 'intelligence.recommendations']) {
      expect(codes).toContain(c);
    }
  });
  it('lecture seule : les consultations restent permises, pas les écritures', () => {
    const perms = ['purchases.read', 'purchases.create'];
    expect(canDo(perms, true, 'purchases.create')).toBe(true);
    expect(canDo(perms, false, 'purchases.create')).toBe(false);
    expect(canDo(perms, false, 'purchases.read')).toBe(true);
    expect(canDo(perms, true, 'finance.read')).toBe(false);
  });
});

describe('Budgets des acheteurs', () => {
  it('solde et alertes (seuil 20 %)', () => {
    expect(budgetRemaining({ amount: '1000.00', used: '850.25' })).toBe('149.75');
    expect(budgetAlert({ amount: '1000', used: '700' })).toBe('ok');
    expect(budgetAlert({ amount: '1000', used: '800' })).toBe('low');
    expect(budgetAlert({ amount: '1000', used: '1000' })).toBe('exhausted');
    expect(budgetAlert({ amount: '1000', used: '1000.01' })).toBe('exceeded');
    expect(budgetAlert({ amount: '1000', used: '700', thresholdPct: '30' })).toBe('low');
  });
  it('budget insuffisant pour un achat prévu', () => {
    expect(checkBudgetForPurchase('149.75', '100')).toEqual({ sufficient: true, shortfall: '0.00' });
    expect(checkBudgetForPurchase('149.75', '200.10')).toEqual({ sufficient: false, shortfall: '50.35' });
  });
});

describe('Prix maximal autorisé', () => {
  const base = { currency: 'USD' as const, zoneId: null, userId: null, roleId: null, validFrom: '2026-12-01',
    validTo: null, createdAt: '2026-12-01T08:00:00Z', cancelledAt: null };
  const rules: PriceRule[] = [
    { ...base, id: 'all', indicativePrice: '2.50', maxPrice: '3.00' },
    { ...base, id: 'zone', zoneId: 'Z2', indicativePrice: '2.60', maxPrice: '3.20' },
    { ...base, id: 'role', roleId: 'R-ach', indicativePrice: '2.70', maxPrice: '3.50' },
    { ...base, id: 'user', userId: 'U1', zoneId: 'Z9', indicativePrice: '2.80', maxPrice: '4.00' },
    { ...base, id: 'old', indicativePrice: '1.00', maxPrice: '1.50', validTo: '2026-11-30', validFrom: '2026-11-01' },
    { ...base, id: 'cancelled', userId: 'U1', indicativePrice: '9', maxPrice: '9', cancelledAt: '2026-12-02T00:00:00Z' },
  ];
  const ctx = { currency: 'USD' as const, userId: 'U1', roleId: 'R-mag', zoneId: null, date: '2026-12-20' };

  it('choisit la règle la plus précise et ignore les règles annulées ou expirées', () => {
    expect(selectPriceRule(rules, ctx)?.id).toBe('all');
    expect(selectPriceRule(rules, { ...ctx, zoneId: 'Z2' })?.id).toBe('zone');
    expect(selectPriceRule(rules, { ...ctx, roleId: 'R-ach', zoneId: 'Z2' })?.id).toBe('role');
    expect(selectPriceRule(rules, { ...ctx, zoneId: 'Z9' })?.id).toBe('user');
    expect(selectPriceRule(rules, { ...ctx, currency: 'CDF' })).toBeNull();
  });
  it('alerte au-delà du prix maximal selon la politique de l’entreprise', () => {
    const rule = selectPriceRule(rules, ctx);
    expect(evaluatePurchasePrice('2.40', rule, 'approval').level).toBe('ok');
    expect(evaluatePurchasePrice('2.90', rule, 'approval').level).toBe('above_indicative');
    expect(evaluatePurchasePrice('3.01', rule, 'approval')).toMatchObject({ level: 'above_max', requiresApproval: true, blocked: false });
    expect(evaluatePurchasePrice('3.01', rule, 'block')).toMatchObject({ requiresApproval: false, blocked: true });
    expect(evaluatePurchasePrice('3.01', rule, 'warn')).toMatchObject({ requiresApproval: false, blocked: false });
    expect(evaluatePurchasePrice('5', null, 'approval').level).toBe('no_rule');
  });
});
