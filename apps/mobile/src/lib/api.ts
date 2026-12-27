import { isNetworkFailure, SECURITY_REFUSAL_LABELS, securityRefusal, TIMEOUT_MESSAGE } from '@cacao/core';
import { supabase } from './supabase';

/** Traduit les erreurs techniques en messages compréhensibles (les messages métier du serveur sont déjà en français). */
export function friendlyError(message: string): string {
  const refusal = securityRefusal(message);
  if (refusal) return SECURITY_REFUSAL_LABELS[refusal];
  const m = message.toLowerCase();
  if (message.includes(TIMEOUT_MESSAGE)) return 'Connexion trop lente : le serveur n’a pas répondu à temps. Actualisez pour vérifier avant de recommencer.';
  if (isNetworkFailure(message)) return 'Connexion Internet indisponible : réessayez une fois connecté.';
  if (m.includes('permission denied') || m.includes('row-level security')) return 'Action non autorisée pour votre rôle.';
  if (m.includes('duplicate key')) return 'Cet élément existe déjà.';
  if (m.includes('violates check constraint')) return 'Valeur refusée : vérifiez les montants, les dates et les champs obligatoires.';
  if (m.includes('violates foreign key')) return 'Élément lié introuvable dans votre entreprise.';
  if (m.includes('jwt') || m.includes('session')) return 'Session expirée : reconnectez-vous.';
  return message;
}

export class ApiError extends Error {}

/** Appelle une fonction serveur (RPC). Les permissions sont TOUJOURS revérifiées côté serveur. */
export async function rpc<T = unknown>(fn: string, params?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw new ApiError(friendlyError(error.message));
  return data as T;
}

/** Fonction serveur « manage-users » : création de compte et réinitialisation d'accès. */
export async function manageUsers<T extends Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('manage-users', { body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    let message = error.message;
    if (ctx && typeof ctx.json === 'function') {
      const payload = (await ctx.json().catch(() => null)) as { error?: string } | null;
      if (payload?.error) message = payload.error;
    }
    throw new ApiError(friendlyError(message));
  }
  return data as T;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
