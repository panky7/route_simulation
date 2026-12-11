/**
 * Adjacency graph construction, bearing computation, profile access resolution,
 * turn restriction indexing, and closure edge-blocking resolution for @deviation/engine.
 */

import { bearingDeg, decodePolyline, haversineM } from "./polyline.js";
import {
  DEFAULT_HGV_LIMITS,
  type Access,
  type ClosureDirection,
  type ClosureExceptions,
  type ClosureInput,
  type Edge,
  type HgvLimits,
  type NetworkBuild,
  type Section,
  type SectionRef,
  type VehicleProfile,
} from "./types.js";

export const ACCESS_NO = 0;
export const ACCESS_YES = 1;
export const ACCESS_DESTINATION = 2;

export type AccessCode = typeof ACCESS_NO | typeof ACCESS_YES | typeof ACCESS_DESTINATION;

export type PartialClosureSpan = {
  closureId: string;
  sectionId: number;
  startOffset: number;
  endOffset: number;
  direction: ClosureDirection;
  exceptions: ClosureExceptions;
};

export type ResolvedClosures = {
  /** Indexed by dense edgeIdx (1 = blocked, 0 = open) */
  blockedEdgeIndices: Uint8Array;
  /** Original Edge IDs blocked for this profile */
  blockedEdgeIds: Set<number>;
  /** Original Section IDs touched by at least one blocking closure */
  blockedSectionIds: Set<number>;
  /** Partial or full closure spans per sectionId (for offset-level checks) */
  partialSpans: Map<number, PartialClosureSpan[]>;
  /** Section IDs closed with the `riverains` exception enabled */
  riverainsSectionIds: Set<number>;
};

export type RoutingGraph = {
  readonly network: NetworkBuild;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly sectionCount: number;

  /** Dense node index -> original node ID */
  readonly nodeIds: Int32Array;
  readonly nodeLon: Float64Array;
  readonly nodeLat: Float64Array;
  readonly nodeIdToIdx: Map<number, number>;
  /** Number of distinct sections incident to each node (<= 1 means dead end) */
  readonly nodeSectionDegree: Int32Array;

  /** Dense edge index -> original edge ID */
  readonly edgeIds: Int32Array;
  readonly edgeIdToIdx: Map<number, number>;
  readonly edgeFromIdx: Int32Array;
  readonly edgeToIdx: Int32Array;
  readonly edgeSectionId: Int32Array;
  readonly edgeSectionIdx: Int32Array;
  /** 1 = forward (same direction as section geometry), 0 = backward */
  readonly edgeForward: Uint8Array;
  readonly edgeLengthM: Float64Array;
  readonly edgeSpeedKmh: Float64Array;
  readonly edgeTravelTimeS: Float64Array;
  readonly edgeStartBearing: Float64Array;
  readonly edgeEndBearing: Float64Array;

  /** Physical limit values per dense edgeIdx (NaN when unspecified) */
  readonly edgeLimitsWidthM: Float64Array;
  readonly edgeLimitsWeightT: Float64Array;
  readonly edgeLimitsHeightM: Float64Array;

  /** Access codes per vehicle profile (0 = no, 1 = yes, 2 = destination) */
  readonly edgeAllowCar: Uint8Array;
  readonly edgeAllowHgv: Uint8Array;
  /** Effective HGV access combining car/hgv tags and DEFAULT_HGV_LIMITS */
  readonly edgeEffectiveHgvDefault: Uint8Array;
  readonly edgeAllowBus: Uint8Array;
  readonly edgeAllowEmergency: Uint8Array;

  /** CSR outgoing edge adjacency indexed by dense node index */
  readonly adjOffsets: Int32Array;
  readonly adjEdgeIndices: Int32Array;

  /** CSR incoming edge adjacency indexed by dense node index */
  readonly revAdjOffsets: Int32Array;
  readonly revAdjEdgeIndices: Int32Array;

  /** Dense section lookup */
  readonly sectionIdToIdx: Map<number, number>;
  readonly sectionsByIdx: readonly Section[];
  readonly edgesByIdx: readonly Edge[];
  /** Decoded [lon, lat] coordinates per dense sectionIdx */
  readonly decodedSectionCoords: readonly (readonly [number, number][])[];
  /** Dense edge indices belonging to each dense section index */
  readonly sectionEdgeIndices: readonly Int32Array[];

  /**
   * Effective maximum speed (m/s) used as denominator in the A* haversine heuristic.
   * Guaranteed >= straightLineM / edgeTravelTimeS for every edge so the heuristic is always admissible.
   */
  readonly maxSpeedMps: number;

  /** Turn restrictions keyed by dense fromEdgeIdx */
  readonly hasTurnRestrictions: boolean;
  /** 1 if edgeIdx is the fromEdge of any turn restriction, else 0 */
  readonly edgeHasTurnRestriction: Uint8Array;
  readonly forbiddenTurns: Map<number, Set<number>>;
  readonly onlyTurns: Map<number, Set<number>>;
};

