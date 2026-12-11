# Data Model — Déviation

## 1. Overview

```mermaid
erDiagram
  USER ||--o{ EVENT : "crée"
  USER ||--o{ AUDIT_LOG : "action"
  EVENT ||--o{ CLOSURE : "contient"
  EVENT ||--o{ SIGN_EDIT : "ajuste"
  EVENT ||--o{ ALERT_ACK : "vérifie"
  EVENT ||--o| ANALYSIS : "dernier calcul"
  EVENT ||--o{ EVENT_VERSION : "historique"
  EVENT }o--o| EVENT : "dupliqué de"
  CORRECTION }o--|| SECTION_REF : "s'applique à"
  CLOSURE }o--|{ SECTION_REF : "ferme"
  SETTINGS ||--o{ PLACE : "lieux sensibles"
  SETTINGS ||--o{ GATEWAY_EDIT : "entrées"
```

Two kinds of data:

| Kind | Stored in | Changes |
|---|---|---|
| **Derived network data** (graph, addresses, places, gateways) | Static JSON files per build (`data/<timestamp>/…`) | Rebuilt by the pipeline |
| **Mairie data** (events, closures, corrections, settings, users, audit) | SQLite | Edited in the app |

Mairie data refers to the network by **stable section references**, not raw edge IDs, so references survive a rebuild (see §4).

## 2. Network build files

### 2.1 `network.json`

```ts
type NetworkBuild = {
  buildId: string;            // "2026-12-01T03:00:00Z"
  osmTimestamp: string;       // date of the OSM data
  bbox: [number, number, number, number];
  nodes: { id: number; lon: number; lat: number; osmNodeId?: number }[];
  sections: Section[];
  edges: Edge[];
  turnRestrictions: { viaNode: number; fromEdge: number; toEdge: number; kind: "no" | "only" }[];
};

type Section = {
  id: number;                 // build-local
  ref: SectionRef;            // stable reference, see §4
  name: string | null;        // "Rue de la Libération"
  ref_route: string | null;   // OSM ref, e.g. "D43"
  highway: HighwayClass;
  geometry: string;           // encoded polyline (precision 6), from → to
  lengthM: number;
  edgeIds: number[];          // 1 (one-way) or 2 (two-way)
  osmWayIds: number[];
  inCommune: boolean;
};

type Edge = {
  id: number;
  sectionId: number;
  from: number;               // node id
  to: number;
  forward: boolean;           // same direction as section geometry
  lengthM: number;
  speedKmh: number;
  speedSource: "maxspeed" | "default" | "correction";
  allow: { car: Access; hgv: Access; bus: Access; emergency: Access };
  limits: { widthM?: number; weightT?: number; heightM?: number; lengthM?: number };
  widthKnown: boolean;
  corrected: string[];        // list of correction ids applied
};

type Access = "yes" | "destination" | "no";
type HighwayClass = "motorway" | "trunk" | "primary" | "secondary" | "tertiary"
  | "unclassified" | "residential" | "living_street" | "service";
```

### 2.2 `addresses.json`

```ts
type Address = {
  banId: string;              // BAN "id" (cle_interop)
  number: string;             // "12", "12 bis"
  street: string;             // "Rue de la Libération"
  streetNorm: string;         // lowercased, accents removed, "rue de la liberation"
  lon: number; lat: number;
  sectionId: number | null;   // null if not snapped within 80 m
  edgeOffset: number;         // 0..1 position along section
};
```

### 2.3 `places.json` and `gateways.json`

```ts
type Place = {
  id: string;                 // "osm:n123" or "mairie:7"
  kind: "ecole" | "ehpad" | "medecin" | "pharmacie" | "arret_bus" | "mairie" | "autre";
  name: string;
  lon: number; lat: number;
  sectionId: number;
  source: "osm" | "mairie";
};

type Gateway = {
  id: string;                 // stable: hash of section ref + direction
  name: string;               // "D43 vers Nemours" (admin-editable)
  nodeId: number;
  sectionRef: SectionRef;
  roadClass: HighwayClass;
  weight: number;             // derived from class, admin-editable
  enabled: boolean;
};
```

