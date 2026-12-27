import { supabase } from '../lib/supabase';
import { read, readList } from './read';

/** Personnel : commissions, dépenses des acheteurs, objectifs, salaires et réglages. */
export interface Rule {
  id: string;
  name: string;
  kind: string;
  rate: string;
  currency: string;
  period: string;
  min_kg: string | null;
  quality: string | null;
  threshold_pct: string | null;
  cap: string | null;
  buyer_id: string | null;
  status: string;
}
export interface Commission {
  id: string;
  rule_id: string;
  buyer_id: string;
  period_start: string;
  period_end: string;
  base_kg: string;
  amount: string;
  currency: string;
  status: 'calculated' | 'validated' | 'rejected';
  payslip_id: string | null;
  decision_note: string | null;
}
export interface BuyerExpense {
  id: string;
  number: string;
  entry_date: string;
  amount: string;
  currency: string;
  buyer_id: string;
  zone_id: string | null;
  notes: string | null;
  attachment: string | null;
  status: 'pending' | 'validated' | 'rejected' | 'cancelled';
  over_budget: boolean;
  cancel_reason: string | null;
  category: { label: string } | null;
}
export interface Objective {
  id: string;
  buyer_id: string;
  metric: string;
  period: string;
  target: string;
  currency: string | null;
  valid_from: string;
  valid_to: string | null;
}
export interface StaffSettings {
  buyer_multi_zone: boolean;
  inactivity_days: number;
  unjustified_days: number;
  unusual_expense_factor: string;
  unusual_activity_factor: string;
  undelivered_days: number;
  quantity_gap_pct: string;
  report_every_days: number | null;
}
export interface Payslip {
  id: string;
  number: string;
  employee_id: string;
  period_start: string;
  period_end: string;
  base_salary: string;
  bonuses: string;
  commissions: string;
  deductions: string;
  salary_advances: string;
  net_amount: string;
  currency: string;
  status: 'draft' | 'validated' | 'cancelled';
  entry_id: string | null;
  entry: { paid_amount: string; balance: string } | null;
}

export async function loadCommissions(companyId: string, from: string, to: string): Promise<{ rules: Rule[]; comms: Commission[] }> {
  const [rules, comms] = await Promise.all([
    readList<Rule>(
      supabase
        .from('commission_rules')
        .select(
          'id, name, kind, rate:rate::text, currency, period, min_kg:min_kg::text, quality, threshold_pct:threshold_pct::text, cap:cap::text, buyer_id, status',
        )
        .eq('company_id', companyId)
        .eq('status', 'active')
        .order('created_at'),
    ),
    readList<Commission>(
      supabase
        .from('commissions')
        .select('id, rule_id, buyer_id, period_start, period_end, base_kg:base_kg::text, amount:amount::text, currency, status, payslip_id, decision_note')
        .eq('company_id', companyId)
        .lte('period_start', to)
        .gte('period_end', from)
        .order('period_start', { ascending: false })
        .limit(500),
    ),
  ]);
  return { rules, comms };
}
export const listBuyerExpenses = (companyId: string, status: BuyerExpense['status']) =>
  readList<BuyerExpense>(
    supabase
      .from('finance_entries')
      .select(
        'id, number, entry_date, amount:amount::text, currency, buyer_id, zone_id, notes, attachment, status, over_budget, cancel_reason, category:finance_categories(label)',
      )
      .eq('company_id', companyId)
      .not('buyer_id', 'is', null)
      .eq('status', status)
      .order('entry_date', { ascending: false })
      .limit(300),
  );
export const listObjectives = (companyId: string) =>
  readList<Objective>(
    supabase
      .from('buyer_objectives')
      .select('id, buyer_id, metric, period, target:target::text, currency, valid_from, valid_to')
      .eq('company_id', companyId)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(500),
  );
export const loadStaffSettings = (companyId: string) =>
  read<StaffSettings | null>(
    supabase
      .from('staff_settings')
      .select(
        'buyer_multi_zone, inactivity_days, unjustified_days, unusual_expense_factor:unusual_expense_factor::text, unusual_activity_factor:unusual_activity_factor::text, undelivered_days, quantity_gap_pct:quantity_gap_pct::text, report_every_days',
      )
      .eq('company_id', companyId)
      .maybeSingle(),
  );
export const listPayslips = (companyId: string) =>
  readList<Payslip>(
    supabase
      .from('payslips')
      .select(
        'id, number, employee_id, period_start, period_end, base_salary:base_salary::text, bonuses:bonuses::text, commissions:commissions::text, deductions:deductions::text, salary_advances:salary_advances::text, net_amount:net_amount::text, currency, status, entry_id, entry:finance_entries!payslips_entry_id_fkey(paid_amount:paid_amount::text, balance:balance::text)',
      )
      .eq('company_id', companyId)
      .neq('status', 'cancelled')
      .order('period_start', { ascending: false })
      .limit(300),
  );
