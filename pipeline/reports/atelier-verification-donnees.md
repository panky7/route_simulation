# Atelier de vérification des données — Château-Landon

- **Commune :** Château-Landon (77570, INSEE 77099)
- **Données cartographiques :** 11 décembre 2026
- **Zone d'étude :** commune + marge de 3 km
- **Réseau construit :** 2616 carrefours, 3221 tronçons (612 dans la commune), 5798 arcs dirigés, 19 interdictions de tourner
- **Taille du fichier réseau (brotli) :** 206,9 Ko (budget < 400 Ko)
- **Adresses BAN :** 1864 rattachées / 1870 au total (6 hors seuil 80 m)
- **Entrées de commune :** 57 · **Lieux sensibles :** 42

## Paramètres communaux à confirmer (`config/commune.json`)

- [ ] **Centre de secours de référence** (`emergency.stationName` = `TO_CONFIRM`) : Quel centre d'incendie et de secours (CIS) intervient en premier appel sur la commune ?
- [ ] **Localisation du centre de secours** (`emergency.stationLatLon` = `[0, 0] (à renseigner)`) : Confirmer l'adresse exacte du centre de secours pour calculer les temps d'accès.
- [ ] **Numéro de téléphone public de la mairie** (`publicContact.phone` = `TO_CONFIRM`) : Quel numéro afficher sur la page publique pour les questions des habitants ?
- [ ] **Périmètre d'agglomération (limitation à 50 km/h) et zones 30** (`builtUpArea` = `Automatique (zones résidentielles)`) : Confirmer les entrées d'agglomération (panneaux d'entrée de ville) et les rues en zone 30.
- [ ] **Zones 30 locales et vitesses par défaut** (`zone30Notes` = `TO_CONFIRM`) : Quelles rues ou quels quartiers sont actuellement limités à 30 km/h (hors vitesses déjà présentes dans OpenStreetMap) ?

## Rues en sens unique dans Château-Landon (39)

- [ ] **Autoroute de l'Arbre (A 77)** (Autoroute) — Sens unique (sens de la voie), 970 m
- [ ] **C 12** (Rue résidentielle) — Sens unique (sens de la voie), 315 m
- [ ] **Chemin du Moulin de Lorroy** (Rue résidentielle) — Sens unique (sens de la voie), 139 m
- [ ] **D 40** (Route secondaire) — Sens unique (sens de la voie), 80 m
- [ ] **D 40** (Route tertiaire) — Sens unique (sens de la voie), 67 m
- [ ] **L'Autoroute de l'Arbre (A 77)** (Autoroute) — Sens unique (sens de la voie), 2,2 km
- [ ] **Place de l'Hôtel de Ville** (Rue résidentielle) — Sens unique (sens de la voie), 39 m
- [ ] **Place de la République** (Rue résidentielle) — Sens unique (sens de la voie), 29 m
- [ ] **Place de la République (D 120)** (Route tertiaire) — Sens unique (sens de la voie), 51 m
- [ ] **Place de la République (D 7)** (Route tertiaire) — Sens unique (sens de la voie), 36 m
- [ ] **Place du Général Leclerc (D 7)** (Route tertiaire) — Sens unique (sens de la voie), 56 m
- [ ] **Place du Marché** (Route tertiaire) — Sens unique (sens de la voie), 47 m
- [ ] **Route de Beaumont (D 43)** (Route tertiaire) — Sens unique (sens de la voie), 62 m
- [ ] **Rue Albert Ouvré** (Route tertiaire) — Sens unique (sens de la voie), 80 m
- [ ] **Rue André Gauquelin** (Rue résidentielle) — Sens unique (sens de la voie), 394 m
- [ ] **Rue Charles de Gaulle (D 7)** (Route tertiaire) — Sens unique (sens de la voie), 372 m
- [ ] **Rue de Jallemain (D 120)** (Route tertiaire) — Sens unique (sens de la voie), 67 m
- [ ] **Rue de la Cave Calot** (Route communale) — Sens unique (sens de la voie), 643 m
- [ ] **Rue de la Gare (D 43)** (Route tertiaire) — Sens unique (sens de la voie), 203 m
- [ ] **Rue de la République (D 120)** (Route tertiaire) — Sens unique (sens de la voie), 332 m
- [ ] **Rue de la Ville Forte** (Rue résidentielle) — Sens unique (sens de la voie), 407 m
- [ ] **Rue de Nemours** (Rue résidentielle) — Sens unique (sens de la voie), 94 m
- [ ] **Rue du 11 Novembre** (Rue résidentielle) — Sens unique (sens de la voie), 79 m
- [ ] **Rue du 21 Août (D 207a)** (Route secondaire) — Sens unique (sens de la voie), 95 m
- [ ] **Rue du 21 Août (D 207a)** (Route tertiaire) — Sens unique (sens de la voie), 33 m
- [ ] **Rue du Clos Thion** (Rue résidentielle) — Sens unique (sens de la voie), 113 m
- [ ] **Rue du Moulin Palleau** (Rue résidentielle) — Sens unique (sens de la voie), 484 m
- [ ] **Rue Grande** (Rue résidentielle) — Sens unique (sens de la voie), 361 m
- [ ] **Rue Jean Galand** (Route tertiaire) — Sens unique (sens de la voie), 85 m
- [ ] **Rue Jean Monnet** (Rue résidentielle) — Sens unique (sens de la voie), 190 m
- [ ] **Rue Louis Braille** (Rue résidentielle) — Sens unique (sens de la voie), 92 m
- [ ] **Rue Moïse** (Rue résidentielle) — Sens unique (sens de la voie), 181 m
- [ ] **Rue Notre-Dame** (Route secondaire) — Sens unique (sens de la voie), 48 m
- [ ] **Rue Paul Jozon** (Rue résidentielle) — Sens unique (sens de la voie), 104 m
- [ ] **Rue Saint-Pèlerin** (Rue résidentielle) — Sens unique (sens de la voie), 43 m
- [ ] **Ruelle de la Croix de Pierre** (Rue résidentielle) — Sens unique (sens de la voie), 40 m
- [ ] **Ruelle de Nemours** (Rue résidentielle) — Sens unique (sens de la voie), 83 m
- [ ] **Voie sans nom** (Voie d'accès) — Sens unique (sens de la voie), 89 m
- [ ] **Voie sans nom** (Route communale) — Sens unique (sens de la voie), 313 m

## Rues avec limitations (poids, largeur, hauteur, poids lourds) (1)

- [ ] **Voie sans nom** (Voie d'accès) — Interdit aux poids lourds

## Voies à sens réversible ou alterné (0)

Aucune voie à sens réversible ou alterné détectée.

## Restrictions conditionnelles (0)

Aucune restriction conditionnelle détectée.

## Adresses BAN non rattachées (> 80 m) (6)

- [ ] **4 Chemin des Grouettes** (voie la plus proche : 115 m)
- [ ] **2 les Salles** (voie la plus proche : 89 m)
- [ ] **6517 Moulin de Bigonneau** (voie la plus proche : 104 m)
- [ ] **8 Rue des Chevres** (voie la plus proche : 85 m)
- [ ] **4 bis Les Vergers** (voie la plus proche : 119 m)
- [ ] **10 Moucheny** (voie la plus proche : 104 m)

## Entrées de commune détectées (57)

- [ ] **A 77 vers le nord-est** — Autoroute (poids 3,0)
- [ ] **A 77 vers le sud** — Autoroute (poids 3,0)
- [ ] **A 77 vers le sud** — Autoroute (poids 3,0)
- [ ] **A 77 vers Nevers** — Autoroute (poids 3,0)
- [ ] **D 2007 vers le sud-est** — Route principale (poids 3,0)
- [ ] **D 2007 vers le sud-est** — Route principale (poids 3,0)
- [ ] **D 607 vers le nord** — Route principale (poids 3,0)
- [ ] **D 118 vers le nord** — Route secondaire (poids 2,0)
- [ ] **D 141 vers le sud-ouest** — Route secondaire (poids 2,0)
- [ ] **D 31 vers le sud-ouest** — Route secondaire (poids 2,0)
- [ ] **D 32 vers le sud-est** — Route secondaire (poids 2,0)
- [ ] **D 40 vers le nord** — Route secondaire (poids 2,0)
- [ ] **D 40 vers le sud** — Route secondaire (poids 2,0)
- [ ] **D 62 vers l'est** — Route secondaire (poids 2,0)
- [ ] **D 7 vers le nord-ouest** — Route secondaire (poids 2,0)
- [ ] **D 96 vers le sud-est** — Route secondaire (poids 2,0)
- [ ] **D 96 vers le sud-est** — Route secondaire (poids 2,0)
- [ ] **C 5 vers l'est** — Route tertiaire (poids 1,5)
- [ ] **D 120 vers le nord-est** — Route tertiaire (poids 1,5)
- [ ] **D 136 vers le nord-est** — Route tertiaire (poids 1,5)
- [ ] **D 30 vers le nord-est** — Route tertiaire (poids 1,5)
- [ ] **D 38 vers le sud** — Route tertiaire (poids 1,5)
- [ ] **D 43 vers l'ouest** — Route tertiaire (poids 1,5)
- [ ] **D 52 vers le nord-ouest** — Route tertiaire (poids 1,5)
- [ ] **D 841 vers le sud-ouest** — Route tertiaire (poids 1,5)
- [ ] **Route de Girolles vers le sud** — Route tertiaire (poids 1,5)
- [ ] **Route de Montabon vers le sud-est** — Route tertiaire (poids 1,5)
- [ ] **Route vers le nord** — Route tertiaire (poids 1,5)
- [ ] **Route vers le nord** — Route tertiaire (poids 1,5)
- [ ] **Rue de Glandelles vers le nord** — Route tertiaire (poids 1,5)
- [ ] **C 22 vers le sud-est** — Route communale (poids 1,0)
- [ ] **C 6 vers l'ouest** — Rue résidentielle (poids 1,0)
- [ ] **C 8 vers le sud-est** — Rue résidentielle (poids 1,0)
- [ ] **Place Saint-Fiacre vers le sud-est** — Rue résidentielle (poids 1,0)
- [ ] **Place Saint-Fiacre vers le sud-est** — Rue résidentielle (poids 1,0)
- [ ] **Route de Longdeau vers le sud-ouest** — Route communale (poids 1,0)
- [ ] **route de Verdeau vers l'est** — Route communale (poids 1,0)
- [ ] **Route des Gourdets vers le sud-est** — Route communale (poids 1,0)
- [ ] **Route vers l'ouest** — Rue résidentielle (poids 1,0)
- [ ] **Route vers le nord** — Route communale (poids 1,0)
- [ ] **Route vers le nord-est** — Route communale (poids 1,0)
- [ ] **Route vers le nord-est** — Route communale (poids 1,0)
- [ ] **Route vers le nord-est** — Route communale (poids 1,0)
- [ ] **Route vers le sud-ouest** — Route communale (poids 1,0)
- [ ] **Route vers le sud-ouest** — Route communale (poids 1,0)
- [ ] **Rue de Courtempierre vers le sud** — Rue résidentielle (poids 1,0)
- [ ] **Rue de la Chaîne vers le sud-est** — Rue résidentielle (poids 1,0)
- [ ] **Rue de la Croix Blanche vers le nord-est** — Route communale (poids 1,0)
- [ ] **Rue des Ardouses vers l'est** — Rue résidentielle (poids 1,0)
- [ ] **Rue des Chèvres vers le sud-est** — Rue résidentielle (poids 1,0)
- [ ] **Rue des Gillets vers le sud-est** — Route communale (poids 1,0)
- [ ] **Rue des Roches vers le sud-est** — Rue résidentielle (poids 1,0)
- [ ] **Rue des Roses vers le nord** — Route communale (poids 1,0)
- [ ] **Rue du Maréchal Leclerc vers le sud-est** — Rue résidentielle (poids 1,0)
- [ ] **Rue du Petit Crachis vers le sud-est** — Rue résidentielle (poids 1,0)
- [ ] **Rue du Printemps vers le nord** — Route communale (poids 1,0)
- [ ] **Rue Fonteine Bourgoin vers le sud-est** — Rue résidentielle (poids 1,0)

## Lieux sensibles recensés (42)

- [ ] **Abbaye** (Arrêt de bus)
- [ ] **Abbaye** (Arrêt de bus)
- [ ] **Arrêt de bus** (Arrêt de bus)
- [ ] **Bruzelles** (Arrêt de bus)
- [ ] **Bruzelles** (Arrêt de bus)
- [ ] **Chancepoix** (Arrêt de bus)
- [ ] **Chancepoix** (Arrêt de bus)
- [ ] **Charles de Gaulle** (Arrêt de bus)
- [ ] **Charles de Gaulle** (Arrêt de bus)
- [ ] **Foyer Rural** (Arrêt de bus)
- [ ] **Foyer Rural** (Arrêt de bus)
- [ ] **Heurtebise** (Arrêt de bus)
- [ ] **Heurtebise** (Arrêt de bus)
- [ ] **La Mie Voie** (Arrêt de bus)
- [ ] **La Mie Voie** (Arrêt de bus)
- [ ] **Les Gauthiers** (Arrêt de bus)
- [ ] **Les Gauthiers** (Arrêt de bus)
- [ ] **Mocpoix** (Arrêt de bus)
- [ ] **Mocpoix** (Arrêt de bus)
- [ ] **Montfort** (Arrêt de bus)
- [ ] **Montfort** (Arrêt de bus)
- [ ] **Néronville Centre** (Arrêt de bus)
- [ ] **Néronville Centre** (Arrêt de bus)
- [ ] **Place du Marché** (Arrêt de bus)
- [ ] **Place du Marché** (Arrêt de bus)
- [ ] **Place Verdun** (Arrêt de bus)
- [ ] **Plantagenet** (Arrêt de bus)
- [ ] **Plantagenet** (Arrêt de bus)
- [ ] **Pont de Dordives** (Arrêt de bus)
- [ ] **Pont de Dordives** (Arrêt de bus)
- [ ] **République** (Arrêt de bus)
- [ ] **République** (Arrêt de bus)
- [ ] **Rue des Ecoles** (Arrêt de bus)
- [ ] **Rue des Ecoles** (Arrêt de bus)
- [ ] **Collège Pierre Roux** (École)
- [ ] **École élémentaire** (École)
- [ ] **École maternelle André Robin** (École)
- [ ] **Domaine de Jallemain** (EHPAD)
- [ ] **EHPAD Saint-Séverin** (EHPAD)
- [ ] **Mairie de Château-Landon** (Mairie)
- [ ] **Pharmacie Centrale** (Pharmacie)
- [ ] **Pharmacie Rossignol** (Pharmacie)

---

*Données © les contributeurs d'OpenStreetMap, Base Adresse Nationale.*
