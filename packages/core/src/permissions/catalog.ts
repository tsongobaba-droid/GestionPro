/**
 * Catalogue des permissions (Prompt 3 §7) — miroir de la table public.permissions.
 * La base de données reste la source de vérité et revérifie TOUT côté serveur ;
 * ce catalogue sert à l'affichage et au fonctionnement hors connexion.
 * Un test de bout en bout vérifie qu'il est identique à la base.
 */
export interface PermissionDef {
  code: string;
  label: string;
  /** Permission de consultation : conservée quand l'espace est en lecture seule. */
  readOnly: boolean;
}

export interface PermissionModule {
  key: string;
  label: string;
  permissions: readonly PermissionDef[];
}

const p = (code: string, label: string, readOnly = false): PermissionDef => ({ code, label, readOnly });

export const PERMISSION_MODULES: readonly PermissionModule[] = [
  { key: 'entreprise', label: 'Entreprise', permissions: [
    p('company.read', 'Consulter les informations', true),
    p('company.update', 'Modifier les informations'),
    p('company.settings', 'Gérer les paramètres'),
    p('subscription.manage', 'Gérer l’abonnement'),
  ] },
  { key: 'utilisateurs', label: 'Utilisateurs', permissions: [
    p('users.read', 'Consulter', true),
    p('users.create', 'Ajouter et inviter'),
    p('users.update', 'Modifier (rôle, informations, accès)'),
    p('users.deactivate', 'Activer et désactiver'),
    p('roles.manage', 'Gérer les rôles'),
    p('permissions.manage', 'Gérer les permissions'),
  ] },
  { key: 'organisation', label: 'Zones et dépôts', permissions: [
    p('zones.manage', 'Gérer les zones et leurs affectations'),
    p('depots.manage', 'Gérer les dépôts et leurs affectations'),
  ] },
  { key: 'personnel', label: 'Personnel et acheteurs', permissions: [
    p('staff.read', 'Consulter le personnel', true),
    p('staff.create', 'Créer un employé'),
    p('staff.update', 'Modifier une fiche'),
    p('staff.assign', 'Affecter une zone'),
    p('staff.funds', 'Remettre et récupérer des fonds'),
    p('staff.expenses', 'Valider les dépenses des acheteurs'),
    p('budgets.override', 'Approuver un dépassement de budget'),
    p('staff.commissions', 'Gérer et valider les commissions et primes'),
    p('staff.payroll', 'Gérer les salaires'),
    p('staff.performance', 'Consulter les objectifs et performances', true),
  ] },
  { key: 'fournisseurs', label: 'Fournisseurs', permissions: [
    p('suppliers.read', 'Consulter', true),
    p('suppliers.create', 'Ajouter'),
    p('suppliers.update', 'Modifier'),
    p('suppliers.archive', 'Archiver'),
  ] },
  { key: 'achats', label: 'Achats', permissions: [
    p('purchases.read', 'Consulter tous les achats', true),
    p('purchases.create', 'Enregistrer'),
    p('purchases.update', 'Modifier'),
    p('purchases.cancel', 'Annuler'),
    p('purchases.validate', 'Valider'),
    p('budgets.read', 'Consulter les budgets des acheteurs', true),
    p('budgets.manage', 'Attribuer les budgets'),
    p('prices.manage', 'Définir les prix autorisés'),
    p('prices.approve', 'Approuver un prix exceptionnel'),
    p('advances.manage', 'Remettre et régulariser des avances'),
  ] },
  { key: 'sechage', label: 'Séchage et lots', permissions: [
    p('drying.read', 'Consulter les lots', true),
    p('drying.manage', 'Gérer les lots, mesures, journal et pertes'),
    p('drying.close', 'Enregistrer le poids final et clôturer'),
    p('drying.costs', 'Affecter les coûts et voir le coût du kg sec'),
  ] },
  { key: 'finances', label: 'Finances', permissions: [
    p('finance.read', 'Consulter', true),
    p('finance.payments', 'Enregistrer les paiements'),
    p('finance.expenses', 'Enregistrer les dépenses'),
    p('finance.update', 'Modifier les opérations autorisées'),
    p('finance.validate', 'Valider les opérations sensibles'),
    p('finance.receipts', 'Enregistrer les recettes'),
    p('finance.balances', 'Consulter les soldes', true),
    p('finance.cash', 'Gérer les caisses'),
    p('finance.banks', 'Gérer les comptes bancaires'),
    p('finance.mobile_money', 'Gérer les comptes Mobile Money'),
    p('finance.debts', 'Gérer les dettes et les emprunts'),
    p('finance.receivables', 'Gérer les créances'),
    p('finance.close', 'Clôturer une caisse'),
    p('exchange_rates.manage', 'Gérer les taux de change'),
  ] },
  { key: 'stocks', label: 'Stocks', permissions: [
    p('stock.read', 'Consulter', true),
    p('stock.entries', 'Enregistrer les entrées'),
    p('stock.exits', 'Enregistrer les sorties'),
    p('stock.transfers', 'Effectuer les transferts'),
    p('stock.inventory', 'Réaliser les inventaires'),
    p('stock.validate', 'Valider transferts, inventaires et ajustements'),
    p('stock.value', 'Voir la valeur du stock', true),
    p('transport.manage', 'Gérer les transports et leurs coûts'),
  ] },
  { key: 'ventes', label: 'Ventes', permissions: [
    p('sales.read', 'Consulter', true),
    p('sales.create', 'Enregistrer'),
    p('sales.update', 'Modifier'),
    p('sales.cancel', 'Annuler'),
    p('sales.validate', 'Valider'),
    p('customers.manage', 'Gérer les clients'),
    p('sales.prices', 'Gérer les prix de vente'),
    p('sales.payments', 'Encaisser les paiements des clients'),
    p('sales.deliveries', 'Gérer les livraisons et les retours'),
    p('sales.margins', 'Voir les coûts et les marges', true),
  ] },
  { key: 'rapports', label: 'Rapports', permissions: [
    p('reports.operational', 'Rapports opérationnels', true),
    p('reports.financial', 'Rapports financiers', true),
    p('reports.export', 'Exporter les rapports', true),
    p('reports.dashboard', 'Consulter le tableau de bord général et les analyses', true),
    p('analytics.settings', 'Régler les indicateurs, objectifs et seuils d’alerte'),
  ] },
  { key: 'intelligence', label: 'Intelligence', permissions: [
    p('intelligence.simulate', 'Effectuer des simulations', true),
    p('intelligence.analyses', 'Consulter les analyses', true),
    p('intelligence.recommendations', 'Consulter les recommandations', true),
  ] },
  { key: 'securite', label: 'Sécurité', permissions: [
    p('audit.read', 'Consulter toutes les activités', true),
    p('devices.manage', 'Gérer les appareils'),
    p('security.manage', 'Régler la sécurité de l’entreprise'),
    p('notifications.settings', 'Régler les notifications de l’entreprise'),
    p('notifications.deliveries', 'Consulter l’historique des envois', true),
  ] },
];

export const ALL_PERMISSIONS: readonly PermissionDef[] = PERMISSION_MODULES.flatMap((m) => m.permissions);
const BY_CODE = new Map(ALL_PERMISSIONS.map((d) => [d.code, d]));

export function permissionLabel(code: string): string {
  return BY_CODE.get(code)?.label ?? code;
}

/** Permissions de stock autorisées comme restrictions par dépôt. */
export const DEPOT_PERMISSIONS = PERMISSION_MODULES.find((m) => m.key === 'stocks')?.permissions ?? [];

/**
 * Peut-on effectuer l'action ? Même règle que app.has_permission côté serveur :
 * la permission doit être détenue ET l'espace inscriptible, sauf pour une consultation.
 */
export function canDo(permissions: readonly string[], writable: boolean, code: string): boolean {
  if (!permissions.includes(code)) return false;
  return writable || BY_CODE.get(code)?.readOnly === true;
}
