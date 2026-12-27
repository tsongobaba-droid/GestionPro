// Sauvegardes : chiffrement, détection d'un fichier abîmé et durée de conservation (Prompt 14 §9).
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, toKeep } from '../../../scripts/backup-lib.mjs';

describe('Prompt 14 — sauvegardes', () => {
  it('chiffre, relit, et refuse une mauvaise clé ou un fichier modifié', () => {
    const key = randomBytes(32);
    const buf = encrypt({ secret: 'Caisse 9 000 USD' }, key);
    expect(buf.includes('Caisse')).toBe(false);
    expect(decrypt(buf, key)).toEqual({ secret: 'Caisse 9 000 USD' });
    expect(() => decrypt(buf, randomBytes(32))).toThrow('illisible');
    buf[buf.length - 1] ^= 1;
    expect(() => decrypt(buf, key)).toThrow('illisible');
  });
  it('garde 7 jours, 4 semaines et 12 mois', () => {
    const files = Array.from({ length: 500 }, (_, i) => `cacao-${new Date(Date.UTC(2026, 11, 27) - i * 86_400_000).toISOString().slice(0, 10)}T020000Z.cpb`);
    const keep = toKeep(files);
    expect(files.slice(0, 7).every((f) => keep.has(f))).toBe(true);
    expect(keep.size).toBeGreaterThanOrEqual(18);
    expect(keep.size).toBeLessThanOrEqual(23);
    expect(new Set([...keep].map((f) => f.slice(6, 13))).size).toBe(12);
  });
});