## 3. OpenStreetMap tag mapping

### 3.1 Direction

| OSM tags | Edges created |
|---|---|
| no `oneway`, or `oneway=no` | forward + backward |
| `oneway=yes` / `true` / `1` | forward only |
| `oneway=-1` / `reverse` | backward only |
| `junction=roundabout` or `junction=circular` (no `oneway` tag) | forward only |
| `oneway=reversible` / `alternating` | **none for routing**; listed in data report as "à vérifier" |
| `highway=motorway` / `motorway_link` (no `oneway` tag) | forward only |
| `oneway:bus=no`, `oneway:psv=no` | adds a backward edge allowed **only** for `bus` |
| `oneway:bicycle=no` | ignored (motor vehicles only) |

### 3.2 Access per profile

Evaluation order, most specific wins: `access` → `vehicle` → `motor_vehicle` → profile-specific tag (`hgv`, `bus`/`psv`, `emergency`).

| Value | Result |
|---|---|
| `yes`, `permissive`, `designated` | `yes` |
| `destination`, `delivery`, `customers` | `destination` (allowed only as first or last part of a trip) |
| `no`, `private`, `agricultural`, `forestry` | `no` (for `emergency`, `private` → `yes`, all others as listed) |

Conditional tags (`*:conditional`, e.g. market-day restrictions) are **not** evaluated in v1. They are listed in the data report so the mairie can decide whether to model them as a correction.

### 3.3 Limits

| Tag | Parsed as | Units handled |
|---|---|---|
| `maxwidth`, `maxwidth:physical` | metres | `"3"`, `"3.5"`, `"3,5"`, `"2.5 m"`, `7'6"` (converted) |
| `maxweight`, `maxweightrating:hgv` | tonnes | `"19"`, `"7.5 t"`, `"3.5"` |
| `maxheight`, `maxheight:physical` | metres | as `maxwidth`; `default`/`none`/`below_default` → ignored, flagged |
| `maxlength` | metres | |
| `width` | metres | Used as a *carriageway* width hint when `maxwidth` is absent: HGV warning if `width < 4.5` |
| `maxspeed` | km/h | `"30"`, `"FR:urban"` → 50, `"FR:rural"` → 80, `"FR:zone30"` → 30, `"FR:walk"` → 20 |

`widthKnown = true` if any of `maxwidth`, `maxwidth:physical`, `width`, or a width correction is present.

## 4. Stable section references

OSM way IDs can change when a way is split. A **SectionRef** identifies a section by its geometry and name, so mairie data can be re-attached after a rebuild:

```ts
type SectionRef = {
  a: [number, number];        // lon/lat of first end, rounded to 1e-5 (~1 m)
  b: [number, number];        // lon/lat of other end
  name: string | null;
  osmWayIds: number[];        // hint, not authoritative
};
```

**Re-attach algorithm** (pipeline step `build-network`, for every closure and correction):
1. Exact match on rounded `a` and `b` (either order) → attach.
2. Otherwise, sections whose ends are both within 15 m of `a` and `b` and whose name matches → attach.
3. Otherwise, chain of sections between the nodes nearest `a` and `b` (shortest path ≤ 1.3 × original length) along same-name streets → attach to the chain.
4. Otherwise → **orphaned**: correction flagged (REQ-COR-05). Closures on non-published events are flagged in the editor; closures on published or finished events keep their stored geometry for display.

## 5. Database (SQLite)

