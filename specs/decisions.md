# Architecture Decision Records — Déviation

Format: context → decision → consequences. Status: *Proposé*, *Accepté*, *Remplacé*.

---

## ADR-001 — No traffic simulation in v1

**Status:** Accepté (2026-12-11)

**Context.** A microscopic or macroscopic traffic simulation (e.g. Eclipse SUMO) would model vehicle counts, queues and delays. It needs traffic counts per road and time of day, calibration, and expertise to interpret. Château-Landon has about 3,000 inhabitants; event traffic is light, and the mairie's real questions are *where does traffic go* and *can those roads take it*.

**Decision.** v1 computes detours with shortest-path routing and reports a **qualitative** diverted-traffic index (faible / moyen / fort), road-suitability checks and reachability. It produces no vehicle counts or queue estimates.

**Consequences.**
- Much simpler product, no traffic-count data needed, results easy to explain.
- The interface must never suggest that the index is a vehicle count (`detour.load.help` text).
- Simulation remains possible later by exporting the network and closures to SUMO, but it is not planned.

---

## ADR-002 — Route in the browser with an own engine, not a routing server

**Status:** Accepté

**Context.** Options were OSRM/Valhalla/GraphHopper on the server, or a small engine in TypeScript. Routing engines are built for country-scale graphs and need preprocessing for each change. Closures change the graph at every click, and the study area is tiny (a few thousand edges).

**Decision.** Write `@deviation/engine` in TypeScript: directed graph, A*/Dijkstra, profiles, analysis, sign proposal. Run it in a Web Worker in the editor, and with the same code on the server.

**Consequences.**
- Instant recalculation, no routing server to host or update, works offline once loaded.
- We own the correctness of routing, which is mitigated by property tests (never against a one-way street) and golden scenarios.
- Not suitable for areas much larger than a commune. That is acceptable for this product.

---

## ADR-003 — OpenStreetMap as the network source, with local corrections

**Status:** Accepté

**Context.** Possible sources: OSM, IGN BD TOPO (official, open since 2021), or drawing the network by hand. BD TOPO has good geometry and some road attributes, but OSM has richer routing tags (`oneway`, access, turn restrictions, limits) and can be fixed by anyone in minutes.

**Decision.** OSM is the single network source. The mairie fixes errors in OSM where appropriate, and uses **local corrections** for anything not yet in OSM or not suitable for it. BD TOPO may be used later to cross-check widths.

**Consequences.** An initial data check (M0) is mandatory. Monthly refresh with a change report. Mairie data refers to sections by stable references (`data-model.md` §4).

---

## ADR-004 — BAN for addresses

**Status:** Accepté

**Context.** Reachability and the public address check need addresses. OSM addresses may be incomplete in a small commune.

**Decision.** Use the Base Adresse Nationale (official, open licence), snapped to the OSM network.

**Consequences.** Addresses far from any drivable road (> 80 m, e.g. farms on long private tracks) are excluded from checks and listed in the data report. The mairie can add a correction or a private access road in OSM.

---

## ADR-005 — SvelteKit + SQLite on one small French VPS

**Status:** Proposé (confirm with the mairie and the maintainer's skills)

**Context.** Few users (< 10 staff), low traffic, a maintainer who is a volunteer, and RGPD/hosting-location requirements.

**Decision.** One SvelteKit (Node) app, SQLite with daily off-site backups, Caddy for HTTPS, Docker Compose, VPS in France.

**Consequences.** Cheap and simple. Single point of failure: acceptable because the paper process remains the fallback and published PDFs can be cached. If the mairie prefers no server at all, an alternative is a static site with events stored as JSON in a Git repository, but that loses the approval workflow and the public address check.

---

## ADR-006 — Self-hosted basemap (PMTiles)

**Status:** Accepté

**Context.** Free public tile servers have usage policies, can disappear, and leak visitor IPs to third parties (RGPD). The area is small.

**Decision.** Build a Protomaps PMTiles extract of the area, serve it as a static file with HTTP range requests, and use a custom MapLibre style (`design.md` §4).

**Consequences.** One file (< 15 MB) to refresh occasionally. Full control over the muted style the design depends on.

---

## ADR-007 — PDF rendered with headless Chromium

**Status:** Accepté

**Context.** The PDF must match the screen map (stripes, chevrons, labels) and print well in greyscale. Client-side PDF libraries produce raster maps with poor text.

**Decision.** A token-protected print route `/print/[id]` uses print CSS. Playwright renders it to PDF on the server. PDFs are cached per event version.

**Consequences.** Chromium adds about 300 MB to the Docker image and some memory use. This is acceptable on a 2 GB VPS because rendering happens rarely, one at a time behind a queue.

---

## ADR-008 — Emergency profile respects one-way streets

**Status:** Proposé (to validate with the SDIS centre)

**Context.** Emergency vehicles may legally drive against one-way traffic in some conditions, but planning should not rely on it.

**Decision.** The emergency profile respects one-way streets by default (`respectOneway: true`), and the setting is configurable.

**Consequences.** Emergency alerts are conservative: there may be false alarms, but there will not be a missed problem.

---

## ADR-009 — French-only interface, English specs and code

**Status:** Accepté

**Decision.** All interface text is French, held in `fr.json`. Code identifiers are English, except domain terms that keep their French names (`fermeture`, `deviation`, `riverains`, `arrete`) so that code, data and the interface use the same words. Specs are in English.

**Consequences.** Adding another language later only needs a second JSON file, which is not planned.
