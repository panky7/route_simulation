/**
 * Core strict TypeScript types for @deviation/engine.
 * Matches specs/data-model.md §2, §4, §6 and specs/technical-architecture.md §5, §12.
 * Zero `any` allowed.
 */

export type Access = "yes" | "destination" | "no";

export type HighwayClass =
  | "motorway"
  | "trunk"
  | "primary"
  | "secondary"
  | "tertiary"
  | "unclassified"
  | "residential"
  | "living_street"
  | "service";

export type VehicleProfile = "car" | "hgv" | "emergency";

export type SectionRef = {
  /** [lon, lat] of first end, rounded to 1e-5 (~1 m) */
  a: [number, number];
  /** [lon, lat] of other end, rounded to 1e-5 (~1 m) */
  b: [number, number];
  name: string | null;
  /** OSM way IDs hint, not authoritative */
  osmWayIds: number[];
};

export type NetworkNode = {
  id: number;
  lon: number;
  lat: number;
  osmNodeId?: number;
};

export type EdgeAllow = {
  car: Access;
  hgv: Access;
  bus: Access;
  emergency: Access;
};

export type EdgeLimits = {
  widthM?: number;
  weightT?: number;
  heightM?: number;
  lengthM?: number;
};

export type Edge = {
  id: number;
  sectionId: number;
  from: number;
  to: number;
  /** Same direction as section geometry */
  forward: boolean;
  lengthM: number;
  speedKmh: number;
  speedSource: "maxspeed" | "default" | "correction";
  allow: EdgeAllow;
  limits: EdgeLimits;
  widthKnown: boolean;
  /** List of local correction IDs applied */
  corrected: string[];
};

export type Section = {
  id: number;
  ref: SectionRef;
  name: string | null;
  ref_route: string | null;
  highway: HighwayClass;
  /** Encoded polyline (precision 6), from → to */
  geometry: string;
  lengthM: number;
  /** 1 (one-way) or 2 (two-way) */
  edgeIds: number[];
  osmWayIds: number[];
  inCommune: boolean;
};

export type TurnRestriction = {
  viaNode: number;
  fromEdge: number;
  toEdge: number;
  kind: "no" | "only";
};

export type NetworkBuild = {
  buildId: string;
  osmTimestamp: string;
  /** [minLon, minLat, maxLon, maxLat] */
  bbox: [number, number, number, number];
  nodes: NetworkNode[];
  sections: Section[];
  edges: Edge[];
  turnRestrictions: TurnRestriction[];
};

export type Address = {
  banId: string;
  number: string;
  street: string;
  streetNorm: string;
  lon: number;
  lat: number;
  sectionId: number | null;
  /** 0..1 position along section */
  edgeOffset: number;
};

export type PlaceKind =
  "ecole" | "ehpad" | "medecin" | "pharmacie" | "arret_bus" | "mairie" | "autre";

export type Place = {
  id: string;
  kind: PlaceKind;
  name: string;
  lon: number;
  lat: number;
  sectionId: number;
  source: "osm" | "mairie";
};

export type Gateway = {
  id: string;
  name: string;
  nodeId: number;
  sectionRef: SectionRef;
  roadClass: HighwayClass;
  weight: number;
  enabled: boolean;
};

export type ClosureDirection = "both" | "forward" | "backward";

export type ClosureExceptions = {
  riverains: boolean;
  secours: boolean;
  bus: boolean;
  livraisons: boolean;
};

export type ClosureInput = {
  id: string;
  /** Ordered chain of section IDs in the current NetworkBuild */
  sectionIds: number[];
  /** Optional stable references (used when sectionIds need resolution) */
  sectionRefs?: SectionRef[];
  /** 0..1 on the first section (default 0) */
  startOffset?: number;
  /** 0..1 on the last section (default 1) */
  endOffset?: number;
  /** Direction blocked by the closure */
  direction: ClosureDirection;
  /** Optional ISO-8601 time window; null/undefined inherits event times */
  startsAt?: string | null;
  endsAt?: string | null;
  exceptions?: Partial<ClosureExceptions>;
};

