import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFERENCES, filterNotifications, inQuietHours, NOTIFICATION_RULES, pushDecision, reminderDelayHours, repeatDecision, shouldCreate,
  shouldEscalate, sortNotifications, unreadCount, type NotificationItem,
} from '../src';

const item = (o: Partial<NotificationItem>): NotificationItem => ({
  id: 'x', category: 'stock', priority: 'info', status: 'unread', code: 'stock.low', title: 't', created_at: '2026-12-20T10:00:00Z', group_count: 1, snoozed_until: null, ...o,
});

describe('Prompt 12 — préférences', () => {
  it('heures de tranquillité, y compris la nuit', () => {
    expect(inQuietHours('22:30', '21:00', '06:00')).toBe(true);
    expect(inQuietHours('05:59', '21:00', '06:00')).toBe(true);
    expect(inQuietHours('06:00', '21:00', '06:00')).toBe(false);
    expect(inQuietHours('13:00', '12:00', '14:00')).toBe(true);
    expect(inQuietHours('13:00', null, null)).toBe(false);
  });
  it('catégorie désactivée respectée, sauf sécurité critique', () => {
    const p = { ...DEFAULT_PREFERENCES, disabledCategories: ['stock' as const, 'security' as const] };
    expect(shouldCreate(p, 'stock', 'important')).toBe(false);
    expect(shouldCreate(p, 'security', 'critical')).toBe(true);
    expect(shouldCreate(p, 'security', 'info')).toBe(false);
  });
  it('envoi sur le téléphone selon priorité et heures calmes', () => {
    const p = { ...DEFAULT_PREFERENCES, quietStart: '21:00', quietEnd: '06:00', pushMinPriority: 'attention' as const };
    expect(pushDecision(p, 'stock', 'info', '10:00')).toBe('skip');
    expect(pushDecision(p, 'stock', 'important', '10:00')).toBe('send');
    expect(pushDecision(p, 'stock', 'important', '23:00')).toBe('later');
    expect(pushDecision(p, 'finance', 'critical', '23:00')).toBe('send');
    expect(pushDecision({ ...p, channels: { push: false } }, 'security', 'critical', '23:00')).toBe('send');
  });
});

describe('Prompt 12 — doublons, rappels, escalade', () => {
  it('rappels espacés et regroupement', () => {
    expect([0, 1, 2, 5].map((c) => reminderDelayHours(24, c))).toEqual([24, 48, 96, 168]);
    const now = new Date('2026-12-20T12:00:00Z');
    expect(repeatDecision(null, now, 24)).toBe('new');
    expect(repeatDecision({ lastSentAt: '2026-12-20T11:00:00Z', reminderCount: 0 }, now, 24)).toBe('group');
    expect(repeatDecision({ lastSentAt: '2026-12-19T11:00:00Z', reminderCount: 0 }, now, 24)).toBe('remind');
    expect(repeatDecision({ lastSentAt: '2026-12-19T11:00:00Z', reminderCount: 1 }, now, 24)).toBe('group');
  });
  it('escalade une seule fois, situations ouvertes et sérieuses', () => {
    const now = new Date('2026-12-23T12:00:00Z');
    const n = { priority: 'important' as const, createdAt: '2026-12-20T10:00:00Z', status: 'read' as const, escalated: false };
    expect(shouldEscalate(n, now, 72)).toBe(true);
    expect(shouldEscalate({ ...n, escalated: true }, now, 72)).toBe(false);
    expect(shouldEscalate({ ...n, status: 'resolved' }, now, 72)).toBe(false);
    expect(shouldEscalate({ ...n, priority: 'info' }, now, 72)).toBe(false);
  });
});

describe('Prompt 12 — liste', () => {
  it('compteur, filtres et tri', () => {
    const now = new Date('2026-12-20T12:00:00Z');
    const items = [item({ id: 'a' }), item({ id: 'b', priority: 'critical', category: 'finance' }), item({ id: 'c', status: 'read' }),
      item({ id: 'd', snoozed_until: '2026-12-21T00:00:00Z' }), item({ id: 'e', status: 'resolved' })];
    expect(unreadCount(items, now)).toBe(2);
    expect(filterNotifications(items, { category: 'finance' }).map((n) => n.id)).toEqual(['b']);
    expect(filterNotifications(items, { status: 'open' }).length).toBe(4);
    expect(sortNotifications(items)[0]?.id).toBe('b');
  });
  it('catalogue documenté : codes uniques, chaque règle a destinataires et libellé', () => {
    const codes = NOTIFICATION_RULES.map((r) => r.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(NOTIFICATION_RULES.every((r) => r.label && r.recipients)).toBe(true);
  });
});
