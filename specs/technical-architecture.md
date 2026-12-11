# Technical Architecture — Déviation

## 1. Principles

1. **Small and boring.** One web application, one SQLite database, one small server. A volunteer must be able to maintain it in a few hours a month.
2. **The network is small: route in the browser.** The study area (commune plus 3 km margin) has a few thousand road edges. Shortest-path searches on a graph that size take milliseconds, so routing runs client-side in a Web Worker. No routing server (OSRM, Valhalla) is needed. See ADR-002.
3. **No third parties at runtime.** Tiles, fonts and scripts are self-hosted, for RGPD reasons and so the app does not depend on someone else's free tier (REQ-PUB-06).
4. **Deterministic analysis.** The same network, closures and settings always produce the same results. The analysis code is pure TypeScript functions, shared by the browser and the server and fully unit-tested.

## 2. System context

```mermaid
flowchart LR
  subgraph Sources["Données ouvertes"]
    OSM[(OpenStreetMap<br/>via Overpass / Geofabrik)]
    BAN[(Base Adresse Nationale)]
    PMT[(Protomaps basemap<br/>build)]
  end
  subgraph Server["VPS France — Docker"]
    PIPE[Pipeline de données<br/>cron mensuel]
    APP[SvelteKit app<br/>Node]
    DB[(SQLite)]
    FILES[(Fichiers statiques<br/>network.json, tiles.pmtiles,<br/>PDF exportés)]
    PDF[Rendu PDF<br/>Playwright/Chromium]
  end
  OSM --> PIPE
  BAN --> PIPE
  PMT --> PIPE
  PIPE --> FILES
  APP <--> DB
  APP --> FILES
  APP --> PDF
  Staff[Agents de mairie<br/>navigateur] <--> APP
  Public[Habitants<br/>téléphone] <--> APP
  APP -- e-mail --> SMTP[(SMTP de la mairie)]
```

## 3. Stack

| Layer | Choice | Reason |
|---|---|---|
| Language | TypeScript (strict) | One language from pipeline to UI |
| Web framework | SvelteKit (adapter-node) | Server-rendered public pages (fast, SEO, works without JS for text), small client bundles, form actions for the editor |
| Map | MapLibre GL JS | Open source, vector tiles, custom style, line patterns for stripes and chevrons |
| Basemap tiles | Protomaps PMTiles extract of the area, self-hosted | One static file, no tile server, no third party |
| Routing and analysis | Own TypeScript package `@deviation/engine`, running in a Web Worker (via Comlink) | See ADR-002 |
| Geometry | Turf.js modules (as needed), `flatbush` spatial index | Snapping, nearest-edge search |
| Database | SQLite (WAL mode) + Drizzle ORM | Single file, trivial backups, enough for a handful of staff users |
| Auth | Magic link, sessions in DB (Lucia-style pattern, implemented in-app) | No passwords to manage |
| PDF | Playwright (Chromium) renders a print route `/print/[id]?format=a4` | Same map rendering as on screen, CSS print layout |
| Email | Nodemailer via the mairie's SMTP | No new provider |
| QR | `qrcode` package (SVG and PNG) | — |
| Tests | Vitest (engine and server), Playwright (end-to-end), axe-core (accessibility) | — |
| Packaging | Docker Compose: `app` + `caddy` (HTTPS, HSTS) | Automatic certificates |
| Hosting | Small VPS in France (e.g. OVHcloud or Scaleway) | REQ-NFR-05 |
| CI | GitHub or GitLab CI: lint, type-check, tests, contrast check, image build | — |

## 4. Data pipeline (`/pipeline`)

Runs monthly (cron in the app container), or on demand from *Réglages* by an admin.

