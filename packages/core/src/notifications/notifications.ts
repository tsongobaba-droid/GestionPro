/**
 * Notifications, alertes et rappels (Prompt 12).
 *
 * Les notifications sont créées par le SERVEUR à partir des opérations réelles (déclencheurs et contrôle
 * périodique). Ce module partage avec l'application les libellés, le catalogue documenté des règles et les
 * décisions déterministes : heures de tranquillité, envoi sur le téléphone, rappels espacés, escalade et
 * regroupement. La même logique est reproduite côté base de données (migration 20261229000001).
 */

export const NOTIFICATION_PRIORITIES = ['info', 'attention', 'important', 'critical'] as const;
export type NotificationPriority = (typeof NOTIFICATION_PRIORITIES)[number];
export const PRIORITY_LABELS: Record<NotificationPriority, string> = {
  info: 'Information', attention: 'Attention', important: 'Important', critical: 'Critique',
};
export const priorityRank = (p: NotificationPriority) => NOTIFICATION_PRIORITIES.indexOf(p);

export const NOTIFICATION_CATEGORIES = ['purchases', 'drying', 'stock', 'finance', 'buyers', 'security', 'admin', 'comments'] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];
export const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  purchases: 'Achats', drying: 'Séchage', stock: 'Stocks et transport', finance: 'Finance', buyers: 'Acheteurs de terrain',
  security: 'Sécurité', admin: 'Abonnement et administration', comments: 'Commentaires',
};

export const NOTIFICATION_STATUSES = ['unread', 'read', 'acknowledged', 'resolved', 'archived'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];
export const STATUS_LABELS: Record<NotificationStatus, string> = {
  unread: 'Non lue', read: 'Lue', acknowledged: 'Reçue (accusé)', resolved: 'Résolue', archived: 'Archivée',
};

export const CHANNELS = ['in_app', 'push', 'sms', 'email', 'whatsapp'] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABELS: Record<Channel, string> = {
  in_app: 'Dans l’application', push: 'Notification sur le téléphone', sms: 'SMS', email: 'E-mail', whatsapp: 'WhatsApp',
};
/** Canaux qui demandent un prestataire externe (non configuré par défaut) et le consentement de l'utilisateur. */
export const EXTERNAL_CHANNELS: readonly Channel[] = ['sms', 'email', 'whatsapp'];

export const NOTIF_DELIVERY_STATUSES = ['pending', 'sent', 'confirmed', 'failed', 'retry_scheduled', 'skipped'] as const;
export type NotifDeliveryStatus = (typeof NOTIF_DELIVERY_STATUSES)[number];
export const DELIVERY_LABELS: Record<NotifDeliveryStatus, string> = {
  pending: 'En attente', sent: 'Envoyée', confirmed: 'Confirmée par le prestataire', failed: 'Échec',
  retry_scheduled: 'Nouvelle tentative programmée', skipped: 'Non envoyée (préférences)',
};

