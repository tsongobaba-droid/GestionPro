import { dec, type DecimalInput } from '../money/decimal';

/**
 * Navigation de CACAO PROFIT (Prompt 15 §3 à §5) : menus, barre du bas, actions rapides et profil d'accueil.
 * Une seule liste, filtrée par les permissions effectives (rôle, ajouts, retraits ET formule d'abonnement,
 * calculées par le serveur). Cacher un menu n'est qu'un confort : le serveur contrôle chaque accès.
 */
export type Can = (permission: string) => boolean;
export type MenuGroup = 'purchases' | 'stock' | 'sales' | 'finance' | 'team' | 'analysis' | 'company';

export interface MenuItem {
  key: string;
  label: string;
  hint: string;
  icon: string;
  href: string;
  group: MenuGroup;
  /** Au moins une de ces permissions ; vide = tout le monde. */
  any: readonly string[];
}

export const MENU_GROUPS: Record<MenuGroup, string> = {
  purchases: 'Acheter le cacao', stock: 'Sécher et stocker', sales: 'Vendre', finance: 'Argent', team: 'Équipe', analysis: 'Analyser et décider', company: 'Entreprise',
};

const FINANCE = ['finance.read', 'finance.balances', 'finance.payments', 'finance.expenses', 'finance.receipts', 'finance.cash', 'finance.banks', 'finance.mobile_money',
  'finance.debts', 'finance.receivables', 'finance.close', 'finance.validate'] as const;
const STOCK = ['stock.read', 'stock.entries', 'stock.exits', 'stock.transfers', 'stock.inventory', 'stock.validate'] as const;
const SALES = ['sales.read', 'sales.create', 'sales.validate', 'sales.deliveries', 'sales.payments'] as const;
const DRYING = ['drying.read', 'drying.manage', 'drying.close'] as const;
const REPORTS = ['reports.dashboard', 'reports.operational', 'reports.financial', 'purchases.read', 'finance.read'] as const;
const INTELLIGENCE = ['intelligence.simulate', 'intelligence.analyses', 'intelligence.recommendations'] as const;