```
1. fetch-osm      Overpass query for the study area polygon (commune boundary + 3 km buffer)
                  → raw/osm.json            (fallback: Geofabrik Île-de-France extract + osmium clip)
2. fetch-ban      BAN CSV for the commune (INSEE code from config)
                  → raw/ban.csv
3. build-network  Parse ways and nodes → directed graph (see §5.1)
                  Apply local corrections from DB
                  → build/network.json (+ .br compressed)
4. snap-addresses Nearest drivable edge within 80 m for each BAN address
                  → build/addresses.json
5. places         Sensitive places: OSM amenity=school|doctors|pharmacy|townhall,
                  social_facility=nursing_home, highway=bus_stop + mairie list from DB
                  → build/places.json
6. gateways       Edges crossing the study-area boundary; merge with admin edits from DB
                  → build/gateways.json
7. diff           Compare with the previous build inside the commune
                  → build/report.json  (shown in Réglages > Données; REQ-NET-06, REQ-COR-04/05)
8. tiles          Rebuild basemap PMTiles only if older than 6 months (rarely needed)
9. publish        Atomic swap: data/current → data/<timestamp>; keep the last 3 builds
```

If any step fails, the previous build stays live and the admin is emailed (REQ-NET-06).

Overpass query outline:

```
[out:json][timeout:90];
area["ref:INSEE"="<INSEE code from config>"]["boundary"="administrative"]->.commune;
// buffer handled by bbox of commune + 3 km computed in the script
(
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)(_link)?$"]({{bbox}});
);
(._;>;);
out body;
```

## 5. Engine (`/packages/engine`)

Pure functions, no DOM, no I/O. Used by the Web Worker in the editor, by the server for the approval screen, PDF and public page, and by tests.

### 5.1 Graph model

- **Nodes:** OSM nodes that are junctions (shared by ≥ 2 ways), way ends, or the start or end of a partial closure.
- **Edges:** directed. A two-way street section creates two edges; a one-way section creates one.
- **Section (*tronçon*):** an undirected street piece between two junctions. It is the unit staff click on. It groups one or two edges.

Edge attributes (see `data-model.md` §2): `id`, `sectionId`, `from`, `to`, `lengthM`, `highway`, `name`, `ref`, `speedKmh`, `geometry` (encoded polyline), `restrictions { car, hgv, bus, emergency }` resolved per profile, `width`, `maxweight`, `maxheight`, `widthKnown`.

**Speed** comes from `maxspeed` if present. Otherwise defaults are taken from config: 50 km/h inside the built-up area and 80 km/h outside for primary, secondary and tertiary roads; 30 km/h for residential; 20 km/h for living_street and service. The built-up area is derived from `landuse=residential` plus a manual polygon in config. Defaults must be reviewed with the mairie, especially local 30 km/h zones (map them as corrections or in OSM).

**Turn restrictions:** OSM `type=restriction` relations (no_left_turn, only_straight_on, etc.) are applied with an edge-based expansion only at junctions that have restrictions. *U-turns are forbidden except at dead ends.*

### 5.2 Routing

- Algorithm: A* with a haversine / max-speed heuristic. Bidirectional Dijkstra is an acceptable alternative.
- Cost: travel time `lengthM / speed`, plus a 6 s penalty per turn of more than 60° (keeps detours on sensible roads).
- Profiles:

| Profile | Excluded edges | Closures |
|---|---|---|
| `car` | `access/motor_vehicle=no/private` (unless `destination` for address access) | Blocked unless the closure excepts `riverains` **and** the trip ends on that closure's section |
| `hgv` | Same as car, plus `hgv=no`, `maxweight < 19`, `maxheight < 4.0`, `maxwidth < 3.5`, local HGV ban. `hgv=destination` only for the last edge | Blocked unless the `bus` exception is set (for buses) |
| `emergency` | Only physically impassable edges (steps, `motor_vehicle=no` paths are already excluded). One-way streets are **still respected** in v1 (conservative assumption, configurable) | Blocked unless the `secours` exception is set |

- One-direction closures block only the matching directed edge.
- Partial closures split the section at the drag-handle position; the closed part's edges are blocked.

### 5.3 Analysis algorithm

