/**
 * T-04: Build the directed road network (`NetworkBuild`) from raw OSM JSON and commune boundary.
 *
 * Implements specs/data-model.md §2.1, §3, §4, specs/technical-architecture.md §5.1,
 * and REQ-NET-02, REQ-NET-03, REQ-NET-04.
 */

import {
  encodePolyline,
  pointInBbox,
  pointInGeometry,
  pointInMultiPolygon,
  pointInRing,
  polylineLengthM,
  roundCoord1e5,
} from "./geo.js";
import {
  extractConditionalTags,
  isAnyMotorVehicleAllowed,
  parseAccess,
  parseDirection,
  parseHighwayClass,
  parseLimits,
  resolveSpeed,
} from "./parse-tags.js";
import type {
  Bbox,
  CommuneBoundaryGeoJson,
  CommuneConfig,
  DataWarning,
  Edge,
  EdgeAllow,
  HighwayClass,
  LimitReportEntry,
  NetworkBuild,
  NetworkNode,
  OneWayReportEntry,
  OsmNodeElement,
  OsmRawData,
  OsmRelationElement,
  OsmWayElement,
  Section,
  SectionRef,
  TurnRestriction,
} from "./types.js";

export type BuildNetworkInput = {
  osm: OsmRawData;
  config: CommuneConfig;
  communeBoundary?: CommuneBoundaryGeoJson;
  buildId?: string;
};

export type BuildNetworkOutput = {
  network: NetworkBuild;
  oneWayStreets: OneWayReportEntry[];
  limitedStreets: LimitReportEntry[];
  warnings: DataWarning[];
  /** Lookup from sectionId -> OSM destination tag (used by gateway naming) */
  sectionDestinations: Map<number, string>;
};

type DrivableWayMeta = {
  way: OsmWayElement;
  highway: HighwayClass;
  tags: Record<string, string>;
  allow: EdgeAllow;
  direction: ReturnType<typeof parseDirection>;
  limitsRes: ReturnType<typeof parseLimits>;
  validNodeIds: number[];
};

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round6(val: number): number {
  return Math.round(val * 1e6) / 1e6;
}

/**
 * Extract closed `landuse=residential` polygon rings from OSM data for built-up area speed defaults
 * (technical-architecture.md §5.1).
 */
function extractResidentialRings(
  osm: OsmRawData,
  nodeCoords: Map<number, [number, number]>,
): [number, number][][] {
  const rings: [number, number][][] = [];
  for (const el of osm.elements) {
    if (el.type !== "way") continue;
    if (el.tags?.["landuse"] !== "residential") continue;
    if (el.nodes.length < 4) continue;
    if (el.nodes[0] !== el.nodes[el.nodes.length - 1]) continue;
    const coords: [number, number][] = [];
    let ok = true;
    for (const nid of el.nodes) {
      const pt = nodeCoords.get(nid);
      if (!pt) {
        ok = false;
        break;
      }
      coords.push(pt);
    }
    if (ok && coords.length >= 4) {
      rings.push(coords);
    }
  }
  return rings;
}

function isInBuiltUpArea(
  lon: number,
  lat: number,
  residentialRings: readonly [number, number][][],
  config: CommuneConfig,
): boolean {
  if (config.builtUpArea && pointInMultiPolygon(lon, lat, config.builtUpArea)) {
    return true;
  }
  for (const ring of residentialRings) {
    if (pointInRing(lon, lat, ring)) {
      return true;
    }
  }
  return false;
}

function isSectionInCommune(
  coords: readonly [number, number][],
  communeBoundary: CommuneBoundaryGeoJson | undefined,
  communeBbox: Bbox | undefined,
): boolean {
  const first = coords[0];
  const last = coords[coords.length - 1];
  const mid = coords[Math.floor(coords.length / 2)];
  if (!first || !last || !mid) return false;
  const samplePoints: [number, number][] = [mid, first, last];

  if (communeBoundary) {
    return samplePoints.some(([lon, lat]) => pointInGeometry(lon, lat, communeBoundary.geometry));
  }
  if (communeBbox) {
    return samplePoints.some(([lon, lat]) => pointInBbox(lon, lat, communeBbox));
  }
  return true;
}

