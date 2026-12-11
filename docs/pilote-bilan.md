# Protocole d'événement pilote et bilan — Château-Landon (T-31)

Ce document encadre le premier événement réel planifié dans **Déviation** en parallèle du processus habituel, puis la revue avec les agents pour confirmer le passage en usage généralisé (voir `specs/prd.md` §2).

## 1. Préparation avant le pilote

- [ ] Confirmer les valeurs `TO_CONFIRM` dans `config/commune.json` avec la mairie (caserne de référence et coordonnées, téléphone public, polygone d'agglomération, zones 30).
- [ ] Vérifier l'atelier données M0 (`pipeline/reports/atelier-verification-donnees.html`) et enregistrer les éventuelles corrections locales.
- [ ] Créer les comptes réels des agents (`editeur`, `valideur`, `lecteur`, `admin`) et mener la session de formation d'1 heure (`docs/guide-mairie.html`).
- [ ] Choisir un événement réel à venir (ex. _Brocante de printemps_, _Fête locale_ ou _Cérémonie_).

## 2. Exécution en double commande

1. **Secrétariat (`editeur`)** : créer l'événement, tracer les fermetures, vérifier les déviations (voiture, poids lourd / bus, secours), traiter toutes les alertes bloquantes et à vérifier, ajuster les panneaux, envoyer pour validation.
2. **Maire / Adjoint (`valideur`)** : relire la synthèse `/app/evenements/<id>/validation` en moins de 2 minutes, valider ou renvoyer avec commentaire.
3. **Annexes et affichage** : imprimer le PDF A4/A3 en noir et blanc sur l'imprimante de la mairie, vérifier la lisibilité des hachures et chevrons, diffuser le QR code vers `/evenements/<slug>`.
4. **Services techniques (`lecteur`)** : utiliser la liste des panneaux PDF/CSV pour la pose terrain et noter tout écart.

## 3. Mesures et critères de succès (`specs/prd.md` §2)

| Indicateur (`prd.md` §2)                               | Référence avant outil                  | Mesure pendant le pilote          | Cible                                     |
| ------------------------------------------------------ | -------------------------------------- | --------------------------------- | ----------------------------------------- |
| Temps de préparation d'un plan complet                 | ~2–4 h (aller-retour terrain + dessin) | _À renseigner_                    | < 30 min                                  |
| Temps de relecture / validation par l'élu              | _À renseigner_                         | _À renseigner_                    | < 5 min (synthèse 1 page)                 |
| Incidents terrain évités (PL bloqué, impasse, secours) | _À renseigner_                         | _À renseigner_                    | 0 erreur bloquante non détectée           |
| Appels d'habitants pour demander « puis-je passer ? »  | _À renseigner_                         | _À renseigner_                    | Baisse mesurable grâce à la page publique |
| Lisibilité du PDF imprimé en noir et blanc             | —                                      | _À valider sur imprimante mairie_ | 100 % lisible                             |

## 4. Revue post-événement et backlog v1.1

- [ ] Saisir le **retour d'expérience** directement dans la fiche de l'événement (`termine`) pour la prochaine édition.
- [ ] Lister les demandes d'évolution (v1.1) et mettre à jour `specs/prd.md` §2 avec les mesures observées.
- [ ] Décision du sponsor (maire / DGS) : **utiliser Déviation pour tous les événements communaux**.
