import { dec, toFixedString, type DecimalInput } from '../money/decimal';

/**
 * Tableau de bord général, indicateurs et rapports de gestion (Prompt 10).
 * Règles : aucune valeur inventée (null = non disponible), moyennes TOUJOURS pondérées par les quantités,
 * jamais d'addition FC + USD, et chaque indicateur a une formule et une source documentées.
 * Les mêmes formules sont appliquées par le serveur (fonctions SQL du Prompt 10).
 */

// ---------------------------------------------------------------------
// Périodes
// ---------------------------------------------------------------------
export const PERIOD_PRESETS = [
  { value: 'today', label: 'Aujourd’hui' }, { value: 'yesterday', label: 'Hier' },
  { value: 'this_week', label: 'Cette semaine' }, { value: 'last_week', label: 'Semaine précédente' },
  { value: 'this_month', label: 'Ce mois' }, { value: 'last_month', label: 'Mois précédent' },
  { value: 'this_quarter', label: 'Ce trimestre' }, { value: 'this_year', label: 'Cette année' },
  { value: 'last_year', label: 'Année précédente' }, { value: 'custom', label: 'Période personnalisée' },
] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number]['value'];
export interface DateRange { from: string; to: string }

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
function parse(s: string): Date {
  const [y = 1970, m = 1, d = 1] = s.split('-').map(Number);
  return utc(y, m - 1, d);
}
const addDays = (s: string, n: number) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };

/** Bornes d'une période (semaine du lundi au dimanche). `today` au format AAAA-MM-JJ. */
export function periodRange(preset: Exclude<PeriodPreset, 'custom'>, today: string): DateRange {
  const t = parse(today);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  const monday = addDays(today, -((t.getUTCDay() + 6) % 7));
  switch (preset) {
    case 'today': return { from: today, to: today };
    case 'yesterday': { const p = addDays(today, -1); return { from: p, to: p }; }
    case 'this_week': return { from: monday, to: today };
    case 'last_week': return { from: addDays(monday, -7), to: addDays(monday, -1) };
    case 'this_month': return { from: iso(utc(y, m, 1)), to: today };
    case 'last_month': return { from: iso(utc(y, m - 1, 1)), to: iso(utc(y, m, 0)) };
    case 'this_quarter': return { from: iso(utc(y, Math.floor(m / 3) * 3, 1)), to: today };
    case 'this_year': return { from: iso(utc(y, 0, 1)), to: today };
    case 'last_year': return { from: iso(utc(y - 1, 0, 1)), to: iso(utc(y - 1, 11, 31)) };
  }
}

/** Période précédente de même longueur (pour « ce mois / mois précédent », utiliser plutôt les préréglages). */
export function previousRange(r: DateRange): DateRange {
  const days = Math.round((parse(r.to).getTime() - parse(r.from).getTime()) / 86400000) + 1;
  return { from: addDays(r.from, -days), to: addDays(r.from, -1) };
}

// ---------------------------------------------------------------------
// Comparaison de deux valeurs (pas de pourcentage trompeur)
// ---------------------------------------------------------------------
export interface Comparison { current: string | null; previous: string | null; diff: string | null; pct: string | null; note: string | null }

export function compareValues(current: DecimalInput | null | undefined, previous: DecimalInput | null | undefined): Comparison {
  const c = current === null || current === undefined ? null : dec(current);
  const p = previous === null || previous === undefined ? null : dec(previous);
  if (c === null || p === null) {
    return { current: c ? toFixedString(c, 2) : null, previous: p ? toFixedString(p, 2) : null, diff: null, pct: null, note: 'Donnée non disponible pour une des périodes.' };
  }
  const diff = toFixedString(c.minus(p), 2);
  if (p.isZero()) {
    return { current: toFixedString(c, 2), previous: '0.00', diff, pct: c.isZero() ? '0.00' : null,
      note: c.isZero() ? 'Aucune activité sur les deux périodes.' : 'Pas d’activité sur la période de comparaison : pourcentage non calculable.' };
  }
  return { current: toFixedString(c, 2), previous: toFixedString(p, 2), diff, pct: toFixedString(c.minus(p).div(p.abs()).times(100), 2), note: null };
}

