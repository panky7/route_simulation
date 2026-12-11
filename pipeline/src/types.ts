/**
 * Core data model types for the Déviation data pipeline.
 * Matches specs/data-model.md §2 and §4 and specs/technical-architecture.md §12.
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

export type SectionRef = {
  /** [lon, lat] of first end, rounded to 1e-5 (~1 m) */
  a: [number, number];
  /** [lon, lat] of other end, rounded to 1e-5 (~1 m) */
  b: [number, number];
  name: string | null;
  /** Hint, not authoritative */
  osmWayIds: number[];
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
  forward: boolean;
  lengthM: number;
  speedKmh: number;
  speedSource: "maxspeed" | "default" | "correction";
  allow: EdgeAllow;
  limits: EdgeLimits;
  widthKnown: boolean;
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
  edgeIds: number[];
  osmWayIds: number[];
  inCommune: boolean;
};

export type NetworkNode = {
  id: number;
  lon: number;
  lat: number;
  osmNodeId?: number;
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
  edgeOffset: number;
};

export type PlaceKind =
  | "ecole"
  | "ehpad"
  | "medecin"
  | "pharmacie"
  | "arret_bus"
  | "mairie"
  | "autre";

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

export type Bbox = [number, number, number, number];

export type PolygonRings = [number, number][][];

export type MultiPolygonCoords = PolygonRings[];

export type CommuneConfig = {
  name: string;
  postcode: string;
  insee: string;
  bufferKm: number;
  timezone: string;
  defaultSpeeds: {
    urban: number;
    rural: number;
    residential: number;
    living_street: number;
    service: number;
  };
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
  publicContact: {
    phone: string;
  };
  builtUpArea?: MultiPolygonCoords | null;
};

export type OsmNodeElement = {
  type: "node";
  id: number;
  lat: number;
  lon: number;
  tags?: Record<string, string>;
};

export type OsmWayElement = {
  type: "way";
  id: number;
  nodes: number[];
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
};

export type OsmRelationMember = {
  type: "node" | "way" | "relation";
  ref: number;
  role: string;
  geometry?: { lat: number; lon: number }[];
};

export type OsmRelationElement = {
  type: "relation";
  id: number;
  members: OsmRelationMember[];
  tags?: Record<string, string>;
};

export type OsmElement = OsmNodeElement | OsmWayElement | OsmRelationElement;

export type OsmRawData = {
  version?: number;
  generator?: string;
  osm3s?: {
    timestamp_osm_base?: string;
    copyright?: string;
  };
  /** Study area bbox [minLon, minLat, maxLon, maxLat] recorded by fetch-osm */
  studyBbox?: Bbox;
  /** Commune tight bbox [minLon, minLat, maxLon, maxLat] recorded by fetch-osm */
  communeBbox?: Bbox;
  elements: OsmElement[];
};

export type GeoJsonPolygonGeometry =
  | {
      type: "Polygon";
      coordinates: PolygonRings;
    }
  | {
      type: "MultiPolygon";
      coordinates: MultiPolygonCoords;
    };

export type CommuneBoundaryGeoJson = {
  type: "Feature";
  properties: {
    name: string;
    insee: string;
    bbox: Bbox;
    studyBbox: Bbox;
    bufferKm: number;
    osmRelationId?: number;
  };
  geometry: GeoJsonPolygonGeometry;
};

export type DataWarningKind =
  | "oneway_reversible"
  | "conditional_tag"
  | "maxheight_special"
  | "carriageway_narrow";

export type DataWarning = {
  kind: DataWarningKind;
  osmWayId: number;
  name: string | null;
  refRoute: string | null;
  inCommune: boolean;
  tagKey: string;
  tagValue: string;
  detail: string;
  lon?: number;
  lat?: number;
};

export type UnsnappedAddressReport = {
  banId: string;
  number: string;
  street: string;
  lon: number;
  lat: number;
  nearestDistanceM: number | null;
};

export type OneWayReportEntry = {
  sectionId: number;
  name: string | null;
  refRoute: string | null;
  highway: HighwayClass;
  osmWayIds: number[];
  directionNote: string;
  busContraflow: boolean;
  lengthM: number;
  geometry: string;
  inCommune: boolean;
};

export type LimitReportEntry = {
  sectionId: number;
  name: string | null;
  refRoute: string | null;
  highway: HighwayClass;
  osmWayIds: number[];
  limits: EdgeLimits;
  carriagewayWidthM?: number;
  hgvAccess: Access;
  widthKnown: boolean;
  geometry: string;
  inCommune: boolean;
};

export type PipelineReport = {
  buildId: string;
  osmTimestamp: string;
  communeName: string;
  insee: string;
  bufferKm: number;
  stats: {
    nodes: number;
    sections: number;
    sectionsInCommune: number;
    edges: number;
    turnRestrictions: number;
    addressesTotal: number;
    addressesSnapped: number;
    addressesUnsnapped: number;
    places: number;
    gateways: number;
    networkJsonBytes: number;
    networkBrotliBytes: number;
  };
  oneWayStreets: OneWayReportEntry[];
  limitedStreets: LimitReportEntry[];
  warnings: DataWarning[];
  unsnappedAddresses: UnsnappedAddressReport[];
};
