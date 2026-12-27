/** Formation par profil et exercices avec données fictives (Prompt 17, partie 2). Les chiffres sont vérifiés par `help.test.ts`. */
export const TRAINING_RULE =
  'Faites les exercices dans une entreprise séparée, nommée « FORMATION », jamais dans votre vraie entreprise. Ses achats, stocks et caisses ne se mélangent pas avec les vôtres.';

export interface Exercise {
  id: string;
  title: string;
  /** Au moins une de ces permissions pour pouvoir le faire. */
  any: readonly string[];
  task: string;
  expected: string;
  /** Ce que le formateur vérifie. */
  checks: readonly string[];
  article: string;
}

export const EXERCISES: readonly Exercise[] = [
  { id: 'achat', title: 'Acheter 500 kg de cacao', any: ['purchases.create'], article: 'achats',
    task: 'Le Planteur Test livre 510 kg avec 10 kg de sacs, à 12 % d’humidité et 2 500 FC le kg. Enregistrez l’achat à crédit.',
    expected: 'Poids net 500 kg, total 1 250 000 FC, reste à payer 1 250 000 FC.',
    checks: ['La tare est saisie', 'La monnaie est FC', 'La personne relit le total avant d’enregistrer'] },
  { id: 'avance', title: 'Verser une avance de 200 000 FC', any: ['advances.manage', 'purchases.create'], article: 'avances',
    task: 'Avant sa prochaine livraison, remettez 200 000 FC en espèces au Planteur Test.',
    expected: 'Une avance ouverte de 200 000 FC à son nom.',
    checks: ['Le motif est écrit', 'L’avance n’est pas saisie comme dépense'] },
  { id: 'regularisation', title: 'Déduire l’avance à la livraison', any: ['advances.manage', 'purchases.create'], article: 'avances',
    task: 'Le Planteur Test livre encore 500 kg nets à 2 500 FC. Déduisez son avance.',
    expected: 'Total 1 250 000 FC, avance déduite 200 000 FC, reste à payer 1 050 000 FC. L’avance est soldée.',
    checks: ['L’avance est soldée', 'Le reste à payer est expliqué avec ses propres mots'] },
  { id: 'lot', title: 'Constituer un lot de séchage', any: ['drying.manage'], article: 'sechage',
    task: 'Créez un lot avec les 500 kg du premier achat, humidité cible 8 %, puis enregistrez la mise au séchage.',
    expected: 'Le lot contient 500 kg « en séchage ». Poids sec théorique : 478,261 kg.',
    checks: ['La mise au séchage est enregistrée', 'La personne sait que 478,261 kg est une estimation'] },
  { id: 'rendement', title: 'Calculer le rendement après séchage', any: ['drying.manage', 'drying.close'], article: 'rendement',
    task: 'Le lot pèse 475 kg à la fin. Enregistrez le poids final.',
    expected: 'Rendement 95 %, 25 kg de moins qu’au départ, stock sec 475 kg.',
    checks: ['Le poids pesé est saisi, pas le poids théorique', 'Eau évaporée et perte anormale sont distinguées'] },
  { id: 'transfert', title: 'Transférer 100 kg', any: ['stock.transfers'], article: 'transferts',
    task: 'Envoyez 100 kg secs du dépôt A (475 kg) vers le dépôt B, puis confirmez la réception de 100 kg.',
    expected: 'Dépôt A 375 kg, dépôt B 100 kg, plus rien en route.',
    checks: ['Le départ est enregistré avant la réception', 'Le poids est contrôlé à l’arrivée'] },
  { id: 'inventaire', title: 'Compter le dépôt et expliquer un écart', any: ['stock.inventory'], article: 'stocks',
    task: 'Vous comptez 370 kg dans le dépôt A au lieu de 375 kg. Faites l’inventaire.',
    expected: 'Écart de −5 kg avec une justification, en attente de validation.',
    checks: ['L’écart est expliqué', 'Le stock n’est pas corrigé par une fausse sortie'] },
  { id: 'vente', title: 'Vendre du cacao', any: ['sales.create'], article: 'ventes',
    task: 'Vendez 300 kg secs au Client Test à 5 USD le kg, à crédit.',
    expected: 'Vente de 1 500 USD validée, 300 kg sortis du stock, 1 500 USD à recevoir.',
    checks: ['La vente est validée, pas en brouillon', 'La caisse n’a pas changé'] },
  { id: 'paiement', title: 'Enregistrer un paiement partiel', any: ['sales.payments', 'finance.receivables', 'finance.receipts'], article: 'ventes',
    task: 'Le Client Test paie 900 USD.',
    expected: 'Reste à recevoir : 600 USD. La caisse USD augmente de 900 USD.',
    checks: ['La bonne caisse est choisie', 'Le reste à recevoir est trouvé dans « Créances »'] },
  { id: 'benefice', title: 'Calculer dépenses et bénéfice', any: ['finance.expenses', 'finance.read', 'intelligence.simulate'], article: 'operations-argent',
    task: 'Achat 1 250 000 FC, transport 50 000 FC, séchage 25 000 FC. Vente de 475 kg à 3 200 FC. Combien gagnez-vous ?',
    expected: 'Ventes 1 520 000 FC − coûts 1 325 000 FC = bénéfice 195 000 FC.',
    checks: ['Tous les frais sont comptés', 'La personne distingue ventes et bénéfice'] },
  { id: 'decision', title: 'Décider avec Intelligence', any: ['intelligence.simulate'], article: 'simulation',
    task: 'Un vendeur propose 500 kg à 12 %. Frais 75 000 FC, vente prévue 3 200 FC le kg sec, humidité cible 8 %. Faut-il acheter à 2 500 FC ? À 3 000 FC ?',
    expected: 'À 2 500 FC : bénéfice d’environ 205 435 FC. À 3 000 FC : perte d’environ 44 565 FC. Prix maximum sans perte : environ 2 910 FC le kg.',
    checks: ['La personne refuse ou négocie à 3 000 FC', 'Elle sait que le prix de vente est une hypothèse'] },
  { id: 'budget', title: 'Donner et suivre un budget', any: ['budgets.manage'], article: 'budgets',
    task: 'Attribuez 1 000 000 FC à l’Acheteur Test. Il achète pour 820 000 FC. Combien reste-t-il ?',
    expected: 'Reste 180 000 FC : le budget est presque épuisé.',
    checks: ['Le reste est lu dans « Budgets », pas calculé de tête', 'La personne sait clôturer un budget'] },
  { id: 'hors-ligne', title: 'Travailler sans Internet', any: ['purchases.create', 'stock.exits', 'finance.expenses'], article: 'hors-connexion',
    task: 'Coupez le Wi-Fi et les données. Enregistrez une opération, fermez l’application, rouvrez-la, puis remettez Internet.',
    expected: 'L’opération est retrouvée « pas encore envoyée », puis envoyée une seule fois.',
    checks: ['L’opération n’est pas saisie deux fois', 'La personne sait où voir une opération refusée'] },
];