// ---------------------------------------------------------------------
// Moyennes pondérées, rendement, coût de revient, marges
// ---------------------------------------------------------------------
/** Moyenne pondérée Σ(valeur × poids) / Σ poids ; null si aucun poids. */
export function weightedAverage(items: { value: DecimalInput; weight: DecimalInput }[], decimals = 4): string | null {
  let w = dec(0);
  let s = dec(0);
  for (const i of items) {
    w = w.plus(i.weight);
    s = s.plus(dec(i.value).times(i.weight));
  }
  return w.isZero() ? null : toFixedString(s.div(w), decimals);
}

/** Prix moyen pondéré = montant total / kg total (jamais la moyenne des prix unitaires). */
export function averagePrice(totalAmount: DecimalInput, totalKg: DecimalInput): string | null {
  return dec(totalKg).isZero() ? null : toFixedString(dec(totalAmount).div(totalKg), 4);
}

/** Rendement pondéré des lots = Σ poids sec réel / Σ poids humide initial × 100 (lots terminés seulement). */
export function weightedYield(lots: { initialKg: DecimalInput; finalKg: DecimalInput | null }[]): string | null {
  const done = lots.filter((l) => l.finalKg !== null && l.finalKg !== undefined);
  let i = dec(0);
  let f = dec(0);
  for (const l of done) {
    i = i.plus(l.initialKg);
    f = f.plus(l.finalKg as DecimalInput);
  }
  return i.isZero() ? null : toFixedString(f.div(i).times(100), 2);
}

/** Coût de revient du kg sec = coût total attribuable / poids sec (réel ou estimé). */
export function costPerDryKg(totalCost: DecimalInput, dryKg: DecimalInput | null): string | null {
  return dryKg === null || dec(dryKg).lte(0) ? null : toFixedString(dec(totalCost).div(dryKg), 4);
}

export interface Profitability { grossMargin: string; grossMarginPct: string | null; operatingResult: string; netResult: string }
/** Marge brute = CA net − coût des quantités vendues ; résultat = marge − charges d'exploitation − charges financières. */
export function profitability(p: { revenue: DecimalInput; costOfSales: DecimalInput; operating?: DecimalInput; financial?: DecimalInput }): Profitability {
  const gross = dec(p.revenue).minus(p.costOfSales);
  const op = gross.minus(p.operating ?? 0);
  return {
    grossMargin: toFixedString(gross, 2),
    grossMarginPct: dec(p.revenue).isZero() ? null : toFixedString(gross.div(p.revenue).times(100), 2),
    operatingResult: toFixedString(op, 2),
    netResult: toFixedString(op.minus(p.financial ?? 0), 2),
  };
}

// ---------------------------------------------------------------------
// Fiabilité des données et bibliothèque d'indicateurs
// ---------------------------------------------------------------------
export const DATA_STATUSES = [
  { value: 'confirmed', label: 'Confirmé' }, { value: 'estimated', label: 'Estimé' }, { value: 'provisional', label: 'Provisoire' },
  { value: 'incomplete', label: 'Incomplet' }, { value: 'unavailable', label: 'Non disponible' },
] as const;
export type DataStatus = (typeof DATA_STATUSES)[number]['value'];

