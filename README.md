# CACAO PROFIT

Application mobile SaaS de gestion et d'aide à la décision pour le commerce du cacao — propriété de **KING TECH SOLUTIONS**.

## Structure

| Dossier | Contenu |
|---|---|
| `apps/mobile` | Application React Native + Expo (Expo Router, SQLite hors connexion) |
| `packages/core` | Règles et calculs métier purs (montants exacts, séchage, synchronisation) + tests |
| `supabase/migrations` | Schéma PostgreSQL versionné (tables, RLS, fonctions serveur) |
| `supabase/tests` | Tests de sécurité multi-entreprises (exécutés puis annulés) |
| `scripts` | Outils de développement |

## Commandes

```bash
npm install                 # dépendances (racine du dépôt)
npm test                    # tests unitaires
npm run typecheck           # vérification des types
npm run test:db             # tests de sécurité sur le projet Supabase lié (CLI supabase connectée)
npm run mobile              # démarre l'application (scanner le QR code avec Expo Go)
```

Configuration : copier `apps/mobile/.env.example` en `apps/mobile/.env`. **Aucun secret n'est versionné** ; seule la clé *publiable* Supabase est utilisée par l'application.