function encodeAccess(access: Access): AccessCode {
  if (access === "yes") return ACCESS_YES;
  if (access === "destination") return ACCESS_DESTINATION;
  return ACCESS_NO;
}

function computeEffectiveHgvCode(
  carCode: number,
  hgvCode: number,
  widthM: number,
  weightT: number,
  heightM: number,
  limits: HgvLimits,
): AccessCode {
  if (carCode === ACCESS_NO || hgvCode === ACCESS_NO) {
    return ACCESS_NO;
  }
  if (widthM < limits.minWidthM || weightT < limits.minWeightT || heightM < limits.minHeightM) {
    return ACCESS_NO;
  }
  if (carCode === ACCESS_DESTINATION || hgvCode === ACCESS_DESTINATION) {
    return ACCESS_DESTINATION;
  }
  return ACCESS_YES;
}

/**
 * Compute start and end bearings of a coordinate polyline oriented from pts[0] to pts[last].
 * Skips sub-metre duplicate vertices near junctions for stable tangent angles.
 */
function computeOrientedBearings(
  pts: readonly [number, number][],
  forward: boolean,
  fallbackFromLon: number,
  fallbackFromLat: number,
  fallbackToLon: number,
  fallbackToLat: number,
): { start: number; end: number } {
  const n = pts.length;
  if (n < 2) {
    const b = bearingDeg(fallbackFromLon, fallbackFromLat, fallbackToLon, fallbackToLat);
    return { start: b, end: b };
  }

  const MIN_TANGENT_M = 1.0;

  if (forward) {
    const first = pts[0]!;
    let startTarget = pts[n - 1]!;
    for (let i = 1; i < n; i++) {
      const p = pts[i]!;
      if (haversineM(first[0], first[1], p[0], p[1]) >= MIN_TANGENT_M) {
        startTarget = p;
        break;
      }
    }

    const last = pts[n - 1]!;
    let endOrigin = pts[0]!;
    for (let i = n - 2; i >= 0; i--) {
      const p = pts[i]!;
      if (haversineM(p[0], p[1], last[0], last[1]) >= MIN_TANGENT_M) {
        endOrigin = p;
        break;
      }
    }

    return {
      start: bearingDeg(first[0], first[1], startTarget[0], startTarget[1]),
      end: bearingDeg(endOrigin[0], endOrigin[1], last[0], last[1]),
    };
  } else {
    // Reversed traversal: pts[n - 1] -> pts[0]
    const first = pts[n - 1]!;
    let startTarget = pts[0]!;
    for (let i = n - 2; i >= 0; i--) {
      const p = pts[i]!;
      if (haversineM(first[0], first[1], p[0], p[1]) >= MIN_TANGENT_M) {
        startTarget = p;
        break;
      }
    }

    const last = pts[0]!;
    let endOrigin = pts[n - 1]!;
    for (let i = 1; i < n; i++) {
      const p = pts[i]!;
      if (haversineM(p[0], p[1], last[0], last[1]) >= MIN_TANGENT_M) {
        endOrigin = p;
        break;
      }
    }

    return {
      start: bearingDeg(first[0], first[1], startTarget[0], startTarget[1]),
      end: bearingDeg(endOrigin[0], endOrigin[1], last[0], last[1]),
    };
  }
}

/**
 * Build a compact, cache-friendly CSR RoutingGraph from a NetworkBuild.
 */
