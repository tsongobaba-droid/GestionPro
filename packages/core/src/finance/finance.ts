import type { CurrencyCode } from '../money/currency';
import { dec, toFixedString, type DecimalInput } from '../money/decimal';
import type { ExchangeRate } from '../money/exchange';

/**
 * Finance et trésorerie (Prompt 8).
 *
 * Règles de fond :
 * - Un solde n'est JAMAIS saisi : solde = solde initial + entrées − sorties validées.
 * - Une entrée d'argent n'est pas forcément un revenu (emprunt, apport, remboursement de créance),
 *   une sortie n'est pas forcément une charge (avance fournisseur, remboursement d'emprunt, transfert).
 * - Une dépense non payée ne touche pas la trésorerie : elle crée une dette.
 * - Les paiements des achats, les avances et les encaissements des ventes restent enregistrés dans
 *   leurs modules : la finance les lit, elle ne les recopie jamais (pas de double comptage).
 * - La devise d'origine n'est jamais remplacée ; une conversion garde son taux et sa date.
 */
const AMOUNT_DECIMALS = 2;

export const FINANCE_ACCOUNT_KINDS = [
  { value: 'caisse', label: 'Caisse' },
  { value: 'banque', label: 'Compte bancaire' },
  { value: 'mobile_money', label: 'Mobile Money' },
] as const;
export type FinanceAccountKind = (typeof FINANCE_ACCOUNT_KINDS)[number]['value'];

export const MOBILE_MONEY_OPERATORS = ['M-Pesa', 'Airtel Money', 'Orange Money', 'Afrimoney', 'Autre'] as const;

/** Ligne du compte de résultat sur laquelle tombe une catégorie. */
export type ProfitLine = 'purchase' | 'logistics' | 'drying_storage' | 'operating' | 'financial' | 'none';

export interface FinanceCategory {
  code: string; label: string; kind: 'income' | 'expense'; group: string; line: ProfitLine;
  /** Catégorie gérée par un autre écran (achats, ventes, emprunts) : pas de saisie manuelle, sinon double comptage. */
  managedBy?: 'purchases' | 'sales' | 'loans';
}

export const EXPENSE_GROUPS = [
  { value: 'achat', label: 'Dépenses d’achat' },
  { value: 'logistique', label: 'Dépenses logistiques' },
  { value: 'sechage_stockage', label: 'Séchage et stockage' },
  { value: 'fonctionnement', label: 'Fonctionnement' },
  { value: 'financier', label: 'Dépenses financières' },
  { value: 'autre', label: 'Autres' },
] as const;
export const INCOME_GROUPS = [
  { value: 'vente', label: 'Ventes' },
  { value: 'financement', label: 'Financement' },
  { value: 'recuperation', label: 'Récupérations' },
  { value: 'autre', label: 'Autres recettes' },
] as const;

const c = (code: string, label: string, kind: 'income' | 'expense', group: string, line: ProfitLine, managedBy?: FinanceCategory['managedBy']): FinanceCategory =>
  ({ code, label, kind, group, line, ...(managedBy ? { managedBy } : {}) });

