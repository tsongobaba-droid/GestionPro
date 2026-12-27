# Maintenance et assistance

## Maintenance préventive

| Quand | Quoi | Où |
|---|---|---|
| Chaque jour | sauvegarde chiffrée réussie | KING TECH → Sécurité → Sauvegardes |
| Chaque jour | alertes techniques, demandes d'assistance nouvelles | KING TECH → Sécurité, KING TECH → Assistance |
| Chaque semaine | taille de la base, requêtes lentes, opérations refusées | Alertes techniques |
| Chaque mois | `npm run backup:test`, `npm audit`, mises à jour proposées par Dependabot | terminal, GitHub |
| Chaque mois | clés et comptes administrateurs encore utiles | Supabase, KING TECH → Sécurité |

## Maintenance corrective

1. Lire la demande et reproduire le problème avec des données fictives (`npm run preview --workspace apps/mobile`).
2. Fixer la priorité : *urgente* = travail bloqué ou données exposées ; *haute* = une fonction importante ne marche pas ; *normale* = gêne ; *basse* = détail.
3. Écrire un test qui échoue à cause du problème, puis corriger.
4. Lancer les contrôles de [developpement.md](developpement.md), déployer selon [deploiement.md](deploiement.md).
5. Répondre à la demande et la passer à « Résolu ». C'est le client qui confirme.

Un risque pour les données d'un client s'ouvre aussi comme incident (KING TECH → Sécurité).

## Maintenance évolutive

Les suggestions arrivent dans l'assistance (« Suggestion d'amélioration »). Une évolution modifie en même temps le code, les tests et l'aide (`packages/core/src/help`), puis `npm run docs:manuel` met à jour les documents. `help.test.mjs` échoue si l'aide cite un bouton, un écran ou une permission qui n'existe plus.

## Notes de version

KING TECH → Versions : numéro, nouveautés en français simple, importance. Publier seulement quand le fichier d'installation est prêt et testé. Les clients les lisent dans Aide → Nouveautés.

## Assistance

- **Visibilité** : une demande est lue par son auteur et par les administrateurs ayant la permission `support.manage`. Ni le propriétaire, ni une autre entreprise ne la voient. Elle ne figure pas dans l'export de l'entreprise.
- **Statuts** : Nouveau → En cours → En attente d'informations → Résolu → Fermé. Le client confirme ou rouvre.
- **Délais** : des objectifs internes, vides au départ, dans KING TECH → Assistance → Réglages. Ne montrer aux clients que ce que l'équipe tient réellement.
- **Informations techniques** : jointes seulement avec l'accord de la personne et limitées par le serveur à la version, au système, au modèle, à l'écran et au nombre d'opérations en attente.
- **Interdit** : demander un mot de passe, un code à 6 chiffres ou une clé. L'application bloque les textes qui y ressemblent, mais ce contrôle ne reconnaît pas tout : effacer le message et faire changer le secret s'il en arrive un.
- **Accès exceptionnel** : fiche du client → demander un accès de diagnostic. Le propriétaire accepte ou refuse, l'accès dure 72 h au maximum, il est journalisé et révocable.
- **Départ d'un client** : le propriétaire exporte ses données (Gestion → Sécurité → Mes données), puis demande la fermeture. Rien n'est supprimé automatiquement.

## Formation

Créer une entreprise séparée nommée « FORMATION » avec un compte de formateur. Ne jamais saisir d'exercice dans l'entreprise d'un client. Parcours, exercices et grille : [formation.md](formation.md), et dans l'application : Aide → « Se former pas à pas ».