export interface TrainingPath {
  id: 'owner' | 'manager' | 'finance' | 'buyer' | 'depot' | 'individual';
  title: string;
  goal: string;
  lessons: readonly string[];
  exercises: readonly string[];
}
export const TRAINING: readonly TrainingPath[] = [
  { id: 'owner', title: 'Propriétaire ou administrateur', goal: 'Configurer l’entreprise, donner les bons accès et contrôler l’activité.',
    lessons: ['entreprise', 'zones', 'collaborateurs', 'roles', 'achats', 'operations-argent', 'caisses', 'tableau-de-bord', 'intelligence', 'abonnement'], exercises: ['achat', 'budget', 'benefice', 'decision', 'hors-ligne'] },
  { id: 'manager', title: 'Gestionnaire', goal: 'Superviser les acheteurs, les prix et les stocks.',
    lessons: ['fournisseurs', 'achats', 'budgets', 'stocks', 'tableau-de-bord', 'rapports', 'notifications'], exercises: ['budget', 'decision'] },
  { id: 'finance', title: 'Responsable financier', goal: 'Tenir les caisses justes et suivre dettes et créances.',
    lessons: ['caisses', 'operations-argent', 'avances', 'ventes', 'rapports', 'notifications'], exercises: ['paiement', 'benefice', 'budget'] },
  { id: 'buyer', title: 'Acheteur de terrain', goal: 'Acheter au bon prix, même sans Internet.',
    lessons: ['fournisseurs', 'achats', 'avances', 'humidite', 'budgets', 'simulation', 'hors-connexion'], exercises: ['achat', 'avance', 'regularisation', 'decision', 'hors-ligne'] },
  { id: 'depot', title: 'Responsable de dépôt', goal: 'Garder un stock exact, de la réception à la sortie.',
    lessons: ['stocks', 'humidite', 'sechage', 'rendement', 'transferts', 'transport', 'hors-connexion'], exercises: ['lot', 'rendement', 'transfert', 'inventaire', 'hors-ligne'] },
  { id: 'individual', title: 'Utilisateur individuel', goal: 'Gérer seul ses achats, ventes, dépenses et bénéfices.',
    lessons: ['entreprise', 'zones', 'fournisseurs', 'achats', 'avances', 'sechage', 'ventes', 'operations-argent', 'caisses', 'simulation', 'hors-connexion'],
    exercises: ['achat', 'avance', 'regularisation', 'lot', 'rendement', 'vente', 'paiement', 'benefice', 'decision', 'hors-ligne'] },
];
