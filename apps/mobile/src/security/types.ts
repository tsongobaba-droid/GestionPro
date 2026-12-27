import type { DataRequestStatus, DataRequestType, DevicePolicy, IncidentSeverity, IncidentStatus } from '@cacao/core';

export interface DeviceRow {
  id: string; user_id: string; user_name: string; platform: string | null; label: string | null; app_version: string | null; last_seen_at: string;
  revoked_at: string | null; revoke_reason: string | null; connected: boolean; current: boolean;
}
export interface SupportRow { id: string; reason: string; status: 'pending' | 'approved' | 'refused' | 'ended'; expires_at: string | null; created_at: string; requested_by?: string; company?: string; company_id?: string }
export interface DataRequestRow { id: string; number: string; type: DataRequestType; details: string; status: DataRequestStatus; answer: string | null; created_at: string; company?: string }
export interface CompanySecurity extends DevicePolicy {
  mfa_roles: string[]; can_edit: boolean; is_owner: boolean; mfa_enabled: boolean; mfa_missing: boolean; support: SupportRow[]; requests: DataRequestRow[];
}
export interface Incident {
  id: string; number: string; title: string; description: string; severity: IncidentSeverity; status: IncidentStatus; detected_at: string; affected: string | null;
  measures: string | null; root_cause: string | null; people_notified: boolean; notes: { body: string; author: string | null; created_at: string }[];
}
export interface SecurityOverview {
  events: { id: number; kind: string; severity: 'info' | 'warning' | 'critical'; user: string | null; company: string | null; ip: string | null; created_at: string }[];
  suspicious_24h: number; failed_logins_24h: number; blocked_accounts: { user_id: string; name: string | null }[];
  sessions: { user_id: string; name: string | null; agent: string | null; ip: string | null; last_used: string; mfa: boolean }[];
  sync_errors: { company: string; type: string; status: string; count: number; last: string }[];
  backups: { id: number; kind: 'backup' | 'restore_test' | 'restore'; status: 'success' | 'failed'; finished_at: string; size_bytes: number | null; tables: number | null; rows: number | null; details: string | null }[];
  last_backup: string | null; last_restore_test: string | null; technical_alerts: { job: string; failures: number; last: string }[];
  incidents: Incident[]; requests: DataRequestRow[]; support: SupportRow[];
}
export const EVENT_LABELS: Record<string, string> = {
  'login.failed': 'Mot de passe incorrect', 'login.suspicious': 'Essais de connexion répétés', 'device.revoked': 'Appareil révoqué', 'device.restored': 'Appareil réautorisé',
  'device.blocked': 'Appareil révoqué qui tente de revenir', 'sessions.closed': 'Sessions fermées', 'account.blocked': 'Compte désactivé', 'mfa.enabled': 'Double vérification activée',
  'mfa.disabled': 'Double vérification retirée', 'mfa.reset': 'Double vérification retirée par un responsable', 'api.rate_limit': 'Trop de requêtes', 'data.export': 'Export complet des données',
  'data.request': 'Demande sur les données', 'support.approved': 'Accès de support accordé', 'support.refused': 'Accès de support refusé ou terminé', 'support.used': 'Accès de support utilisé',
  'profile.changed': 'Profil modifié',
};
export const SUPPORT_STATUS: Record<SupportRow['status'], string> = { pending: 'En attente', approved: 'Accordé', refused: 'Refusé', ended: 'Terminé' };

/** État technique de la plateforme (`admin_app_health`) : jamais le contenu d'une entreprise. */
export interface AppHealth {
  errors: { screen: string; message: string; app_version: string | null; platform: string | null; occurrences: number; first_at: string; last_at: string }[];
  errors_24h: number; notifications_failed_7d: number; payments_waiting: number; database_mb: number;
  slow_queries: { query: string; ms: number; calls: number }[];
}