```
input: network, closures[], settings
for profile in [car, hgv, emergency]:
  G0 = graph(profile)                       // baseline
  G1 = graph(profile) minus closed edges     // with closures

  // 1. Through-trips
  for each ordered pair (a, b) of enabled gateways, and (gateway → place):
    p0 = route(G0, a, b);  if p0 is null: continue
    if p0 touches no closed edge: continue
    p1 = route(G1, a, b)
    if p1 is null → BLOCKING alert noRoute(a, b)
    else detours.push({a, b, p0, p1, Δdist, Δtime})

  // 2. Diverted-traffic index (qualitative, not a simulation)
  for each detour d, for each edge e in d.p1 not in d.p0:
     load[e] += weight(a) * weight(b)
  // weight by road class of gateway: primary/trunk 3, secondary 2, tertiary 1.5, other 1
  normalise load to max = 1 → faible < 0.34 ≤ moyen < 0.67 ≤ fort

  // 3. Reachability (car only)
  R = multi-source reachability from all gateways in G1 (reverse graph for "can reach")
  unreachable = addresses whose snapped edge ∉ R, excluding riverains on excepted closures
  → grouped by street (BLOCKING if a sensitive place, else à vérifier)

  // 4. Sensitive places: compare route time from the nearest gateway in G0 vs G1

  // 5. HGV checks on the hgv profile's detour edges (REQ-IMP-04/05)

  // 6. Emergency (emergency profile):
  t0 = Dijkstra one-to-all from the station in G0; t1 in G1
  flag addresses with t1 - t0 > threshold, or t1 = ∞ (BLOCKING)

  // 7. Signs (see §5.4)
```

**Cost:** about 20 gateways means 380 pairs × 2 searches × 3 profiles on a graph of a few thousand edges, plus 2 one-to-all searches. That is well under 1 s in a worker on an office laptop. A CI benchmark protects REQ-DEV-06 (fails if > 1.5 s on the CI runner).

### 5.4 Signage proposal

```
for each closure c, for each end node n where traffic can arrive:
   sign "barree" at 15 m before n on the incoming edge, facing incoming traffic
for each detour d:
   j = first node where d.p1 diverges from d.p0      → sign "deviation" at j (before the junction)
   for each node along d.p1 where the path turns > 45° onto a different street name
                                                       → sign "rappel" at that node
for each gateway a with at least one diverted trip    → sign "info" 50 m inside the study area
merge signs of the same type within 25 m facing the same way
number signs in order along the main roads, starting from the gateway with the highest weight
keep manual edits (moved, relabelled, added, deleted) keyed by a stable sign id = hash(type, node, facing)
```

### 5.5 Address check for the public page

Server-side: geocode against the commune's BAN addresses (fuzzy match on normalised street name and number, with no external geocoder) → snapped edge → closed / within 30 m of a detour edge / not affected (REQ-PUB-03).

## 6. Application structure

```
/apps/web                    SvelteKit
  src/routes
    (public)/evenements/+page.svelte           public index
    (public)/evenements/[slug]/+page.svelte    public event page (SSR, static map image + lazy MapLibre)
    (public)/evenements/[slug]/plan.pdf        cached PDF
    (public)/evenements/[slug]/agenda.ics
    (staff)/connexion
    (staff)/app/evenements                     list
    (staff)/app/evenements/[id]                editor
    (staff)/app/evenements/[id]/validation     approval screen
    (staff)/app/corrections
    (staff)/app/reglages
    print/[id]                                 print layout used by Playwright (token-protected)
    api/…                                      JSON endpoints (see §7)
  src/lib
    i18n/fr.json
    map/            style.json, layers, patterns (stripes, chevrons as SDF images)
    worker/         engine.worker.ts (Comlink)
    server/         db, auth, email, pdf, permissions
/packages/engine             graph, routing, analysis, signs (pure TS)
/pipeline                    data build scripts
/specs                       these documents
```

