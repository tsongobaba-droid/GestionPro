import type { CurrencyCode } from '../money/currency';
import { dec, type DecimalInput } from '../money/decimal';

/**
 * Prix indicatif / prix maximal autorisé (Prompt 3 §11).
 * Même logique que la fonction SQL app.applicable_price_rule, pour contrôler
 * un prix HORS CONNEXION ; le serveur refait toujours le contrôle à la synchronisation.
 */
export interface PriceRule {
  id: string;
  currency: CurrencyCode;
  indicativePrice: string;
  maxPrice: string;
  zoneId: string | null;
  userId: string | null;
  roleId: string | null;
  validFrom: string; // AAAA-MM-JJ
  validTo: string | null;
  createdAt: string;
  cancelledAt: string | null;
}

export interface PriceContext {
  currency: CurrencyCode;
  userId: string;
  roleId: string | null;
  zoneId: string | null;
  date: string; // AAAA-MM-JJ
}

/** Règle applicable : utilisateur > rôle > tous ; zone > toutes zones ; puis la plus récente. */
export function selectPriceRule(rules: readonly PriceRule[], ctx: PriceContext): PriceRule | null {
  const candidates = rules.filter(
    (r) =>
      !r.cancelledAt &&
      r.currency === ctx.currency &&
      r.validFrom <= ctx.date &&
      (r.validTo === null || r.validTo >= ctx.date) &&
      (r.zoneId === null || r.zoneId === ctx.zoneId) &&
      (r.userId === null || r.userId === ctx.userId) &&
      (r.roleId === null || r.roleId === ctx.roleId),
  );
  const score = (r: PriceRule) => [r.userId ? 1 : 0, r.roleId ? 1 : 0, r.zoneId ? 1 : 0];
  candidates.sort((a, b) => {
    const sa = score(a);
    const sb = score(b);
    for (let i = 0; i < 3; i++) if (sa[i] !== sb[i]) return (sb[i] ?? 0) - (sa[i] ?? 0);
    if (a.validFrom !== b.validFrom) return a.validFrom < b.validFrom ? 1 : -1;
    return a.createdAt < b.createdAt ? 1 : -1;
  });
  return candidates[0] ?? null;
}

/** Politique de l'entreprise en cas de dépassement (paramètres de l'entreprise). */
export type MaxPricePolicy = 'block' | 'approval' | 'warn';
export type PriceLevel = 'no_rule' | 'ok' | 'above_indicative' | 'above_max';

export interface PriceCheck {
  level: PriceLevel;
  /** Vrai si l'achat ne peut être enregistré qu'après approbation exceptionnelle. */
  requiresApproval: boolean;
  /** Vrai si l'achat est interdit (politique « bloquer »). */
  blocked: boolean;
  maxPrice: string | null;
  indicativePrice: string | null;
}

export function evaluatePurchasePrice(
  price: DecimalInput,
  rule: PriceRule | null,
  policy: MaxPricePolicy,
): PriceCheck {
  if (!rule) return { level: 'no_rule', requiresApproval: false, blocked: false, maxPrice: null, indicativePrice: null };
  const p = dec(price);
  const level: PriceLevel = p.gt(dec(rule.maxPrice))
    ? 'above_max'
    : p.gt(dec(rule.indicativePrice))
      ? 'above_indicative'
      : 'ok';
  return {
    level,
    requiresApproval: level === 'above_max' && policy === 'approval',
    blocked: level === 'above_max' && policy === 'block',
    maxPrice: rule.maxPrice,
    indicativePrice: rule.indicativePrice,
  };
}