export function buildRoutingGraph(network: NetworkBuild): RoutingGraph {
  const nodeCount = network.nodes.length;
  const edgeCount = network.edges.length;
  const sectionCount = network.sections.length;

  const nodeIds = new Int32Array(nodeCount);
  const nodeLon = new Float64Array(nodeCount);
  const nodeLat = new Float64Array(nodeCount);
  const nodeIdToIdx = new Map<number, number>();

  for (let i = 0; i < nodeCount; i++) {
    const node = network.nodes[i]!;
    nodeIds[i] = node.id;
    nodeLon[i] = node.lon;
    nodeLat[i] = node.lat;
    nodeIdToIdx.set(node.id, i);
  }

  const sectionIdToIdx = new Map<number, number>();
  const decodedSectionCoords: [number, number][][] = new Array(sectionCount);
  const sectionEdgeBuckets: number[][] = new Array(sectionCount);
  for (let i = 0; i < sectionCount; i++) {
    const section = network.sections[i]!;
    sectionIdToIdx.set(section.id, i);
    decodedSectionCoords[i] = section.geometry ? decodePolyline(section.geometry, 6) : [];
    sectionEdgeBuckets[i] = [];
  }

  const edgeIds = new Int32Array(edgeCount);
  const edgeIdToIdx = new Map<number, number>();
  const edgeFromIdx = new Int32Array(edgeCount);
  const edgeToIdx = new Int32Array(edgeCount);
  const edgeSectionId = new Int32Array(edgeCount);
  const edgeSectionIdx = new Int32Array(edgeCount);
  const edgeForward = new Uint8Array(edgeCount);
  const edgeLengthM = new Float64Array(edgeCount);
  const edgeSpeedKmh = new Float64Array(edgeCount);
  const edgeTravelTimeS = new Float64Array(edgeCount);
  const edgeStartBearing = new Float64Array(edgeCount);
  const edgeEndBearing = new Float64Array(edgeCount);
  const edgeLimitsWidthM = new Float64Array(edgeCount);
  const edgeLimitsWeightT = new Float64Array(edgeCount);
  const edgeLimitsHeightM = new Float64Array(edgeCount);
  const edgeAllowCar = new Uint8Array(edgeCount);
  const edgeAllowHgv = new Uint8Array(edgeCount);
  const edgeEffectiveHgvDefault = new Uint8Array(edgeCount);
  const edgeAllowBus = new Uint8Array(edgeCount);
  const edgeAllowEmergency = new Uint8Array(edgeCount);

  const outDegree = new Int32Array(nodeCount);
  const inDegree = new Int32Array(nodeCount);
  const incidentSectionsPerNode: Set<number>[] = new Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) {
    incidentSectionsPerNode[i] = new Set<number>();
  }

  let maxSpeedMps = 1.0;

  for (let i = 0; i < edgeCount; i++) {
    const edge = network.edges[i]!;
    const fromIdx = nodeIdToIdx.get(edge.from);
    const toIdx = nodeIdToIdx.get(edge.to);
    if (fromIdx === undefined || toIdx === undefined) {
      throw new Error(`Edge ${edge.id} references unknown node (${edge.from} -> ${edge.to})`);
    }
    const sIdx = sectionIdToIdx.get(edge.sectionId) ?? -1;

    edgeIds[i] = edge.id;
    edgeIdToIdx.set(edge.id, i);
    edgeFromIdx[i] = fromIdx;
    edgeToIdx[i] = toIdx;
    edgeSectionId[i] = edge.sectionId;
    edgeSectionIdx[i] = sIdx;
    edgeForward[i] = edge.forward ? 1 : 0;

    const lengthM = Math.max(0, edge.lengthM);
    const speedKmh = Math.max(1, edge.speedKmh);
    const speedMps = (speedKmh * 1000) / 3600;
    const travelTimeS = lengthM / speedMps;

    edgeLengthM[i] = lengthM;
    edgeSpeedKmh[i] = speedKmh;
    edgeTravelTimeS[i] = travelTimeS;

    if (speedMps > maxSpeedMps) {
      maxSpeedMps = speedMps;
    }

    const fromLon = nodeLon[fromIdx]!;
    const fromLat = nodeLat[fromIdx]!;
    const toLon = nodeLon[toIdx]!;
    const toLat = nodeLat[toIdx]!;

    // Ensure heuristic admissibility even on synthetic graphs with uncalibrated coordinates
    if (travelTimeS > 1e-6) {
      const straightM = haversineM(fromLon, fromLat, toLon, toLat);
      const impliedMps = straightM / travelTimeS;
      if (impliedMps > maxSpeedMps) {
        maxSpeedMps = impliedMps;
      }
    }

    const pts = sIdx >= 0 ? (decodedSectionCoords[sIdx] ?? []) : [];
    const bearings = computeOrientedBearings(pts, edge.forward, fromLon, fromLat, toLon, toLat);
    edgeStartBearing[i] = bearings.start;
    edgeEndBearing[i] = bearings.end;

    const widthM = edge.limits.widthM ?? Number.NaN;
    const weightT = edge.limits.weightT ?? Number.NaN;
    const heightM = edge.limits.heightM ?? Number.NaN;
    edgeLimitsWidthM[i] = widthM;
    edgeLimitsWeightT[i] = weightT;
    edgeLimitsHeightM[i] = heightM;

    const carCode = encodeAccess(edge.allow.car);
    const hgvCode = encodeAccess(edge.allow.hgv);
    edgeAllowCar[i] = carCode;
    edgeAllowHgv[i] = hgvCode;
    edgeEffectiveHgvDefault[i] = computeEffectiveHgvCode(
      carCode,
      hgvCode,
      widthM,
      weightT,
      heightM,
      DEFAULT_HGV_LIMITS,
    );
    edgeAllowBus[i] = encodeAccess(edge.allow.bus);
    edgeAllowEmergency[i] = encodeAccess(edge.allow.emergency);

    outDegree[fromIdx] = (outDegree[fromIdx] ?? 0) + 1;
    inDegree[toIdx] = (inDegree[toIdx] ?? 0) + 1;

    // Track distinct sections incident to both endpoints for dead-end (degree 1) detection
    const sectionKey = sIdx >= 0 ? sIdx : -edge.id - 1;
    incidentSectionsPerNode[fromIdx]!.add(sectionKey);
    incidentSectionsPerNode[toIdx]!.add(sectionKey);

    if (sIdx >= 0) {
      sectionEdgeBuckets[sIdx]!.push(i);
    }
  }

  const nodeSectionDegree = new Int32Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) {
    nodeSectionDegree[i] = incidentSectionsPerNode[i]!.size;
  }

  // Build CSR outgoing adjacency array
  const adjOffsets = new Int32Array(nodeCount + 1);
  for (let i = 0; i < nodeCount; i++) {
    adjOffsets[i + 1] = adjOffsets[i]! + outDegree[i]!;
  }
  const adjEdgeIndices = new Int32Array(edgeCount);
  const outCursor = adjOffsets.slice(0, nodeCount);
  for (let i = 0; i < edgeCount; i++) {
    const fromIdx = edgeFromIdx[i]!;
    const pos = outCursor[fromIdx]!;
    adjEdgeIndices[pos] = i;
    outCursor[fromIdx] = pos + 1;
  }

  // Build CSR incoming adjacency array
  const revAdjOffsets = new Int32Array(nodeCount + 1);
  for (let i = 0; i < nodeCount; i++) {
    revAdjOffsets[i + 1] = revAdjOffsets[i]! + inDegree[i]!;
  }
  const revAdjEdgeIndices = new Int32Array(edgeCount);
  const inCursor = revAdjOffsets.slice(0, nodeCount);
  for (let i = 0; i < edgeCount; i++) {
    const toIdx = edgeToIdx[i]!;
    const pos = inCursor[toIdx]!;
    revAdjEdgeIndices[pos] = i;
    inCursor[toIdx] = pos + 1;
  }

  const sectionEdgeIndices: Int32Array[] = sectionEdgeBuckets.map((bucket) =>
    Int32Array.from(bucket),
  );

  // Index turn restrictions by dense fromEdgeIdx, validating viaNode connectivity
  const edgeHasTurnRestriction = new Uint8Array(edgeCount);
  const forbiddenTurns = new Map<number, Set<number>>();
  const onlyTurns = new Map<number, Set<number>>();
  let hasTurnRestrictions = false;

  for (const tr of network.turnRestrictions) {
    const fromE = edgeIdToIdx.get(tr.fromEdge);
    const toE = edgeIdToIdx.get(tr.toEdge);
    const viaIdx = nodeIdToIdx.get(tr.viaNode);
    if (fromE === undefined || toE === undefined || viaIdx === undefined) {
      continue;
    }
    if (edgeToIdx[fromE] !== viaIdx || edgeFromIdx[toE] !== viaIdx) {
      continue;
    }
    hasTurnRestrictions = true;
    edgeHasTurnRestriction[fromE] = 1;
    if (tr.kind === "no") {
      let set = forbiddenTurns.get(fromE);
      if (!set) {
        set = new Set<number>();
        forbiddenTurns.set(fromE, set);
      }
      set.add(toE);
    } else {
      let set = onlyTurns.get(fromE);
      if (!set) {
        set = new Set<number>();
        onlyTurns.set(fromE, set);
      }
      set.add(toE);
    }
  }

  return {
    network,
    nodeCount,
    edgeCount,
    sectionCount,
    nodeIds,
    nodeLon,
    nodeLat,
    nodeIdToIdx,
    nodeSectionDegree,
    edgeIds,
    edgeIdToIdx,
    edgeFromIdx,
    edgeToIdx,
    edgeSectionId,
    edgeSectionIdx,
    edgeForward,
    edgeLengthM,
    edgeSpeedKmh,
    edgeTravelTimeS,
    edgeStartBearing,
    edgeEndBearing,
    edgeLimitsWidthM,
    edgeLimitsWeightT,
    edgeLimitsHeightM,
    edgeAllowCar,
    edgeAllowHgv,
    edgeEffectiveHgvDefault,
    edgeAllowBus,
    edgeAllowEmergency,
    adjOffsets,
    adjEdgeIndices,
    revAdjOffsets,
    revAdjEdgeIndices,
    sectionIdToIdx,
    sectionsByIdx: network.sections,
    edgesByIdx: network.edges,
    decodedSectionCoords,
    sectionEdgeIndices,
    maxSpeedMps,
    hasTurnRestrictions,
    edgeHasTurnRestriction,
    forbiddenTurns,
    onlyTurns,
  };
}