export const MENU: readonly MenuItem[] = [
  { key: 'purchases', label: 'Achats', hint: 'Liste, reçus, paiements', icon: 'shopping-cart', href: '/achats', group: 'purchases', any: ['purchases.read', 'purchases.create'] },
  { key: 'suppliers', label: 'Fournisseurs', hint: 'Planteurs, coopératives', icon: 'users', href: '/fournisseurs', group: 'purchases', any: ['suppliers.read', 'suppliers.create'] },
  { key: 'zones', label: 'Zones et dépôts', hint: 'Créer une zone, un dépôt', icon: 'map', href: '/organisation', group: 'purchases', any: ['zones.manage', 'depots.manage'] },
  { key: 'advances', label: 'Avances', hint: 'Argent avancé aux fournisseurs', icon: 'hand-coins', href: '/avances', group: 'purchases', any: ['advances.manage', 'purchases.read', 'purchases.create'] },
  { key: 'prices', label: 'Prix autorisés', hint: 'Maximum par kg, approbations', icon: 'tag', href: '/prix', group: 'purchases', any: ['prices.manage', 'prices.approve', 'purchases.create'] },
  { key: 'budgets', label: 'Budgets', hint: 'Argent confié aux acheteurs', icon: 'wallet', href: '/budgets', group: 'purchases', any: ['budgets.read', 'budgets.manage', 'purchases.create'] },
  { key: 'drying', label: 'Séchage et lots', hint: 'Humidité, pertes, rendement', icon: 'sun', href: '/sechage', group: 'stock', any: DRYING },
  { key: 'stock', label: 'Stocks et dépôts', hint: 'Entrées, sorties, inventaires', icon: 'warehouse', href: '/stock', group: 'stock', any: STOCK },
  { key: 'transfers', label: 'Transferts', hint: 'Entre dépôts', icon: 'arrow-left-right', href: '/stock/transferts', group: 'stock', any: ['stock.read', 'stock.transfers', 'stock.validate'] },
  { key: 'transport', label: 'Transport', hint: 'Camions, frais, trajets', icon: 'truck', href: '/stock/transports', group: 'stock', any: ['transport.manage', 'stock.transfers'] },
  { key: 'sales', label: 'Ventes', hint: 'Commandes, ventes, livraisons', icon: 'handshake', href: '/ventes', group: 'sales', any: SALES },
  { key: 'customers', label: 'Clients', hint: 'Fiches et comptes', icon: 'contact', href: '/ventes/clients', group: 'sales', any: ['customers.manage', 'sales.read', 'sales.create'] },
  { key: 'finance', label: 'Finances', hint: 'Caisses, banque, Mobile Money', icon: 'landmark', href: '/finance', group: 'finance', any: FINANCE },
  { key: 'expenses', label: 'Recettes et dépenses', hint: 'Enregistrer et suivre', icon: 'receipt-text', href: '/finance/operations', group: 'finance', any: ['finance.read', 'finance.expenses', 'finance.receipts', 'finance.validate'] },
  { key: 'debts', label: 'Dettes', hint: 'Ce que vous devez', icon: 'trending-down', href: '/finance/dettes', group: 'finance', any: ['finance.debts', 'finance.read'] },
  { key: 'receivables', label: 'Créances', hint: 'Ce que l’on vous doit', icon: 'trending-up', href: '/finance/creances', group: 'finance', any: ['finance.receivables', 'finance.read'] },
  { key: 'rates', label: 'Taux de change', hint: 'USD ↔ FC', icon: 'arrow-right-left', href: '/taux', group: 'finance', any: ['exchange_rates.manage', 'finance.read'] },
  { key: 'myspace', label: 'Mon espace acheteur', hint: 'Mes fonds, dépenses, primes', icon: 'user-round', href: '/personnel/mon-espace', group: 'team', any: ['purchases.create'] },
  { key: 'staff', label: 'Personnel et acheteurs', hint: 'Fonds, primes, performances', icon: 'id-card', href: '/personnel', group: 'team', any: ['staff.read', 'staff.performance', 'staff.payroll', 'staff.expenses', 'staff.commissions'] },
  { key: 'users', label: 'Utilisateurs', hint: 'Inviter, rôles, accès', icon: 'user-plus', href: '/utilisateurs', group: 'team', any: ['users.read'] },
  { key: 'intelligence', label: 'Intelligence', hint: 'Calculer avant d’acheter', icon: 'brain', href: '/intelligence', group: 'analysis', any: INTELLIGENCE },
  { key: 'reports', label: 'Tableau de bord et rapports', hint: 'Chiffres clés, PDF, Excel', icon: 'chart-column', href: '/analyse', group: 'analysis', any: REPORTS },
  { key: 'company', label: 'Gestion', hint: 'Entreprise, rôles, abonnement', icon: 'settings', href: '/gestion', group: 'company', any: [] },
  { key: 'notifications', label: 'Notifications', hint: 'Alertes et rappels', icon: 'bell', href: '/notifications', group: 'company', any: [] },
  { key: 'sync', label: 'Synchronisation', hint: 'Envoyer et recevoir', icon: 'refresh-cw', href: '/synchronisation', group: 'company', any: [] },
];

export const allowed = (item: { any: readonly string[] }, can: Can) => item.any.length === 0 || item.any.some((p) => can(p));

/** Menus visibles, par catégorie (les catégories vides disparaissent). */
export function menuFor(can: Can): { group: MenuGroup; label: string; items: MenuItem[] }[] {
  return (Object.keys(MENU_GROUPS) as MenuGroup[])
    .map((group) => ({ group, label: MENU_GROUPS[group], items: MENU.filter((m) => m.group === group && allowed(m, can)) }))
    .filter((g) => g.items.length > 0);
}
/** Recherche dans les menus, sans tenir compte des accents ni des majuscules. */
export const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export function searchMenu(can: Can, query: string): MenuItem[] {
  const q = plain(query);
  return q ? MENU.filter((m) => allowed(m, can) && plain(`${m.label} ${m.hint}`).includes(q)) : [];
}