/** Catégories système (identiques à la table finance_categories, lignes sans entreprise). */
export const SYSTEM_CATEGORIES: readonly FinanceCategory[] = [
  c('vente', 'Paiement des ventes', 'income', 'vente', 'none', 'sales'),
  c('remboursement_creance', 'Remboursement d’une créance', 'income', 'recuperation', 'none'),
  c('apport_capital', 'Apport de capital', 'income', 'financement', 'none'),
  c('emprunt_recu', 'Emprunt reçu', 'income', 'financement', 'none', 'loans'),
  c('remboursement_avance', 'Remboursement d’une avance fournisseur', 'income', 'recuperation', 'none'),
  c('autre_recette', 'Autre recette', 'income', 'autre', 'none'),
  c('achat_cacao', 'Achat de cacao', 'expense', 'achat', 'purchase', 'purchases'),
  c('paiement_fournisseur', 'Paiement des fournisseurs', 'expense', 'achat', 'purchase', 'purchases'),
  c('avance_regularisee', 'Règlement des avances régularisées', 'expense', 'achat', 'purchase', 'purchases'),
  c('transport', 'Transport', 'expense', 'logistique', 'logistics'),
  c('chargement', 'Chargement', 'expense', 'logistique', 'logistics'),
  c('dechargement', 'Déchargement', 'expense', 'logistique', 'logistics'),
  c('manutention', 'Manutention', 'expense', 'logistique', 'logistics'),
  c('carburant', 'Carburant', 'expense', 'logistique', 'logistics'),
  c('entretien_vehicule', 'Entretien des véhicules', 'expense', 'logistique', 'logistics'),
  c('sechage', 'Séchage', 'expense', 'sechage_stockage', 'drying_storage'),
  c('gardiennage', 'Gardiennage', 'expense', 'sechage_stockage', 'drying_storage'),
  c('location_depot', 'Location de dépôt', 'expense', 'sechage_stockage', 'drying_storage'),
  c('entretien_installations', 'Entretien des installations', 'expense', 'sechage_stockage', 'drying_storage'),
  c('emballages', 'Emballages et sacs', 'expense', 'sechage_stockage', 'drying_storage'),
  c('salaires', 'Salaires', 'expense', 'fonctionnement', 'operating'),
  c('communication', 'Communication', 'expense', 'fonctionnement', 'operating'),
  c('hebergement', 'Hébergement', 'expense', 'fonctionnement', 'operating'),
  c('restauration', 'Restauration', 'expense', 'fonctionnement', 'operating'),
  c('fournitures', 'Fournitures', 'expense', 'fonctionnement', 'operating'),
  c('electricite', 'Électricité', 'expense', 'fonctionnement', 'operating'),
  c('administratif', 'Autres charges administratives', 'expense', 'fonctionnement', 'operating'),
  c('frais_bancaires', 'Frais bancaires', 'expense', 'financier', 'financial'),
  c('interets', 'Intérêts', 'expense', 'financier', 'financial', 'loans'),
  c('frais_mobile_money', 'Frais Mobile Money', 'expense', 'financier', 'financial'),
  c('frais_financiers', 'Autres frais financiers', 'expense', 'financier', 'financial'),
  c('remboursement_client', 'Remboursement à un client', 'expense', 'autre', 'none'),
  c('autre_depense', 'Autre dépense', 'expense', 'autre', 'operating'),
];

export function findCategory(code: string, custom: readonly FinanceCategory[] = []): FinanceCategory | undefined {
  return custom.find((x) => x.code === code) ?? SYSTEM_CATEGORIES.find((x) => x.code === code);
}

/** Refuse la saisie manuelle d'une catégorie tenue par un autre module (achats, ventes, emprunts). */
export function assertManualCategory(cat: FinanceCategory | undefined, kind: 'income' | 'expense'): FinanceCategory {
  if (!cat) throw new Error('Catégorie inconnue.');
  if (cat.kind !== kind) throw new Error(kind === 'income' ? 'Cette catégorie est une dépense.' : 'Cette catégorie est une recette.');
  if (cat.managedBy === 'purchases') throw new Error('Les achats et paiements fournisseurs s’enregistrent dans l’écran des achats (sinon ils seraient comptés deux fois).');
  if (cat.managedBy === 'sales') throw new Error('Les paiements des ventes s’enregistrent sur la vente (sinon ils seraient comptés deux fois).');
  if (cat.managedBy === 'loans') throw new Error('Les emprunts et leurs intérêts s’enregistrent dans l’écran des emprunts.');
  return cat;
}

// ---------------------------------------------------------------------
// Soldes
// ---------------------------------------------------------------------
export interface Movement { direction: 'in' | 'out'; amount: DecimalInput; status?: 'active' | 'cancelled' }

/** Solde = solde initial + entrées − sorties (mouvements annulés ignorés). */
export function accountBalance(opening: DecimalInput, movements: readonly Movement[]): string {
  let b = dec(opening);
  for (const m of movements) {
    if (m.status === 'cancelled') continue;
    b = m.direction === 'in' ? b.plus(dec(m.amount)) : b.minus(dec(m.amount));
  }
  return toFixedString(b, AMOUNT_DECIMALS);
}