/**
 * Create a derived RoutingGraph where one-way sections also allow emergency contraflow traversal.
 * Used only when `settings.emergency.respectOneway === false` (ADR-008 configurable override).
 */
export function buildEmergencyContraflowGraph(baseGraph: RoutingGraph): RoutingGraph {
  const net = baseGraph.network;
  let maxEdgeId = 0;
  for (const e of net.edges) {
    if (e.id > maxEdgeId) maxEdgeId = e.id;
  }

  const extraEdges: Edge[] = [];
  const nextSections: Section[] = net.sections.map((section) => {
    if (section.edgeIds.length !== 1) {
      return section;
    }
    const existingIdx = baseGraph.edgeIdToIdx.get(section.edgeIds[0]!);
    if (existingIdx === undefined) {
      return section;
    }
    const existing = baseGraph.edgesByIdx[existingIdx]!;
    if (existing.allow.emergency === "no") {
      return section;
    }
    maxEdgeId += 1;
    const syntheticId = maxEdgeId;
    extraEdges.push({
      ...existing,
      id: syntheticId,
      from: existing.to,
      to: existing.from,
      forward: !existing.forward,
      allow: {
        car: "no",
        hgv: "no",
        bus: "no",
        emergency: existing.allow.emergency,
      },
    });
    return {
      ...section,
      edgeIds: [...section.edgeIds, syntheticId],
    };
  });

  if (extraEdges.length === 0) {
    return baseGraph;
  }

  return buildRoutingGraph({
    ...net,
    sections: nextSections,
    edges: [...net.edges, ...extraEdges],
  });
}

