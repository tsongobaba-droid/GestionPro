import { dec, toFixedString, type DecimalInput } from '../money/decimal';

/**
 * Budgets des acheteurs (Prompt 3 §10).
 * Une somme confiée à un acheteur est une ALLOCATION DE FONDS, pas une dépense.
 * Mêmes règles que la fonction SQL app.budget_alert.
 */
export type BudgetAlert = 'ok' | 'low' | 'exhausted' | 'exceeded' | 'needs_allocation';

export interface BudgetFigures {
  amount: DecimalInput;
  used: DecimalInput;
  /** Seuil d'alerte « presque épuisé », en % du montant attribué (20 par défaut). */
  thresholdPct?: DecimalInput;
}

export function budgetRemaining(b: BudgetFigures): string {
  return toFixedString(dec(b.amount).minus(dec(b.used)), 2);
}

export function budgetAlert(b: BudgetFigures): BudgetAlert {
  const amount = dec(b.amount);
  const used = dec(b.used);
  if (used.gt(amount)) return 'exceeded';
  if (used.eq(amount)) return 'exhausted';
  const threshold = amount.times(dec(b.thresholdPct ?? 20)).div(100);
  return amount.minus(used).lte(threshold) ? 'low' : 'ok';
}

/** Le solde couvre-t-il un achat prévu ? (alerte « budget insuffisant ») */
export function checkBudgetForPurchase(remaining: DecimalInput, purchaseAmount: DecimalInput) {
  const r = dec(remaining);
  const p = dec(purchaseAmount);
  return {
    sufficient: p.lte(r),
    shortfall: p.gt(r) ? toFixedString(p.minus(r), 2) : '0.00',
  };
}
