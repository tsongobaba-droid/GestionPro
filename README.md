# CACAO PROFIT

Application mobile SaaS de gestion et d'aide à la décision pour le commerce du cacao — propriété de **KING TECH SOLUTIONS**.

## Structure

| Dossier | Contenu |
|---|---|
| `apps/mobile` | Application React Native + Expo (Expo Router, SQLite hors connexion) |
| `packages/core` | Règles et calculs métier purs (montants exacts, séchage, synchronisation) + tests |
| `supabase/migrations` | Schéma PostgreSQL versionné (tables, RLS, fonctions serveur) |
| `supabase/functions` | Fonctions serveur (ex. `manage-users` : création de comptes par téléphone, réinitialisation d'accès) |
| `supabase/tests` | Tests de sécurité multi-entreprises (exécutés puis annulés) |
| `scripts` | Outils de développement |

## Commandes

```bash
npm install                 # dépendances (racine du dépôt)
npm test                    # tests unitaires
npm run typecheck           # vérification des types
npm run test:db             # tests de sécurité sur le projet Supabase lié (CLI supabase connectée)
npm run test:e2e            # tests de bout en bout contre Supabase (données créées puis supprimées)
npm run mobile              # démarre l'application (scanner le QR code avec Expo Go)
```

Configuration : copier `apps/mobile/.env.example` en `apps/mobile/.env`. **Aucun secret n'est versionné** ; seule la clé *publiable* Supabase est utilisée par l'application.

## Sécurité des accès (Prompt 3)

- Permissions détaillées par module (`public.permissions`), regroupées en rôles ; 7 rôles de départ copiés dans chaque entreprise, rôles personnalisés possibles.
- **Toutes les permissions sont vérifiées côté serveur** (RLS + fonctions `app.has_permission`). L'application ne fait que masquer ce qui n'est pas autorisé.
- Anti-élévation de privilèges : on n'attribue que des droits que l'on possède, on ne gère que des membres moins puissants que soi, personne ne modifie son propre accès, le rôle Propriétaire est intouchable.
- Entreprise suspendue ou abonnement expiré : **lecture seule**, aucune donnée supprimée.
- Les acheteurs sans e-mail se connectent avec leur **numéro de téléphone**.

Déploiement de la fonction serveur : `supabase functions deploy manage-users --use-api --no-verify-jwt` (le jeton de l'appelant est vérifié dans la fonction).
