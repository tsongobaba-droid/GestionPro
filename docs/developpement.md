# Règles de développement et mise en production

## Installation

```bash
npm install
cp apps/mobile/.env.example apps/mobile/.env   # adresse du projet et clé publiable uniquement
npm run mobile
```

## Technologies

TypeScript strict, Expo SDK 58 et React Native (Android), expo-router, SQLite sur le téléphone, Supabase (PostgreSQL, Auth, stockage, fonctions Deno), Vitest. Node 22.18 ou plus récent.

## Variables et secrets

| Nom | Où | Secret |
|---|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | `apps/mobile/.env` | non |
| `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `apps/mobile/.env` | non : clé publiable, les règles RLS protègent les données |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | fonctions serveur, fournis par Supabase | **oui** |
| `DISPATCH_SECRET` | fonction `notify-dispatch` (`supabase secrets set`) | **oui** |
| Clé de sauvegarde | hors du dépôt, sur le poste d'administration | **oui** |

Aucune valeur secrète ne figure dans le dépôt : `secrets.test.mjs` le contrôle.

## Avant chaque envoi

```bash
npm run format:check && npm run lint && npm run typecheck && npm test
npm run test:db      # si la base change
npm run test:e2e     # si la synchronisation ou les droits changent
```

- TypeScript strict, sans `any` ni contrôle désactivé pour « faire passer » une compilation.
- Montants et poids : texte et `@cacao/core` (`dec`, `sumDecimals`, `totalsByCurrency`). Jamais `Number()` pour un calcul enregistré ou affiché comme total.
- Prettier s'applique aux modules partagés (`services`, `lib`, `core/net`, `core/money`). Les autres fichiers y passeront quand ils seront modifiés, pour garder un historique lisible.

## Tests

| Type | Où |
|---|---|
| Calculs et règles | `packages/core/test` |
| Base, droits, isolement, vitesse | `supabase/tests` (toujours annulés à la fin) |
| Gros volumes (base locale jetable) | `npm run test:volumes` |
| Parcours complets, hors connexion, conflits | `scripts/test-e2e.mjs` |
| Écrans avec données fictives | `npm run preview --workspace apps/mobile` |

## Branches et contrôles

- `main` reste toujours utilisable. Une évolution se fait sur une branche `fonction/…` ou `correction/…`, puis une *pull request*.
- `.github/workflows/verifications.yml` contrôle le format, les règles, les types, les tests, les dépendances, puis rejoue toutes les migrations sur une base vide.
- Rien n'est déployé automatiquement. À activer dans GitHub (Settings → Branches) : exiger ces contrôles avant une fusion.

## Environnements

| Environnement | Base | Données |
|---|---|---|
| Local | `supabase start` (Docker) ou aperçu | fictives |
| Test (GitHub) | base jetable créée à chaque contrôle | fictives |
| Développement | **à créer** : second projet Supabase | fictives |
| Production | projet Supabase actuel | réelles |

Tant que le projet de développement n'existe pas, `test:db` et `test:e2e` s'exécutent sur le projet actuel : les premiers sont annulés, les seconds suppriment ce qu'ils créent. **Créer le second projet avant d'accueillir de vrais clients.**

Procédure complète, version Android et retour arrière : [deploiement.md](deploiement.md).

## Changer la base

1. Ajouter une migration ; ne jamais modifier une migration déjà appliquée, ni la base à la main.
2. Ajouter ou compléter un test SQL.
3. Faire une sauvegarde : `npm run backup`.
4. Appliquer : `supabase db push --remote`.
5. Relancer `test:db` et `test:e2e`.

## Retour arrière

- **Application** : republier la version précédente (`git revert`, puis nouvelle construction).
- **Base** : écrire une migration inverse. Une suppression de colonne ou de données ne se rattrape que par une restauration ; ajouter d'abord, supprimer dans une version suivante.
- **Contrôle des requêtes** bloquant à tort : `alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';`
