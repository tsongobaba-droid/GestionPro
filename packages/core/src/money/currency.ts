/**
 * Devises gérées par CACAO PROFIT.
 * Code ISO 4217 en interne ("CDF" = franc congolais), libellé "FC" à l'affichage.
 */
export const CURRENCIES = {
  CDF: { code: 'CDF', label: 'FC', name: 'Franc congolais', decimals: 2 },
  USD: { code: 'USD', label: 'USD', name: 'Dollar américain', decimals: 2 },
} as const;

export type CurrencyCode = keyof typeof CURRENCIES;

export function isCurrencyCode(value: unknown): value is CurrencyCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CURRENCIES, value);
}

export function currencyLabel(code: CurrencyCode): string {
  return CURRENCIES[code].label;
}