// ---------------------------------------------------------------------
// Catalogue documenté des règles de déclenchement
// ---------------------------------------------------------------------
export interface NotificationRule {
  code: string; category: NotificationCategory; priority: NotificationPriority; trigger: 'event' | 'scan';
  label: string; recipients: string; setting?: string;
}
export const NOTIFICATION_RULES: readonly NotificationRule[] = [
  { code: 'purchase.created', category: 'purchases', priority: 'info', trigger: 'event', label: 'Nouvel achat enregistré (y compris par un acheteur de terrain ou hors ligne puis synchronisé)', recipients: 'Utilisateurs autorisés à voir les achats (sauf l’auteur)' },
  { code: 'purchase.approval', category: 'purchases', priority: 'important', trigger: 'event', label: 'Achat au-dessus du prix autorisé ou nécessitant une validation', recipients: 'Personnes habilitées à approuver les prix' },
  { code: 'purchase.partial_payment', category: 'purchases', priority: 'info', trigger: 'event', label: 'Paiement partiel d’un fournisseur', recipients: 'Acheteur concerné et utilisateurs autorisés à voir les achats' },
  { code: 'purchase.cancelled', category: 'security', priority: 'important', trigger: 'event', label: 'Annulation d’un achat validé', recipients: 'Propriétaire et administrateurs (consultation de l’audit)' },
  { code: 'advance.settled', category: 'purchases', priority: 'info', trigger: 'event', label: 'Avance fournisseur régularisée', recipients: 'Gestion des avances' },
  { code: 'advance.old', category: 'finance', priority: 'attention', trigger: 'scan', label: 'Avance fournisseur toujours non régularisée', recipients: 'Gestion des avances et finance', setting: 'Finance : âge des avances (jours)' },
  { code: 'lot.created', category: 'drying', priority: 'info', trigger: 'event', label: 'Nouveau lot de séchage', recipients: 'Utilisateurs du séchage' },
  { code: 'lot.finished', category: 'drying', priority: 'info', trigger: 'event', label: 'Séchage terminé (humidité cible atteinte ou non)', recipients: 'Utilisateurs du séchage' },
  { code: 'lot.yield_low', category: 'drying', priority: 'attention', trigger: 'event', label: 'Rendement réel nettement inférieur à l’estimation / perte anormale', recipients: 'Responsables du séchage', setting: 'Analyses : écart de rendement (points)' },
  { code: 'lot.too_long', category: 'drying', priority: 'attention', trigger: 'scan', label: 'Lot en séchage depuis trop longtemps', recipients: 'Responsables du séchage', setting: 'Notifications : durée maximale de séchage' },
  { code: 'lot.no_result', category: 'drying', priority: 'attention', trigger: 'scan', label: 'Résultat réel (poids final) non enregistré', recipients: 'Responsables du séchage', setting: 'Notifications : délai du résultat' },
  { code: 'stock.low', category: 'stock', priority: 'attention', trigger: 'scan', label: 'Stock faible dans un dépôt', recipients: 'Responsables du dépôt', setting: 'Stocks : seuil de stock faible' },
  { code: 'stock.negative', category: 'stock', priority: 'important', trigger: 'scan', label: 'Stock négatif ou incohérent à vérifier', recipients: 'Responsables du dépôt' },
  { code: 'transfer.pending', category: 'stock', priority: 'info', trigger: 'event', label: 'Transfert en route, à réceptionner', recipients: 'Responsables du dépôt de destination' },
  { code: 'transfer.late', category: 'stock', priority: 'attention', trigger: 'scan', label: 'Retard de réception d’un transfert', recipients: 'Responsables des deux dépôts', setting: 'Stocks : délai de réception (heures)' },
  { code: 'transfer.gap', category: 'stock', priority: 'attention', trigger: 'event', label: 'Différence entre poids expédié et reçu (perte de transport)', recipients: 'Responsables des deux dépôts', setting: 'Stocks : écart de poids (%)' },
  { code: 'receivable.due', category: 'finance', priority: 'important', trigger: 'scan', label: 'Créance client arrivée à échéance', recipients: 'Finance (créances)' },
  { code: 'payable.due', category: 'finance', priority: 'important', trigger: 'scan', label: 'Dette arrivée à échéance (fournisseur, autre dette)', recipients: 'Finance (dettes)' },
  { code: 'loan.due', category: 'finance', priority: 'important', trigger: 'scan', label: 'Échéance de remboursement d’un prêt', recipients: 'Finance', setting: 'Finance : jours avant échéance' },
  { code: 'payment.received', category: 'finance', priority: 'info', trigger: 'event', label: 'Encaissement d’un client reçu', recipients: 'Finance (créances)' },
  { code: 'expense.large', category: 'finance', priority: 'important', trigger: 'event', label: 'Dépense importante enregistrée', recipients: 'Finance', setting: 'Finance : seuil de dépense importante' },
  { code: 'cash.low', category: 'finance', priority: 'important', trigger: 'scan', label: 'Solde de caisse faible / trésorerie insuffisante', recipients: 'Finance (caisses)', setting: 'Caisse : solde minimum' },
  { code: 'closing.gap', category: 'finance', priority: 'important', trigger: 'event', label: 'Écart constaté lors d’une clôture de caisse', recipients: 'Validation financière' },
  { code: 'budget.warning', category: 'buyers', priority: 'attention', trigger: 'event', label: 'Budget de l’acheteur presque épuisé', recipients: 'L’acheteur et les gestionnaires de budgets', setting: 'Budget : seuil d’alerte (%)' },
  { code: 'budget.exceeded', category: 'buyers', priority: 'important', trigger: 'event', label: 'Budget de l’acheteur dépassé', recipients: 'L’acheteur et les gestionnaires de budgets' },
  { code: 'funds.received', category: 'buyers', priority: 'info', trigger: 'event', label: 'Fonds remis à l’acheteur', recipients: 'L’acheteur concerné' },
  { code: 'expense.unjustified', category: 'buyers', priority: 'attention', trigger: 'scan', label: 'Justification de dépenses en attente', recipients: 'L’acheteur et la validation des dépenses', setting: 'Personnel : jours sans justification' },
  { code: 'security.login', category: 'security', priority: 'important', trigger: 'event', label: 'Connexion depuis un nouvel appareil', recipients: 'L’utilisateur concerné' },
  { code: 'security.failed_logins', category: 'security', priority: 'important', trigger: 'event', label: 'Plusieurs mots de passe incorrects sur un compte', recipients: 'L’utilisateur concerné' },
  { code: 'security.device', category: 'security', priority: 'critical', trigger: 'event', label: 'Appareil révoqué ou sessions fermées par un responsable', recipients: 'L’utilisateur concerné' },
  { code: 'security.support', category: 'security', priority: 'critical', trigger: 'event', label: 'KING TECH SOLUTIONS demande un accès de support', recipients: 'Propriétaire' },
  { code: 'security.member', category: 'security', priority: 'critical', trigger: 'event', label: 'Modification du rôle, des permissions, création ou désactivation d’un compte', recipients: 'L’utilisateur concerné et la gestion des utilisateurs' },
  { code: 'subscription.expiring', category: 'admin', priority: 'important', trigger: 'scan', label: 'Abonnement bientôt expiré', recipients: 'Propriétaire et administrateurs' },
  { code: 'comment.created', category: 'comments', priority: 'info', trigger: 'event', label: 'Commentaire, demande de justification ou de validation sur une opération', recipients: 'Auteur de l’opération et personnes mentionnées' },
  { code: 'escalation', category: 'admin', priority: 'important', trigger: 'scan', label: 'Escalade : situation toujours non résolue', recipients: 'Propriétaire et administrateurs', setting: 'Notifications : délai d’escalade' },
];

