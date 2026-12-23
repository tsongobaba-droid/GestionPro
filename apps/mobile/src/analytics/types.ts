import type { Restrictable } from './components';

/** Réponses du serveur pour les analyses (Prompt 10). Tous les nombres arrivent en texte exact. */
export interface CurRow { currency: string; count?: number; kg: string; amount: string; avg_price: string | null; min_price?: string; max_price?: string }
export interface GroupRow { id?: string | null; name: string; currency: string; count?: number; kg: string; amount: string; avg_price: string | null }
export interface SeriesPoint { period: string; currency: string; kg: string; amount?: string; revenue?: string; avg_price: string | null }

export interface PurchasesData extends Restrictable {
  count: number; kg: string; by_currency: CurRow[]; by_zone: GroupRow[]; by_buyer: GroupRow[]; by_supplier?: GroupRow[];
  series?: SeriesPoint[]; pending_approval: number;
}
export interface YieldGroup { name: string; lots: number; initial_kg: string; final_kg: string; yield_pct: string | null }
export interface DryingLot {
  id: string; number: string; status: string; quality: string | null; method: string | null; initial_kg: string; initial_moisture: string | null; target_moisture: string | null;
  theoretical_final_kg: string | null; final_kg: string; theoretical_loss_kg: string | null; real_loss_kg: string; yield_pct: string; days: string;
}
export interface DryingData extends Restrictable {
  sent_count: number; sent_wet_kg: string; finished_count: number; initial_kg: string; theoretical_final_kg: string | null; final_kg: string;
  theoretical_loss_kg: string | null; real_loss_kg: string | null; yield_pct: string | null; theoretical_yield_pct: string | null; avg_moisture_pct: string | null;
  avg_days: string | null; in_progress_count: number; in_progress_wet_kg: string; in_progress_estimated_kg: string | null; missing_final_weight: number;
  compare?: Record<'zone' | 'quality' | 'method' | 'depot' | 'month', YieldGroup[]>; lots?: DryingLot[];
}
export interface StockDepot { id: string; name: string; wet: string; drying: string; dry: string; transit: string; reserved: string; available: string; out_7d: string; days_of_cover: string | null }
export interface StockData extends Restrictable {
  total_kg: string; wet_kg: string; drying_kg: string; dry_kg: string; transit_kg: string; reserved_kg: string; available_kg: string; available_dry_kg: string;
  value: { stage: string; currency: string; amount: string }[]; value_note: string; by_depot: StockDepot[]; by_quality: { quality: string; kg: string }[];
  by_lot?: { id: string; number: string; quality: string | null; kg: string; days: number; old: boolean }[]; old_days: number;
  losses_30d: { kind: string; kg: string }[]; inventory_gaps_90d?: { number: string; status: string; gap_kg: string }[];
  transfers_open: { id: string; number: string; kg: string; departed_at: string | null; status: string }[]; negative: { depot: string; state: string; kg: string }[];
}
export interface SalesCur {
  currency: string; count: number; kg: string; revenue: string; avg_price: string | null; paid: number; partial: number; unpaid: number; collected: string; outstanding: string;
  avg_purchase_price: string | null; gross_margin: string | null; margin_kg: string | null; unknown_cost: number | null;
}
export interface SalesData extends Restrictable {
  count: number; kg: string; by_currency: SalesCur[]; by_customer: { id: string; name: string; currency: string; count: number; kg: string; revenue: string }[];
  by_depot: { name: string; currency: string; kg: string; revenue: string }[]; by_quality: { name: string; currency: string; kg: string; revenue: string; avg_price: string | null }[];
  by_seller?: { name: string; currency: string; kg: string; revenue: string }[]; series?: SeriesPoint[]; margins_visible: boolean;
}
export interface Balance { kind: string; currency: string; balance: string; count: number }
export interface FinanceData extends Restrictable {
  dashboard: { balances: Balance[]; receivables?: unknown; debts?: unknown; flows?: unknown } | null;
  expenses_by_category: { category: string; group: string | null; currency: string; committed: string; paid: string; unpaid: string }[];
  receipts_by_origin: { origin: string; currency: string; amount: string }[];
  treasury_series: { period: string; currency: string; in: string; out: string; net: string }[];
}
export interface IncomeCur {
  currency: string; revenue: string; cost_of_sales: string; gross_margin: string; operating: string; operating_result?: string; financial?: string;
  net_result: string; realized_net?: string; forecast_net?: string; unknown_cost_sales?: number;
}
export interface LotProfit {
  id: string; number: string; status: string; kind: 'real' | 'estimated' | 'unavailable'; final_kg: string; cost: string | null; cost_per_kg: string | null;
  sold_kg: string; revenue: string | null; margin: string | null; margin_pct: string | null; unsold_kg: string; forecast_margin: string | null;
}
export interface ProfitData extends Restrictable {
  currency: string; income_statement: { by_currency: IncomeCur[] }; avg_sale_price: string | null; by_lot: LotProfit[];
  by_zone: { name: string; lots: number; final_kg: string; cost_per_kg: string | null; sold_kg: string; revenue: string | null; margin: string | null }[];
  by_depot: { name: string; lots: number; final_kg: string; cost_per_kg: string | null; sold_kg: string; revenue: string | null; margin: string | null }[];
  by_purchase: { id: string; number: string; supplier: string; kg: string; unit_price: string; currency: string; lot: string; mixed: boolean; cost_per_dry_kg: string | null; note: string | null }[];
  notes: string[];
}
export interface BuyerRow {
  buyer_id: string; name: string; rank: number; score: string; regularity_pct: string; active_days: number; budget_respected: boolean;
  stats: { kg: string; purchases: number; above_max: number; by_currency: { currency: string; amount: string; avg_price: string | null }[] };
  cash: { currency: string; received: string; justified: string; to_justify: string; overrun: string }[];
  objectives: { metric: string; pct: string | null; target: string; actual: string }[];
  expenses: { currency: string; declared: string; validated: string }[] | null;
  components?: Record<string, string>;
}
export interface BuyersData extends Restrictable { buyers: BuyerRow[]; weights: Record<string, number> }
export interface ZoneRow {
  id: string; name: string; kg: string; purchases: number; avg_price: string | null; avg_humidity: string | null; transport_per_kg_config: string | null;
  transport_per_dry_kg: string | null; yield_pct: string | null; cost_per_dry_kg: string | null; avg_sale_price: string | null; margin: string | null; margin_per_kg: string | null;
}
export interface ZonesData extends Restrictable { currency: string; zones: ZoneRow[] }

