/**
 * Règles de sécurité partagées (Prompt 14). Les contrôles d'accès sont faits par le serveur ;
 * ce module ne contient que les décisions prises SUR le téléphone : ralentir les essais de mot de passe,
 * verrouiller l'écran, limiter l'usage hors connexion et reconnaître une session révoquée.
 */

// --- Essais de connexion ---------------------------------------------------------------------
export interface LoginAttempts { failures: number; lastFailureAt: string | null }
export const NO_ATTEMPTS: LoginAttempts = { failures: 0, lastFailureAt: null };
export const MAX_LOGIN_FAILURES = 5;
/** Attente après le 5e échec : 1 min, puis 5, 15 et 60 min au maximum. */
export function loginDelayMinutes(failures: number): number {
  if (failures < MAX_LOGIN_FAILURES) return 0;
  return [1, 5, 15, 60][Math.min(failures - MAX_LOGIN_FAILURES, 3)] ?? 60;
}
export function loginWaitSeconds(a: LoginAttempts, now: Date): number {
  const delay = loginDelayMinutes(a.failures);
  if (!delay || !a.lastFailureAt) return 0;
  const elapsed = (now.getTime() - new Date(a.lastFailureAt).getTime()) / 1000;
  // Horloge reculée : on garde l'attente complète au lieu de la supprimer.
  return elapsed < 0 ? delay * 60 : Math.max(0, Math.ceil(delay * 60 - elapsed));
}
/** Les échecs de plus de 24 h sont oubliés. */
export function addFailure(a: LoginAttempts, now: Date): LoginAttempts {
  const old = a.lastFailureAt && now.getTime() - new Date(a.lastFailureAt).getTime() > 86_400_000;
  return { failures: (old ? 0 : a.failures) + 1, lastFailureAt: now.toISOString() };
}

// --- Verrouillage de l'écran et usage hors connexion --------------------------------------------
export interface DevicePolicy { offline_max_days: number; app_lock_required: boolean; app_lock_minutes: number }
export const DEFAULT_DEVICE_POLICY: DevicePolicy = { offline_max_days: 30, app_lock_required: false, app_lock_minutes: 5 };

/** Faut-il redemander l'empreinte ou le code du téléphone au retour dans l'application ? */
export function mustLock(enabled: boolean, backgroundAt: string | null, now: Date, minutes: number): boolean {
  if (!enabled) return false;
  if (!backgroundAt) return true; // ouverture de l'application
  const away = now.getTime() - new Date(backgroundAt).getTime();
  return away < 0 || away >= minutes * 60_000;
}
/** Trop longtemps sans contact avec le serveur : une connexion est demandée (les saisies en attente sont gardées). */
export function offlineExpired(lastOnlineAt: string | null, now: Date, maxDays: number): boolean {
  if (!lastOnlineAt) return false;
  const elapsed = now.getTime() - new Date(lastOnlineAt).getTime();
  // Horloge reculée de plus d'un jour : contact demandé aussi.
  return elapsed > maxDays * 86_400_000 || elapsed < -86_400_000;
}

// --- Réponses du serveur ------------------------------------------------------------------------
export type SecurityRefusal = 'revoked' | 'mfa' | 'rate' | null;
export function securityRefusal(message: string): SecurityRefusal {
  if (message.includes('SESSION_REVOQUEE')) return 'revoked';
  if (message.includes('MFA_REQUISE')) return 'mfa';
  if (message.includes('TROP_DE_REQUETES')) return 'rate';
  return null;
}
export const SECURITY_REFUSAL_LABELS: Record<Exclude<SecurityRefusal, null>, string> = {
  revoked: 'Cet appareil a été déconnecté à distance. Reconnectez-vous ou contactez votre responsable.',
  mfa: 'Double vérification demandée : entrez le code de votre application d’authentification.',
  rate: 'Trop de demandes en peu de temps. Patientez une minute puis réessayez.',
};

// --- Incidents et demandes sur les données ------------------------------------------------------
export const INCIDENT_SEVERITIES = { minor: 'Mineur', important: 'Important', critical: 'Critique' } as const;
export type IncidentSeverity = keyof typeof INCIDENT_SEVERITIES;
export const INCIDENT_STATUSES = { open: 'Ouvert', contained: 'Limité', resolved: 'Service rétabli', closed: 'Clos' } as const;
export type IncidentStatus = keyof typeof INCIDENT_STATUSES;
export const DATA_REQUEST_TYPES = { correction: 'Correction d’informations', closure: 'Fermeture du compte', deletion: 'Suppression des données' } as const;
export type DataRequestType = keyof typeof DATA_REQUEST_TYPES;
export const DATA_REQUEST_STATUSES = {
  submitted: 'Envoyée', in_review: 'En cours d’examen', done: 'Terminée', refused: 'Refusée', cancelled: 'Annulée',
} as const;
export type DataRequestStatus = keyof typeof DATA_REQUEST_STATUSES;

/** Âge de la dernière sauvegarde réussie : au-delà de 2 jours, il faut agir. */
export function backupHealth(lastSuccessAt: string | null, now: Date): 'none' | 'late' | 'ok' {
  if (!lastSuccessAt) return 'none';
  return now.getTime() - new Date(lastSuccessAt).getTime() > 2 * 86_400_000 ? 'late' : 'ok';
}