// ---------------------------------------------------------------------
// Préférences, heures de tranquillité, envoi sur le téléphone
// ---------------------------------------------------------------------
export interface NotificationPreferences {
  disabledCategories: NotificationCategory[];
  channels: Partial<Record<Channel, boolean>>;
  quietStart: string | null; // « HH:MM »
  quietEnd: string | null;
  pushMinPriority: NotificationPriority;
  language: 'fr' | 'en';
}
export const DEFAULT_PREFERENCES: NotificationPreferences = {
  disabledCategories: [], channels: { in_app: true, push: true, sms: false, email: false, whatsapp: false },
  quietStart: null, quietEnd: null, pushMinPriority: 'attention', language: 'fr',
};

const minutes = (hhmm: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) throw new RangeError(`Heure invalide : ${hhmm}`);
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) throw new RangeError(`Heure invalide : ${hhmm}`);
  return h * 60 + mi;
};
/** Heures de tranquillité, y compris la plage qui passe minuit (ex. 21:00 → 06:00). */
export function inQuietHours(time: string, start: string | null, end: string | null): boolean {
  if (!start || !end) return false;
  const t = minutes(time), s = minutes(start), e = minutes(end);
  if (s === e) return false;
  return s < e ? t >= s && t < e : t >= s || t < e;
}

