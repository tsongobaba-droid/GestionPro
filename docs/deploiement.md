# Déploiement, version Android et retour arrière

## Ordre d'une mise en production

1. **Valider** : `format:check`, `lint`, `typecheck`, `test`, `test:db`, `test:e2e`, puis contrôles GitHub verts.
2. **Sauvegarder** : `npm run backup`. Ne pas continuer si elle échoue.
3. **Base** : `supabase db push --remote`. Les migrations ajoutent, elles ne suppriment pas ; les anciennes versions de l'application doivent continuer à fonctionner.
4. **Fonctions serveur**, si elles ont changé : `supabase functions deploy`.
5. **Vérifier** : `test:db`, `test:e2e`, puis KING TECH → Sécurité → Alertes techniques.
6. **Application** : construire, installer sur un téléphone de test, faire un achat hors connexion puis l'envoyer.
7. **Annoncer** : KING TECH → Versions → Nouvelle version (nouveautés, lien, « Publiée »).
8. **Surveiller** 48 heures : pannes, refus de synchronisation, requêtes lentes.

## Version Android

Il faut un compte Expo. Depuis `apps/mobile` :

```bash
npx eas-cli login
npx eas-cli init                                  # une seule fois : crée le projet Expo
npx eas-cli build --platform android --profile preview      # APK à installer directement
npx eas-cli build --platform android --profile production   # AAB pour Google Play
```

- **Variables** : `.env` n'est pas envoyé. Enregistrer `EXPO_PUBLIC_SUPABASE_URL` et `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` avec `npx eas-cli env:create`, dans les environnements `preview` et `production`. Jamais de clé secrète : tout ce qui commence par `EXPO_PUBLIC_` est lisible dans l'application.
- **Numéros** : augmenter `version` dans `app.json` à chaque livraison (c'est elle que compare l'avis de mise à jour). Le numéro interne Android augmente seul en production.
- **Signature** : Expo crée la clé à la première construction. En télécharger une copie (`npx eas-cli credentials`) et la garder hors du dépôt : sans elle, aucune mise à jour d'un APK déjà installé.
- **Autorisations** : Internet, appareil photo (reçus), empreinte, vibration, et photos sur les anciens Android. Le micro et l'affichage par-dessus les autres applications sont bloqués ; la sauvegarde Android est coupée, car la base locale est chiffrée avec une clé propre au téléphone.
- **Google Play** : demande un compte développeur payant, les textes légaux relus et une fiche de confidentialité. Rien n'est publié à ce jour.

### Essais sur chaque téléphone

Installation neuve · mise à jour par-dessus l'ancienne version avec des opérations non envoyées · connexion · achat hors connexion, fermeture, réouverture, envoi · photo d'un reçu · impression ou partage PDF · empreinte · petit écran et Android ancien.

## Éléments de production

| Élément | État |
|---|---|
| Base, comptes, fichiers | Projet Supabase actuel |
| Base de développement séparée | **À créer** avant les premiers clients |
| E-mails | Envoi à configurer (domaine vérifié), puis réactiver la confirmation d'adresse |
| Notifications dans l'application | En service |
| Notifications push sur le téléphone | **Non branchées** : compte Expo et clé Firebase nécessaires |
| Paiement d'abonnement | Manuel avec preuve ; aucun prestataire automatique |
| Sauvegardes | Script chiffré quotidien, voir `README.md` |

## Retour arrière

- **Application** : reconstruire la version stable avec un numéro **supérieur** (Android refuse d'installer un numéro plus petit), puis l'annoncer.
- **Base** : écrire une migration inverse. Une perte de données demande une restauration.
- **Fonctions accélérées** (`20270103000001`) : seul leur contrôle des droits a été réécrit ; recréer la version des migrations précédentes suffit.

## Gros volumes

`npm run test:volumes` crée 10 000 achats, 50 000 mouvements et 10 000 paiements dans la base **locale jetable**, mesure les écrans et échoue au-delà de 2 secondes. Il tourne aussi à chaque contrôle GitHub. C'est un scénario de charge, pas une garantie de capacité.
