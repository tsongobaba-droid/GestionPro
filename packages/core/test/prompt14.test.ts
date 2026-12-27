import { describe, expect, it } from 'vitest';
import { addFailure, backupHealth, loginDelayMinutes, loginWaitSeconds, mustLock, NO_ATTEMPTS, offlineExpired, securityRefusal } from '../src';

const now = new Date('2026-12-27T10:00:00Z');
const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();

describe('Prompt 14 — téléphone', () => {
  it('ralentit les essais de mot de passe répétés', () => {
    expect([1, 4, 5, 6, 7, 8, 20].map(loginDelayMinutes)).toEqual([0, 0, 1, 5, 15, 60, 60]);
    let a = NO_ATTEMPTS;
    for (let i = 0; i < 5; i++) a = addFailure(a, now);
    expect(loginWaitSeconds(a, now)).toBe(60);
    expect(loginWaitSeconds(a, new Date(now.getTime() + 61_000))).toBe(0);
    expect(loginWaitSeconds(a, new Date(now.getTime() - 3_600_000))).toBe(60); // horloge reculée
    expect(addFailure(a, new Date(now.getTime() + 2 * 86_400_000)).failures).toBe(1);
  });
  it('verrouille l’écran et limite l’usage hors connexion', () => {
    expect(mustLock(false, null, now, 5)).toBe(false);
    expect(mustLock(true, null, now, 5)).toBe(true);
    expect(mustLock(true, ago(2), now, 5)).toBe(false);
    expect(mustLock(true, ago(6), now, 5)).toBe(true);
    expect(mustLock(true, ago(-60), now, 5)).toBe(true);
    expect(offlineExpired(ago(29 * 1440), now, 30)).toBe(false);
    expect(offlineExpired(ago(31 * 1440), now, 30)).toBe(true);
    expect(offlineExpired(ago(-3 * 1440), now, 30)).toBe(true);
  });
  it('reconnaît les refus de sécurité du serveur et l’état des sauvegardes', () => {
    expect(securityRefusal('SESSION_REVOQUEE : reconnectez-vous')).toBe('revoked');
    expect(securityRefusal('MFA_REQUISE')).toBe('mfa');
    expect(securityRefusal('Stock insuffisant')).toBeNull();
    expect([backupHealth(null, now), backupHealth(ago(60), now), backupHealth(ago(3000), now)]).toEqual(['none', 'ok', 'late']);
  });
});