## 7. API (staff, JSON, session cookie + CSRF token)

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/api/network/current` | lecteur | Metadata and URLs of the current build (network, addresses, places, gateways) |
| GET | `/api/events` | lecteur | List with filters |
| POST | `/api/events` | editeur | Create (optionally `fromEventId` to duplicate) |
| GET / PATCH | `/api/events/:id` | lecteur / editeur | Read / update fields, closures, sign edits, acknowledgements (optimistic locking with `version`) |
| POST | `/api/events/:id/analysis` | editeur | Store the analysis result computed in the browser; the server recomputes and compares a hash (protection against a tampered client) |
| POST | `/api/events/:id/transition` | depends | `{ to: "a_valider" \| "valide" \| "brouillon" \| "publie" \| "annule", comment? }` |
| GET | `/api/events/:id/export?type=pdf-a4\|pdf-a3\|png\|geojson\|signs-pdf\|signs-csv\|qr` | lecteur | Exports |
| GET / POST / DELETE | `/api/corrections` | editeur | Local corrections |
| GET / PUT | `/api/settings` | admin | Station, thresholds, places, gateways, speeds |
| POST | `/api/pipeline/run` | admin | Trigger a data refresh |
| GET | `/api/public/address?q=` | public | Public address check (rate-limited) |

## 8. Security and privacy

- HTTPS via Caddy, HSTS, `Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'` (MapLibre needs inline styles).
- Cookies: `__Host-session`, `HttpOnly`, `Secure`, `SameSite=Lax`. CSRF token on all POST/PATCH/DELETE.
- Permissions checked server-side in one `authorize(user, action, resource)` function with unit tests per role.
- Personal data: staff name, email, audit log. No resident data stored; address queries on the public page are not logged.
- Logs: 30 days, no IP addresses stored beyond the rate-limiter's in-memory window.
- Backups: nightly `sqlite3 .backup` + copy to EU object storage, 30-day retention (REQ-SEC-05). Restore tested each quarter.

## 9. Performance budgets

| Item | Budget |
|---|---|
| `network.json` (brotli) | < 400 KB |
| Basemap PMTiles extract | < 15 MB (loaded by range requests, not as a whole) |
| Editor JS (gzip) | < 350 KB excluding MapLibre |
| Public page first HTML | Server-rendered with an inline static map image (pre-rendered at publish), MapLibre loaded on interaction or when the map scrolls into view |
| Analysis | < 1.5 s CI benchmark, < 3 s on target laptops |

## 10. Testing strategy

| Level | What | Tool |
|---|---|---|
| Engine unit | Oneway parsing (`yes`, `-1`, `no`, roundabout), restrictions per profile, partial closures, turn restrictions, sign merging, load index | Vitest with small hand-made graphs |
| Engine golden | Real Château-Landon network fixture plus 5 saved scenarios (e.g. market square closed). Results snapshotted; any change must be reviewed | Vitest snapshots |
| Property tests | No route ever uses a blocked edge or travels against a one-way street (REQ-DEV-02) | fast-check |
| Server | Permissions per role, workflow transitions, optimistic locking | Vitest |
| End-to-end | J1–J4 journeys from the PRD | Playwright |
| Accessibility | axe-core on every page, keyboard journey | Playwright + axe |
| Visual | PDF snapshot in greyscale | Playwright screenshot diff |
| Contrast | Token pairs in `design.md` §3.1 | Script in CI |

## 11. Environments

| Env | Purpose | Data |
|---|---|---|
| Local | Development | Fixture network, seed events |
| Staging | Mairie testing before each release | Copy of production network, test events |
| Production | Live | Real |

## 12. Configuration (`config/commune.json`)

```json
{
  "name": "Château-Landon",
  "postcode": "77570",
  "insee": "TO_CONFIRM",
  "bufferKm": 3,
  "timezone": "Europe/Paris",
  "defaultSpeeds": { "urban": 50, "rural": 80, "residential": 30, "living_street": 20, "service": 20 },
  "hgvLimits": { "minWidthM": 3.5, "minWeightT": 19, "minHeightM": 4.0 },
  "emergency": { "stationName": "TO_CONFIRM", "stationLatLon": [0, 0], "thresholdMin": 2, "respectOneway": true },
  "publicContact": { "phone": "TO_CONFIRM" }
}
```

Values marked `TO_CONFIRM` must be checked with the mairie during M0.
