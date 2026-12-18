import 'expo-sqlite/localStorage/install';
import { createClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!url || !key) {
  throw new Error(
    'Configuration Supabase manquante : copier apps/mobile/.env.example en .env et le compléter.',
  );
}

/**
 * Client Supabase de l'application. Clé PUBLIABLE uniquement : toutes les
 * protections reposent sur l'authentification + RLS côté serveur.
 * La session est conservée via le stockage local expo-sqlite (recommandation Expo SDK 58).
 */
export const supabase = createClient(url, key, {
  auth: {
    storage: localStorage,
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
