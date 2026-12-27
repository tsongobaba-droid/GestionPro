# CACAO PROFIT

Application mobile SaaS de gestion et d'aide à la décision pour le commerce du cacao — propriété de **KING TECH SOLUTIONS**.

## Documentation

| Pour | Document |
|---|---|
| Utiliser l'application | [Manuel](docs/manuel-utilisation.md), [formation](docs/formation.md) |
| Comprendre le code | [Architecture](docs/architecture.md), [base de données](docs/base-de-donnees.md), [intégrations](docs/integrations.md) |
| Développer et livrer | [Développement](docs/developpement.md), [déploiement](docs/deploiement.md), [maintenance et assistance](docs/maintenance.md) |

## Structure

| Dossier | Contenu |
|---|---|
| `apps/mobile` | Application React Native + Expo (Expo Router, SQLite hors connexion) |
| `packages/core` | Règles et calculs métier purs (montants exacts, séchage, synchronisation) + tests |
| `supabase/migrations` | Schéma PostgreSQL versionné (tables, RLS, fonctions serveur) |
| `supabase/functions` | Fonctions serveur (ex. `manage-users` : création de comptes par téléphone, réinitialisation d'accès) |
| `supabase/tests` | Tests de sécurité multi-entreprises (exécutés puis annulés) |
| `scripts` | Outils de développement |
| `docs` | [Architecture](docs/architecture.md), [règles de développement et mise en production](docs/developpement.md), [intégrations](docs/integrations.md) |

## Commandes

```bash
npm install                 # dépendances (racine du dépôt)
npm test                    # tests unitaires
npm run typecheck           # vérification des types
npm run lint                # règles de qualité
npm run format:check        # mise en forme des modules partagés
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

## Séchage et lots (Prompt 5)

Règles implémentées dans `packages/core/src/drying/` (testées dans `test/prompt5.test.ts`)
et revérifiées par le serveur (`supabase/migrations/20261222000001_drying_lots.sql`) :

| Calcul | Formule |
|---|---|
| Quantité d'un lot | Σ quantités affectées (un achat peut être réparti sur plusieurs lots, jamais au-delà de son poids net) |
| Humidité moyenne pondérée | Σ(Poids × Humidité) / Poids total |
| Poids final théorique | Poids initial × (100 − Humidité initiale) / (100 − Humidité cible) |
| Perte réelle | Poids initial − Poids final réel ; taux = Perte / Poids initial × 100 ; rendement = Poids final / Poids initial × 100 |
| Coût du kg sec | (Σ quantité affectée × prix unitaire de l'achat + autres coûts du lot) / poids sec, par devise |

- Humidité initiale retenue : mesure collective la plus récente, sinon moyenne pondérée des
  mesures individuelles du jour le plus récent (les autres jours ne sont pas mélangés), sinon
  estimation à partir de l'humidité notée aux achats. La provenance est toujours affichée.
- Le poids théorique suppose la conservation de la matière sèche : ce n'est pas la perte réelle.
- La perte réelle n'est connue que pour le lot entier ; une répartition par fournisseur est
  seulement une estimation (au prorata du poids), présentée comme telle.
- Le prix d'achat n'est jamais ressaisi comme coût du lot (pas de double comptabilisation).
- Permissions : `drying.read`, `drying.manage`, `drying.close`, `drying.costs` ; accès limité aux dépôts affectés.

## Stocks, transferts et transports (Prompt 6)

Le stock n'est jamais une valeur saisie à la main : c'est la somme du **journal des
mouvements** (`stock_movements`), qui ne se modifie ni ne se supprime. Une erreur se corrige
par un mouvement de régularisation tracé.

| État | Entre par | Sort par |
| --- | --- | --- |
| Humide | achat validé avec dépôt, retour | mise en lot de séchage, sortie |
| En séchage | affectation à un lot | fin du séchage (poids sec + perte) |
| Sec | fin du séchage, réception de transfert | vente, transport, perte, départ de transfert |
| Transit | départ d'un transfert | réception, clôture de l'écart |

- Chaque kilo n'est compté que dans un seul état : pas de double comptage.
- Disponible = stock − réservations. Aucune sortie ne peut dépasser le disponible (vérifié
  par le serveur, sous verrou, même pour des envois hors connexion simultanés).
- Transfert : demande → validation (`stock.validate`) → préparation → départ (stock en
  transit) → réception (éventuellement partielle) → clôture. Un écart doit être motivé et
  décidé : perte, réclamation au transporteur ou retour.
- Transport : véhicule, chauffeur, poids départ/arrivée, coûts. Le coût est affecté à un
  achat, un lot, un transfert ou un client, jamais deux fois à la même opération ; affecté
  à un lot, il s'ajoute au coût du lot.
- Inventaire : le comptage ne change pas le stock ; la validation crée les régularisations.
- Valorisation : coût moyen pondéré **par devise d'origine** (USD et FC séparés, aucune
  conversion) : achats entrés pour l'humide, coût complet des lots séchés pour le sec.
- Permissions : `stock.read`, `stock.entries`, `stock.exits`, `stock.transfers`,
  `stock.inventory`, `stock.validate`, `stock.value`, `transport.manage` ; chaque action
  est limitée aux dépôts affectés à l'utilisateur.

## Ventes, clients et livraisons (Prompt 7)

Une **commande** n'est jamais une vente : elle peut seulement réserver du stock une fois
confirmée. Le cacao sort du stock à la **validation de la vente** (mouvement `sale_out`),
jamais à la livraison, pour ne pas le compter deux fois.

- Client : code automatique `CLI-…`, type, coordonnées, devise, délai de paiement, limite de
  crédit, statut (un client suspendu ne peut plus acheter). Création possible hors connexion.
- Prix de vente : indicatif, habituel, exceptionnel ou négocié, selon qualité, état,
  humidité, zone, client, quantité, période et devise. La règle la plus précise s'applique ;
  le prix appliqué est **figé** sur la vente.
- Vente : brut = quantité × prix ; net = brut − remise + frais facturés. Le transport à la
  charge de l'entreprise n'est pas facturé : il entre dans la marge. Avant validation, le
  serveur vérifie client, stock disponible (sous verrou), prix de référence et limite de
  crédit (sinon `sales.validate`). Une vente qui ne passe pas reste en **brouillon avec le
  motif** : elle n'est jamais confirmée en silence, même envoyée hors connexion.
- Paiements : plusieurs versements et modes, liés à un compte de caisse, reçu `REC-…`,
  jamais au-delà du solde ; même identifiant renvoyé = aucun double encaissement.
- Créances : créées automatiquement quand le solde reste dû ; non échue, partielle, réglée,
  en retard ou en litige ; relances et ancienneté (0, 1–30, 31–60, 61–90, 90+ jours).
- Livraisons : partielles possibles, écart de réception obligatoirement motivé (reste livré
  plus tard ou litige). Bon de livraison `LIV-…`.
- Retours : restent hors stock jusqu'à la décision d'un responsable (réintégration,
  quarantaine, nouvelle vérification, perte, remboursement ou avoir `AVO-…`).
- Marge : CA net (avoirs déduits) − coût de revient des kilos vendus (coût complet des lots,
  sinon coût moyen figé à la vente) − coûts directs. Estimée tant que les coûts ou la
  livraison ne sont pas définitifs, réelle ensuite ; jamais calculée si le coût est inconnu.
- Documents (PDF avec logo, partage) : facture, bon de commande, bon de livraison, reçu
  (provisoire hors connexion), relevé de compte client, avoir. Rapports en PDF ou CSV (Excel).
- Permissions : `sales.read`, `sales.create`, `sales.validate`, `customers.manage`,
  `sales.prices`, `sales.payments`, `sales.deliveries`, `sales.margins`.

## Finance et trésorerie (Prompt 8)

- **Comptes** : caisses, comptes bancaires et Mobile Money, chacun dans une seule devise (FC ou USD), avec code, responsable,
  emplacement, solde d'ouverture et seuil d'alerte. Le solde n'est jamais saisi : il est calculé
  (ouverture + mouvements). Aucun identifiant ni mot de passe bancaire n'est stocké.
- **Grand livre unique** (`app.account_ledger`) : paiements fournisseurs, avances, encaissements clients et mouvements
  financiers sont lus à leur source, jamais recopiés, donc pas de double comptage.
- **Recettes et dépenses** par catégorie (système et personnalisées). Une entrée d'argent n'est pas un chiffre d'affaires.
  Une dépense non payée est une dette et ne touche pas la trésorerie. Au-delà du seuil, une dépense attend sa validation.
  Les catégories tenues par d'autres modules (achats, ventes, emprunts) sont refusées en saisie manuelle.
- **Multi-devise** : la devise d'origine et le taux du jour sont conservés sur chaque paiement ; rien n'est recalculé.
- **Transferts internes** : ni recette ni dépense ; les frais deviennent une dépense financière séparée.
- **Dettes, autres créances, prêts accordés, emprunts** : échéances, remboursements partiels, capital séparé des intérêts.
  Les fonds propres ne se remboursent pas. Une avance fournisseur peut être remboursée en argent (recette liée à l'avance).
- **Clôture de caisse** : solde théorique contre solde compté, écart justifié, validation par un responsable (recalcul
  serveur). La clôture validée est figée, l'écart est régularisé par un mouvement tracé, la période devient non modifiable.
- **Rapprochement bancaire**, **compte de résultat** par devise (prévisionnel / provisoire / réalisé),
  **tableau de bord** filtrable, **alertes** et **14 rapports** (PDF / Excel).
- **Hors connexion** : opérations `finance.*` par la file d'envoi (identifiant unique, pas de doublon). Les soldes locaux
  sont marqués « provisoire ». Une sortie qui rend un solde négatif est enregistrée mais signalée en conflit.
- Tests : `supabase/tests/007_finance.sql` et `packages/core/test/prompt8.test.ts`.

## Personnel et acheteurs (Prompt 9)

- **Employés** : fiche complète (fonction, contrat, salaire, dépôt, zone, responsable, statut actif / suspendu / inactif),
  avec ou sans accès à l'application. Un **acheteur** est toujours relié à un compte ; son prix maximum devient une règle
  de prix qui lui est propre (au-delà : blocage, avertissement ou autorisation exceptionnelle selon la politique de l'entreprise).
- **Zones** : affectation permanente ou temporaire, une ou plusieurs zones selon le réglage, historique conservé.
  Les achats gardent la zone réellement utilisée.
- **Budget attribué ≠ argent remis ≠ dépense** : le budget est une autorisation ; la remise de fonds (`buyer_funds`) sort
  de la caisse sans être une charge. **À justifier = reçu − (achats payés + avances + dépenses validées) − retourné.**
- **Dépenses des acheteurs** (transport, carburant, repas…) : déclarées hors connexion, validées ou rejetées par un
  responsable ; un dépassement de budget exige le droit « Approuver un dépassement ».
- **Commissions et primes** configurables (par kg, par tonne, volume, respect du prix, qualité, objectif, plafond) :
  calculées → validées → payées par la **fiche de paie** (dépense « salaires » réglée dans Finance).
- **Objectifs et performances** : objectifs par jour / semaine / mois ramenés à la période, score sur 6 critères
  (jamais la quantité seule), classement. **Alertes** neutres et configurables, **tableau de bord** et **11 rapports**.
- **Espace acheteur** sur le téléphone, hors connexion ; un acheteur ne voit jamais les données d'un autre acheteur.
- Tests : `supabase/tests/008_staff.sql` et `packages/core/test/prompt9.test.ts`.

## Tableau de bord et analyses (Prompt 10)

Aucune nouvelle saisie : tout est lu dans les achats, le séchage, les stocks, les ventes, la finance et le personnel.

- **Tableau de bord général** (tuile « Tableau de bord ») : achats, séchage, stocks, ventes, finance et rentabilité de
  la période. Filtres : période (aujourd'hui, semaine, mois, trimestre, année, période personnalisée…), dépôt, zone,
  acheteur, fournisseur, client, lot, qualité et devise.
- **Analyses détaillées** : achats, séchage et rendement, stocks, ventes, finance, rentabilité, acheteurs et zones,
  avec des graphiques simples et un accès direct aux opérations (lot, client, dépôt, transfert…).
- **Formules** (les mêmes dans `packages/core/src/analytics` et dans la base) :
  - prix moyen = montant total ÷ kg (moyenne **pondérée**, jamais la moyenne des prix) ;
  - rendement = Σ poids sec réel ÷ Σ poids humide initial (lots terminés, pondéré par les volumes) ;
  - coût du kg sec = coût total du lot (achats affectés + frais) ÷ poids sec réel ;
  - marge brute = chiffre d'affaires net − coût des kg vendus ; résultat = marge − charges d'exploitation − charges financières.
- **Toujours distingués** : kg achetés / kg secs, stock physique / disponible, chiffre d'affaires / bénéfice,
  recettes / encaissements, dépenses engagées / payées, résultat estimé (lot ouvert) / réel (lot clôturé) / prévisionnel.
- **Lot mélangé** : aucune perte ni marge n'est attribuée à un fournisseur quand son cacao est mélangé à celui d'autres.
- **FC et USD jamais additionnés** ; sans taux de change enregistré, la valeur convertie est « non disponible ».
- **Fiabilité** : chaque chiffre porte un statut (confirmé, estimé, provisoire, incomplet, non disponible) ; contrôles de
  cohérence (stock négatif, paiement au-delà du dû, achat sans dépôt, lot sans poids final, transfert non reçu…).
- **12 indicateurs** documentés (définition, formule, source, évolution, objectif et seuils), **comparaison de deux
  périodes** sans pourcentage trompeur, **alertes** neutres et configurables, **13 rapports** en PDF et Excel.
- Permissions : « Consulter le tableau de bord » (`reports.dashboard`) et « Régler les indicateurs »
  (`analytics.settings`) ; la finance et la rentabilité demandent en plus `reports.financial` ou `finance.read`.
- Tests : `supabase/tests/009_analytics.sql` et `packages/core/test/prompt10.test.ts`.

## CACAO PROFIT Intelligence (Prompt 11)

Tuile « Intelligence » : calculer **avant** d'acheter, avec les données déjà saisies (aucune nouvelle saisie).

- **Hors connexion** (📴) : rentabilité avant achat, rendement, prix maximum, prix de vente, scénarios A/B/C, risques,
  seuil de rentabilité et comparaison d'offres. Les simulations s'enregistrent sur le téléphone et partent à la
  synchronisation (opérations `simulation.save` et `simulation.decision`). Le contexte historique (rendement corrigé,
  prix de vente moyen, trésorerie si autorisé) est copié à chaque synchronisation.
- **Connexion nécessaire** (🌐) : zones, fournisseurs, capacité d'achat, assistant, historique et rapports.
- **Formules** (dans `packages/core/src/intelligence`, testées avec des résultats connus) :
  - poids sec théorique = poids humide × (100 − humidité initiale) ÷ (100 − humidité cible) ; 1 000 kg à 12 % → 8 % = 956,52 kg ;
  - estimation corrigée = poids théorique × (Σ poids réel ÷ Σ poids théorique de vos lots terminés), seulement à partir de 3 lots ;
  - coût du kg sec = (achat + frais) ÷ kg secs ; bénéfice = chiffre d'affaires − coût total ;
  - prix maximum = (chiffre d'affaires prévu − autres coûts − bénéfice minimum) ÷ kg humides (exemple du cahier : 3,95) ;
  - seuil : quantité minimale = coûts fixes ÷ (prix − coût variable du kg).
- **Jamais inventé** : une donnée absente reste « non disponible » ; un risque sans donnée n'est pas évalué ; un
  fournisseur avec moins de 3 livraisons n'est pas noté ; une zone avec moins de 3 lots n'est pas désignée meilleure.
- **Capacité d'achat** par devise : disponible (caisses, banques, Mobile Money) − engagé (dettes ≤ 30 jours, budgets des
  acheteurs, dépenses en attente, engagements) ; les créances clients ne sont jamais comptées comme argent disponible.
- **Assistant** : moteur interne déterministe (aucune clé d'IA externe) ; réponses séparées en faits, estimations,
  recommandations et données manquantes, selon les droits de l'utilisateur ; questions journalisées.
- **Recommandations** (acheter, négocier, refuser, vérifier l'humidité ou la qualité, comparer une zone…) avec raison,
  données, hypothèses, confiance et risques. Elles ne déclenchent jamais d'achat ni de paiement.
- **Sécurité** : simulations privées par défaut (partage volontaire), isolement des entreprises, analyses sensibles
  journalisées (`intelligence_queries`). Permissions `intelligence.simulate`, `intelligence.analyses`, `intelligence.recommendations`.
- **9 rapports** en PDF et Excel. Tests : `supabase/tests/010_intelligence.sql` et `packages/core/test/prompt11.test.ts`.

## Notifications, alertes et rappels (Prompt 12)

Tuile « 🔔 Notifications » sur l'accueil, avec le nombre de messages non lus et un bouton rouge si une alerte critique attend.

- **Créées par le serveur** à partir des opérations réelles. Il y a deux sources :
  - des déclencheurs, qui réagissent tout de suite : achat (même saisi hors ligne puis synchronisé), prix au-dessus du maximum, paiement partiel, annulation, lot, séchage terminé, rendement bas, transfert à réceptionner, écart de poids, encaissement, grosse dépense, écart de clôture, budget presque épuisé ou dépassé, fonds remis, changement de rôle ou de permissions, nouvel appareil ;
  - un contrôle régulier, lancé à chaque synchronisation (au plus tous les ¼ h) et **toutes les heures par pg_cron**. Il surveille les créances échues, les dettes et échéances de prêt, les avances anciennes, les soldes faibles, les stocks faibles ou négatifs, les retards de transfert, les séchages trop longs, les poids finaux non saisis, les justificatifs en attente et l'abonnement qui expire.

  La liste complète des règles est dans `packages/core/src/notifications` (`NOTIFICATION_RULES`) et dans l'écran « Règles ».
- **Destinataires** choisis selon les permissions, les dépôts et les zones affectés. Un acheteur ne voit jamais les opérations d'un autre acheteur. Le magasinier reçoit les alertes de **ses** dépôts. Les informations financières ne vont qu'aux personnes autorisées. Les entreprises sont strictement isolées.
- **Pas de doublon** :
  - une situation ouverte est regroupée (compteur), et la base garantit l'unicité ;
  - les rappels sont espacés : 24 h, puis 48 h, puis 96 h, au maximum une fois par semaine ;
  - une situation importante non réglée après 72 h est **transmise à la direction**, une seule fois ;
  - une situation qui disparaît est résolue automatiquement.
- **Actions**, possibles même hors connexion (opération `notification.update`, jamais appliquée deux fois) : lue, tout lire, accusé de réception, reporter, archiver, résoudre. **Lire n'est pas résoudre.**
- **Préférences** de chacun : catégories, sonnerie du téléphone selon la priorité, heures calmes. Une alerte critique de sécurité est toujours conservée. L'entreprise règle les délais, les rappels, l'escalade, les catégories et les canaux (permission `notifications.settings`).
- **Commentaires** sur les achats, lots, ventes, transferts, dépenses… (opération `comment.create`) : commentaire, observation, demande de justification ou de validation, différence de poids. Seules les personnes qui voient l'opération les lisent et en sont prévenues.
- **Envois et historique** :
  - Sur le téléphone, l'envoi passe par la fonction serveur `supabase/functions/notify-dispatch` (Expo Push), protégée par le secret `DISPATCH_SECRET`. Elle doit être déployée et nécessite la version installée de l'application : Expo Go ne reçoit pas ces notifications.
  - SMS, e-mail et WhatsApp sont prêts, mais **aucun prestataire n'est supposé**. Sans prestataire, l'envoi est noté « Échec : aucun prestataire configuré ».
  - Statuts possibles : en attente, envoyé, confirmé, échec, nouvelle tentative (5 essais espacés). Un envoi n'est jamais marqué « confirmé » sans confirmation du prestataire.
- Tests : `supabase/tests/011_notifications.sql` (10 scénarios du cahier) et `packages/core/test/prompt12.test.ts`.

## Abonnements, tarifs et paiements (Prompt 13)

Deux espaces séparés : **Gestion → 💎 Abonnement** pour les clients, et **Gestion → 👑 KING TECH** pour les administrateurs de KING TECH SOLUTIONS (table `platform_admins`).

- **Formules** Starter, Business et Premium (plus l'essai), modifiables sans toucher au code : prix en USD et en FC (mensuel, trimestriel, semestriel, annuel), limites, fonctionnalités, conditions. **Aucun prix n'est fourni par défaut** : tant qu'aucun prix n'est fixé, personne ne peut souscrire.
- **Un abonnement par entreprise** (ou compte individuel). Les employés et acheteurs sont couverts et ne paient rien.
- **Contrôle côté serveur** : `app.has_permission_for` vérifie le rôle **et** la formule ; des déclencheurs bloquent le dépassement des limites (utilisateurs, dépôts, zones, achats du mois) avec un message clair. Les limites et fonctionnalités modifiées s'appliquent tout de suite ; le **prix souscrit reste figé** (`billing_subscriptions`) et chaque changement de tarif est historisé.
- **Paiements** : le client déclare son paiement (référence, preuve facultative) ; il reste « en attente » jusqu'à la vérification d'un administrateur. Une commande ne peut avoir qu'un paiement en cours, une référence ne sert qu'une fois, une confirmation n'agit qu'une fois, et personne ne confirme un paiement qu'il a déclaré lui-même.
- **Renouvellement** payé à l'avance : l'échéance est prolongée, aucun jour perdu. Un changement de formule démarre une nouvelle période (les jours restants ne sont pas reportés).
- **Échéances** (tâche pg_cron `cacao-billing-scan`, chaque heure) : actif ou essai → tolérance (7 jours par défaut) → consultation seule. **Aucune donnée n'est supprimée.**
- **Promotions** : pourcentage ou montant fixe, dates, durées et formules concernées, maximum d'utilisations, premier abonnement seulement, une fois par client.
- **Factures et reçus** numérotés (`FAC-2026-00001`, `REC-2026-00001`), en PDF, ni modifiables ni supprimables après émission.
- **Tableau de bord** : encaissé (paiements confirmés), en attente et remboursé sont toujours séparés. MRR et ARR = prix souscrits des abonnements actifs, pas de l'argent encaissé. Taux de renouvellement = périodes payées échues et suivies d'une autre période payée ; taux de résiliation = périodes échues non renouvelées après la tolérance.
- **Confidentialité** : KING TECH ne voit que les données commerciales. Aucune fonction ne lui ouvre les achats, stocks, ventes ou finances des clients.

**Brancher un prestataire de paiement (non fait, rien n'est simulé).** Il faut un contrat avec le prestataire, ses clés (à placer dans les secrets Supabase, jamais dans le code) et sa documentation de notification. Une fonction serveur devra vérifier la signature du prestataire puis appeler `billing_provider_event` (réservée au serveur), qui recontrôle le montant et la devise. Le renouvellement automatique reste indisponible tant qu'aucun prestataire n'est actif.

Tests : `supabase/tests/012_billing.sql` (les 16 contrôles demandés) et `packages/core/test/prompt13.test.ts`.

## Sécurité, confidentialité et sauvegardes (Prompt 14)

- **Isolement** : règles RLS sur toutes les tables, droits minimaux. `supabase/tests/013_security.sql` parcourt automatiquement toutes les tables rattachées à une entreprise et échoue si une table sans RLS, un droit excessif ou une fonction interne ouverte apparaît plus tard.
- **Contrôle avant chaque requête d'API** (`api_guard.check_request`) : session toujours existante, double vérification, 300 écritures par minute et par utilisateur. En cas de panne de ce contrôle, les droits restent vérifiés par la base. Pour le désactiver en urgence : `alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';`
- **Sessions et appareils** (Gestion → Sécurité) : révoquer un téléphone perdu ferme sa session aussitôt, en lecture comme en envoi. À la reconnexion, l'application efface les copies locales et garde les saisies pas encore envoyées. Un compte désactivé ne peut plus se connecter.
- **Double vérification** (TOTP, Google Authenticator) : au choix de chacun, et exigible par l'entreprise pour le propriétaire, l'administrateur, la finance et le gestionnaire. Jamais imposée aux acheteurs de terrain.
- **Téléphone** : session dans le stockage sécurisé du système ; verrouillage par empreinte ou code ; connexion demandée après 30 jours sans Internet (réglable) ; attente croissante après 5 mots de passe incorrects. Base locale chiffrée par **SQLCipher dans l'application installée seulement** (Expo Go ne le permet pas).
- **Journaux** : `audit_logs`, `security_events` et le journal de l'administration ne peuvent être ni modifiés ni supprimés par l'API, même avec la clé de service.
- **Mes données** : export complet, correction, fermeture, suppression (Gestion → Sécurité → Mes données). Rien n'est supprimé automatiquement. Textes légaux dans `apps/mobile/src/security/legal.ts` : **projet à faire relire par un juriste**.
- **KING TECH → Sécurité** : incidents, demandes, sauvegardes, événements, sessions, alertes techniques. Un accès de support demande l'accord du propriétaire, dure 72 h au maximum et est journalisé.

### Sauvegardes

```bash
npm run backup        # tables, comptes et fichiers, chiffrés (AES-256-GCM), relus et vérifiés
npm run backup:test   # recrée la sauvegarde dans un espace temporaire, compare tout, puis annule
```

Les fichiers et la clé restent hors de GitHub. Conservation : 7 jours, 4 semaines, 12 mois. **Sans la clé, une sauvegarde est illisible.**

### Limites connues

- L'offre gratuite de Supabase ne garantit pas de sauvegarde restaurable : seules celles du script comptent, et il doit être lancé régulièrement.
- Les échecs de connexion sont signalés par l'application ; la limite réelle des essais est celle de Supabase Auth. Un attaquant qui n'utilise pas l'application n'apparaît pas dans ce relevé.
- Les codes de double vérification ne sont pas sauvegardés : après une restauration complète, chacun réactive la sienne.
- La restauration dans un projet Supabase neuf suit une procédure écrite, pas encore essayée en réel.

## Interface et identité visuelle (Prompt 15)

- **Identité** : `apps/mobile/src/ui/theme.ts` (couleurs, tailles, espacements) est la source commune des écrans et des graphiques (les rapports PDF ont leur propre feuille de style). `packages/core/test/theme.test.mjs` échoue si un contraste passe sous 4,5 pour 1 ou si une icône manque. Icônes : [Lucide](https://lucide.dev) (licence ISC).
- **Logo** : `scripts/brand.mjs` produit à partir d'un seul dessin les fichiers de `assets/brand`, l'icône Android, l'écran de démarrage et `logo-data.ts`. Il demande `@resvg/resvg-js`, installé hors du projet (`RESVG_DIR`).
- **Navigation** : `packages/core/src/navigation/navigation.ts` décrit une seule fois toutes les fonctions, leurs permissions, les onglets et les actions rapides. Ajouter une fonction ici la fait apparaître dans Opérations, la recherche et les accès rapides, pour les seuls profils autorisés.
- **Accueil par profil** : direction et finance, acheteur, magasinier, consultation. Les chiffres viennent de `public.home_summary`, qui ne renvoie que les parties autorisées ; la dernière copie reste lisible sans Internet, avec sa date.
- **Composants communs** (`src/ui/components.tsx`, `pickers.tsx`, `navigation.tsx`) : `Screen`, `Card`, `Button` (propriété `confirm` pour les actions importantes), `Field` (calendrier pour les dates), `Choice` (liste au-delà de 6 options), `Paged`, `Empty`, `Denied`, `Banner`, `Stat`, `Tile`. Un nouvel écran les réutilise.
- **Panne d'un écran** : chaque route exporte `ErrorBoundary` ; l'utilisateur voit une explication et peut réessayer ou revenir à l'accueil, le reste de l'application continue.
- **Calculateurs** : trois blocs distincts, *Théorique*, *Estimé* et *Réel*. Une estimation n'est jamais présentée comme un résultat réel.
- **Langues** : les composants traduisent eux-mêmes ce qu'ils affichent (`src/i18n/translate.ts`), le texte français servant de clé. `npm run i18n:extract` produit la liste à traduire. Seul le français est livré ; le kiswahili et l'anglais sont prévus dans le code mais ne sont pas proposés tant qu'ils ne sont pas traduits.

### Aperçu sans compte ni données réelles

```bash
npm run preview --workspace apps/mobile   # puis http://localhost:8090/?as=owner
```

Profils : `owner`, `buyer`, `depot`, `expired`, `none`. C'est la vraie application avec un faux serveur local (`apps/mobile/preview`), activé seulement par `CACAO_PREVIEW=1` et jamais inclus dans une construction normale.

Tests : `supabase/tests/014_interface.sql`, `packages/core/test/prompt15.test.ts` et `theme.test.mjs`.