/** Soldes regroupés par devise, sans jamais additionner des FC et des USD. */
export function balancesByCurrency(accounts: readonly { currency: CurrencyCode; balance: DecimalInput }[]): Partial<Record<CurrencyCode, string>> {
  const out: Partial<Record<CurrencyCode, string>> = {};
  for (const a of accounts) out[a.currency] = toFixedString(dec(out[a.currency] ?? '0').plus(dec(a.balance)), AMOUNT_DECIMALS);
  return out;
}

// ---------------------------------------------------------------------
// Dépenses, recettes, dettes et créances
// ---------------------------------------------------------------------
export type EntryPaymentStatus = 'unpaid' | 'partial' | 'paid';
export function entryPaymentStatus(amount: DecimalInput, paid: DecimalInput): EntryPaymentStatus {
  if (dec(paid).gte(dec(amount))) return 'paid';
  return dec(paid).gt(0) ? 'partial' : 'unpaid';
}

/** Un règlement est positif et ne dépasse jamais le reste dû (pas de double paiement). */
export function checkSettlement(remaining: DecimalInput, amount: DecimalInput): { remainingAfter: string } {
  const a = dec(amount);
  if (!a.isFinite() || a.lte(0) || a.decimalPlaces() > AMOUNT_DECIMALS) throw new Error('Montant invalide (positif, 2 décimales au plus).');
  if (a.gt(dec(remaining))) throw new Error(`Le montant dépasse le reste dû (${toFixedString(remaining, AMOUNT_DECIMALS)}).`);
  return { remainingAfter: toFixedString(dec(remaining).minus(a), AMOUNT_DECIMALS) };
}

/** Une dépense au-dessus du seuil exige la validation d'un responsable avant d'être payée. */
export function needsApproval(amount: DecimalInput, threshold: DecimalInput | null): boolean {
  return threshold !== null && dec(threshold).gt(0) && dec(amount).gte(dec(threshold));
}

export type ObligationStatus = 'open' | 'partial' | 'settled' | 'overdue' | 'cancelled';
export function obligationStatus(o: { initial: DecimalInput; settled: DecimalInput; dueDate: string | null; cancelled?: boolean }, today: string): ObligationStatus {
  if (o.cancelled) return 'cancelled';
  if (dec(o.settled).gte(dec(o.initial))) return 'settled';
  if (o.dueDate && o.dueDate < today) return 'overdue';
  return dec(o.settled).gt(0) ? 'partial' : 'open';
}

