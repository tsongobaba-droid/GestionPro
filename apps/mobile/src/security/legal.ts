/**
 * Politique de confidentialité et conditions d'utilisation (Prompt 14 §13).
 * PROJET DE TEXTE : à faire relire par un juriste avant la mise en vente. Changer LEGAL_VERSION à chaque modification.
 */
export const LEGAL_VERSION = '2026-12';
export type LegalDoc = 'privacy' | 'terms';
export const LEGAL: Record<LegalDoc, { title: string; sections: { title: string; text: string }[] }> = {
  privacy: {
    title: 'Politique de confidentialité',
    sections: [
      { title: 'Qui sommes-nous ?', text: 'CACAO PROFIT est un service de KING TECH SOLUTIONS. KING TECH SOLUTIONS fournit l’application et en assure l’administration technique.' },
      { title: 'À qui appartiennent les données ?', text: 'Les achats, stocks, ventes, fournisseurs et finances que vous enregistrez appartiennent à votre entreprise. Ils ne servent jamais à alimenter les résultats d’une autre entreprise.' },
      { title: 'Ce que nous collectons', text: 'Votre nom, votre e-mail ou téléphone, votre rôle, les opérations que vous enregistrez, les documents que vous ajoutez, et des informations techniques de sécurité : appareil utilisé, date de connexion, adresse Internet, actions importantes.' },
      { title: 'Pourquoi', text: 'Pour faire fonctionner le service, synchroniser vos opérations, protéger les comptes, gérer l’abonnement et retrouver l’origine d’une erreur. Vos données ne sont ni vendues, ni utilisées pour de la publicité.' },
      { title: 'Qui peut les voir', text: 'Les personnes que votre entreprise autorise, chacune selon son rôle. KING TECH SOLUTIONS voit les informations commerciales de l’abonnement et des données techniques, pas vos achats ni vos finances. Un accès de support demande l’accord du propriétaire, il est limité dans le temps et journalisé.' },
      { title: 'Où sont-elles', text: 'Sur les serveurs de notre hébergeur Supabase, avec des échanges chiffrés (HTTPS), et en copie sur votre téléphone pour travailler sans Internet. Pour envoyer une notification sur votre téléphone, son contenu passe par le service d’Expo.' },
      { title: 'Combien de temps', text: 'Tant que le compte existe. L’expiration de l’abonnement ne supprime rien. Après une demande de suppression, certains documents financiers et les sauvegardes peuvent être conservés le temps exigé par la loi.' },
      { title: 'Vos droits', text: 'Le propriétaire peut exporter toutes les données, demander une correction, la fermeture du compte ou la suppression des données, dans Gestion → Sécurité → Mes données.' },
      { title: 'En cas d’incident', text: 'Si un incident de sécurité touche vos données, KING TECH SOLUTIONS informe les personnes concernées dans les meilleurs délais.' },
    ],
  },
  terms: {
    title: 'Conditions d’utilisation',
    sections: [
      { title: 'Le service', text: 'CACAO PROFIT aide à gérer l’achat, le séchage, le stock, la vente et les finances du cacao. Les simulations et estimations sont des aides à la décision : elles ne garantissent ni un prix, ni un rendement, ni un bénéfice.' },
      { title: 'Votre compte', text: 'Gardez votre mot de passe secret et ne partagez pas votre compte. Prévenez votre responsable dès qu’un téléphone est perdu ou volé, pour que l’appareil soit révoqué.' },
      { title: 'Vos responsabilités', text: 'L’entreprise est responsable de l’exactitude des informations saisies, des personnes qu’elle autorise et du respect des lois applicables à son activité.' },
      { title: 'Abonnement', text: 'Un abonnement couvre toute l’entreprise. Il est activé après confirmation du paiement. À l’échéance et après la période de tolérance, l’espace passe en consultation seule. Rien n’est supprimé pour cette raison.' },
      { title: 'Disponibilité', text: 'Nous faisons le nécessaire pour que le service reste disponible et sauvegardé, sans pouvoir garantir une absence totale d’interruption. L’application continue à enregistrer vos opérations sans Internet et les envoie ensuite.' },
      { title: 'Usages interdits', text: 'Il est interdit de tenter d’accéder aux données d’une autre entreprise, de contourner les limites de la formule ou de perturber le service.' },
      { title: 'Fin du service', text: 'Le propriétaire peut exporter ses données et demander la fermeture du compte à tout moment.' },
    ],
  },
};