```sql
CREATE TABLE user (
  id            TEXT PRIMARY KEY,             -- uuid
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('lecteur','editeur','valideur','admin')),
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL
);

CREATE TABLE session (
  id            TEXT PRIMARY KEY,             -- hashed token
  user_id       TEXT NOT NULL REFERENCES user(id),
  expires_at    TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL
);

CREATE TABLE login_token (
  token_hash    TEXT PRIMARY KEY,
  email         TEXT NOT NULL,
  expires_at    TEXT NOT NULL,
  used_at       TEXT
);

CREATE TABLE event (
  id                 TEXT PRIMARY KEY,
  slug               TEXT NOT NULL UNIQUE,   -- "brocante-de-printemps-2027"
  name               TEXT NOT NULL,
  type               TEXT NOT NULL CHECK (type IN ('marche','brocante','fete','course_defile','ceremonie','travaux','autre')),
  organiser          TEXT,
  description        TEXT,
  starts_at          TEXT NOT NULL,          -- ISO 8601 with offset
  ends_at            TEXT NOT NULL,
  status             TEXT NOT NULL CHECK (status IN ('brouillon','a_valider','valide','publie','en_cours','termine','annule')),
  is_template        INTEGER NOT NULL DEFAULT 0,
  duplicated_from    TEXT REFERENCES event(id),
  arrete_number      TEXT,
  arrete_date        TEXT,
  notes              TEXT,                   -- retour d'expérience
  network_build_id   TEXT NOT NULL,          -- build used for the last analysis
  version            INTEGER NOT NULL DEFAULT 1,  -- optimistic locking, incremented on every save
  created_by         TEXT NOT NULL REFERENCES user(id),
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE closure (
  id             TEXT PRIMARY KEY,
  event_id       TEXT NOT NULL REFERENCES event(id) ON DELETE CASCADE,
  section_refs   TEXT NOT NULL,              -- JSON: SectionRef[] (ordered chain)
  start_offset   REAL NOT NULL DEFAULT 0,    -- 0..1 on first section (partial closure)
  end_offset     REAL NOT NULL DEFAULT 1,    -- 0..1 on last section
  direction      TEXT NOT NULL DEFAULT 'both' CHECK (direction IN ('both','forward','backward')),
  starts_at      TEXT,                       -- null = event times
  ends_at        TEXT,
  exc_riverains  INTEGER NOT NULL DEFAULT 0,
  exc_secours    INTEGER NOT NULL DEFAULT 1,
  exc_bus        INTEGER NOT NULL DEFAULT 0,
  exc_livraisons INTEGER NOT NULL DEFAULT 0,
  geometry       TEXT NOT NULL,              -- GeoJSON LineString snapshot (for display if orphaned)
  label          TEXT NOT NULL               -- "Rue de la Libération (de la Place X à la Rue Y)"
);

CREATE TABLE analysis (
  event_id       TEXT PRIMARY KEY REFERENCES event(id) ON DELETE CASCADE,
  event_version  INTEGER NOT NULL,
  build_id       TEXT NOT NULL,
  input_hash     TEXT NOT NULL,              -- hash(closures, settings, build)
  result         TEXT NOT NULL,              -- JSON AnalysisResult (§6)
  computed_at    TEXT NOT NULL
);

CREATE TABLE alert_ack (
  event_id       TEXT NOT NULL REFERENCES event(id) ON DELETE CASCADE,
  alert_key      TEXT NOT NULL,              -- stable key, e.g. "hgv.unknown:<sectionRefHash>"
  comment        TEXT,
  user_id        TEXT NOT NULL REFERENCES user(id),
  at             TEXT NOT NULL,
  PRIMARY KEY (event_id, alert_key)
);

CREATE TABLE sign_edit (
  event_id       TEXT NOT NULL REFERENCES event(id) ON DELETE CASCADE,
  sign_key       TEXT NOT NULL,              -- hash(type, nodeRef, facing) or "manual:<uuid>"
  action         TEXT NOT NULL CHECK (action IN ('move','relabel','delete','add')),
  payload        TEXT NOT NULL,              -- JSON {lon,lat,label,type,facingDeg}
  PRIMARY KEY (event_id, sign_key)
);

CREATE TABLE event_version (
  event_id       TEXT NOT NULL REFERENCES event(id) ON DELETE CASCADE,
  version        INTEGER NOT NULL,
  snapshot       TEXT NOT NULL,              -- JSON of event + closures + sign edits + acks
  status         TEXT NOT NULL,
  at             TEXT NOT NULL,
  PRIMARY KEY (event_id, version)
);  -- snapshot written at each status transition, not every autosave

CREATE TABLE correction (
  id             TEXT PRIMARY KEY,
  section_ref    TEXT NOT NULL,              -- JSON SectionRef
  field          TEXT NOT NULL CHECK (field IN ('oneway','hgv','width','weight','height','deadend','speed','note')),
  value          TEXT NOT NULL,              -- 'forward'|'backward'|'both', 'no', '2.8', ...
  reason         TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','orphaned','obsolete')),
  created_by     TEXT NOT NULL REFERENCES user(id),
  created_at     TEXT NOT NULL
);

CREATE TABLE settings (
  key            TEXT PRIMARY KEY,           -- 'emergency', 'speeds', 'hgvLimits', ...
  value          TEXT NOT NULL               -- JSON
);

CREATE TABLE place_mairie (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, lon REAL NOT NULL, lat REAL NOT NULL
);

CREATE TABLE gateway_edit (
  gateway_id TEXT PRIMARY KEY, name TEXT, weight REAL, enabled INTEGER
);

CREATE TABLE audit_log (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  at             TEXT NOT NULL,
  user_id        TEXT REFERENCES user(id),
  action         TEXT NOT NULL,              -- 'event.transition', 'event.publish', 'correction.create', ...
  target         TEXT NOT NULL,              -- 'event:<id>'
  detail         TEXT                        -- JSON {from, to, version, comment}
);
```

