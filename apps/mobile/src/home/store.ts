import type { SQLiteDatabase } from 'expo-sqlite';
import { cacheKey, cacheSet } from '../db/cache';
import { supabase } from '../lib/supabase';

/** Chiffres de l'accueil : un seul appel au serveur, copié pour l'usage hors connexion. Une partie absente = non autorisée. */
export interface MoneyLine { currency: string; amount: string }
interface DayFlow { count: number; kg: string; amounts: MoneyLine[] }
export interface HomeSummary {
  date: string; generated_at: string; purchases?: DayFlow; sales?: DayFlow;
  stock?: { wet: string; drying: string; dry: string; transit: string; in_today: string; out_today: string; depots: number; transfers_to_receive: number; transfers_open: number; lots_open: number };
  finance?: { expenses_today: MoneyLine[]; treasury: MoneyLine[]; receivables: MoneyLine[]; debts: MoneyLine[] };
  result?: { currency: string; estimated: string; realized: string; unknown_cost_sales: number }[];
}
export const HOME_CACHE = 'home_summary';
export async function pullHome(db: SQLiteDatabase, companyId: string): Promise<void> {
  const r = await supabase.rpc('home_summary', { p_company: companyId });
  if (!r.error && r.data) await cacheSet(db, cacheKey(companyId, HOME_CACHE), r.data as HomeSummary);
}
