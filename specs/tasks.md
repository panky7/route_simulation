# Implementation Plan — Déviation

Each task lists the requirements it delivers (`REQ-…`) and its definition of done. A task is done only when its tests pass in CI and the referenced requirements' acceptance criteria are verified.

Dependencies are shown as `← T-xx`.

---

## M0 — Data check (before any product work)

- [x] **T-01 Repository and tooling**
  pnpm monorepo (`apps/web`, `packages/engine`, `pipeline`, `specs`), TypeScript strict, ESLint, Prettier, Vitest, CI pipeline (lint, type-check, test), EUPL-1.2 licence, README linking to `/specs`.
  *Done:* CI is green on an empty app; `specs/` is in the repo.

- [x] **T-02 Commune configuration** ← T-01
  `config/commune.json` (`technical-architecture.md` §12). Confirm with the mairie: INSEE code, reference fire station, public phone, built-up area polygon, default speeds and local 30 km/h zones.
  *REQ:* NET-01. *Done:* there are no `TO_CONFIRM` values left.

- [x] **T-03 Fetch OSM and BAN** ← T-02
  `pipeline/fetch-osm.ts` (Overpass, with a Geofabrik fallback) and `pipeline/fetch-ban.ts`.
  *REQ:* NET-01, NET-09. *Done:* raw files for Château-Landon plus a 3 km buffer are downloaded reproducibly.

- [x] **T-04 Build the network** ← T-03
  Tag parsing per `data-model.md` §3 (direction, access, limits, speed), sections, edges, turn restrictions, stable `SectionRef`s, gateways, address snapping, places.
  *REQ:* NET-02, NET-03, NET-04, NET-09, NET-10, NET-11. *Done:* unit tests for every row of the tag tables in `data-model.md` §3; `network.json` < 400 KB brotli.

- [x] **T-05 Data check workshop** ← T-04
  Generate a printable list and map of all one-way streets, streets with limits, `oneway=reversible`, `*:conditional` tags and unsnapped addresses. Review it with a staff member who knows the streets (about 2 hours). Fix OSM; record anything else as future local corrections.
  *Done:* the mairie's list of one-way streets matches the network; the differences that remain are documented.

## M1 — Prototype (demo to the mairie)

- [x] **T-06 Engine core: graph and car routing** ← T-04
  Graph construction from `network.json`, A* with turn penalty, car profile, closures as blocked edges (both directions, one direction).
  *REQ:* DEV-02 (car), EVT-06. *Done:* property test "no path uses a blocked edge or goes against a one-way street" (fast-check, 10,000 runs); golden test on the real network.

- [x] **T-07 Basemap and map style** ← T-02
  Protomaps PMTiles extract, self-hosted; MapLibre style per `design.md` §4 (stone basemap, Archivo condensed labels); stripe and chevron line patterns as SDF images.
  *REQ:* PUB-06 (no third parties), NFR-06. *Done:* the map loads with no external requests (checked in the Playwright network log).

- [x] **T-08 Design tokens, fonts, base components** ← T-01
  CSS custom properties for `design.md` §3, self-hosted Archivo (variable) and Atkinson Hyperlegible Next, buttons, segmented control, status, street row, warning row, sign panel, toast, `fr.json` loader and formatters (dates "7 h 30", distances "1,4 km").
  *REQ:* NFR-01, NFR-08. *Done:* a component page in dev shows every component and state.

- [x] **T-09 Editor shell with closures** ← T-07, T-08
  Layout per `design.md` §5.1. Click selects a section (hover state), Shift-click extends, the closure list in the panel, street search, remove, and undo/redo (in-memory state for now).
  *REQ:* EVT-02, EVT-03, EVT-07. *Done:* closures can be made with the mouse or the keyboard (search).

- [x] **T-10 Calculate car detours in a worker** ← T-06, T-09
  Comlink worker, "Calculer les déviations", detours list (`design.md` §5.2), map layers, the detour draw-in animation (`design.md` §7) with reduced-motion support, live region announcement.
  *REQ:* DEV-01 (car), DEV-03, DEV-05, DEV-06, DEV-09. *Done:* < 3 s for 20 closures on the reference laptop; CI benchmark < 1.5 s.

- [x] **T-11 Contrast and accessibility checks in CI** ← T-08
  A script checks every token pair in `design.md` §3.1 at ≥ 4.5:1; axe-core runs in Playwright on every page.
  *REQ:* NFR-02. *Done:* CI fails on a contrast regression.

- [x] **T-12 Prototype demo**
  Demo to the maire, adjoint and secrétariat using a real past event. Collect feedback and update `prd.md` and `requirements.md` *before* M2.
  *Done:* the specs are updated; the M2 scope is confirmed.

## M2 — MVP

- [x] **T-13 Database and migrations** ← T-01
  Drizzle schema per `data-model.md` §5, migrations, seed data, nightly backup script.
  *REQ:* SEC-05. *Done:* a backup is restored on staging.

