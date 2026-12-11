# Guide pratique — Déviation (Mairie de Château-Landon)

_Guide d'utilisation en 2 pages pour le secrétariat de mairie et les services techniques._

---

## Page 1 — Préparer une fermeture et calculer les déviations

### 1. Se connecter (sans mot de passe)

1. Ouvrez l'adresse de l'application et cliquez sur **Connexion**.
2. Saisissez votre adresse e-mail professionnelle de la mairie puis cliquez sur **Recevoir un lien de connexion**.
3. Ouvrez l'e-mail reçu et cliquez sur le lien (valable **15 minutes**). La session reste active **12 heures** sans inactivité.

### 2. Créer ou dupliquer un événement

- Depuis **Événements**, cliquez sur **Nouvel événement** et renseignez : nom, type (_marché, brocante, fête, course/défilé, cérémonie, travaux, autre_), organisateur, dates/heures et description.
- Pour un événement récurrent (ex. _Brocante de printemps_, _14 juillet_), ouvrez l'événement précédent ou un **Modèle** puis cliquez sur **Dupliquer** : les rues fermées, ajustements de panneaux et notes de retour d'expérience sont repris automatiquement.

### 3. Sélectionner les rues à fermer (étape « 1 Fermetures »)

- **À la souris** : cliquez sur un tronçon de rue pour le fermer ; maintenez **Maj + clic** sur un second tronçon pour fermer tout l'itinéraire entre les deux.
- **Au clavier** : utilisez le champ **Rechercher une rue…** puis appuyez sur Entrée.
- **Détails d'une fermeture** : dépliez la ligne pour ajuster l'horaire, les exceptions (_riverains, secours, bus / transport scolaire, livraisons_), le sens (_les deux sens_ ou _un sens_) ou une fermeture partielle.
- **Annuler / Rétablir** : utilisez les boutons ou `Ctrl+Z` / `Ctrl+Maj+Z` (jusqu'à 20 actions). Le brouillon est enregistré automatiquement toutes les 2 secondes.
- Si une route départementale (`D…`) est touchée, un rappel s'affiche pour la coordination avec le Département.

### 4. Calculer les déviations et lire les alertes (étapes 2 et 3)

1. Cliquez sur le bouton jaune **Calculer les déviations**. Le calcul s'effectue dans votre navigateur en moins de 3 secondes.
2. **Étape 2 — Déviations** : basculez entre **Voiture**, **Poids lourd / bus** et **Secours**. Cliquez sur une déviation pour zoomer dessus. Les barres (_faible / moyen / fort_) indiquent la concentration qualitative des déviations (ce n'est pas un comptage de véhicules).
3. **Étape 3 — Alertes** :
   - **Alertes bloquantes** (liseré rouge) : itinéraire impossible, lieu sensible isolé ou accès secours impossible. Elles doivent être résolues avant l'envoi en validation.
   - **À vérifier** (liseré jaune) : rue étroite ou largeur inconnue pour les poids lourds, allongement du temps d'accès secours ou adresses isolées. Cochez **Vérifié** et ajoutez un commentaire après vérification terrain.

---

## Page 2 — Panneaux, validation, publication et exports

### 5. Vérifier le plan de signalisation (étape « 4 Panneaux »)

- L'outil propose automatiquement les panneaux : **Route barrée**, **Déviation**, **Rappel déviation** et **Information préalable**.
- Vous pouvez **déplacer**, **renommer**, **supprimer** ou **ajouter** un panneau. Vos modifications sont conservées lors d'un recalcul tant que la fermeture liée existe.
- Exportez la **Liste des panneaux (PDF)** (avec extrait de carte par panneau) et la **Liste des panneaux (CSV)** pour les services techniques.

### 6. Faire valider par le maire ou l'adjoint

1. Quand il n'y a plus d'alerte bloquante, cliquez sur **Envoyer pour validation**.
2. Les valideurs reçoivent un e-mail avec un lien direct vers la **page de validation** (synthèse en une page : carte, rues fermées, allongement maximal, alertes vérifiées, nombre de panneaux).
3. Le valideur clique sur **Valider** ou sur **Renvoyer avec un commentaire** (motif obligatoire). Toute modification ultérieure d'un événement validé le repasse en brouillon et demande une nouvelle validation.

### 7. Publier pour les habitants et joindre à l'arrêté

- Une fois validé, cliquez sur **Publier** pour mettre en ligne la page publique `/evenements/<slug>` (accessible sur téléphone sans compte, avec l'outil **« Mon adresse est-elle concernée ? »**, le fichier `.ics` agenda et le **QR code** à imprimer sur les affiches).
- Téléchargez le **Plan PDF (A4 ou A3 paysage)** pour l'annexer à l'arrêté municipal : la carte est lisible en **noir et blanc** grâce aux hachures et chevrons directionnels.
- Après l'événement (_Terminé_), ajoutez un **retour d'expérience** : il sera recopié automatiquement lors de la prochaine édition.

### 8. Corrections locales et fraîcheur des données

- Si une rue a un sens unique ou une limite non à jour dans OpenStreetMap, créez une **Correction locale** dans l'onglet **Corrections** (auteur, date, motif). Elle est appliquée immédiatement et conservée lors des actualisations mensuelles.
- En cas de bandeau « données anciennes (> 60 jours) », un administrateur peut lancer **Actualiser les données** depuis **Réglages**.

> **Mention légale :** Document d'information préparé par la mairie. Seul l'arrêté municipal signé fait foi. Données cartographiques © les contributeurs d'OpenStreetMap (ODbL) et Base Adresse Nationale (Licence Ouverte 2.0).
