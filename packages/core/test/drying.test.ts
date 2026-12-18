import { describe, expect, it } from 'vitest';
import { compareActualLoss, theoreticalDrying, weightedMoisture } from '../src';

describe('Rendement théorique au séchage (cahier, Partie V)', () => {
  it('1 000 kg de 12 % à 8 % → 956,52 kg, perte 43,48 kg (4,35 %)', () => {
    const r = theoreticalDrying('1000', '12', '8');
    expect(r.finalWeightKg).toBe('956.522');
    expect(r.lossKg).toBe('43.478');
    expect(r.lossPercent).toBe('4.35');
  });

  it('aucune perte si les humidités sont égales', () => {
    expect(theoreticalDrying('500', '8', '8').lossKg).toBe('0.000');
  });

  it('refuse des valeurs incohérentes', () => {
    expect(() => theoreticalDrying('-1', '12', '8')).toThrow();
    expect(() => theoreticalDrying('100', '100', '8')).toThrow();
    expect(() => theoreticalDrying('100', '8', '12')).toThrow(/dépasser/);
  });
});

describe('Humidité moyenne pondérée', () => {
  it('Σ(Poids × Humidité) / Poids total', () => {
    // (600×12 + 400×11) / 1000 = 11,60 %
    expect(
      weightedMoisture([
        { weightKg: '600', moisturePct: '12' },
        { weightKg: '400', moisturePct: '11' },
      ]),
    ).toBe('11.60');
  });

  it('exige au moins une mesure et un poids non nul', () => {
    expect(() => weightedMoisture([])).toThrow();
    expect(() => weightedMoisture([{ weightKg: '0', moisturePct: '10' }])).toThrow();
  });
});

describe('Perte réelle vs théorique', () => {
  it('Écart = Perte réelle − Perte théorique', () => {
    // 1000 kg → 950 kg réels ; perte théorique 43,478 kg
    expect(compareActualLoss('1000', '950', '43.478')).toEqual({ actualLossKg: '50.000', gapKg: '6.522' });
  });
});