/**
 * Split a way's node sequence at junction nodes (degree >= 2).
 * If a split segment forms a closed loop with identical start/end nodes (e.g. a roundabout with 1 exit),
 * split it once at its midpoint so every section has distinct `from` and `to` nodes.
 */
function splitWayIntoSegments(
  nodeIds: readonly number[],
  junctionNodes: ReadonlySet<number>,
): number[][] {
  if (nodeIds.length < 2) return [];

  const rawSegments: number[][] = [];
  let start = 0;

  for (let i = 1; i < nodeIds.length - 1; i++) {
    const nid = nodeIds[i];
    if (nid !== undefined && junctionNodes.has(nid)) {
      rawSegments.push(nodeIds.slice(start, i + 1));
      start = i;
    }
  }
  rawSegments.push(nodeIds.slice(start));

  // Avoid degenerate self-loops where start === end
  const finalSegments: number[][] = [];
  for (const seg of rawSegments) {
    if (seg.length >= 3 && seg[0] === seg[seg.length - 1]) {
      const mid = Math.floor(seg.length / 2);
      finalSegments.push(seg.slice(0, mid + 1));
      finalSegments.push(seg.slice(mid));
    } else if (seg.length >= 2 && seg[0] !== seg[seg.length - 1]) {
      finalSegments.push(seg);
    }
  }
  return finalSegments;
}

/**
 * Build the complete directed road network from raw OSM data.
 */
