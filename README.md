# Déviation — Château-Landon (77570)

Outil web de planification des fermetures de voirie, calcul des déviations et information des habitants pour la **Mairie de Château-Landon (77570)**.

## Spécifications

Le projet suit une approche _spec-driven_ : toute évolution fonctionnelle ou technique commence dans [`specs/`](./specs/README.md).

- [Vue d'ensemble et glossaire (`specs/README.md`)](./specs/README.md)
- [Product Requirements (`specs/prd.md`)](./specs/prd.md)
- [Exigences traçables EARS (`specs/requirements.md`)](./specs/requirements.md)
- [Architecture métier (`specs/business-architecture.md`)](./specs/business-architecture.md)
- [Architecture technique (`specs/technical-architecture.md`)](./specs/technical-architecture.md)
- [Modèle de données et mapping OSM (`specs/data-model.md`)](./specs/data-model.md)
- [Design et accessibilité (`specs/design.md`)](./specs/design.md)
- [Textes français (`specs/content-fr.md`)](./specs/content-fr.md)
- [ADR (`specs/decisions.md`)](./specs/decisions.md)
- [Plan d'implémentation (`specs/tasks.md`)](./specs/tasks.md)

## Structure du monorepo

```text
apps/web            Application SvelteKit (adapter-node, SSR + éditeur)
packages/engine     Moteur de graphe, routage, analyse d'impact et signalisation (TS pur)
pipeline            Pipeline de données OSM + BAN (téléchargement, graphe, atelier M0)
config              Configuration de la commune (config/commune.json)
scripts             Outils de développement et traçabilité (scripts/spec-trace.ts)
specs               Spécifications du projet
```

## Prérequis et commandes

- **Node.js** >= 22
- **pnpm** >= 10 (voir `packageManager` dans `package.json`)

```bash
pnpm install                          # Installer les dépendances du monorepo
pnpm lint                             # ESLint (flat config, strict, no-explicit-any)
pnpm format:check                     # Vérifier le formatage Prettier
pnpm typecheck                        # TypeScript strict + svelte-check
pnpm test                             # Tests unitaires Vitest
pnpm spec:trace                       # Rapport complet de traçabilité REQ-* -> tâches & tests
pnpm spec:trace --milestone M0        # Vérification stricte de la couverture du jalon M0
pnpm spec:trace --strict-tests        # Vérification stricte de toutes les exigences Must
pnpm dev                              # Lancer l'application SvelteKit en local
pnpm build                            # Construire tous les packages
```

## Licence

Distribué sous licence **EUPL-1.2** — voir [`LICENSE`](./LICENSE).
Les données cartographiques proviennent d'OpenStreetMap (© les contributeurs d'OpenStreetMap, ODbL) et de la Base Adresse Nationale (Licence Ouverte 2.0).
