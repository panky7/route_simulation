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

## Documentation mairie et pilote

- [Guide pratique 2 pages (Markdown)](./docs/guide-mairie.md) · [Version imprimable A4 (HTML)](./docs/guide-mairie.html)
- [Protocole d'événement pilote et bilan (`docs/pilote-bilan.md`)](./docs/pilote-bilan.md)
- [Atelier de vérification des données M0 (`pipeline/reports/atelier-verification-donnees.html`)](./pipeline/reports/atelier-verification-donnees.html)

## Structure du monorepo

```text
apps/web            Application SvelteKit (adapter-node, SSR + éditeur + API + exports)
packages/engine     Moteur de graphe, routage, analyse d'impact et signalisation (TS pur)
pipeline            Pipeline de données OSM + BAN + tuiles PMTiles + atelier M0
config              Configuration de la commune (config/commune.json)
docs                Guide mairie (2 pages FR) et protocole pilote
scripts             Outils de développement, traçabilité, contraste et sauvegarde SQLite
specs               Spécifications du projet
```

## Prérequis et commandes

- **Node.js** >= 22
- **pnpm** >= 12 (voir `packageManager` dans `package.json`)

```bash
pnpm install                          # Installer les dépendances du monorepo
pnpm lint                             # ESLint (flat config, strict, no-explicit-any)
pnpm format:check                     # Vérifier le formatage Prettier
pnpm typecheck                        # TypeScript strict + svelte-check
pnpm test                             # Tests unitaires et propriété (Vitest + fast-check)
pnpm check:contrast                   # Vérifier tous les contrastes WCAG 2.1 AA (>= 4,5:1)
pnpm i18n:generate                    # Régénérer apps/web/src/lib/i18n/fr.json depuis content-fr.md
pnpm --filter @deviation/web exec playwright test  # Tests E2E et accessibilité axe-core
pnpm spec:trace                       # Rapport complet de traçabilité REQ-* -> tâches & tests
pnpm spec:trace --milestone M0        # Vérification stricte d'un jalon (M0..M4)
pnpm spec:trace --strict-tests        # Vérification stricte de toutes les exigences Must
pnpm dev                              # Lancer l'application SvelteKit en local
pnpm build                            # Construire tous les packages
```

## Déploiement en production (VPS France / UE)

L'application est conçue pour un petit VPS hébergé en France ou dans l'Union européenne (`REQ-NFR-05`, ex. OVHcloud ou Scaleway) avec Docker Compose (`app` + `caddy` HTTPS/HSTS + `cron`) :

```bash
# 1. Définir les variables d'environnement (.env) :
#    ORIGIN=https://deviation.chateau-landon.fr
#    DOMAIN=deviation.chateau-landon.fr
#    SMTP_HOST=... SMTP_PORT=587 SMTP_USER=... SMTP_PASS=...
#    ADMIN_ALERT_EMAIL=admin@chateau-landon.fr
#    OFFSITE_BACKUP_DIR=/mnt/eu-backup   # optionnel : copie hors site UE

# 2. Construire et démarrer
docker compose up -d --build
```

## Sauvegarde et restauration SQLite (`REQ-SEC-05`)

Le service `cron` exécute une sauvegarde quotidienne en ligne à `02:00` (`Europe/Paris`) avec **30 jours de rétention** et vérification d'intégrité (`PRAGMA integrity_check` + `foreign_key_check`) :

```bash
# Sauvegarde manuelle
pnpm exec tsx scripts/backup-db.ts --db /var/lib/deviation/db/deviation.sqlite --out /var/lib/deviation/backups --retention 30

# Restauration vérifiée
pnpm exec tsx scripts/backup-db.ts --restore /var/lib/deviation/backups/<fichier>.sqlite --db /var/lib/deviation/db/deviation.sqlite
```

## Licence

Distribué sous licence **EUPL-1.2** — voir [`LICENSE`](./LICENSE).
Les données cartographiques proviennent d'OpenStreetMap (© les contributeurs d'OpenStreetMap, ODbL) et de la Base Adresse Nationale (Licence Ouverte 2.0).
