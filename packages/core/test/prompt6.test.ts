import { describe, expect, it } from 'vitest';
import {
  availableStock, canTransferTransition, checkCostAllocation, checkExit, checkReceipt, companyTotals, DEFAULT_THRESHOLDS,
  dryingStockMovements, inventoryGap, isLowStock, isTransferOverdue, isWeightGapLarge, splitCostByWeight, stockLevels,
  stockValue, transferBalance, transferCanDepart, transferCanReceive, weightedCostPerKg, type MovementLike,
} from '../src';

/** Rejoue une suite de mouvements comme le fait le serveur (somme du journal). */
function levels(ms: MovementLike[]) {
  return stockLevels(ms);
}

describe('Prompt 6 — stocks, transferts, transport', () => {
  it('entrée de 1 000 kg après achat', () => {
    const lv = levels([{ depotId: 'A', state: 'wet', quantityKg: '1000' }]);
    expect(lv.get('A')?.wet).toBe('1000.000');
  });

  it('transfert de 100 kg de A vers B puis réception partielle de 95 kg : jamais de double comptage', () => {
    const ms: MovementLike[] = [
      { depotId: 'A', state: 'dry', quantityKg: '1000' },
      // Départ : le stock de A n'est plus disponible, la quantité passe en transit.
      { depotId: 'A', state: 'dry', quantityKg: '-100' },
      { depotId: 'A', state: 'transit', quantityKg: '100' },
    ];
    let t = companyTotals(levels(ms));
    expect(t.dry).toBe('900.000');
    expect(t.transit).toBe('100.000');
    expect(t.physical).toBe('1000.000'); // le transit n'est compté qu'une fois
    expect(levels(ms).get('B')).toBeUndefined(); // B n'augmente qu'à la réception

    const b = checkReceipt('100', [], '95');
    expect(b).toMatchObject({ receivedKg: '95.000', inTransitKg: '5.000', gapKg: '5.000', gapPercent: '5.00' });
    ms.push({ depotId: 'A', state: 'transit', quantityKg: '-95' }, { depotId: 'B', state: 'dry', quantityKg: '95' });
    // Clôture : l'écart de 5 kg est sorti du transit (perte motivée).
    ms.push({ depotId: 'A', state: 'transit', quantityKg: '-5' });
    t = companyTotals(levels(ms));
    expect(levels(ms).get('B')?.dry).toBe('95.000');
    expect(t).toMatchObject({ dry: '995.000', transit: '0.000', physical: '995.000' });
    expect(() => checkReceipt('100', ['95'], '10')).toThrow(/dépasser/);
    expect(isWeightGapLarge('100', '5', DEFAULT_THRESHOLDS)).toBe(true);
    expect(isWeightGapLarge('500', '5', DEFAULT_THRESHOLDS)).toBe(false);
  });

  it('séchage : 1 000 kg humides → 940 kg secs (sortie 1 000, entrée 940, perte 60)', () => {
    const r = dryingStockMovements('1000', '940');
    expect(r).toEqual({ dryingOutKg: '940.000', lossKg: '60.000', dryInKg: '940.000' });
    const ms: MovementLike[] = [
      { depotId: 'A', state: 'wet', quantityKg: '1000' },
      { depotId: 'A', state: 'wet', quantityKg: '-1000' }, // sortie du stock humide
      { depotId: 'A', state: 'drying', quantityKg: '1000' },
      { depotId: 'A', state: 'drying', quantityKg: `-${r.dryingOutKg}` },
      { depotId: 'A', state: 'drying', quantityKg: `-${r.lossKg}` },
      { depotId: 'A', state: 'dry', quantityKg: r.dryInKg },
    ];
    expect(levels(ms).get('A')).toEqual({ wet: '0.000', drying: '0.000', dry: '940.000', transit: '0.000' });
    // Lot partiellement suivi en stock : seule la part suivie est retenue.
    expect(dryingStockMovements('600', '940', '1000')).toEqual({ dryingOutKg: '564.000', lossKg: '36.000', dryInKg: '564.000' });
    expect(() => dryingStockMovements('1000', '1001')).toThrow();
  });

  it('sortie de 200 kg après vente et blocage d’une sortie supérieure au disponible', () => {
    expect(checkExit('940', '200')).toEqual({ remainingKg: '740.000' });
    expect(() => checkExit('740', '741')).toThrow(/Stock insuffisant/);
    expect(() => checkExit('740', '0')).toThrow(/invalide/);
    // Réservation : ne sort pas physiquement, mais réduit le disponible.
    expect(availableStock('740', '300')).toBe('440.000');
    expect(() => checkExit(availableStock('740', '300'), '500')).toThrow(/440.000 kg disponibles/);
  });

  it('inventaire avec un écart de 15 kg', () => {
    expect(inventoryGap('1000', '985')).toEqual({ gapKg: '-15.000', direction: 'negative', needsJustification: true });
    expect(inventoryGap('1000', '1000').needsJustification).toBe(false);
    expect(inventoryGap('10', '12').direction).toBe('positive');
    expect(() => inventoryGap('10', '-1')).toThrow();
  });

  it('prévention du double comptage des coûts de transport', () => {
    const existing = [{ targetType: 'lot' as const, targetId: 'L1', amount: '60' }];
    expect(checkCostAllocation('100', existing, { targetType: 'purchase', targetId: 'P1', amount: '40' })).toEqual({ remaining: '0.00' });
    expect(() => checkCostAllocation('100', existing, { targetType: 'lot', targetId: 'L1', amount: '10' })).toThrow(/deux fois/);
    expect(() => checkCostAllocation('100', existing, { targetType: 'purchase', targetId: 'P1', amount: '41' })).toThrow(/reste 40.00/);
    const split = splitCostByWeight('100', [{ id: 'a', quantityKg: '1' }, { id: 'b', quantityKg: '2' }]);
    expect(split.map((s) => s.amount)).toEqual(['33.33', '66.67']);
  });

  it('valorisation : coût moyen pondéré par devise d’origine', () => {
    const perKg = weightedCostPerKg([
      { quantityKg: '600', cost: '1200', currency: 'USD' },
      { quantityKg: '400', cost: '2000000', currency: 'CDF' },
    ]);
    expect(perKg).toEqual({ USD: '1.2000', CDF: '2000.0000' });
    expect(stockValue('500', perKg)).toEqual({ USD: '600.00', CDF: '1000000.00' });
    expect(weightedCostPerKg([])).toEqual({});
  });

  it('transferts : étapes et alertes', () => {
    expect(canTransferTransition('draft', 'pending')).toBe(true);
    expect(canTransferTransition('draft', 'in_transit')).toBe(false); // le départ a sa propre opération
    expect(transferCanDepart('validated')).toBe(true);
    expect(transferCanDepart('pending')).toBe(false);
    expect(transferCanReceive('partially_received')).toBe(true);
    expect(transferBalance('500', ['495']).gapKg).toBe('5.000');
    const now = new Date('2026-12-21T12:00:00Z');
    expect(isTransferOverdue('2026-12-18T12:00:00Z', now, DEFAULT_THRESHOLDS)).toBe(true);
    expect(isTransferOverdue('2026-12-21T00:00:00Z', now, DEFAULT_THRESHOLDS)).toBe(false);
    expect(isLowStock('50', { ...DEFAULT_THRESHOLDS, lowStockKg: '100' })).toBe(true);
    expect(isLowStock('50', DEFAULT_THRESHOLDS)).toBe(false);
  });
});
