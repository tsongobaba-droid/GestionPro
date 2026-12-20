import { dec } from '@cacao/core';

/** Affiche un montant exact « 12 345,50 USD » / « 12 345,50 FC » sans passer par un nombre flottant. */
export function formatAmount(amount: string | null | undefined, currency: string | null | undefined): string {
  if (amount === null || amount === undefined || amount === '') return '—';
  const fixed = dec(amount).toFixed(2);
  const negative = fixed.startsWith('-');
  const [int = '0', frac = '00'] = fixed.replace('-', '').split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
  const unit = currency === 'CDF' ? 'FC' : (currency ?? '');
  return `${negative ? '-' : ''}${grouped},${frac}${unit ? ` ${unit}` : ''}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
}

export function formatDate(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleDateString('fr-FR') : '—';
}

/** Saisie d'un montant : « 1 250,5 » → « 1250.50 » ; null si invalide. */
export function parseAmount(input: string, decimals = 2): string | null {
  const s = input.trim().replace(/[\s\u202f]/g, '').replace(',', '.');
  if (!new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`).test(s)) return null;
  const d = dec(s);
  return d.gt(0) ? d.toFixed(decimals) : null;
}