export type RouteResult = {
  edgeIds: number[];
  nodeIds: number[];
  distanceM: number;
  timeS: number;
};

export type Detour = {
  /** Origin gateway ID */
  from: string;
  /** Destination gateway or place ID */
  to: string;
  /** Baseline route edge IDs */
  baseline: number[];
  /** Detour route edge IDs */
  detour: number[];
  /** Added distance in metres (detour - baseline) */
  deltaM: number;
  /** Added travel time in seconds (detour - baseline) */
  deltaS: number;
};

export type NoRoutePair = {
  from: string;
  to: string;
};

export type LoadLevel = "faible" | "moyen" | "fort";

export type SectionLoad = {
  sectionId: number;
  /** Normalised diverted-traffic value in (0, 1] */
  value: number;
  level: LoadLevel;
};

export type ProfileResult = {
  detours: Detour[];
  noRoute: NoRoutePair[];
  load: SectionLoad[];
};

export type Severity = "bloquant" | "a_verifier";

export type AlertKind =
  | "noRoute"
  | "unreachable"
  | "place"
  | "placeSlow"
  | "hgv.narrow"
  | "hgv.weight"
  | "hgv.height"
  | "hgv.forbidden"
  | "hgv.unknown"
  | "emergency.time"
  | "emergency.none"
  | "rd"
  | "overlap";

export type GeoJsonPosition = [number, number];

export type GeoJsonGeometry =
  | { type: "Point"; coordinates: GeoJsonPosition }
  | { type: "LineString"; coordinates: GeoJsonPosition[] }
  | { type: "MultiLineString"; coordinates: GeoJsonPosition[][] }
  | { type: "Polygon"; coordinates: GeoJsonPosition[][] }
  | { type: "MultiPolygon"; coordinates: GeoJsonPosition[][][] };

export type Alert = {
  /** Stable key used by alert_ack */
  key: string;
  kind: AlertKind;
  severity: Severity;
  /** Template parameters for fr.json */
  params: Record<string, string | number>;
  geometry: GeoJsonGeometry;
};

export type SignType = "barree" | "deviation" | "rappel" | "info";

export type Sign = {
  key: string;
  number: number;
  type: SignType;
  lon: number;
  lat: number;
  /** Bearing in degrees [0, 360) of the traffic the sign faces */
  facingDeg: number;
  street: string;
  label: string;
};

export type UnreachableGroup = {
  street: string;
  sectionRef: SectionRef;
  banIds: string[];
  severity: Severity;
};

export type PlaceImpact = {
  placeId: string;
  before: number | null;
  after: number | null;
  severity: Severity | null;
};

export type EmergencyImpact = {
  delayed: { banId: string; deltaS: number }[];
  unreachable: string[];
};

export type AnalysisResult = {
  buildId: string;
  inputHash: string;
  profiles: Record<VehicleProfile, ProfileResult>;
  unreachable: UnreachableGroup[];
  places: PlaceImpact[];
  emergency: EmergencyImpact;
  alerts: Alert[];
  signs: Sign[];
};

export type EngineSettings = {
  hgvLimits: {
    minWidthM: number;
    minWeightT: number;
    minHeightM: number;
  };
  emergency: {
    stationName: string;
    stationLatLon: [number, number];
    thresholdMin: number;
    respectOneway: boolean;
  };
  /** Turn penalty in seconds when turn angle exceeds turnAngleThresholdDeg (default 6 s) */
  turnPenaltyS?: number;
  /** Turn angle threshold in degrees (default 60°) */
  turnAngleThresholdDeg?: number;
  /** Sensitive place slowdown threshold in seconds (default 180 s = 3 min) */
  placeSlowThresholdS?: number;
};