export interface KpiDefinition { code: string; name: string; definition: string; formula: string; source: string; unit: 'currency_per_kg' | 'pct' | 'days' | 'ratio'; lowerIsBetter: boolean }
export const KPI_LIBRARY: readonly KpiDefinition[] = [
  { code: 'avg_purchase_price', name: 'Prix moyen d’achat au kg', definition: 'Prix payé en moyenne pour un kg de cacao acheté.', formula: 'Σ montant des achats validés ÷ Σ kg nets achetés', source: 'Achats validés', unit: 'currency_per_kg', lowerIsBetter: true },
  { code: 'avg_sale_price', name: 'Prix moyen de vente au kg', definition: 'Prix obtenu en moyenne pour un kg vendu.', formula: 'Σ montant net des ventes validées ÷ Σ kg vendus', source: 'Ventes validées', unit: 'currency_per_kg', lowerIsBetter: false },
  { code: 'drying_yield', name: 'Rendement moyen au séchage', definition: 'Part du poids humide retrouvée en cacao sec.', formula: 'Σ poids sec réel ÷ Σ poids humide initial × 100 (lots terminés, pondéré)', source: 'Lots de séchage terminés', unit: 'pct', lowerIsBetter: false },
  { code: 'drying_loss_rate', name: 'Taux de pertes au séchage', definition: 'Part du poids humide perdue pendant le séchage.', formula: '100 − rendement pondéré', source: 'Lots de séchage terminés', unit: 'pct', lowerIsBetter: true },
  { code: 'cost_per_dry_kg', name: 'Coût de revient du kg sec', definition: 'Ce que coûte un kg de cacao sec (achat + frais du lot).', formula: 'Σ (achats affectés + frais des lots) ÷ Σ poids sec réel', source: 'Lots terminés, achats, frais des lots', unit: 'currency_per_kg', lowerIsBetter: true },
  { code: 'margin_per_kg', name: 'Marge par kg vendu', definition: 'Ce que rapporte chaque kg vendu avant charges générales.', formula: 'Marge brute des ventes ÷ kg vendus', source: 'Ventes validées et leur coût de revient', unit: 'currency_per_kg', lowerIsBetter: false },
  { code: 'stock_rotation', name: 'Rotation du stock', definition: 'Nombre de fois que le stock sec actuel est vendu sur la période.', formula: 'kg vendus sur la période ÷ stock sec actuel', source: 'Ventes et mouvements de stock', unit: 'ratio', lowerIsBetter: false },
  { code: 'customer_payment_days', name: 'Délai moyen de paiement des clients', definition: 'Jours entre la vente et son encaissement.', formula: 'Σ (jours × montant encaissé) ÷ Σ montant encaissé', source: 'Encaissements des ventes', unit: 'days', lowerIsBetter: true },
  { code: 'supplier_payment_days', name: 'Délai moyen de règlement des fournisseurs', definition: 'Jours entre l’achat et son paiement.', formula: 'Σ (jours × montant payé) ÷ Σ montant payé', source: 'Paiements des achats', unit: 'days', lowerIsBetter: true },
  { code: 'overdue_receivables_pct', name: 'Créances en retard', definition: 'Part des créances clients dont l’échéance est dépassée.', formula: 'Σ soldes échus ÷ Σ soldes clients × 100', source: 'Ventes à crédit', unit: 'pct', lowerIsBetter: true },
  { code: 'advances_settled_pct', name: 'Avances régularisées', definition: 'Part des avances fournisseurs déjà déduites de livraisons.', formula: 'Σ montant régularisé ÷ Σ montant des avances × 100', source: 'Avances fournisseurs', unit: 'pct', lowerIsBetter: false },
  { code: 'buyer_objectives_pct', name: 'Réalisation des objectifs des acheteurs', definition: 'Taux moyen de réalisation des objectifs fixés.', formula: 'Moyenne des % de réalisation des objectifs actifs', source: 'Objectifs et performances des acheteurs', unit: 'pct', lowerIsBetter: false },
];

/** Statut d'un indicateur par rapport à son objectif et à ses seuils d'alerte. */
export function kpiStatus(value: DecimalInput | null, opts: { alertMin?: DecimalInput | null; alertMax?: DecimalInput | null }): 'ok' | 'alert' | 'unknown' {
  if (value === null || value === undefined) return 'unknown';
  const v = dec(value);
  if (opts.alertMin !== null && opts.alertMin !== undefined && v.lt(opts.alertMin)) return 'alert';
  if (opts.alertMax !== null && opts.alertMax !== undefined && v.gt(opts.alertMax)) return 'alert';
  return 'ok';
}
