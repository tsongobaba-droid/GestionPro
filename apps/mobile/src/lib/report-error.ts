import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { isNetworkFailure } from '@cacao/core';
import { supabase } from './supabase';

/**
 * Signale une panne d'écran à KING TECH SOLUTIONS : nom de l'écran, message et version, jamais les données saisies.
 * Le serveur retire aussi noms de compte, numéros et montants, et regroupe les pannes identiques.
 * Un signalement raté ne dérange jamais l'utilisateur ; une coupure de réseau n'est pas une panne.
 */
const sent = new Set<string>();

export function reportError(screen: string, error: unknown): void {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const key = `${screen}|${message}`;
  if (isNetworkFailure(message) || sent.has(key) || sent.size >= 20) return;
  sent.add(key);
  void Promise.resolve(
    supabase.rpc('app_error_report', {
      p_screen: screen,
      p_message: message.slice(0, 500),
      p_version: Constants.expoConfig?.version ?? null,
      p_platform: Platform.OS,
    }),
  ).catch(() => undefined);
}

interface GlobalHandler {
  getGlobalHandler(): (error: unknown, fatal?: boolean) => void;
  setGlobalHandler(fn: (error: unknown, fatal?: boolean) => void): void;
}

/** Pannes survenues hors d'un écran (action en arrière-plan) : signalées, puis traitées comme d'habitude. */
export function watchGlobalErrors(): void {
  const utils = (globalThis as { ErrorUtils?: GlobalHandler }).ErrorUtils;
  if (!utils) return;
  const previous = utils.getGlobalHandler();
  utils.setGlobalHandler((error, fatal) => {
    reportError('arrière-plan', error);
    previous(error, fatal);
  });
}
