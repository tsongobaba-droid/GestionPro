# Intégrations externes

Aucune intégration n'est simulée : tant qu'un service n'est pas configuré, l'application le dit. Les clés vont dans les secrets du serveur (`supabase secrets set`), jamais dans le code ni dans l'application.

| Service | État | Pour l'activer | Coût |
|---|---|---|---|
| Notifications sur téléphone | code prêt (Expo Push) | compte Expo, clé Firebase (Android) et construction de l'application | envoi gratuit chez Expo |
| SMS | non branché | compte prestataire, nom d'expéditeur autorisé en RDC, clé | par message |
| E-mail | à brancher | domaine vérifié chez Resend, SMTP dans Supabase | gratuit jusqu'à un certain volume |
| WhatsApp Business | non branché | compte Meta vérifié, numéro réservé, modèles de messages approuvés | par message ou conversation |
| Mobile Money | paiement déclaré puis vérifié à la main | contrat marchand (opérateur ou agrégateur), clés, adresse de confirmation | commission par paiement |
| Intelligence artificielle | aucune : calculs et règles transparents | choix du fournisseur, accord des clients sur les données envoyées | à l'usage |
| PDF | actif (`expo-print`, sur le téléphone) | rien | gratuit |
| Export pour Excel | actif (CSV) | rien | gratuit |
| Surveillance | actif, interne | rien | inclus |

Les tarifs changent : demander un devis à jour avant de s'engager.

## Points de branchement

- **Messages** : `supabase/functions/notify-dispatch`. Chaque envoi porte un canal et un prestataire ; ajouter un canal revient à écrire une fonction d'envoi qui rend « envoyé » ou « échec » avec la référence du prestataire.
- **Paiements** : `billing_payment_methods` (`kind = 'provider'`) et la référence unique `billing_payments.provider_ref`, qui empêche d'enregistrer deux fois la même confirmation. La confirmation du prestataire doit arriver sur une fonction serveur qui vérifie sa signature. Un paiement n'est jamais confirmé par le téléphone.
