/**
 * Full multi-profile impact analysis orchestrator (`analyzeEvent`) implementing:
 * - car, hgv, emergency detours & diverted-traffic load (REQ-DEV-01, REQ-DEV-04, REQ-DEV-07, REQ-DEV-08)
 * - Address reachability & riverains exception (REQ-IMP-01, REQ-IMP-02)
 * - Sensitive place access impact (REQ-IMP-03)
 * - Heavy-vehicle route checks (REQ-IMP-04, REQ-IMP-05)
 * - Emergency access times from fire station (REQ-IMP-06, REQ-IMP-07)
 * - Route départementale coordination reminder (REQ-EVT-10)
 * - Stable deterministic alert classification & keys (REQ-IMP-08)
 * - Signage plan proposal (REQ-SIG-01, REQ-SIG-02, REQ-SIG-03)
 */

import {
  buildMultiSourceShortestPathTree,
  buildShortestPathTree,
  DEFAULT_TURN_ANGLE_THRESHOLD_DEG,
  DEFAULT_TURN_PENALTY_S,
  SearchScratch,
} from "./astar.js";
import { computeProfileDetours, isRoutingGraph, roundMinutesToHalf } from "./detours.js";
import {
  ACCESS_DESTINATION,
  ACCESS_NO,
  ACCESS_YES,
  buildEmergencyContraflowGraph,
  buildRoutingGraph,
  findNearestNodeId,
  isOffsetInClosure,
  resolveBlockedEdges,
  type ResolvedClosures,
  type RoutingGraph,
} from "./graph.js";
import { sha256Hex, shortHash, stableStringify } from "./hash.js";
import { applySignEdits, proposeSigns } from "./signs.js";
import {
  DEFAULT_ENGINE_SETTINGS,
  type Address,
  type Alert,
  type AnalysisResult,
  type ClosureInput,
  type EmergencyImpact,
  type EngineSettings,
  type ForcedViaInput,
  type Gateway,
  type GeoJsonGeometry,
  type HgvLimits,
  type NetworkBuild,
  type Place,
  type PlaceImpact,
  type SignEdit,
  type UnreachableGroup,
} from "./types.js";

export type AnalyzeEventInput = {
  network: NetworkBuild | RoutingGraph;
  gateways: readonly Gateway[];
  places: readonly Place[];
  addresses: readonly Address[];
  closures: readonly ClosureInput[];
  settings?: Partial<EngineSettings>;
  forcedVias?: readonly ForcedViaInput[];
  signEdits?: readonly SignEdit[];
};

const HGV_UNKNOWN_WIDTH_CLASSES = new Set(["residential", "living_street", "service"]);
const CARRIAGEWAY_NARROW_M = 4.5;

function mergeSettings(partial?: Partial<EngineSettings>): EngineSettings {
  return {
    hgvLimits: {
      minWidthM: partial?.hgvLimits?.minWidthM ?? DEFAULT_ENGINE_SETTINGS.hgvLimits.minWidthM,
      minWeightT: partial?.hgvLimits?.minWeightT ?? DEFAULT_ENGINE_SETTINGS.hgvLimits.minWeightT,
      minHeightM: partial?.hgvLimits?.minHeightM ?? DEFAULT_ENGINE_SETTINGS.hgvLimits.minHeightM,
    },
    emergency: {
      stationName: partial?.emergency?.stationName ?? DEFAULT_ENGINE_SETTINGS.emergency.stationName,
      stationLatLon:
        partial?.emergency?.stationLatLon ?? DEFAULT_ENGINE_SETTINGS.emergency.stationLatLon,
      thresholdMin:
        partial?.emergency?.thresholdMin ?? DEFAULT_ENGINE_SETTINGS.emergency.thresholdMin,
      respectOneway:
        partial?.emergency?.respectOneway ?? DEFAULT_ENGINE_SETTINGS.emergency.respectOneway,
    },
    turnPenaltyS: partial?.turnPenaltyS ?? DEFAULT_TURN_PENALTY_S,
    turnAngleThresholdDeg: partial?.turnAngleThresholdDeg ?? DEFAULT_TURN_ANGLE_THRESHOLD_DEG,
    placeSlowThresholdS:
      partial?.placeSlowThresholdS ?? DEFAULT_ENGINE_SETTINGS.placeSlowThresholdS,
  };
}

