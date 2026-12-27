import { timeoutFor, withTimeout } from '@cacao/core';
import { createClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';
import { secureStorage } from './secure-storage';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!url || !key) {
  throw new Error('Configuration Supabase manquante : copier apps/mobile/.env.example en .env et le compléter.');
}

/** Chaque échange a un délai maximal : une connexion trop lente donne un message, jamais une attente sans fin. */
const fetchWithTimeout: typeof fetch = (input, init) => {
  const aborter = new AbortController();
  const caller = init?.signal;
  if (caller?.aborted) aborter.abort();
  else caller?.addEventListener('abort', () => aborter.abort(), { once: true });
  const target = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return withTimeout(() => fetch(input, { ...init, signal: aborter.signal }), timeoutFor(target, init?.method ?? 'GET'), aborter, {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  });
};

/**
 * Client Supabase de l'application. Clé PUBLIABLE uniquement : toutes les
 * protections reposent sur l'authentification + RLS côté serveur.
 * La session est conservée dans le stockage sécurisé du téléphone (Prompt 14), jamais en clair.
 */
export const supabase = createClient(url, key, {
  global: { fetch: fetchWithTimeout },
  auth: {
    storage: secureStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}