// --- Barre du bas -------------------------------------------------------------------------------
export interface Tab { key: string; label: string; icon: string; href: string; /** Débuts d'adresse qui allument cet onglet. */ match: readonly string[] }
const TAB_HOME: Tab = { key: 'home', label: 'Accueil', icon: 'house', href: '/', match: ['/'] };
const TAB_OPERATIONS: Tab = { key: 'operations', label: 'Opérations', icon: 'layout-grid', href: '/operations', match: ['/operations'] };
const TAB_PROFILE: Tab = { key: 'profile', label: 'Profil', icon: 'circle-user', href: '/profil', match: ['/profil', '/securite', '/abonnement', '/aide', '/assistance', '/kts', '/synchronisation', '/notifications', '/gestion', '/entreprise'] };
const OPTIONAL_TABS: readonly (Tab & { any: readonly string[] })[] = [
  { key: 'intelligence', label: 'Intelligence', icon: 'brain', href: '/intelligence', match: ['/intelligence'], any: INTELLIGENCE },
  { key: 'reports', label: 'Rapports', icon: 'chart-column', href: '/analyse', match: ['/analyse'], any: REPORTS },
  { key: 'stock', label: 'Stocks', icon: 'warehouse', href: '/stock', match: ['/stock'], any: STOCK },
  { key: 'purchases', label: 'Achats', icon: 'shopping-cart', href: '/achats', match: ['/achats'], any: ['purchases.create', 'purchases.read'] },
  { key: 'notifications', label: 'Alertes', icon: 'bell', href: '/notifications', match: ['/notifications'], any: [] },
  { key: 'sync', label: 'Envoi', icon: 'refresh-cw', href: '/synchronisation', match: ['/synchronisation'], any: [] },
];
/** Cinq onglets au plus : les deux du milieu dépendent de ce que la personne peut utiliser. */
export function tabsFor(can: Can): Tab[] {
  const middle = OPTIONAL_TABS.filter((t) => allowed(t, can)).slice(0, 2);
  return [TAB_HOME, TAB_OPERATIONS, ...middle, TAB_PROFILE];
}
/** Onglet allumé pour une adresse ; les écrans d'un module non présent dans la barre appartiennent à « Opérations ». */
export function activeTab(tabs: readonly Tab[], path: string): string {
  if (path === '/' || path === '') return 'home';
  const hit = tabs.find((t) => t.key !== 'home' && t.match.some((m) => path === m || path.startsWith(`${m}/`)));
  return hit?.key ?? 'operations';
}

// --- Bouton « + » ---------------------------------------------------------------------------------
export interface QuickAction { key: string; label: string; icon: string; href: string; any: readonly string[] }
export const QUICK_ACTIONS: readonly QuickAction[] = [
  { key: 'purchase', label: 'Nouvel achat', icon: 'shopping-cart', href: '/achats/nouveau', any: ['purchases.create'] },
  { key: 'expense', label: 'Nouvelle dépense', icon: 'receipt-text', href: '/finance/operation?kind=expense', any: ['finance.expenses'] },
  { key: 'buyer_expense', label: 'Ma dépense de terrain', icon: 'receipt-text', href: '/personnel/depense', any: ['purchases.create'] },
  { key: 'advance', label: 'Nouvelle avance', icon: 'hand-coins', href: '/avances/nouvelle', any: ['advances.manage', 'purchases.create'] },
  { key: 'transfer', label: 'Nouveau transfert', icon: 'arrow-left-right', href: '/stock/transferts/nouveau', any: ['stock.transfers'] },
  { key: 'moisture', label: 'Mesure d’humidité', icon: 'droplets', href: '/sechage/humidite', any: ['drying.manage'] },
  { key: 'sale', label: 'Nouvelle vente', icon: 'handshake', href: '/ventes/nouvelle', any: ['sales.create'] },
  { key: 'supplier', label: 'Nouveau fournisseur', icon: 'user-plus', href: '/fournisseurs/nouveau', any: ['suppliers.create'] },
  { key: 'zone', label: 'Nouvelle zone', icon: 'map', href: '/organisation', any: ['zones.manage'] },
  { key: 'simulation', label: 'Calculer la rentabilité', icon: 'calculator', href: '/intelligence/rentabilite', any: ['intelligence.simulate'] },
];
export function quickActionsFor(can: Can): QuickAction[] {
  // Une personne de la finance enregistre ses dépenses dans la caisse ; un acheteur, sur ses fonds de terrain.
  return QUICK_ACTIONS.filter((a) => allowed(a, can) && !(a.key === 'buyer_expense' && can('finance.expenses')));
}

// --- Accueil adapté au profil -----------------------------------------------------------------------
export type HomeProfile = 'manager' | 'finance' | 'buyer' | 'depot' | 'viewer';
export function homeProfile(can: Can): HomeProfile {
  if (can('reports.dashboard') || (can('purchases.read') && !FINANCE.some((p) => can(p)))) return 'manager';
  if (can('finance.read') || can('finance.balances')) return 'finance';
  if (can('purchases.create')) return 'buyer';
  if (STOCK.some((p) => can(p))) return 'depot';
  return can('purchases.read') || can('reports.operational') ? 'manager' : 'viewer';
}

// --- Poids lisible ------------------------------------------------------------------------------------
/** Grands poids en tonnes sur les tableaux de bord (1 000 kg et plus) ; l'exactitude reste en kg dans les détails. */
export function weightLabel(kg: DecimalInput): { value: string; unit: 'kg' | 't' } {
  const d = dec(kg);
  if (d.abs().lt(1000)) return { value: d.toDecimalPlaces(1).toFixed(), unit: 'kg' };
  return { value: d.div(1000).toDecimalPlaces(2).toFixed(), unit: 't' };
}
