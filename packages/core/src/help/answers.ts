import type { HelpTopic } from './manual';

/** Réponses courtes : questions fréquentes, messages d'erreur et conseils. */
export interface HelpAnswer {
  id: string;
  kind: 'faq' | 'error' | 'tip';
  topic: HelpTopic;
  q: string;
  a: string;
  screens?: readonly string[];
  /** Chapitre du manuel à lire ensuite. */
  more?: string;
}

export const ANSWERS: readonly HelpAnswer[] = [
  { id: 'faq-achat', kind: 'faq', topic: 'buying', q: 'Comment enregistrer un achat ?', a: 'Sur l’accueil, touchez « Nouvelle opération », puis « Nouvel achat ». Choisissez le fournisseur, entrez le poids et le prix : le total se calcule tout seul.', more: 'achats' },
  { id: 'faq-internet', kind: 'faq', topic: 'account', q: 'Je n’ai pas Internet, que se passe-t-il ?', a: 'Continuez à travailler. Vos opérations restent sur le téléphone avec la mention « pas encore envoyé ». Elles partent dès le retour d’Internet.', more: 'hors-connexion' },
  { id: 'faq-envoi', kind: 'faq', topic: 'account', q: 'Que veut dire « pas encore envoyé » ?', a: 'L’opération est gardée sur le téléphone, mais le serveur ne l’a pas encore vérifiée. Elle est définitive seulement après l’envoi.', more: 'hors-connexion' },
  { id: 'faq-poids', kind: 'faq', topic: 'drying', q: 'Quelle différence entre poids théorique, estimé et réel ?', a: 'Théorique : calculé avec l’humidité. Estimé : corrigé par vos anciens séchages. Réel : le poids que vous avez pesé après le séchage. Seul le poids réel compte dans le stock.', more: 'rendement' },
  { id: 'faq-menu', kind: 'faq', topic: 'team', q: 'Je ne vois pas un menu', a: 'Chaque personne voit seulement ce que son rôle et la formule de l’entreprise permettent. Demandez au propriétaire.', more: 'roles' },
  { id: 'faq-perdu', kind: 'faq', topic: 'account', q: 'J’ai perdu mon téléphone', a: 'Prévenez tout de suite votre responsable. Il ouvre Profil, Sécurité et appareils, puis « Révoquer » : le téléphone ne peut plus rien lire.' },
  { id: 'faq-monnaies', kind: 'faq', topic: 'money', q: 'Peut-on travailler en FC et en USD ?', a: 'Oui. Choisissez la monnaie à chaque opération. L’application garde deux totaux séparés et ne les additionne jamais sans taux de change.', more: 'caisses' },
  { id: 'faq-modifier', kind: 'faq', topic: 'buying', q: 'Comment corriger un achat ?', a: 'Ouvrez l’achat, touchez « Corriger » et écrivez le motif. Si tout est faux, touchez « Annuler l’achat ». Rien n’est effacé : l’historique garde les deux.', more: 'achats' },
  { id: 'faq-support', kind: 'faq', topic: 'account', q: 'KING TECH voit-il mes chiffres ?', a: 'Non. L’assistance lit seulement ce que vous écrivez dans votre demande. Un diagnostic technique exige l’accord du propriétaire, dure un temps limité et est enregistré.' },
  { id: 'faq-quitter', kind: 'faq', topic: 'account', q: 'Comment récupérer mes données ou quitter l’application ?', a: 'Le propriétaire ouvre Profil → Gestion → Sécurité → « Mes données ». Il peut exporter toutes les données, puis demander la fermeture. Exportez toujours avant de fermer.' },
  { id: 'faq-support-urgence', kind: 'faq', topic: 'account', q: 'En combien de temps le support répond-il ?', a: 'Aucun délai n’est garanti. Votre demande est enregistrée, et une notification vous prévient de chaque réponse.' },

  { id: 'err-refuse', kind: 'error', topic: 'account', q: 'Une opération a été refusée', a: 'Ouvrez Opérations → Synchronisation. Le motif est indiqué. Corrigez ce qui est demandé, puis enregistrez de nouveau l’opération.', screens: ['/synchronisation'], more: 'hors-connexion' },
  { id: 'err-prix', kind: 'error', topic: 'buying', q: 'Pourquoi mon prix est-il refusé ?', a: 'Votre entreprise a fixé un prix maximum. Au-dessus, il faut une justification et l’accord du responsable, dans « Prix autorisés ».', screens: ['/achats/nouveau', '/prix'], more: 'budgets' },
  { id: 'err-zone', kind: 'error', topic: 'buying', q: '« Zone non autorisée »', a: 'Vous n’êtes pas affecté à cette zone. Choisissez une de vos zones, ou demandez à votre responsable de vous affecter depuis votre fiche.', screens: ['/achats/nouveau', '/fournisseurs/nouveau'], more: 'zones' },
  { id: 'err-stock', kind: 'error', topic: 'sales', q: '« Stock insuffisant »', a: 'La quantité dépasse ce qui est disponible dans ce dépôt. Regardez aussi les réservations et le cacao en route. Vérifiez que tous les achats sont bien entrés en stock.', screens: ['/ventes/nouvelle', '/stock/sortie', '/stock/transferts/nouveau'], more: 'stocks' },
  { id: 'err-connexion', kind: 'error', topic: 'start', q: 'Je n’arrive pas à me connecter', a: 'Vérifiez Internet, puis les majuscules du mot de passe. Après plusieurs erreurs, attendez quelques minutes. Sinon, touchez « Mot de passe oublié ? » ou demandez à votre responsable.', more: 'compte' },
  { id: 'err-code', kind: 'error', topic: 'account', q: 'Le code à 6 chiffres est refusé', a: 'Le code change toutes les 30 secondes : attendez le suivant. Vérifiez que l’heure du téléphone est automatique. Si vous avez perdu l’application de codes, un responsable peut retirer la double vérification.', screens: ['/securite'] },
  { id: 'err-lecture', kind: 'error', topic: 'account', q: 'L’application est en « lecture seule »', a: 'L’abonnement a expiré, ou une règle de sécurité n’est pas remplie. Vos données ne sont pas perdues. Le propriétaire peut renouveler dans « Abonnement ».', screens: ['/abonnement'], more: 'abonnement' },
  { id: 'err-sans-internet', kind: 'error', topic: 'account', q: '« Connexion requise »', a: 'Le téléphone est resté trop longtemps sans contacter le serveur. Connectez-vous à Internet, puis touchez « Réessayer ». Les opérations gardées ne sont pas effacées.', more: 'hors-connexion' },
  { id: 'err-photo', kind: 'error', topic: 'account', q: 'Ma photo est trop lourde', a: 'Prenez une photo plus petite ou une capture d’écran. La limite est de 3 Mo pour l’assistance.', screens: ['/assistance'] },
  { id: 'err-brouillon', kind: 'error', topic: 'sales', q: 'Ma vente reste en brouillon', a: 'Elle n’a pas pu être validée, le plus souvent par manque de stock ou dépassement du crédit du client. Ouvrez la vente : le motif est affiché.', screens: ['/ventes'], more: 'ventes' },

  { id: 'tip-peser', kind: 'tip', topic: 'buying', q: 'Vérifiez la balance chaque matin', a: 'Pesez un objet dont vous connaissez le poids, par exemple un sac de 25 kg. Une erreur de 1 kg par sac coûte cher sur une tournée.', screens: ['/achats/nouveau'] },
  { id: 'tip-soir', kind: 'tip', topic: 'money', q: 'Fermez la caisse chaque soir', a: 'Un écart trouvé le jour même s’explique. Un écart trouvé un mois plus tard, rarement.', screens: ['/finance'], more: 'caisses' },
  { id: 'tip-frais', kind: 'tip', topic: 'decide', q: 'Comptez tous les frais avant d’acheter', a: 'Transport, chargement, séchage et eau perdue : additionnez-les avant de discuter du prix.', screens: ['/intelligence'], more: 'simulation' },
  { id: 'tip-synchro', kind: 'tip', topic: 'account', q: 'Synchronisez avant de partir et en rentrant', a: 'Vous partez avec les bons prix et budgets, et l’équipe voit vos achats le soir même.', screens: ['/synchronisation', '/personnel/mon-espace'], more: 'hors-connexion' },
];
