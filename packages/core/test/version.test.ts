import { describe, expect, it } from 'vitest';
import { availableUpdate, compareVersions, type AppRelease } from '../src/index';

const release = (version: string, important = false): AppRelease => ({ version, important, released_on: '2027-01-01', notes: 'Notes', download_url: null });

describe('versions de l’application', () => {
  it('compare les nombres, pas les lettres', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('0.1.0', '0.1.0')).toBe(0);
    expect(compareVersions('0.9.9', '1.0.0')).toBeLessThan(0);
  });
  it('propose la plus récente et garde l’importance d’une version sautée', () => {
    expect(availableUpdate('0.1.0', [release('0.2.0', true), release('0.10.0'), release('0.1.0')])).toMatchObject({ version: '0.10.0', important: true });
    expect(availableUpdate('0.10.0', [release('0.2.0', true), release('0.10.0')])).toBeNull();
    expect(availableUpdate(null, [release('9.0.0')])).toBeNull();
  });
});