export function buildNetwork(input: BuildNetworkInput): BuildNetworkOutput {
  const { osm, config, communeBoundary } = input;
  const buildId = input.buildId ?? new Date().toISOString();
  const osmTimestamp = osm.osm3s?.timestamp_osm_base ?? buildId;

  // 1. Index all OSM node coordinates
  const nodeCoords = new Map<number, [number, number]>();
  for (const el of osm.elements) {
    if (el.type === "node") {
      nodeCoords.set(el.id, [el.lon, el.lat]);
    }
  }

  // 2. Extract residential landuse polygons for urban/rural default speed detection
  const residentialRings = extractResidentialRings(osm, nodeCoords);

  const warnings: DataWarning[] = [];
  const drivableWays: DrivableWayMeta[] = [];

  // 3. Filter and parse all OSM highway ways (REQ-NET-02, REQ-NET-03, REQ-NET-04)
  for (const el of osm.elements) {
    if (el.type !== "way") continue;
    const tags = el.tags ?? {};
    const highway = parseHighwayClass(tags["highway"]);
    if (!highway) continue;

    const validNodeIds = el.nodes.filter((nid) => nodeCoords.has(nid));
    if (validNodeIds.length < 2) continue;

    const wayCoords: [number, number][] = [];
    for (const nid of validNodeIds) {
      const pt = nodeCoords.get(nid);
      if (pt) wayCoords.push(pt);
    }
    const midPt = wayCoords[Math.floor(wayCoords.length / 2)];
    if (!midPt) continue;
    const wayInCommune = isSectionInCommune(wayCoords, communeBoundary, osm.communeBbox);
    const name = tags["name"]?.trim() || null;
    const refRoute = tags["ref"]?.trim() || null;

    const direction = parseDirection(tags);
    const allow = parseAccess(tags);
    const limitsRes = parseLimits(tags);

    // Collect `*:conditional` tags for the data report (data-model.md §3.2)
    for (const cond of extractConditionalTags(tags)) {
      warnings.push({
        kind: "conditional_tag",
        osmWayId: el.id,
        name,
        refRoute,
        inCommune: wayInCommune,
        tagKey: cond.key,
        tagValue: cond.value,
        detail: `Restriction conditionnelle non évaluée en v1 (${cond.key}=${cond.value})`,
        lon: midPt[0],
        lat: midPt[1],
      });
    }

    // Collect flagged special maxheight values (data-model.md §3.3 Row 3)
    for (const mh of limitsRes.flaggedMaxheightValues) {
      warnings.push({
        kind: "maxheight_special",
        osmWayId: el.id,
        name,
        refRoute,
        inCommune: wayInCommune,
        tagKey: mh.key,
        tagValue: mh.value,
        detail: `Hauteur maximale non numérique (${mh.key}=${mh.value}) — ignorée, à vérifier`,
        lon: midPt[0],
        lat: midPt[1],
      });
    }

    // Collect reversible / alternating oneway warnings (data-model.md §3.1 Row 5: none for routing)
    if (direction.reversible) {
      warnings.push({
        kind: "oneway_reversible",
        osmWayId: el.id,
        name,
        refRoute,
        inCommune: wayInCommune,
        tagKey: "oneway",
        tagValue: tags["oneway"] ?? "reversible",
        detail: "Sens de circulation réversible ou alterné — exclu du routage, à vérifier",
        lon: midPt[0],
        lat: midPt[1],
      });
      continue;
    }

    // Exclude ways where NO motor vehicle profile is permitted (REQ-NET-02)
    if (!isAnyMotorVehicleAllowed(allow)) {
      continue;
    }

    // Collect carriageway width < 4.5 m hint warning when maxwidth is absent (data-model.md §3.3 Row 5)
    if (limitsRes.hgvWidthHintWarning && limitsRes.carriagewayWidthM !== undefined) {
      warnings.push({
        kind: "carriageway_narrow",
        osmWayId: el.id,
        name,
        refRoute,
        inCommune: wayInCommune,
        tagKey: "width",
        tagValue: String(limitsRes.carriagewayWidthM),
        detail: `Largeur de chaussée indiquée (${limitsRes.carriagewayWidthM} m < 4,5 m) sans panneau de largeur maximale — à vérifier pour les poids lourds`,
        lon: midPt[0],
        lat: midPt[1],
      });
    }

    drivableWays.push({
      way: el,
      highway,
      tags,
      allow,
      direction,
      limitsRes,
      validNodeIds,
    });
  }

  // 4. Identify junction nodes (shared by >= 2 ways or visited multiple times)
  const nodeUsageCount = new Map<number, number>();
  for (const meta of drivableWays) {
    for (const nid of meta.validNodeIds) {
      nodeUsageCount.set(nid, (nodeUsageCount.get(nid) ?? 0) + 1);
    }
  }
  const junctionNodes = new Set<number>();
  for (const [nid, count] of nodeUsageCount.entries()) {
    if (count >= 2) {
      junctionNodes.add(nid);
    }
  }

  // 5. Build graph nodes, sections, and directed edges
  const osmNodeToGraphId = new Map<number, number>();
  const nodes: NetworkNode[] = [];
  const sections: Section[] = [];
  const edges: Edge[] = [];
  const oneWayStreets: OneWayReportEntry[] = [];
  const limitedStreets: LimitReportEntry[] = [];
  const sectionDestinations = new Map<number, string>();

  // Track directed edges per OSM way for turn restriction resolution
  const wayEdges = new Map<number, Edge[]>();

  const getOrCreateGraphNode = (osmNodeId: number): number => {
    const existing = osmNodeToGraphId.get(osmNodeId);
    if (existing !== undefined) return existing;
    const coord = nodeCoords.get(osmNodeId) ?? [0, 0];
    const id = nodes.length;
    nodes.push({
      id,
      lon: round6(coord[0]),
      lat: round6(coord[1]),
      osmNodeId,
    });
    osmNodeToGraphId.set(osmNodeId, id);
    return id;
  };

  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;

  for (const meta of drivableWays) {
    const segments = splitWayIntoSegments(meta.validNodeIds, junctionNodes);
    const name = meta.tags["name"]?.trim() || null;
    const refRoute = meta.tags["ref"]?.trim() || null;
    const destination =
      meta.tags["destination"]?.trim() ||
      meta.tags["destination:forward"]?.trim() ||
      meta.tags["destination:backward"]?.trim() ||
      undefined;

    for (const segNodes of segments) {
      const startOsmId = segNodes[0];
      const endOsmId = segNodes[segNodes.length - 1];
      if (startOsmId === undefined || endOsmId === undefined) continue;
      const startNodeId = getOrCreateGraphNode(startOsmId);
      const endNodeId = getOrCreateGraphNode(endOsmId);

      const coords: [number, number][] = [];
      for (const nid of segNodes) {
        const pt = nodeCoords.get(nid);
        if (pt) coords.push(pt);
      }
      const firstCoord = coords[0];
      const lastCoord = coords[coords.length - 1];
      const midPt = coords[Math.floor(coords.length / 2)];
      if (!firstCoord || !lastCoord || !midPt) continue;

      for (const [lon, lat] of coords) {
        if (lon < minLon) minLon = lon;
        if (lat < minLat) minLat = lat;
        if (lon > maxLon) maxLon = lon;
        if (lat > maxLat) maxLat = lat;
      }

      const lengthM = Math.max(0.1, round1(polylineLengthM(coords)));
      const geometry = encodePolyline(coords, 6);
      const inCommune = isSectionInCommune(coords, communeBoundary, osm.communeBbox);
      const inBuiltUp = isInBuiltUpArea(midPt[0], midPt[1], residentialRings, config);
      const { speedKmh, speedSource } = resolveSpeed(
        meta.tags,
        meta.highway,
        inBuiltUp,
        config.defaultSpeeds,
      );

      const sectionId = sections.length;
      const sectionRef: SectionRef = {
        a: roundCoord1e5(firstCoord),
        b: roundCoord1e5(lastCoord),
        name,
        osmWayIds: [meta.way.id],
      };

      const createdEdgeIds: number[] = [];
      const pushEdge = (from: number, to: number, forward: boolean, allow: EdgeAllow): void => {
        const edgeId = edges.length;
        const edge: Edge = {
          id: edgeId,
          sectionId,
          from,
          to,
          forward,
          lengthM,
          speedKmh,
          speedSource,
          allow,
          limits: { ...meta.limitsRes.limits },
          widthKnown: meta.limitsRes.widthKnown,
          corrected: [],
        };
        edges.push(edge);
        createdEdgeIds.push(edgeId);
        let list = wayEdges.get(meta.way.id);
        if (!list) {
          list = [];
          wayEdges.set(meta.way.id, list);
        }
        list.push(edge);
      };

      if (meta.direction.forward) {
        pushEdge(startNodeId, endNodeId, true, meta.allow);
      }
      if (meta.direction.backward) {
        pushEdge(endNodeId, startNodeId, false, meta.allow);
      }
      // data-model.md §3.1 Row 7: `oneway:bus=no`, `oneway:psv=no` adds a contraflow edge allowed ONLY for `bus`.
      if (meta.direction.backwardBusOnly) {
        pushEdge(endNodeId, startNodeId, false, {
          car: "no",
          hgv: "no",
          bus: meta.allow.bus === "no" ? "no" : "yes",
          emergency: "no",
        });
      }
      if (meta.direction.forwardBusOnly) {
        pushEdge(startNodeId, endNodeId, true, {
          car: "no",
          hgv: "no",
          bus: meta.allow.bus === "no" ? "no" : "yes",
          emergency: "no",
        });
      }

      if (createdEdgeIds.length === 0) continue;

      sections.push({
        id: sectionId,
        ref: sectionRef,
        name,
        ref_route: refRoute,
        highway: meta.highway,
        geometry,
        lengthM,
        edgeIds: createdEdgeIds,
        osmWayIds: [meta.way.id],
        inCommune,
      });

      if (destination) {
        sectionDestinations.set(sectionId, destination);
      }

      // Track one-way streets for the workshop report
      const isOneWayForCars = !(meta.direction.forward && meta.direction.backward);
      if (isOneWayForCars) {
        oneWayStreets.push({
          sectionId,
          name,
          refRoute,
          highway: meta.highway,
          osmWayIds: [meta.way.id],
          directionNote: meta.direction.directionNote,
          busContraflow: meta.direction.backwardBusOnly || meta.direction.forwardBusOnly,
          lengthM,
          geometry,
          inCommune,
        });
      }

      // Track streets with physical/HGV restrictions for the workshop report
      const hasLimit =
        meta.limitsRes.limits.widthM !== undefined ||
        meta.limitsRes.limits.weightT !== undefined ||
        meta.limitsRes.limits.heightM !== undefined ||
        meta.limitsRes.limits.lengthM !== undefined ||
        meta.limitsRes.hgvWidthHintWarning ||
        meta.allow.hgv !== "yes";

      if (hasLimit) {
        limitedStreets.push({
          sectionId,
          name,
          refRoute,
          highway: meta.highway,
          osmWayIds: [meta.way.id],
          limits: { ...meta.limitsRes.limits },
          carriagewayWidthM: meta.limitsRes.carriagewayWidthM,
          hgvAccess: meta.allow.hgv,
          widthKnown: meta.limitsRes.widthKnown,
          geometry,
          inCommune,
        });
      }
    }
  }

  // 6. Resolve OSM `type=restriction` relations into TurnRestrictions (technical-architecture.md §5.1)
  const turnRestrictions: TurnRestriction[] = [];
  const seenTurnRestrictions = new Set<string>();

  for (const el of osm.elements) {
    if (el.type !== "relation") continue;
    const rel: OsmRelationElement = el;
    if (rel.tags?.["type"] !== "restriction") continue;
    const restrictionTag = rel.tags["restriction"]?.trim().toLowerCase();
    if (!restrictionTag) continue;

    let kind: "no" | "only" | null = null;
    if (restrictionTag.startsWith("no_")) {
      kind = "no";
    } else if (restrictionTag.startsWith("only_")) {
      kind = "only";
    }
    if (!kind) continue;

    const viaMember = rel.members.find((m) => m.role === "via" && m.type === "node");
    const fromMember = rel.members.find((m) => m.role === "from" && m.type === "way");
    const toMember = rel.members.find((m) => m.role === "to" && m.type === "way");
    if (!viaMember || !fromMember || !toMember) continue;

    const viaNode = osmNodeToGraphId.get(viaMember.ref);
    if (viaNode === undefined) continue;

    const fromCandidates = (wayEdges.get(fromMember.ref) ?? []).filter((e) => e.to === viaNode);
    const toCandidates = (wayEdges.get(toMember.ref) ?? []).filter((e) => e.from === viaNode);

    for (const fe of fromCandidates) {
      for (const te of toCandidates) {
        const key = `${viaNode}:${fe.id}:${te.id}:${kind}`;
        if (seenTurnRestrictions.has(key)) continue;
        seenTurnRestrictions.add(key);
        turnRestrictions.push({
          viaNode,
          fromEdge: fe.id,
          toEdge: te.id,
          kind,
        });
      }
    }
  }

  const bbox: Bbox =
    osm.studyBbox ??
    communeBoundary?.properties.studyBbox ??
    (Number.isFinite(minLon)
      ? [round6(minLon), round6(minLat), round6(maxLon), round6(maxLat)]
      : [0, 0, 0, 0]);

  return {
    network: {
      buildId,
      osmTimestamp,
      bbox,
      nodes,
      sections,
      edges,
      turnRestrictions,
    },
    oneWayStreets,
    limitedStreets,
    warnings,
    sectionDestinations,
  };
}

/**
 * Helper to look up OSM node element coordinates safely (exported for places/tests).
 */
export function indexOsmNodes(
  elements: readonly (OsmNodeElement | OsmWayElement | OsmRelationElement)[],
): Map<number, [number, number]> {
  const map = new Map<number, [number, number]>();
  for (const el of elements) {
    if (el.type === "node") {
      map.set(el.id, [el.lon, el.lat]);
    }
  }
  return map;
}