- [x] **T-14 Authentication and roles** ← T-13
  Magic link, sessions, rate limiting, CSRF, `authorize()` with role tests, admin user management.
  *REQ:* SEC-01, SEC-02, SEC-04, WF-06. *Done:* a test per role per action in the permissions table.

- [x] **T-15 Events: create, save, duplicate** ← T-13, T-09
  Event form, autosave with optimistic locking, duplicate with new dates (closures, sign edits and notes copied), templates.
  *REQ:* EVT-01, EVT-08, EVT-09, EVT-12, WF-08 (copy notes).

- [x] **T-16 Closure details** ← T-15
  Time windows, exceptions, one-direction closure, partial closure with drag handles, route départementale reminder.
  *REQ:* EVT-04, EVT-05, EVT-06, EVT-10.

- [x] **T-17 Engine: HGV and emergency profiles, turn restrictions** ← T-06
  Profile rules per `technical-architecture.md` §5.2, `destination` access handling, exceptions per profile, OSM turn restrictions.
  *REQ:* NET-04, DEV-01, DEV-02, IMP-07. *Done:* property tests extended to all three profiles.

- [x] **T-18 Engine: impact analysis** ← T-17
  Load index, reachability, sensitive places, emergency times, HGV checks, alert classification with stable keys.
  *REQ:* DEV-04, DEV-07, IMP-01 → IMP-06, IMP-08. *Done:* golden scenarios cover each alert kind.

- [x] **T-19 Alerts panel** ← T-18, T-15
  `design.md` §5.3, acknowledgements with comments, blocking warnings prevent sending for approval.
  *REQ:* IMP-09, IMP-10.

- [x] **T-20 Signage plan** ← T-18
  Proposal algorithm (`technical-architecture.md` §5.4), numbering, merging, map markers, move, relabel, add and delete with persistence across recalculation.
  *REQ:* SIG-01, SIG-02, SIG-03.

- [x] **T-21 Workflow, emails, audit** ← T-14, T-19
  Status machine, approval screen (`design.md` §5.4), approval and return emails, version snapshots, audit log, automatic `en_cours` and `termine` transitions, cancellation.
  *REQ:* WF-01 → WF-07. *Done:* end-to-end test of J1 and J2.

- [x] **T-22 Local corrections and data refresh** ← T-04, T-14
  Corrections screen, correction applied in the network build and in the browser immediately, re-attach algorithm, monthly cron, change report, stale-data banner, admin "run now" action.
  *REQ:* COR-01 → COR-05, NET-05 → NET-08.

- [ ] **T-23 Exports** ← T-20, T-21
  Print route, PDF A4 and A3 with Playwright, greyscale-safe print style, PNG, GeoJSON, signs PDF and CSV, version and date stamps, caching per version.
  *REQ:* EXP-01 → EXP-04, SIG-04. *Done:* a greyscale snapshot test passes; the mairie prints one on its own printer.

- [x] **T-24 Overlapping events warning** *(should)* ← T-21
  *REQ:* EVT-11.

## M3 — Public pages

- [ ] **T-25 Public index and event page** ← T-21, T-07
  Server-rendered, pre-rendered static map image at publication, lazy MapLibre, lists for closures and "Comment circuler", status, disclaimer, layout per `design.md` §5.5 and §5.6.
  *REQ:* PUB-01, PUB-02, PUB-05, PUB-06, NFR-03, NFR-04. *Done:* LCP < 2.5 s (Lighthouse mobile, slow 4G profile) and no third-party requests.

- [ ] **T-26 "Mon adresse est-elle concernée ?"** ← T-25
  BAN fuzzy search limited to the commune, answers per `content-fr.md` §9, rate limiting, no logging of queries.
  *REQ:* PUB-03.

- [ ] **T-27 QR code, calendar, sharing** ← T-25
  *REQ:* PUB-04, PUB-07, PUB-08.

- [ ] **T-28 Accessibility audit and statement** ← T-25, T-21
  RGAA 4.1 self-audit (or external audit), fixes, published *déclaration d'accessibilité*.
  *REQ:* NFR-02. *Done:* the statement is online with its compliance rate.

## M4 — Pilot and launch

- [ ] **T-29 Deployment** ← T-23, T-25
  VPS in France, Docker Compose (app + Caddy), HSTS, staging and production, off-site backups, uptime check, an email to the admin when the pipeline fails.
  *REQ:* SEC-03, SEC-05, NFR-05.

- [ ] **T-30 Training and guide**
  A 1-hour session with the secrétariat and the services techniques; a 2-page French PDF guide; in-app help links.

- [ ] **T-31 Pilot event and review**
  Plan one real event fully in the app alongside the usual process. After the event, run a review with staff, record the findings in `prd.md` §2 metrics, and create the v1.1 backlog.
  *Done:* the sponsor decides to use the app for all events.

---

## Traceability check

Before closing each milestone, run `pnpm spec:trace`. This script lists every `REQ-` ID from `requirements.md` and checks that at least one task in this file and at least one test (by name, e.g. `it("REQ-DEV-02 never routes against a one-way street")`) reference it. Any *Must* requirement with no reference fails the milestone.