function isDefaultHgvLimits(limits?: HgvLimits): boolean {
  if (!limits) return true;
  return (
    limits.minWidthM === DEFAULT_HGV_LIMITS.minWidthM &&
    limits.minWeightT === DEFAULT_HGV_LIMITS.minWeightT &&
    limits.minHeightM === DEFAULT_HGV_LIMITS.minHeightM
  );
}

/**
 * Retrieve the effective profile-specific access code array for fast inner-loop lookup.
 * For `hgv`, incorporates car/hgv access flags and physical limits (`widthM`, `weightT`, `heightM`).
 */
export function getProfileAccessArray(
  graph: RoutingGraph,
  profile: VehicleProfile,
  hgvLimits?: HgvLimits,
): Uint8Array {
  switch (profile) {
    case "car":
      return graph.edgeAllowCar;
    case "emergency":
      return graph.edgeAllowEmergency;
    case "hgv": {
      if (isDefaultHgvLimits(hgvLimits)) {
        return graph.edgeEffectiveHgvDefault;
      }
      const limits = hgvLimits!;
      const arr = new Uint8Array(graph.edgeCount);
      for (let i = 0; i < graph.edgeCount; i++) {
        arr[i] = computeEffectiveHgvCode(
          graph.edgeAllowCar[i]!,
          graph.edgeAllowHgv[i]!,
          graph.edgeLimitsWidthM[i]!,
          graph.edgeLimitsWeightT[i]!,
          graph.edgeLimitsHeightM[i]!,
          limits,
        );
      }
      return arr;
    }
  }
}