export interface Evolution { current: string | null; previous: string | null; diff: string | null; pct: string | null; note: string | null }
export interface Kpi {
  code: string; unit: 'currency_per_kg' | 'pct' | 'days' | 'ratio'; lower_is_better: boolean; currency: string | null; value: string | null; previous: string | null;
  evolution: Evolution; target: string | null; alert_min: string | null; alert_max: string | null; status: 'ok' | 'alert' | 'unknown'; data_status: string;
}
export interface KpiData { from: string; to: string; previous_from: string; previous_to: string; currency: string; kpis: Kpi[]; note: string }
export interface AnalyticsAlert { kind: string; level: 'warning' | 'info'; section: string; text: string }
export interface QualityCheck { code: string; label: string; section: string; count: number; samples: string[]; status: 'ok' | 'warning' }

export interface DashboardData {
  company: string; from: string; to: string; generated_at: string; currency: string;
  purchases: PurchasesData; drying: DryingData; stock: StockData; sales: SalesData;
  finance: Restrictable & { balances?: Balance[]; receipts?: { currency: string; amount: string }[]; expenses?: { currency: string; committed: string; paid: string }[]; receivables?: unknown; debts?: unknown };
  profit: Restrictable & { income_statement?: { by_currency: IncomeCur[] }; cost_per_dry_kg?: string | null; avg_purchase_price?: string | null; avg_sale_price?: string | null };
  alerts: AnalyticsAlert[]; quality_issues: number; quality: QualityCheck[];
}
export interface AnalyticsSettings {
  max_purchase_price_usd: string | null; max_purchase_price_cdf: string | null; max_cost_per_kg_usd: string | null; max_cost_per_kg_cdf: string | null;
  min_yield_pct: string | null; yield_drop_points: string; loss_increase_pct: string; min_margin_pct: string; receivable_days: number; debt_due_days: number; performance_drop_pct: string;
}
