# Architecture technique

## Vue d'ensemble

```
Téléphone (Expo / React Native)                    Supabase
┌─────────────────────────────┐                    ┌──────────────────────────────────┐
│ Écrans        src/app        │                    │ API → contrôle de chaque requête │
│ Services      src/services   │ ── HTTPS, JWT ───▶ │ Fonctions SQL : règles métier    │
│ Stores        src/<domaine>  │                    │ Tables : RLS par entreprise      │
│ SQLite + file d'attente      │ ◀── copies ─────── │ Tâches planifiées, fichiers      │
└──────────────┬──────────────┘                    └──────────────────────────────────┘
               └── @cacao/core : calculs et règles, sans téléphone ni réseau, entièrement testés
```

L'application est en modules, dans un seul dépôt. Il n'y a pas de micro-services : la taille du projet ne le justifie pas.

## Où écrire quoi

| Besoin | Emplacement |
|---|---|
| Afficher, saisir | `apps/mobile/src/app` (écrans) et `src/ui` (composants communs) |
| Lire ou écrire sur le serveur | `src/services` ou le `store.ts` / `api.ts` du domaine. ESLint refuse `lib/supabase` dans un écran |
| Calculer un montant, un poids, un taux | `packages/core` |
| Règle qui protège les données | fonction SQL et règle RLS, dans une migration |

Services du cahier des charges et leur emplacement :

| Service | Module |
|---|---|
| Auth | `services/account.ts`, `auth/` |
| Company | `services/company.ts`, `team/` |
| Supplier, Purchase | `purchases/` |
| Drying, Stock, Transport | `drying/`, `stock/` |
| Sales, Finance | `sales/`, `finance/` |
| Employee | `services/staff.ts`, `staff/` |
| Intelligence, analyses | `intelligence/`, `analytics/`, `services/analysis.ts` |
| Notification, Subscription | `notifications/`, `billing/` |
| Assistance, aide | `services/support.ts`, `support/`, `core/help` |
| Fichiers | `services/files.ts` |

## Échanges avec le serveur

- **Délais** (`core/net/timeout.ts`) : 20 s pour une lecture, 45 s pour une fonction ou une écriture, 120 s pour un fichier. Au-delà, un message clair est affiché.
- **Nouvelles tentatives** : les lectures sont refaites par supabase-js. Une écriture n'est **jamais** renvoyée automatiquement, sauf par la file hors connexion, dont chaque opération porte un identifiant unique : un renvoi est reconnu et ignoré.
- **Erreurs** : `friendlyError` traduit les messages techniques. Les refus métier arrivent déjà en français.
- **Écran en panne** : `ErrorScreen` affiche une explication et signale la panne avec `lib/report-error.ts`.

## Hors connexion

| État | Sens |
|---|---|
| En attente | enregistré sur le téléphone, pas encore envoyé |
| Synchronisé | confirmé par le serveur |
| Rejeté | refusé par le serveur, motif affiché, rien n'a été écrit |
| Conflit | une décision humaine est nécessaire |

Le serveur traite chaque opération dans une transaction et recalcule les montants. Les stocks et les caisses sont verrouillés pendant l'écriture. Une modification importante n'est jamais écrasée en silence. Sur un téléphone partagé, la file de chaque personne reste séparée.

Les étapes d'un envoi : l'écran écrit dans SQLite et dans la file (`outbox`) en une transaction ; `sync_push` reçoit les opérations dans l'ordre de leurs dépendances ; le serveur vérifie droits et règles, écrit, puis renvoie le résultat de chacune ; le téléphone recharge ensuite les copies utiles.

## Fonctions serveur (Deno)

| Fonction | Rôle |
|---|---|
| `manage-users` | créer un compte, réinitialiser un mot de passe, inviter ; vérifie les droits de la personne qui demande |
| `notify-dispatch` | envoyer les notifications en attente ; appelée avec un secret |

## Base de données

Liste complète des tables, accès et fonctions : [base-de-donnees.md](base-de-donnees.md).

- Toute table a une clé primaire, une règle d'accès et des liaisons indexées ; montants et poids en `numeric`, jamais en nombre approximatif. `supabase/tests/015_architecture.sql` échoue si une nouvelle table l'oublie.
- **Règles d'accès rapides** : les entreprises, dépôts et acheteurs autorisés sont calculés **une fois par requête** (`app.my_companies`, `app.my_depots`, `app.my_supervised`), puis comparés aux lignes. Écrire `company_id in (select app.my_companies('sales.read'))`, et non `app.has_permission(company_id, 'sales.read')`, qui serait recalculé à chaque ligne. Mesure avec 4 000 achats : 4,7 s avant, 5 ms après, pour la liste d'un acheteur.
- Les tables « filles » (paiements, lignes de lot…) suivent leur opération principale.
- Les téléphones ne chargent que des périodes et des nombres de lignes limités ; les totaux viennent de fonctions SQL.

## Surveillance

Espace KING TECH → Sécurité → *Alertes techniques* : pannes de l'application, tâches planifiées en échec, erreurs de synchronisation, notifications non remises, paiements à vérifier, requêtes lentes, taille de la base. Les pannes sont regroupées, nettoyées des numéros, adresses et montants, et effacées après 90 jours. Aucun outil extérieur ne reçoit de données.

## Évolutions prévues

Un produit agricole, une zone ou une formule est une donnée. Une devise demande d'étendre `currency_code` et `core/money`. Une langue se traduit à partir de `npm run i18n:extract`. Une nouvelle fonction se déclare dans `core/navigation`, avec sa permission dans `core/permissions/catalog.ts`.