/**
 * Resolve a single edge's effective access code for a vehicle profile.
 */
export function getProfileAccessCode(
  graph: RoutingGraph,
  edgeIdx: number,
  profile: VehicleProfile,
  hgvLimits?: HgvLimits,
): AccessCode {
  if (profile === "hgv" && !isDefaultHgvLimits(hgvLimits)) {
    return computeEffectiveHgvCode(
      graph.edgeAllowCar[edgeIdx]!,
      graph.edgeAllowHgv[edgeIdx]!,
      graph.edgeLimitsWidthM[edgeIdx]!,
      graph.edgeLimitsWeightT[edgeIdx]!,
      graph.edgeLimitsHeightM[edgeIdx]!,
      hgvLimits!,
    );
  }
  const arr = getProfileAccessArray(graph, profile);
  const code = arr[edgeIdx];
  if (code === ACCESS_YES) return ACCESS_YES;
  if (code === ACCESS_DESTINATION) return ACCESS_DESTINATION;
  return ACCESS_NO;
}

export function sectionRefMatches(refA: SectionRef, refB: SectionRef): boolean {
  const sameOrder =
    refA.a[0] === refB.a[0] &&
    refA.a[1] === refB.a[1] &&
    refA.b[0] === refB.b[0] &&
    refA.b[1] === refB.b[1];
  if (sameOrder) return true;
  return (
    refA.a[0] === refB.b[0] &&
    refA.a[1] === refB.b[1] &&
    refA.b[0] === refB.a[0] &&
    refA.b[1] === refB.a[1]
  );
}

/**
 * Resolve section IDs for a ClosureInput (uses sectionIds directly, or falls back to sectionRefs).
 */
export function resolveClosureSectionIds(graph: RoutingGraph, closure: ClosureInput): number[] {
  if (closure.sectionIds.length > 0) {
    return closure.sectionIds;
  }
  if (!closure.sectionRefs || closure.sectionRefs.length === 0) {
    return [];
  }
  const resolved: number[] = [];
  for (const ref of closure.sectionRefs) {
    for (const section of graph.sectionsByIdx) {
      if (sectionRefMatches(section.ref, ref)) {
        resolved.push(section.id);
        break;
      }
    }
  }
  return resolved;
}

function normalizeExceptions(partial?: Partial<ClosureExceptions>): ClosureExceptions {
  return {
    riverains: partial?.riverains ?? false,
    secours: partial?.secours ?? true,
    bus: partial?.bus ?? false,
    livraisons: partial?.livraisons ?? false,
  };
}

/**
 * Resolve all directed edges blocked by a list of closures for a given vehicle profile.
 *
 * Supports:
 * - Both directions (`both`), forward-only (`forward`), and backward-only (`backward`) closures
 * - Partial closure offsets (`startOffset`, `endOffset` in [0, 1])
 * - Profile exceptions (`secours` for emergency, `bus` for hgv/bus, `riverains` tracked for car destination access)
 */