function sectionGeometry(graph: RoutingGraph, sectionId: number): GeoJsonGeometry {
  const sIdx = graph.sectionIdToIdx.get(sectionId);
  if (sIdx !== undefined) {
    const pts = graph.decodedSectionCoords[sIdx] ?? [];
    if (pts.length >= 2) {
      return {
        type: "LineString",
        coordinates: pts.map(([lon, lat]) => [lon, lat]),
      };
    }
    const sec = graph.sectionsByIdx[sIdx]!;
    return {
      type: "LineString",
      coordinates: [
        [sec.ref.a[0], sec.ref.a[1]],
        [sec.ref.b[0], sec.ref.b[1]],
      ],
    };
  }
  return { type: "Point", coordinates: [0, 0] };
}

/**
 * Multi-source forward and reverse car reachability from all enabled gateways in G1 (REQ-IMP-01).
 *
 * Uses a 2-state BFS (state 0 = on YES roads, state 1 = entered DESTINATION zone) so cars can
 * enter/leave destination-only streets without transiting through them.
 */
function computeCarReachability(
  graph: RoutingGraph,
  gatewayNodeIds: readonly number[],
  blockedEdgeIndices: Uint8Array,
): {
  nodeCanReachFromGw: Uint8Array;
  nodeCanReturnToGw: Uint8Array;
  edgeCanReachFromGw: Uint8Array;
  edgeCanReturnToGw: Uint8Array;
} {
  const nodeCount = graph.nodeCount;
  const edgeCount = graph.edgeCount;

  // Forward BFS: gateways -> nodes/edges
  const fwdNodeVisited = new Uint8Array(nodeCount * 2); // 0 = MAIN, 1 = END_DEST
  const nodeCanReachFromGw = new Uint8Array(nodeCount);
  const edgeCanReachFromGw = new Uint8Array(edgeCount);
  const queue = new Int32Array(nodeCount * 2);
  let head = 0;
  let tail = 0;

  for (const gwNodeId of gatewayNodeIds) {
    const idx = graph.nodeIdToIdx.get(gwNodeId);
    if (idx === undefined) continue;
    if (fwdNodeVisited[idx] === 0) {
      fwdNodeVisited[idx] = 1;
      nodeCanReachFromGw[idx] = 1;
      queue[tail++] = idx; // phase 0
    }
  }

  while (head < tail) {
    const packed = queue[head++]!;
    const inDest = packed >= nodeCount;
    const u = inDest ? packed - nodeCount : packed;
    const begin = graph.adjOffsets[u]!;
    const end = graph.adjOffsets[u + 1]!;
    for (let k = begin; k < end; k++) {
      const eIdx = graph.adjEdgeIndices[k]!;
      if (blockedEdgeIndices[eIdx] === 1) continue;
      const access = graph.edgeAllowCar[eIdx]!;
      if (access === ACCESS_NO) continue;
      if (inDest && access === ACCESS_YES) continue;

      edgeCanReachFromGw[eIdx] = 1;
      const v = graph.edgeToIdx[eIdx]!;
      nodeCanReachFromGw[v] = 1;
      const nextPacked = access === ACCESS_DESTINATION ? nodeCount + v : v;
      if (fwdNodeVisited[nextPacked] === 0) {
        fwdNodeVisited[nextPacked] = 1;
        queue[tail++] = nextPacked;
      }
    }
  }

  // Reverse BFS: nodes/edges -> gateways (walking incoming edges backwards)
  const revNodeVisited = new Uint8Array(nodeCount * 2);
  const nodeCanReturnToGw = new Uint8Array(nodeCount);
  const edgeCanReturnToGw = new Uint8Array(edgeCount);
  head = 0;
  tail = 0;

  for (const gwNodeId of gatewayNodeIds) {
    const idx = graph.nodeIdToIdx.get(gwNodeId);
    if (idx === undefined) continue;
    if (revNodeVisited[idx] === 0) {
      revNodeVisited[idx] = 1;
      nodeCanReturnToGw[idx] = 1;
      queue[tail++] = idx;
    }
  }

  while (head < tail) {
    const packed = queue[head++]!;
    const inDest = packed >= nodeCount;
    const v = inDest ? packed - nodeCount : packed;
    const begin = graph.revAdjOffsets[v]!;
    const end = graph.revAdjOffsets[v + 1]!;
    for (let k = begin; k < end; k++) {
      const eIdx = graph.revAdjEdgeIndices[k]!;
      if (blockedEdgeIndices[eIdx] === 1) continue;
      const access = graph.edgeAllowCar[eIdx]!;
      if (access === ACCESS_NO) continue;
      if (inDest && access === ACCESS_YES) continue;

      edgeCanReturnToGw[eIdx] = 1;
      const u = graph.edgeFromIdx[eIdx]!;
      nodeCanReturnToGw[u] = 1;
      const nextPacked = access === ACCESS_DESTINATION ? nodeCount + u : u;
      if (revNodeVisited[nextPacked] === 0) {
        revNodeVisited[nextPacked] = 1;
        queue[tail++] = nextPacked;
      }
    }
  }

  return {
    nodeCanReachFromGw,
    nodeCanReturnToGw,
    edgeCanReachFromGw,
    edgeCanReturnToGw,
  };
}

