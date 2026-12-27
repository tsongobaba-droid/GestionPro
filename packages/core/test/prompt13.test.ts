import { describe, expect, it } from 'vitest';
import {
  addMonths, amountDue, daysLeft, discountAmount, displayStatus, limitUsage, monthlyEquivalent, periodEnd, promoRefusal, renewalStart, type Promotion,
} from '../src';

const now = new Date('2026-12-20T10:00:00Z');
const promo = (o: Partial<Promotion> = {}): Promotion => ({
  kind: 'percent', value: '20', starts_at: '2026-12-01T00:00:00Z', ends_at: '2027-01-31T00:00:00Z', max_uses: 10, uses: 0, status: 'active', ...o,
});
const ctx = { plan: 'business', period: 'year' as const, currency: 'USD', company: 'c1', now, companyUses: 0, hasPaidBefore: false };

describe('Prompt 13 — périodes et renouvellement', () => {
  it('fin de période, y compris fin de mois', () => {
    expect(addMonths(new Date('2026-01-31T00:00:00Z'), 1).toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(periodEnd(new Date('2026-01-15T00:00:00Z'), 'quarter').toISOString()).toBe('2026-04-15T00:00:00.000Z');
    expect(periodEnd(new Date('2026-01-15T00:00:00Z'), 'year').toISOString()).toBe('2027-01-15T00:00:00.000Z');
  });
  it('un renouvellement payé à l’avance prolonge l’échéance actuelle', () => {
    const end = new Date('2027-01-05T00:00:00Z');
    expect(renewalStart(end, now, true)).toEqual(end);
    expect(renewalStart(end, now, false)).toEqual(now);
    expect(renewalStart(new Date('2026-12-01T00:00:00Z'), now, true)).toEqual(now);
  });
});

describe('Prompt 13 — codes promotionnels', () => {
  it('réduction en pourcentage et en montant fixe, jamais au-delà du prix', () => {
    expect(discountAmount('120', promo())).toBe('24.00');
    expect(discountAmount('15', promo({ kind: 'fixed', value: '20' }))).toBe('15.00');
    expect(amountDue('120', '24.00')).toBe('96.00');
  });
  it('conditions et prévention des abus', () => {
    expect(promoRefusal(promo(), ctx)).toBeNull();
    expect(promoRefusal(promo({ status: 'inactive' }), ctx)).toBe('inactive');
    expect(promoRefusal(promo({ ends_at: '2026-12-10T00:00:00Z' }), ctx)).toBe('ended');
    expect(promoRefusal(promo({ uses: 10 }), ctx)).toBe('exhausted');
    expect(promoRefusal(promo({ plans: ['premium'] }), ctx)).toBe('plan');
    expect(promoRefusal(promo({ periods: ['month'] }), ctx)).toBe('period');
    expect(promoRefusal(promo({ companies: ['c2'] }), ctx)).toBe('customer');
    expect(promoRefusal(promo(), { ...ctx, companyUses: 1 })).toBe('already_used');
    expect(promoRefusal(promo({ kind: 'fixed', value: '5', currency: 'CDF' }), ctx)).toBe('currency');
    expect(promoRefusal(promo({ first_subscription_only: true }), { ...ctx, hasPaidBefore: true })).toBe('first_only');
  });
});

describe('Prompt 13 — statuts et indicateurs', () => {
  it('statut affiché', () => {
    expect(displayStatus({ status: 'trial', current_period_end: '2026-12-25T00:00:00Z' }, now)).toBe('trial');
    expect(displayStatus({ status: 'active', current_period_end: '2026-12-24T00:00:00Z' }, now)).toBe('expiring_soon');
    expect(displayStatus({ status: 'active', current_period_end: '2027-03-01T00:00:00Z' }, now)).toBe('active');
    expect(displayStatus({ status: 'active', current_period_end: '2027-03-01T00:00:00Z', has_pending_order: true }, now)).toBe('pending_payment');
    expect(displayStatus({ status: 'past_due', current_period_end: '2026-12-18T00:00:00Z' }, now)).toBe('grace');
    expect(displayStatus({ status: 'expired', current_period_end: null }, now)).toBe('expired');
    expect(daysLeft('2026-12-23T10:00:00Z', now)).toBe(3);
  });
  it('équivalent mensuel et limites', () => {
    expect(monthlyEquivalent('300', 'year')).toBe('25.00');
    expect(monthlyEquivalent('90', 'quarter')).toBe('30.00');
    expect(limitUsage(1, 1)).toEqual({ left: 0, reached: true, pct: 100 });
    expect(limitUsage(3, null)).toEqual({ left: null, reached: false, pct: null });
  });
});