/** Une notification critique de SÉCURITÉ est toujours créée et conservée, même si la catégorie est désactivée. */
export function isMandatory(category: NotificationCategory, priority: NotificationPriority): boolean {
  return category === 'security' && priority === 'critical';
}
/** La notification est-elle créée pour cet utilisateur ? (catégorie désactivée → non, sauf sécurité critique) */
export function shouldCreate(p: NotificationPreferences, category: NotificationCategory, priority: NotificationPriority): boolean {
  return isMandatory(category, priority) || !p.disabledCategories.includes(category);
}
export type PushDecision = 'send' | 'later' | 'skip';
/** Envoi sur le téléphone : canal activé, priorité suffisante, et hors heures de tranquillité (sauf critique). */
export function pushDecision(p: NotificationPreferences, category: NotificationCategory, priority: NotificationPriority, time: string): PushDecision {
  if (!shouldCreate(p, category, priority)) return 'skip';
  if (p.channels.push === false && !isMandatory(category, priority)) return 'skip';
  if (priorityRank(priority) < priorityRank(p.pushMinPriority) && !isMandatory(category, priority)) return 'skip';
  if (priority !== 'critical' && inQuietHours(time, p.quietStart, p.quietEnd)) return 'later';
  return 'send';
}

// ---------------------------------------------------------------------
// Doublons, rappels espacés et escalade
// ---------------------------------------------------------------------
/** Délai avant le prochain rappel : délai de base doublé à chaque rappel (24 h, 48 h, 96 h…), plafonné à 7 jours. */
export function reminderDelayHours(baseHours: number, reminderCount: number): number {
  return Math.min(baseHours * 2 ** Math.max(0, reminderCount), 168);
}
export type RepeatDecision = 'new' | 'group' | 'remind';
/**
 * Même situation déjà signalée et non résolue → on regroupe (compteur) sans nouvelle alerte, sauf si le délai
 * du rappel est écoulé → rappel. Aucune notification ouverte → nouvelle notification.
 */
export function repeatDecision(open: { lastSentAt: string; reminderCount: number } | null, now: Date, baseHours: number): RepeatDecision {
  if (!open) return 'new';
  const elapsedH = (now.getTime() - new Date(open.lastSentAt).getTime()) / 3_600_000;
  return elapsedH >= reminderDelayHours(baseHours, open.reminderCount) ? 'remind' : 'group';
}
/** Escalade vers la direction : situation importante ou critique non résolue après le délai, une seule fois. */
export function shouldEscalate(n: { priority: NotificationPriority; createdAt: string; status: NotificationStatus; escalated: boolean }, now: Date, escalateHours: number): boolean {
  if (n.escalated || n.status === 'resolved' || n.status === 'archived') return false;
  if (priorityRank(n.priority) < priorityRank('attention')) return false;
  return (now.getTime() - new Date(n.createdAt).getTime()) / 3_600_000 >= escalateHours;
}

// ---------------------------------------------------------------------
// Liste : filtres, compteur et regroupement
// ---------------------------------------------------------------------
export interface NotificationItem {
  id: string; category: NotificationCategory; priority: NotificationPriority; status: NotificationStatus; code: string;
  title: string; created_at: string; group_count: number; snoozed_until: string | null;
}
export const isOpen = (n: Pick<NotificationItem, 'status'>) => n.status !== 'resolved' && n.status !== 'archived';
/** Non lues visibles (une notification reportée ne compte pas avant la fin du report). */
export function unreadCount(items: readonly NotificationItem[], now: Date): number {
  return items.filter((n) => n.status === 'unread' && (!n.snoozed_until || new Date(n.snoozed_until) <= now)).length;
}
export interface NotificationFilter { category?: NotificationCategory | ''; priority?: NotificationPriority | ''; status?: NotificationStatus | 'open' | '' }
export function filterNotifications<T extends NotificationItem>(items: readonly T[], f: NotificationFilter): T[] {
  return items.filter((n) => (!f.category || n.category === f.category) && (!f.priority || n.priority === f.priority)
    && (!f.status || (f.status === 'open' ? isOpen(n) : n.status === f.status)));
}
/** Tri : priorité la plus haute d'abord parmi les non lues, puis les plus récentes. */
export function sortNotifications<T extends NotificationItem>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const ua = a.status === 'unread' ? 1 : 0, ub = b.status === 'unread' ? 1 : 0;
    if (ua !== ub) return ub - ua;
    if (ua && a.priority !== b.priority) return priorityRank(b.priority) - priorityRank(a.priority);
    return b.created_at.localeCompare(a.created_at);
  });
}
