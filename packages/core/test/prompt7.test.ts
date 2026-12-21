import { describe, expect, it } from 'vitest';
import {
  agingBucket, canDeliveryTransition, canOrderTransition, checkDeliveryQuantity, checkReturnQuantity, checkSalePayment,
  creditCheck, daysOverdue, deliveryReceipt, forecastMargin, lotsCostPerKg, receivableStatus, remainingToDeliver,
  returnDecisionEffects, saleAmounts, saleBalance, saleMargin, salePaymentStatus, salePriceNeedsApproval, selectSalePrice,
  type SalePriceRule,
} from '../src';

const rule = (r: Partial<SalePriceRule>): SalePriceRule => ({
  id: 'r', kind: 'usual', price: '5', currency: 'USD', quality: null, state: null, maxHumidity: null, zoneId: null,
  customerId: null, minKg: null, validFrom: '2026-01-01', validTo: null, ...r,
});

describe('Prompt 7 — ventes, paiements, créances, livraisons, retours, marge', () => {
  it('vente de 1 000 kg à 5 USD : brut, remise, frais, net', () => {
    expect(saleAmounts('1000', '5')).toEqual({ gross: '5000.00', net: '5000.00' });
    expect(saleAmounts('1000', '5', '100', '25.50')).toEqual({ gross: '5000.00', net: '4925.50' });
    expect(() => saleAmounts('0', '5')).toThrow();
    expect(() => saleAmounts('10', '0')).toThrow();
    expect(() => saleAmounts('10', '5', '60')).toThrow(/remise/i);
  });

  it('paiements en plusieurs versements : 2 000 + 1 500 sur 5 000 → solde 1 500, jamais de trop-perçu', () => {
    expect(salePaymentStatus('5000', '0')).toBe('unpaid');
    expect(checkSalePayment('5000', '2000').balanceAfter).toBe('3000.00');
    expect(checkSalePayment('3000', '1500').balanceAfter).toBe('1500.00');
    expect(saleBalance('5000', '3500')).toBe('1500.00');
    expect(salePaymentStatus('5000', '3500')).toBe('partial');
    expect(() => checkSalePayment('1500', '1500.01')).toThrow(/dépasse/);
    expect(salePaymentStatus('5000', '5000')).toBe('paid');
    expect(saleBalance('5000', '4000', '1000')).toBe('0.00'); // avoir commercial
  });

  it('créance : statut selon solde, échéance et litige ; ancienneté', () => {
    const today = '2026-12-21';
    expect(receivableStatus({ balance: '1500', paid: '0', dueDate: '2027-01-10', disputed: false }, today)).toBe('not_due');
    expect(receivableStatus({ balance: '1500', paid: '3500', dueDate: '2027-01-10', disputed: false }, today)).toBe('partial');
    expect(receivableStatus({ balance: '1500', paid: '3500', dueDate: '2026-12-01', disputed: false }, today)).toBe('overdue');
    expect(receivableStatus({ balance: '1500', paid: '0', dueDate: '2026-12-01', disputed: true }, today)).toBe('dispute');
    expect(receivableStatus({ balance: '0', paid: '5000', dueDate: '2026-12-01', disputed: false }, today)).toBe('settled');
    expect(daysOverdue('2026-12-01', today)).toBe(20);
    expect(agingBucket(20)).toBe('1-30');
    expect(agingBucket(120)).toBe('90+');
  });

  it('limite de crédit', () => {
    expect(creditCheck('5000', '3000', '1500').exceeded).toBe(false);
    expect(creditCheck('5000', '3000', '2500.01').exceeded).toBe(true);
    expect(creditCheck(null, '999999', '1').exceeded).toBe(false);
  });

  it('prix de référence : le prix négocié du client l’emporte ; l’historique n’est pas recalculé', () => {
    const rules = [
      rule({ id: 'usual', price: '5' }),
      rule({ id: 'q', price: '5.40', quality: 'bonne' }),
      rule({ id: 'neg', kind: 'negotiated', price: '5.20', customerId: 'C1' }),
      rule({ id: 'old', price: '4', validTo: '2025-12-31', validFrom: '2025-01-01' }),
    ];
    const ctx = { currency: 'USD' as const, date: '2026-12-21', quality: 'bonne' as const, state: 'dry' as const, humidity: null, zoneId: null, quantityKg: '1000' };
    expect(selectSalePrice(rules, { ...ctx, customerId: 'C1' })?.id).toBe('neg');
    expect(selectSalePrice(rules, { ...ctx, customerId: 'C2' })?.id).toBe('q');
    expect(selectSalePrice(rules, { ...ctx, customerId: null, quality: null })?.id).toBe('usual');
    expect(selectSalePrice(rules, { ...ctx, currency: 'CDF', customerId: null })).toBeNull();
    expect(salePriceNeedsApproval('4.90', '5')).toBe(true);
    expect(salePriceNeedsApproval('5.10', '5')).toBe(false);
    expect(salePriceNeedsApproval('1', null)).toBe(false);
  });

  it('livraison partielle : le solde reste à livrer', () => {
    expect(remainingToDeliver('1000', [])).toBe('1000.000');
    const first = [{ status: 'delivered' as const, shippedKg: '600', receivedKg: '600' }];
    expect(remainingToDeliver('1000', first)).toBe('400.000');
    expect(() => checkDeliveryQuantity('1000', first, '401')).toThrow(/reste à livrer/);
    const r = deliveryReceipt('400', '350', 'remainder_later');
    expect(r).toEqual({ gapKg: '50.000', status: 'partially_delivered' });
    // Les 50 kg non reçus redeviennent « à livrer ».
    expect(remainingToDeliver('1000', [...first, { status: r.status, shippedKg: '400', receivedKg: '350' }])).toBe('50.000');
    expect(deliveryReceipt('400', '380', 'dispute').status).toBe('dispute');
    expect(() => deliveryReceipt('400', '401', 'dispute')).toThrow();
    expect(canDeliveryTransition('preparing', 'shipped')).toBe(true);
    expect(canDeliveryTransition('delivered', 'cancelled')).toBe(false);
  });

  it('commande : distincte de la vente, étapes contrôlées', () => {
    expect(canOrderTransition('draft', 'confirmed')).toBe(true);
    expect(canOrderTransition('confirmed', 'delivered')).toBe(false); // seule une livraison le fait
    expect(canOrderTransition('cancelled', 'confirmed')).toBe(false);
  });

  it('retour : jamais remis en stock sans contrôle, quantité limitée', () => {
    expect(returnDecisionEffects('pending')).toEqual({ stockBack: false, needsAmount: false, final: false });
    expect(returnDecisionEffects('quarantine').stockBack).toBe(false);
    expect(returnDecisionEffects('reintegrate')).toEqual({ stockBack: true, needsAmount: false, final: true });
    expect(returnDecisionEffects('credit_note').needsAmount).toBe(true);
    checkReturnQuantity('1000', '0', '100');
    expect(() => checkReturnQuantity('1000', '950', '51')).toThrow();
  });

  it('marge : CA net − coût de revient, sans compter deux fois les coûts déjà dans le lot', () => {
    // 1 000 kg vendus 5 000 USD ; coût du kg sec 3,80 (achat + séchage + transport du lot DÉJÀ inclus).
    const m = saleMargin({ netAmount: '5000', creditedAmount: '0', extraFees: '0', soldKg: '1000', reintegratedKg: '0',
      costPerKg: '3.80', costFinal: true, saleTransportCost: '150', otherDirectCosts: '0', fullyDelivered: true,
      breakdownPerKg: { acquisition: '3.20', drying: '0.40', transport: '0.20', other: '0' } });
    expect(m.cocoaCost).toBe('3800.00');
    expect(m.margin).toBe('1050.00'); // 5 000 − 3 800 − 150 (le transport du lot n'est pas rajouté)
    expect(m.kind).toBe('actual');
    // Coût provisoire → marge estimée ; livraison incomplète → estimée.
    expect(saleMargin({ ...m, netAmount: '5000', creditedAmount: '0', extraFees: '0', soldKg: '1000', reintegratedKg: '0', costPerKg: '3.80', costFinal: false, saleTransportCost: '0', otherDirectCosts: '0', fullyDelivered: true }).kind).toBe('estimated');
    // Retour réintégré de 100 kg + avoir de 500 : CA 4 500, coût 900 kg.
    const r = saleMargin({ netAmount: '5000', creditedAmount: '500', extraFees: '0', soldKg: '1000', reintegratedKg: '100', costPerKg: '3.80', costFinal: true, saleTransportCost: '0', otherDirectCosts: '0', fullyDelivered: true });
    expect(r.revenue).toBe('4500.00');
    expect(r.margin).toBe('1080.00');
    // Coût inconnu : pas de bénéfice fictif.
    const u = saleMargin({ netAmount: '5000', creditedAmount: '0', extraFees: '0', soldKg: '1000', reintegratedKg: '0', costPerKg: null, costFinal: false, saleTransportCost: '0', otherDirectCosts: '0', fullyDelivered: true });
    expect(u.margin).toBeNull();
    expect(forecastMargin('1000', '5.20', '3.80')).toBe('1400.00');
    expect(lotsCostPerKg([{ kg: '600', costPerKg: '3.50' }, { kg: '400', costPerKg: '4' }])).toBe('3.7000');
  });
});