function isAddressReachable(
  graph: RoutingGraph,
  address: Address,
  resolvedCar: ResolvedClosures,
  reach: ReturnType<typeof computeCarReachability>,
): boolean {
  if (address.sectionId === null) return true;
  const sIdx = graph.sectionIdToIdx.get(address.sectionId);
  if (sIdx === undefined) return true;

  const edgeIndices = graph.sectionEdgeIndices[sIdx]!;
  if (edgeIndices.length === 0) return false;

  // Normal case: at least one open edge on the section can be reached from a gateway AND return to a gateway
  for (let k = 0; k < edgeIndices.length; k++) {
    const eIdx = edgeIndices[k]!;
    if (reach.edgeCanReachFromGw[eIdx] === 1 && reach.edgeCanReturnToGw[eIdx] === 1) {
      return true;
    }
  }

  // Partial closure open-stub check: address lies outside the closed span [startOffset, endOffset]
  const spans = resolvedCar.partialSpans.get(address.sectionId);
  if (
    spans &&
    spans.length > 0 &&
    !isOffsetInClosure(resolvedCar, address.sectionId, address.edgeOffset)
  ) {
    const firstEdgeIdx = edgeIndices[0]!;
    const isFwd = graph.edgeForward[firstEdgeIdx] === 1;
    const startNodeIdx = isFwd ? graph.edgeFromIdx[firstEdgeIdx]! : graph.edgeToIdx[firstEdgeIdx]!;
    const endNodeIdx = isFwd ? graph.edgeToIdx[firstEdgeIdx]! : graph.edgeFromIdx[firstEdgeIdx]!;

    let minStart = 1;
    let maxEnd = 0;
    for (const sp of spans) {
      if (sp.startOffset < minStart) minStart = sp.startOffset;
      if (sp.endOffset > maxEnd) maxEnd = sp.endOffset;
    }
    if (
      address.edgeOffset < minStart &&
      reach.nodeCanReachFromGw[startNodeIdx] === 1 &&
      reach.nodeCanReturnToGw[startNodeIdx] === 1
    ) {
      return true;
    }
    if (
      address.edgeOffset > maxEnd &&
      reach.nodeCanReachFromGw[endNodeIdx] === 1 &&
      reach.nodeCanReturnToGw[endNodeIdx] === 1
    ) {
      return true;
    }
  }

  // Riverains exception (REQ-IMP-02): address on a closed street with `riverains` exception
  // is reachable as long as at least one endpoint junction of that section is reachable from/to gateways
  if (resolvedCar.riverainsSectionIds.has(address.sectionId)) {
    for (let k = 0; k < edgeIndices.length; k++) {
      const eIdx = edgeIndices[k]!;
      const u = graph.edgeFromIdx[eIdx]!;
      const v = graph.edgeToIdx[eIdx]!;
      if (
        (reach.nodeCanReachFromGw[u] === 1 && reach.nodeCanReturnToGw[u] === 1) ||
        (reach.nodeCanReachFromGw[v] === 1 && reach.nodeCanReturnToGw[v] === 1)
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Inspect a set of edge IDs used by heavy-vehicle detours and emit HGV alerts (REQ-IMP-04, REQ-IMP-05).
 * Exported so callers can also inspect forced HGV routes or custom edge sets directly.
 */
export function inspectHgvDetourEdges(
  graph: RoutingGraph,
  edgeIds: Iterable<number>,
  hgvLimits: HgvLimits,
): Alert[] {
  const alerts: Alert[] = [];
  const emittedKeys = new Set<string>();
  const checkedSections = new Set<number>();

  // Sort edgeIds deterministically by sectionId
  const orderedEdges: number[] = [];
  for (const eid of edgeIds) {
    const idx = graph.edgeIdToIdx.get(eid);
    if (idx !== undefined) orderedEdges.push(idx);
  }
  orderedEdges.sort((a, b) => graph.edgeSectionId[a]! - graph.edgeSectionId[b]!);

  for (const eIdx of orderedEdges) {
    const sectionId = graph.edgeSectionId[eIdx]!;
    if (checkedSections.has(sectionId)) continue;
    checkedSections.add(sectionId);

    const edge = graph.edgesByIdx[eIdx]!;
    const sIdx = graph.edgeSectionIdx[eIdx]!;
    if (sIdx < 0) continue;
    const section = graph.sectionsByIdx[sIdx]!;
    const street = section.name ?? section.ref_route ?? "Rue sans nom";
    const refHash = shortHash(stableStringify(section.ref));
    const geom = sectionGeometry(graph, sectionId);

    const emit = (
      kind: "hgv.narrow" | "hgv.weight" | "hgv.height" | "hgv.forbidden" | "hgv.unknown",
      params: Record<string, string | number>,
    ): void => {
      const key = `${kind}:${refHash}`;
      if (emittedKeys.has(key)) return;
      emittedKeys.add(key);
      alerts.push({
        key,
        kind,
        severity: "a_verifier",
        params,
        geometry: geom,
      });
    };

    // REQ-IMP-04: narrow width (maxwidth < minWidthM OR carriageway width hint < 4.5 m)
    if (edge.limits.widthM !== undefined && edge.limits.widthM < hgvLimits.minWidthM) {
      emit("hgv.narrow", { street, width: edge.limits.widthM });
    } else if (
      edge.limits.widthM === undefined &&
      edge.limits.carriagewayWidthM !== undefined &&
      edge.limits.carriagewayWidthM < CARRIAGEWAY_NARROW_M
    ) {
      emit("hgv.narrow", { street, width: edge.limits.carriagewayWidthM });
    }

    // REQ-IMP-04: maxweight < minWeightT
    if (edge.limits.weightT !== undefined && edge.limits.weightT < hgvLimits.minWeightT) {
      emit("hgv.weight", { street, weight: edge.limits.weightT });
    }

    // REQ-IMP-04: maxheight < minHeightM
    if (edge.limits.heightM !== undefined && edge.limits.heightM < hgvLimits.minHeightM) {
      emit("hgv.height", { street, height: edge.limits.heightM });
    }

    // REQ-IMP-04: hgv=no or hgv=destination (or local "interdit aux PL" correction)
    if (edge.allow.hgv === "no" || edge.allow.hgv === "destination") {
      emit("hgv.forbidden", { street });
    }

    // REQ-IMP-05: residential / living_street / service with unknown width
    if (HGV_UNKNOWN_WIDTH_CLASSES.has(section.highway) && !edge.widthKnown) {
      emit("hgv.unknown", { street });
    }
  }

  return alerts;
}

/**
 * Compute deterministic SHA-256 input hash for an analysis request.
 */
export function computeAnalysisInputHash(input: {
  buildId: string;
  closures: readonly ClosureInput[];
  settings: EngineSettings;
  forcedVias?: readonly ForcedViaInput[];
  enabledGatewayIds: readonly string[];
}): string {
  return sha256Hex(
    stableStringify({
      buildId: input.buildId,
      closures: input.closures,
      settings: input.settings,
      forcedVias: input.forcedVias ?? [],
      enabledGatewayIds: input.enabledGatewayIds,
    }),
  );
}

/**
 * Run the complete deterministic impact analysis for an event (T-18 & T-20):
 * - Computes detours & load for `car`, `hgv`, and `emergency`
 * - Computes unreachable addresses (grouped by street) respecting `riverains`
 * - Evaluates sensitive place access times and delays (> 3 min)
 * - Runs HGV detour safety checks (width, weight, height, forbidden, unknown width)
 * - Computes emergency response times from the fire station to every snapped address
 * - Detects route départementale closures (REQ-EVT-10)
 * - Classifies all alerts (`bloquant` vs `a_verifier`) with stable deterministic keys
 * - Proposes signage (and applies `signEdits` if provided)
 */
export function analyzeEvent(input: AnalyzeEventInput): AnalysisResult {
  const graph = isRoutingGraph(input.network) ? input.network : buildRoutingGraph(input.network);
  const settings = mergeSettings(input.settings);
  const { gateways, places, addresses, closures } = input;
  const forcedVias = input.forcedVias ?? [];

  const enabledGateways = gateways
    .filter((g) => g.enabled && graph.nodeIdToIdx.has(g.nodeId))
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id));
  const enabledGatewayIds = enabledGateways.map((g) => g.id);
  const enabledGatewayNodeIds = enabledGateways.map((g) => g.nodeId);

  const gatewayById = new Map<string, Gateway>();
  for (const g of gateways) {
    gatewayById.set(g.id, g);
  }

  const inputHash = computeAnalysisInputHash({
    buildId: graph.network.buildId,
    closures,
    settings,
    forcedVias,
    enabledGatewayIds,
  });

  // 1. Profile detours (car, hgv, emergency)
  const commonDetourOpts = {
    turnPenaltyS: settings.turnPenaltyS,
    turnAngleThresholdDeg: settings.turnAngleThresholdDeg,
    forcedVias,
  };

  const carProfile = computeProfileDetours(graph, gateways, places, closures, {
    ...commonDetourOpts,
    profile: "car",
  });
  const hgvProfile = computeProfileDetours(graph, gateways, places, closures, {
    ...commonDetourOpts,
    profile: "hgv",
    hgvLimits: settings.hgvLimits,
  });
  const emergencyProfile = computeProfileDetours(graph, gateways, places, closures, {
    ...commonDetourOpts,
    profile: "emergency",
    respectOneway: settings.emergency.respectOneway,
  });

  const resolvedCar = resolveBlockedEdges(graph, closures, "car");
  const alerts: Alert[] = [];

  // 2. Blocking noRoute alerts for gateway-to-gateway car pairs (REQ-DEV-07, REQ-IMP-08)
  const gatewayIdSet = new Set(enabledGatewayIds);
  for (const nr of carProfile.noRoute) {
    if (!gatewayIdSet.has(nr.to)) continue; // Sensitive places get dedicated `place` alerts below
    const fromGw = gatewayById.get(nr.from);
    const toGw = gatewayById.get(nr.to);
    const fromIdx = fromGw ? graph.nodeIdToIdx.get(fromGw.nodeId) : undefined;
    const toIdx = toGw ? graph.nodeIdToIdx.get(toGw.nodeId) : undefined;
    const geom: GeoJsonGeometry =
      fromIdx !== undefined && toIdx !== undefined
        ? {
            type: "LineString",
            coordinates: [
              [graph.nodeLon[fromIdx]!, graph.nodeLat[fromIdx]!],
              [graph.nodeLon[toIdx]!, graph.nodeLat[toIdx]!],
            ],
          }
        : { type: "Point", coordinates: [0, 0] };

    alerts.push({
      key: `noRoute:${nr.from}:${nr.to}`,
      kind: "noRoute",
      severity: "bloquant",
      params: {
        from: fromGw?.name ?? nr.from,
        to: toGw?.name ?? nr.to,
      },
      geometry: geom,
    });
  }

  // 3. Car reachability for BAN addresses (REQ-IMP-01, REQ-IMP-02)
  const placeSectionIds = new Set<number>(places.map((p) => p.sectionId));
  const unreachable: UnreachableGroup[] = [];

  if (resolvedCar.blockedEdgeIds.size > 0 && enabledGatewayNodeIds.length > 0) {
    const reach = computeCarReachability(
      graph,
      enabledGatewayNodeIds,
      resolvedCar.blockedEdgeIndices,
    );

    const groupedUnreachable = new Map<
      number,
      { street: string; sectionId: number; banIds: string[] }
    >();

    for (const addr of addresses) {
      if (addr.sectionId === null) continue;
      if (!isAddressReachable(graph, addr, resolvedCar, reach)) {
        let entry = groupedUnreachable.get(addr.sectionId);
        if (!entry) {
          const sIdx = graph.sectionIdToIdx.get(addr.sectionId);
          const secName = sIdx !== undefined ? graph.sectionsByIdx[sIdx]!.name : null;
          entry = {
            street: addr.street || secName || "Rue sans nom",
            sectionId: addr.sectionId,
            banIds: [],
          };
          groupedUnreachable.set(addr.sectionId, entry);
        }
        entry.banIds.push(addr.banId);
      }
    }

    const sortedGroups = [...groupedUnreachable.values()].sort((a, b) => a.sectionId - b.sectionId);
    for (const group of sortedGroups) {
      const sIdx = graph.sectionIdToIdx.get(group.sectionId);
      if (sIdx === undefined) continue;
      const section = graph.sectionsByIdx[sIdx]!;
      const severity = placeSectionIds.has(group.sectionId) ? "bloquant" : "a_verifier";
      group.banIds.sort();

      unreachable.push({
        street: group.street,
        sectionRef: section.ref,
        banIds: group.banIds,
        severity,
      });

      const refHash = shortHash(stableStringify(section.ref));
      alerts.push({
        key: `unreachable:${refHash}`,
        kind: "unreachable",
        severity,
        params: {
          count: group.banIds.length,
          street: group.street,
        },
        geometry: sectionGeometry(graph, group.sectionId),
      });
    }
  }

  // 4. Sensitive places impact: nearest gateway travel time in G0 vs G1 (REQ-IMP-03)
  const placeImpacts: PlaceImpact[] = [];
  const placeSlowThresholdS = settings.placeSlowThresholdS ?? 180;

  if (places.length > 0 && enabledGatewayNodeIds.length > 0) {
    const placeScratch0 = new SearchScratch(graph);
    const placeScratch1 = new SearchScratch(graph);
    const tree0All = buildMultiSourceShortestPathTree(
      graph,
      enabledGatewayNodeIds,
      {
        profile: "car",
        turnPenaltyS: settings.turnPenaltyS,
        turnAngleThresholdDeg: settings.turnAngleThresholdDeg,
      },
      placeScratch0,
    );
    const tree1All =
      resolvedCar.blockedEdgeIds.size > 0
        ? buildMultiSourceShortestPathTree(
            graph,
            enabledGatewayNodeIds,
            {
              profile: "car",
              blockedEdgeIndices: resolvedCar.blockedEdgeIndices,
              turnPenaltyS: settings.turnPenaltyS,
              turnAngleThresholdDeg: settings.turnAngleThresholdDeg,
            },
            placeScratch1,
          )
        : tree0All;

    const sortedPlaces = places.slice().sort((a, b) => a.id.localeCompare(b.id));
    for (const place of sortedPlaces) {
      const beforeRaw = tree0All ? tree0All.getTimeToSection(place.sectionId) : null;
      const afterRaw = tree1All ? tree1All.getTimeToSection(place.sectionId) : null;
      const before = beforeRaw !== null ? Math.round(beforeRaw * 10) / 10 : null;
      const after = afterRaw !== null ? Math.round(afterRaw * 10) / 10 : null;

      let severity: PlaceImpact["severity"] = null;
      if (before !== null && after === null) {
        severity = "bloquant";
        alerts.push({
          key: `place:${place.id}`,
          kind: "place",
          severity: "bloquant",
          params: { place: place.name },
          geometry: { type: "Point", coordinates: [place.lon, place.lat] },
        });
      } else if (before !== null && after !== null && after - before > placeSlowThresholdS) {
        severity = "a_verifier";
        alerts.push({
          key: `placeSlow:${place.id}`,
          kind: "placeSlow",
          severity: "a_verifier",
          params: {
            place: place.name,
            min: roundMinutesToHalf(after - before),
          },
          geometry: { type: "Point", coordinates: [place.lon, place.lat] },
        });
      }

      placeImpacts.push({
        placeId: place.id,
        before,
        after,
        severity,
      });
    }
  }

  // 5. HGV checks on hgv profile detour edges (REQ-IMP-04, REQ-IMP-05)
  if (hgvProfile.detours.length > 0) {
    const hgvDetourEdgeIds = new Set<number>();
    for (const d of hgvProfile.detours) {
      const baseSet = new Set<number>(d.baseline);
      for (const eid of d.detour) {
        if (!baseSet.has(eid)) {
          hgvDetourEdgeIds.add(eid);
        }
      }
    }
    const hgvAlerts = inspectHgvDetourEdges(graph, hgvDetourEdgeIds, settings.hgvLimits);
    alerts.push(...hgvAlerts);
  }

  // 6. Emergency access time from fire station to every snapped address (REQ-IMP-06, REQ-IMP-07)
  const emergencyImpact: EmergencyImpact = {
    delayed: [],
    unreachable: [],
  };

  if (addresses.length > 0 && closures.length > 0) {
    const emergGraph = settings.emergency.respectOneway
      ? graph
      : buildEmergencyContraflowGraph(graph);
    const resolvedEmerg = resolveBlockedEdges(emergGraph, closures, "emergency");

    if (resolvedEmerg.blockedEdgeIds.size > 0) {
      const [stLat, stLon] = settings.emergency.stationLatLon;
      let queryLon = stLon;
      let queryLat = stLat;
      if (stLat === 0 && stLon === 0) {
        // Unconfigured [0, 0] fallback: centre of study area bbox
        queryLon = (graph.network.bbox[0] + graph.network.bbox[2]) / 2;
        queryLat = (graph.network.bbox[1] + graph.network.bbox[3]) / 2;
      }

      const stationNodeId = findNearestNodeId(emergGraph, queryLon, queryLat);
      if (stationNodeId !== null) {
        const scratchE0 = new SearchScratch(emergGraph);
        const scratchE1 = new SearchScratch(emergGraph);
        const treeE0 = buildShortestPathTree(
          emergGraph,
          stationNodeId,
          {
            profile: "emergency",
            turnPenaltyS: settings.turnPenaltyS,
            turnAngleThresholdDeg: settings.turnAngleThresholdDeg,
          },
          scratchE0,
        );
        const treeE1 = buildShortestPathTree(
          emergGraph,
          stationNodeId,
          {
            profile: "emergency",
            blockedEdgeIndices: resolvedEmerg.blockedEdgeIndices,
            turnPenaltyS: settings.turnPenaltyS,
            turnAngleThresholdDeg: settings.turnAngleThresholdDeg,
          },
          scratchE1,
        );

        const thresholdS = settings.emergency.thresholdMin * 60;
        let maxDelayS = 0;
        const delayedStreets = new Set<string>();
        const unreachableCoords: [number, number][] = [];
        const delayedCoords: [number, number][] = [];

        for (const addr of addresses) {
          if (addr.sectionId === null) continue;
          const t0 = treeE0 ? treeE0.getTimeToSection(addr.sectionId) : null;
          if (t0 === null) continue;
          const t1 = treeE1 ? treeE1.getTimeToSection(addr.sectionId) : null;

          if (t1 === null) {
            emergencyImpact.unreachable.push(addr.banId);
            unreachableCoords.push([addr.lon, addr.lat]);
          } else if (t1 - t0 > thresholdS) {
            const deltaS = Math.round((t1 - t0) * 10) / 10;
            emergencyImpact.delayed.push({ banId: addr.banId, deltaS });
            if (deltaS > maxDelayS) maxDelayS = deltaS;
            if (addr.street) delayedStreets.add(addr.street);
            delayedCoords.push([addr.lon, addr.lat]);
          }
        }

        emergencyImpact.unreachable.sort();
        emergencyImpact.delayed.sort((a, b) => a.banId.localeCompare(b.banId));

        if (emergencyImpact.unreachable.length > 0) {
          const firstCoord = unreachableCoords[0] ?? [queryLon, queryLat];
          alerts.push({
            key: "emergency.none",
            kind: "emergency.none",
            severity: "bloquant",
            params: { count: emergencyImpact.unreachable.length },
            geometry: { type: "Point", coordinates: firstCoord },
          });
        }

        if (emergencyImpact.delayed.length > 0) {
          const firstCoord = delayedCoords[0] ?? [queryLon, queryLat];
          const streetList = [...delayedStreets].sort().slice(0, 5).join(", ");
          alerts.push({
            key: "emergency.time",
            kind: "emergency.time",
            severity: "a_verifier",
            params: {
              min: roundMinutesToHalf(maxDelayS),
              count: emergencyImpact.delayed.length,
              streets: streetList,
            },
            geometry: { type: "Point", coordinates: firstCoord },
          });
        }
      }
    }
  }

  // 7. Route départementale reminder (REQ-EVT-10)
  const emittedRdKeys = new Set<string>();
  for (const sectionId of [...resolvedCar.blockedSectionIds].sort((a, b) => a - b)) {
    const sIdx = graph.sectionIdToIdx.get(sectionId);
    if (sIdx === undefined) continue;
    const section = graph.sectionsByIdx[sIdx]!;
    const refRoute = section.ref_route?.trim() ?? "";
    if (/^D(\s|\d|$)/i.test(refRoute)) {
      const refHash = shortHash(stableStringify(section.ref));
      const key = `rd:${refHash}`;
      if (emittedRdKeys.has(key)) continue;
      emittedRdKeys.add(key);
      alerts.push({
        key,
        kind: "rd",
        severity: "a_verifier",
        params: {
          ref: refRoute,
          street: section.name ?? refRoute,
        },
        geometry: sectionGeometry(graph, sectionId),
      });
    }
  }

  // Deterministic alert ordering: bloquant first, then by kind and stable key
  alerts.sort((a, b) => {
    if (a.severity !== b.severity) {
      return a.severity === "bloquant" ? -1 : 1;
    }
    const kindDiff = a.kind.localeCompare(b.kind);
    if (kindDiff !== 0) return kindDiff;
    return a.key.localeCompare(b.key);
  });

  // 8. Proposed signage plan (REQ-SIG-01, REQ-SIG-02, REQ-SIG-03)
  const proposedSigns = proposeSigns(graph, gateways, places, closures, carProfile);
  const signs =
    input.signEdits && input.signEdits.length > 0
      ? applySignEdits(proposedSigns, input.signEdits, new Set<string>(closures.map((c) => c.id)))
      : proposedSigns;

  return {
    buildId: graph.network.buildId,
    inputHash,
    profiles: {
      car: carProfile,
      hgv: hgvProfile,
      emergency: emergencyProfile,
    },
    unreachable,
    places: placeImpacts,
    emergency: emergencyImpact,
    alerts,
    signs,
  };
}
