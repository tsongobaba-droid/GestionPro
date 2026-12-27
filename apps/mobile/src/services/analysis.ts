import type { AnalyticsSettings } from '../analytics/types';
import { SIMULATION_COLUMNS, type Simulation } from '../intelligence/store';
import { supabase } from '../lib/supabase';
import { read, readList } from './read';

/** Réglages des analyses et historique des simulations. */
export type AnalyticsSettingsRow = Partial<Record<keyof AnalyticsSettings, string | number | null>>;
export const loadAnalyticsSettings = async (companyId: string): Promise<AnalyticsSettingsRow> =>
  (await read<AnalyticsSettingsRow | null>(supabase.from('analytics_settings').select('*').eq('company_id', companyId).maybeSingle())) ?? {};
export const listSimulations = (companyId: string) =>
  readList<Simulation>(
    supabase.from('simulations').select(SIMULATION_COLUMNS).eq('company_id', companyId).order('created_at', { ascending: false }).limit(100),
  );
