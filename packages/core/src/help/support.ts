/** Demandes d'assistance : mêmes codes que la base (`support_tickets`). */
export const TICKET_CATEGORIES = {
  login: 'Problème de connexion', purchase: 'Problème d’achat', stock: 'Problème de stock', drying: 'Problème de séchage', finance: 'Problème financier',
  sync: 'Problème de synchronisation', subscription: 'Problème d’abonnement', training: 'Demande de formation', suggestion: 'Suggestion d’amélioration', other: 'Autre problème',
} as const;
export type TicketCategory = keyof typeof TICKET_CATEGORIES;
export const TICKET_STATUS = { new: 'Nouveau', in_progress: 'En cours', waiting: 'En attente d’informations', resolved: 'Résolu', closed: 'Fermé' } as const;
export type TicketStatus = keyof typeof TICKET_STATUS;
export const TICKET_PRIORITY = { low: 'Basse', normal: 'Normale', high: 'Haute', urgent: 'Urgente' } as const;
export type TicketPriority = keyof typeof TICKET_PRIORITY;

/** Repère un mot de passe ou une clé écrits par erreur : le texte n'est alors pas envoyé. */
export function looksSecret(text: string): boolean {
  return /(mot\s+de\s+passe|password|mdp|code\s+pin|\bpin)\s*(est|is|:|=)\s*\S{3,}/i.test(text)
    || /\b(sbp_|sb_secret_|sk_|re_|ghp_)[A-Za-z0-9_]{8,}/.test(text) || /\beyJ[\w-]{10,}\.[\w-]{10,}/.test(text);
}