## 6. Analysis result

```ts
type AnalysisResult = {
  buildId: string;
  inputHash: string;
  profiles: Record<"car" | "hgv" | "emergency", ProfileResult>;
  unreachable: { street: string; sectionRef: SectionRef; banIds: string[]; severity: Severity }[];
  places: { placeId: string; before: number | null; after: number | null; severity: Severity | null }[];
  emergency: { delayed: { banId: string; deltaS: number }[]; unreachable: string[] };
  alerts: Alert[];
  signs: Sign[];              // proposed, before sign_edit is applied
};

type ProfileResult = {
  detours: {
    from: string; to: string;          // gateway or place ids
    baseline: number[]; detour: number[];   // edge ids
    deltaM: number; deltaS: number;
  }[];
  noRoute: { from: string; to: string }[];
  load: { sectionId: number; value: number; level: "faible" | "moyen" | "fort" }[];
};

type Severity = "bloquant" | "a_verifier";

type Alert = {
  key: string;                // stable, used by alert_ack
  kind: "noRoute" | "unreachable" | "place" | "placeSlow"
      | "hgv.narrow" | "hgv.weight" | "hgv.height" | "hgv.forbidden" | "hgv.unknown"
      | "emergency.time" | "emergency.none" | "rd" | "overlap";
  severity: Severity;
  params: Record<string, string | number>;   // fills the fr.json template
  geometry: GeoJSON.Geometry;
};

type Sign = {
  key: string;
  number: number;
  type: "barree" | "deviation" | "rappel" | "info";
  lon: number; lat: number;
  facingDeg: number;          // bearing of the traffic the sign faces
  street: string;
  label: string;              // "Déviation → Nemours"
};
```

## 7. Public event payload (`/evenements/[slug]`)

Only what residents need. No staff names, comments or alerts.

```ts
type PublicEvent = {
  slug: string; name: string; type: string; description: string | null;
  startsAt: string; endsAt: string;
  status: "a_venir" | "en_cours" | "termine" | "annule";
  arrete: { number: string; date: string } | null;
  closures: { label: string; window: string; exceptions: string[]; geometry: GeoJSON.LineString }[];
  howto: { from: string; to: string; via: string[] }[];   // car profile only, plain language
  detourGeometry: GeoJSON.MultiLineString;
  pdfUrl: string; icsUrl: string; mapImageUrl: string;
  dataDate: string;
};
```

## 8. Exports

| Export | Content |
|---|---|
| GeoJSON | `FeatureCollection` with `properties.kind` ∈ `fermeture`, `deviation`, `panneau`, and French property names (`rue`, `horaires`, `exceptions`, `numero`, `type`) |
| Signs CSV | `numero;type;rue;libelle;latitude;longitude;orientation` (semicolon-separated, UTF-8 with BOM so Excel opens it in French locale) |
| PDF | See `design.md` §5.7 |