export function resolveBlockedEdges(
  graph: RoutingGraph,
  closures: readonly ClosureInput[],
  profile: VehicleProfile = "car",
): ResolvedClosures {
  const blockedEdgeIndices = new Uint8Array(graph.edgeCount);
  const blockedEdgeIds = new Set<number>();
  const blockedSectionIds = new Set<number>();
  const partialSpans = new Map<number, PartialClosureSpan[]>();
  const riverainsSectionIds = new Set<number>();

  for (const closure of closures) {
    const exceptions = normalizeExceptions(closure.exceptions);

    // Emergency vehicles pass through closures with the `secours` exception (REQ-IMP-07)
    if (profile === "emergency" && exceptions.secours) {
      continue;
    }

    // HGV / bus profile passes through closures with the `bus` exception (technical-architecture.md §5.2)
    if (profile === "hgv" && exceptions.bus) {
      continue;
    }

    const sectionIds = resolveClosureSectionIds(graph, closure);
    const count = sectionIds.length;
    if (count === 0) {
      continue;
    }

    const rawStart = closure.startOffset ?? 0;
    const rawEnd = closure.endOffset ?? 1;
    const firstStart = Math.max(0, Math.min(1, rawStart));
    const lastEnd = Math.max(0, Math.min(1, rawEnd));

    for (let i = 0; i < count; i++) {
      const sectionId = sectionIds[i]!;
      const sectionIdx = graph.sectionIdToIdx.get(sectionId);
      if (sectionIdx === undefined) {
        continue;
      }

      const spanStart = i === 0 ? firstStart : 0;
      const spanEnd = i === count - 1 ? lastEnd : 1;

      // Guard against degenerate zero-length partial closures
      if (spanEnd <= spanStart) {
        continue;
      }

      let spans = partialSpans.get(sectionId);
      if (!spans) {
        spans = [];
        partialSpans.set(sectionId, spans);
      }
      spans.push({
        closureId: closure.id,
        sectionId,
        startOffset: spanStart,
        endOffset: spanEnd,
        direction: closure.direction,
        exceptions,
      });

      if (exceptions.riverains) {
        riverainsSectionIds.add(sectionId);
      }

      // Any non-empty closure span along a section blocks through-traffic in the closed direction(s)
      const edgeIndices = graph.sectionEdgeIndices[sectionIdx]!;
      let blockedAny = false;
      for (let k = 0; k < edgeIndices.length; k++) {
        const edgeIdx = edgeIndices[k]!;
        const isForward = graph.edgeForward[edgeIdx] === 1;
        const matchesDirection =
          closure.direction === "both" ||
          (closure.direction === "forward" && isForward) ||
          (closure.direction === "backward" && !isForward);

        if (matchesDirection) {
          blockedEdgeIndices[edgeIdx] = 1;
          blockedEdgeIds.add(graph.edgeIds[edgeIdx]!);
          blockedAny = true;
        }
      }

      if (blockedAny) {
        blockedSectionIds.add(sectionId);
      }
    }
  }

  return {
    blockedEdgeIndices,
    blockedEdgeIds,
    blockedSectionIds,
    partialSpans,
    riverainsSectionIds,
  };
}

/**
 * Check whether a point at normalised offset `edgeOffset` in [0, 1] along `sectionId`
 * falls inside a closed portion of that section.
 */
export function isOffsetInClosure(
  resolved: ResolvedClosures,
  sectionId: number,
  edgeOffset: number,
): boolean {
  const spans = resolved.partialSpans.get(sectionId);
  if (!spans || spans.length === 0) {
    return false;
  }
  const offset = Math.max(0, Math.min(1, edgeOffset));
  for (const span of spans) {
    if (offset >= span.startOffset && offset <= span.endOffset) {
      return true;
    }
  }
  return false;
}

/**
 * Find the nearest drivable node ID to [lon, lat] in the RoutingGraph.
 */
export function findNearestNodeId(graph: RoutingGraph, lon: number, lat: number): number | null {
  if (graph.nodeCount === 0) return null;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < graph.nodeCount; i++) {
    const d = haversineM(lon, lat, graph.nodeLon[i]!, graph.nodeLat[i]!);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return graph.nodeIds[bestIdx]!;
}