/** Jours avant l'échéance (négatif = en retard). */
export function daysUntil(dueDate: string, today: string): number {
  return Math.round((Date.parse(`${dueDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}

/** Remboursement d'emprunt : capital et intérêts séparés ; le capital ne dépasse jamais le restant dû. */
export function checkLoanRepayment(remainingPrincipal: DecimalInput, principal: DecimalInput, interest: DecimalInput, fees: DecimalInput = '0'): { total: string; remainingAfter: string } {
  for (const [v, l] of [[principal, 'Capital'], [interest, 'Intérêts'], [fees, 'Frais']] as const) {
    const d = dec(v);
    if (!d.isFinite() || d.lt(0) || d.decimalPlaces() > AMOUNT_DECIMALS) throw new Error(`${l} invalide.`);
  }
  const total = dec(principal).plus(dec(interest)).plus(dec(fees));
  if (total.lte(0)) throw new Error('Le remboursement doit être positif.');
  if (dec(principal).gt(dec(remainingPrincipal))) throw new Error(`Le capital remboursé dépasse le capital restant (${toFixedString(remainingPrincipal, AMOUNT_DECIMALS)}).`);
  return { total: toFixedString(total, AMOUNT_DECIMALS), remainingAfter: toFixedString(dec(remainingPrincipal).minus(dec(principal)), AMOUNT_DECIMALS) };
}

/** Échéancier simple à capital constant (intérêts sur le capital restant, taux annuel en %). */
export function loanSchedule(principal: DecimalInput, annualRatePct: DecimalInput, months: number, firstDue: string): { dueDate: string; principal: string; interest: string }[] {
  if (!Number.isInteger(months) || months < 1 || months > 360) throw new Error('Durée invalide (1 à 360 mois).');
  const p = dec(principal);
  const part = p.div(months).toDecimalPlaces(AMOUNT_DECIMALS);
  const rows: { dueDate: string; principal: string; interest: string }[] = [];
  let remaining = p;
  const start = new Date(`${firstDue}T00:00:00Z`);
  for (let i = 0; i < months; i++) {
    const cap = i === months - 1 ? remaining : part;
    const interest = remaining.times(dec(annualRatePct)).div(100).div(12).toDecimalPlaces(AMOUNT_DECIMALS);
    const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, start.getUTCDate()));
    rows.push({ dueDate: d.toISOString().slice(0, 10), principal: toFixedString(cap, AMOUNT_DECIMALS), interest: toFixedString(interest, AMOUNT_DECIMALS) });
    remaining = remaining.minus(cap);
  }
  return rows;
}

// ---------------------------------------------------------------------
// Taux de change historiques et transferts
// ---------------------------------------------------------------------
/** Taux valable à une date : le plus récent dont la date est ≤ à celle de l'opération (jamais un taux futur). */
export function rateOn(rates: readonly ExchangeRate[], from: CurrencyCode, to: CurrencyCode, date: string): ExchangeRate | null {
  const day = date.slice(0, 10);
  return rates.filter((r) => ((r.from === from && r.to === to) || (r.from === to && r.to === from)) && r.rateDate <= day)
    .sort((a, b) => b.rateDate.localeCompare(a.rateDate))[0] ?? null;
}

/** Montant converti avec le taux `rate` (unités de CDF pour 1 USD), conversion explicite et traçable. */
export function convertAmount(amount: DecimalInput, from: CurrencyCode, to: CurrencyCode, usdToCdf: DecimalInput | null): string | null {
  if (from === to) return toFixedString(amount, AMOUNT_DECIMALS);
  if (usdToCdf === null || dec(usdToCdf).lte(0)) return null;
  const v = from === 'USD' ? dec(amount).times(dec(usdToCdf)) : dec(amount).div(dec(usdToCdf));
  return toFixedString(v, AMOUNT_DECIMALS);
}

export interface TransferPlan { outAmount: string; inAmount: string; fee: string; totalOut: string; rate: string | null }
/**
 * Transfert interne : sortie du compte source, entrée sur le compte destinataire, frais à part.
 * Même devise → montants égaux ; devises différentes → taux obligatoire.
 * Un transfert n'est ni une recette ni une dépense ; seuls les frais sont une charge.
 */
export function transferPlan(p: { fromAccount: string; toAccount: string; fromCurrency: CurrencyCode; toCurrency: CurrencyCode; amount: DecimalInput; fee?: DecimalInput; usdToCdf?: DecimalInput | null }): TransferPlan {
  if (p.fromAccount === p.toAccount) throw new Error('Choisissez deux comptes différents.');
  const a = dec(p.amount);
  if (!a.isFinite() || a.lte(0) || a.decimalPlaces() > AMOUNT_DECIMALS) throw new Error('Montant du transfert invalide.');
  const fee = dec(p.fee ?? '0');
  if (!fee.isFinite() || fee.lt(0) || fee.decimalPlaces() > AMOUNT_DECIMALS) throw new Error('Frais invalides.');
  let inAmount: string;
  let rate: string | null = null;
  if (p.fromCurrency === p.toCurrency) inAmount = toFixedString(a, AMOUNT_DECIMALS);
  else {
    const conv = convertAmount(a, p.fromCurrency, p.toCurrency, p.usdToCdf ?? null);
    if (conv === null) throw new Error('Taux de change obligatoire pour un transfert entre devises.');
    inAmount = conv;
    rate = toFixedString(dec(p.usdToCdf ?? 0), 8);
  }
  return { outAmount: toFixedString(a, AMOUNT_DECIMALS), inAmount, fee: toFixedString(fee, AMOUNT_DECIMALS), totalOut: toFixedString(a.plus(fee), AMOUNT_DECIMALS), rate };
}

// ---------------------------------------------------------------------
// Clôture de caisse
// ---------------------------------------------------------------------
export interface ClosingSummary { theoretical: string; gap: string; needsJustification: boolean }
/** Solde théorique = initial + entrées − sorties ; écart = physique − théorique ; un écart doit être justifié. */
export function closingSummary(opening: DecimalInput, totalIn: DecimalInput, totalOut: DecimalInput, declared: DecimalInput): ClosingSummary {
  const d = dec(declared);
  if (!d.isFinite() || d.lt(0) || d.decimalPlaces() > AMOUNT_DECIMALS) throw new Error('Solde physique invalide.');
  const theoretical = dec(opening).plus(dec(totalIn)).minus(dec(totalOut));
  const gap = d.minus(theoretical);
  return { theoretical: toFixedString(theoretical, AMOUNT_DECIMALS), gap: toFixedString(gap, AMOUNT_DECIMALS), needsJustification: !gap.eq(0) };
}

// ---------------------------------------------------------------------
// Résultat financier
// ---------------------------------------------------------------------
export interface IncomeInputs {
  revenue: DecimalInput; cocoaAcquisition: DecimalInput; drying: DecimalInput; transport: DecimalInput; otherAttributable: DecimalInput;
  operating: DecimalInput; financial: DecimalInput;
}
export interface IncomeStatement {
  revenue: string; costOfSales: string; grossMargin: string; operating: string; operatingResult: string; financial: string; netResult: string;
}
/**
 * Compte de résultat simplifié :
 * marge brute = CA − (coût d'acquisition + séchage + transport + autres coûts attribuables) ;
 * résultat d'exploitation = marge brute − charges de fonctionnement ; résultat net = − charges financières.
 */
export function incomeStatement(i: IncomeInputs): IncomeStatement {
  const cost = dec(i.cocoaAcquisition).plus(dec(i.drying)).plus(dec(i.transport)).plus(dec(i.otherAttributable));
  const gross = dec(i.revenue).minus(cost);
  const op = gross.minus(dec(i.operating));
  const net = op.minus(dec(i.financial));
  const f = (v: DecimalInput) => toFixedString(v, AMOUNT_DECIMALS);
  return { revenue: f(i.revenue), costOfSales: f(cost), grossMargin: f(gross), operating: f(i.operating), operatingResult: f(op), financial: f(i.financial), netResult: f(net) };
}

export const RESULT_KINDS = [
  { value: 'forecast', label: 'Résultat prévisionnel' },
  { value: 'provisional', label: 'Résultat provisoire' },
  { value: 'realized', label: 'Résultat réalisé' },
] as const;

/** Explications affichées pour ne jamais confondre trésorerie, chiffre d'affaires et bénéfice. */
export const FINANCE_EXPLANATIONS = {
  treasury: 'Trésorerie : l’argent réellement disponible dans les caisses, banques et Mobile Money.',
  revenue: 'Chiffre d’affaires : le montant des ventes, payées ou non. Ce n’est pas un bénéfice.',
  profit: 'Bénéfice : ventes moins coût du cacao vendu et charges. Il peut être positif avec une caisse vide (ventes à crédit, stock).',
  receivables: 'Créances : l’argent que l’on vous doit (clients, avances fournisseurs, prêts accordés). Pas encore en caisse.',
  debts: 'Dettes : l’argent que vous devez (fournisseurs, dépenses non payées, emprunts). Il sortira de la trésorerie.',
  stock: 'Valeur du stock : ce que le cacao en stock vous a coûté. Il devient argent seulement une fois vendu et payé.',
} as const;

export type FinanceAlertKind = 'low_balance' | 'negative_balance' | 'large_expense' | 'debt_due' | 'debt_overdue' | 'receivable_overdue'
  | 'advance_open' | 'payment_expected' | 'closing_gap' | 'pending_validation' | 'budget_exceeded' | 'after_closing';
