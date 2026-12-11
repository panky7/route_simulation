/**
 * Baseline vs closed detour calculation, diverted-traffic load index,
 * display time rounding, and Shift-click section chain helper.
 */

import {
  buildShortestPathTree,
  DEFAULT_TURN_ANGLE_THRESHOLD_DEG,
  DEFAULT_TURN_PENALTY_S,
  findRouteVia,
  SearchScratch,
  type RouteOptions,
} from "./astar.js";
import {
  buildEmergencyContraflowGraph,
  buildRoutingGraph,
  resolveBlockedEdges,
  type RoutingGraph,
} from "./graph.js";
import type {
  ClosureInput,
  Detour,
  ForcedViaInput,
  Gateway,
  HgvLimits,
  HighwayClass,
  LoadLevel,
  NetworkBuild,
  NoRoutePair,
  Place,
  ProfileResult,
  RouteResult,
  SectionLoad,
  VehicleProfile,
} from "./types.js";

export type ComputeDetoursOptions = {
  profile?: VehicleProfile;
  hgvLimits?: HgvLimits;
  /** For emergency profile: whether to respect one-way streets (default true per ADR-008) */
  respectOneway?: boolean;
  turnPenaltyS?: number;
  turnAngleThresholdDeg?: number;
  respectTurnRestrictions?: boolean;
  /** Whether to include gateway -> sensitive place pairs (default true) */
  includePlaces?: boolean;
  /** Optional forced via-points (`imposer un itinéraire`, REQ-DEV-08) */
  forcedVias?: readonly ForcedViaInput[];
};

/**
 * Road-class weight for diverted-traffic index (technical-architecture.md §5.3):
 * motorway/trunk/primary = 3, secondary = 2, tertiary = 1.5, other = 1.
 */
export function gatewayClassWeight(roadClass: HighwayClass): number {
  switch (roadClass) {
    case "motorway":
    case "trunk":
    case "primary":
      return 3;
    case "secondary":
      return 2;
    case "tertiary":
      return 1.5;
    default:
      return 1;
  }
}

/**
 * Qualitative diverted-traffic load classification (technical-architecture.md §5.3):
 * faible < 0.34 <= moyen < 0.67 <= fort
 */
export function classifyLoadLevel(normalizedValue: number): LoadLevel {
  if (normalizedValue < 0.34) return "faible";
  if (normalizedValue < 0.67) return "moyen";
  return "fort";
}

/**
 * Round a duration in seconds to the nearest 0.5 minute for display (REQ-DEV-03).
 */
export function roundMinutesToHalf(seconds: number): number {
  return Math.round((seconds / 60) * 2) / 2;
}

export function effectiveGatewayWeight(gateway: Gateway): number {
  if (Number.isFinite(gateway.weight) && gateway.weight > 0) {
    return gateway.weight;
  }
  return gatewayClassWeight(gateway.roadClass);
}

export function isRoutingGraph(value: RoutingGraph | NetworkBuild): value is RoutingGraph {
  return "adjOffsets" in value && "edgeFromIdx" in value;
}

/**
 * Compute baseline vs closed shortest-time routes for a vehicle profile between:
 * - all ordered pairs (a, b) of enabled gateways
 * - all (gateway -> place) pairs (unless `includePlaces: false`)
 *
 * Also applies any forced via-points (`REQ-DEV-08`) and computes the qualitative
 * diverted-traffic load index per section (`REQ-DEV-04`).
 */
export function computeProfileDetours(
  graphOrNetwork: RoutingGraph | NetworkBuild,
  gateways: readonly Gateway[],
  places: readonly Place[],
  closures: readonly ClosureInput[],
  options: ComputeDetoursOptions = {},
): ProfileResult {
  const baseGraph = isRoutingGraph(graphOrNetwork)
    ? graphOrNetwork
    : buildRoutingGraph(graphOrNetwork);
  const profile = options.profile ?? "car";
  const includePlaces = options.includePlaces ?? true;
  const respectOneway = options.respectOneway ?? true;

  const graph =
    profile === "emergency" && !respectOneway
      ? buildEmergencyContraflowGraph(baseGraph)
      : baseGraph;

  const resolved = resolveBlockedEdges(graph, closures, profile);

  // Index any forced via-points targeting this profile
  const forcedViaMap = new Map<string, number>();
  if (options.forcedVias) {
    for (const fv of options.forcedVias) {
      if ((fv.profile ?? "car") === profile) {
        forcedViaMap.set(`${fv.from}::${fv.to}`, fv.viaSectionId);
      }
    }
  }

  if (resolved.blockedEdgeIds.size === 0 && forcedViaMap.size === 0) {
    return { detours: [], noRoute: [], load: [] };
  }

  const enabledGateways = gateways
    .filter((g) => g.enabled && graph.nodeIdToIdx.has(g.nodeId))
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id));

  const validPlaces = includePlaces
    ? places
        .filter((p) => graph.sectionIdToIdx.has(p.sectionId))
        .slice()
        .sort((a, b) => a.id.localeCompare(b.id))
    : [];

  const baseOpts: RouteOptions = {
    profile,
    hgvLimits: options.hgvLimits,
    turnPenaltyS: options.turnPenaltyS ?? DEFAULT_TURN_PENALTY_S,
    turnAngleThresholdDeg: options.turnAngleThresholdDeg ?? DEFAULT_TURN_ANGLE_THRESHOLD_DEG,
    respectTurnRestrictions: options.respectTurnRestrictions ?? true,
    allowDestinationAtEnds: true,
  };

  const closedOpts: RouteOptions = {
    ...baseOpts,
    blockedEdgeIndices: resolved.blockedEdgeIndices,
  };

  const scratchBaseline = new SearchScratch(graph);
  const scratchClosed = new SearchScratch(graph);

  const detours: Detour[] = [];
  const noRoute: NoRoutePair[] = [];
  const rawLoadBySection = new Map<number, number>();
  const baselineMark = new Uint32Array(graph.edgeCount);
  let markGen = 0;

  for (const origin of enabledGateways) {
    const tree0 = buildShortestPathTree(graph, origin.nodeId, baseOpts, scratchBaseline);
    if (!tree0) {
      continue;
    }

    const affectedGateways: Gateway[] = [];
    for (const dest of enabledGateways) {
      if (dest.id === origin.id || dest.nodeId === origin.nodeId) {
        continue;
      }
      const pairKey = `${origin.id}::${dest.id}`;
      if (
        forcedViaMap.has(pairKey) ||
        tree0.touchesBlockedEdgeToNode(dest.nodeId, resolved.blockedEdgeIndices)
      ) {
        affectedGateways.push(dest);
      }
    }

    const affectedPlaces: Place[] = [];
    for (const place of validPlaces) {
      const pairKey = `${origin.id}::${place.id}`;
      if (
        forcedViaMap.has(pairKey) ||
        tree0.touchesBlockedEdgeToSection(place.sectionId, resolved.blockedEdgeIndices)
      ) {
        affectedPlaces.push(place);
      }
    }

    if (affectedGateways.length === 0 && affectedPlaces.length === 0) {
      continue;
    }

    // Run a single closed-graph one-to-all search for all affected targets from this origin
    const tree1 = buildShortestPathTree(graph, origin.nodeId, closedOpts, scratchClosed);
    const originWeight = effectiveGatewayWeight(origin);

    for (const dest of affectedGateways) {
      const p0 = tree0.getRouteToNode(dest.nodeId);
      if (!p0) continue;

      const pairKey = `${origin.id}::${dest.id}`;
      const viaSectionId = forcedViaMap.get(pairKey);
      let p1: RouteResult | null;
      if (viaSectionId !== undefined) {
        p1 = findRouteVia(graph, origin.nodeId, viaSectionId, dest.nodeId, closedOpts);
      } else {
        p1 = tree1 ? tree1.getRouteToNode(dest.nodeId) : null;
      }

      if (!p1) {
        noRoute.push({ from: origin.id, to: dest.id });
        continue;
      }

      const deltaM = Math.round((p1.distanceM - p0.distanceM) * 10) / 10;
      const deltaS = Math.round((p1.timeS - p0.timeS) * 10) / 10;
      detours.push({
        from: origin.id,
        to: dest.id,
        baseline: p0.edgeIds,
        detour: p1.edgeIds,
        deltaM,
        deltaS,
      });

      const pairWeight = originWeight * effectiveGatewayWeight(dest);
      markGen = accumulateDivertedLoad(
        graph,
        p0.edgeIds,
        p1.edgeIds,
        pairWeight,
        rawLoadBySection,
        baselineMark,
        markGen,
      );
    }

    for (const place of affectedPlaces) {
      const p0 = tree0.getRouteToSection(place.sectionId);
      if (!p0) continue;

      const pairKey = `${origin.id}::${place.id}`;
      const viaSectionId = forcedViaMap.get(pairKey);
      let p1: RouteResult | null = null;
      if (viaSectionId !== undefined) {
        // Route via forced section to an endpoint of place's section
        const placeSecIdx = graph.sectionIdToIdx.get(place.sectionId);
        if (placeSecIdx !== undefined) {
          const edgeIndices = graph.sectionEdgeIndices[placeSecIdx]!;
          for (let k = 0; k < edgeIndices.length; k++) {
            const targetNodeId = graph.nodeIds[graph.edgeToIdx[edgeIndices[k]!]!]!;
            const cand = findRouteVia(graph, origin.nodeId, viaSectionId, targetNodeId, closedOpts);
            if (cand && (!p1 || cand.timeS < p1.timeS)) {
              p1 = cand;
            }
          }
        }
      } else {
        p1 = tree1 ? tree1.getRouteToSection(place.sectionId) : null;
      }

      if (!p1) {
        noRoute.push({ from: origin.id, to: place.id });
        continue;
      }

      const deltaM = Math.round((p1.distanceM - p0.distanceM) * 10) / 10;
      const deltaS = Math.round((p1.timeS - p0.timeS) * 10) / 10;
      detours.push({
        from: origin.id,
        to: place.id,
        baseline: p0.edgeIds,
        detour: p1.edgeIds,
        deltaM,
        deltaS,
      });

      markGen = accumulateDivertedLoad(
        graph,
        p0.edgeIds,
        p1.edgeIds,
        originWeight,
        rawLoadBySection,
        baselineMark,
        markGen,
      );
    }
  }

  // Normalise diverted-traffic load to max = 1 and classify (faible / moyen / fort)
  let maxRawLoad = 0;
  for (const val of rawLoadBySection.values()) {
    if (val > maxRawLoad) {
      maxRawLoad = val;
    }
  }

  const load: SectionLoad[] = [];
  if (maxRawLoad > 0) {
    for (const [sectionId, raw] of rawLoadBySection.entries()) {
      const value = Math.round((raw / maxRawLoad) * 10_000) / 10_000;
      load.push({
        sectionId,
        value,
        level: classifyLoadLevel(value),
      });
    }
    load.sort((a, b) => a.sectionId - b.sectionId);
  }

  return { detours, noRoute, load };
}

function accumulateDivertedLoad(
  graph: RoutingGraph,
  baselineEdgeIds: readonly number[],
  detourEdgeIds: readonly number[],
  weight: number,
  rawLoadBySection: Map<number, number>,
  baselineMark: Uint32Array,
  prevGen: number,
): number {
  let gen = prevGen + 1;
  if (gen >= 0xffffffff) {
    baselineMark.fill(0);
    gen = 1;
  }

  for (let i = 0; i < baselineEdgeIds.length; i++) {
    const idx = graph.edgeIdToIdx.get(baselineEdgeIds[i]!);
    if (idx !== undefined) {
      baselineMark[idx] = gen;
    }
  }

  for (let i = 0; i < detourEdgeIds.length; i++) {
    const idx = graph.edgeIdToIdx.get(detourEdgeIds[i]!);
    if (idx === undefined || baselineMark[idx] === gen) {
      continue;
    }
    const sectionId = graph.edgeSectionId[idx]!;
    rawLoadBySection.set(sectionId, (rawLoadBySection.get(sectionId) ?? 0) + weight);
  }

  return gen;
}

/**
 * Find the shortest connected chain of sections from `fromSectionId` to `toSectionId`
 * along the undirected street network (used for Shift-click closure extension, REQ-EVT-03).
 *
 * Returns an ordered array `[fromSectionId, ..., toSectionId]`, or `[]` if either section
 * does not exist or they are in disconnected components.
 */
export function findShortestSectionChain(
  network: NetworkBuild,
  fromSectionId: number,
  toSectionId: number,
): number[] {
  const edgeById = new Map<number, { from: number; to: number }>();
  for (const edge of network.edges) {
    edgeById.set(edge.id, { from: edge.from, to: edge.to });
  }

  const endpointsBySection = new Map<number, [number, number]>();
  const adj = new Map<number, Array<{ toNode: number; sectionId: number; lengthM: number }>>();

  for (const section of network.sections) {
    const firstEdgeId = section.edgeIds[0];
    if (firstEdgeId === undefined) continue;
    const edge = edgeById.get(firstEdgeId);
    if (!edge) continue;

    endpointsBySection.set(section.id, [edge.from, edge.to]);

    let fromList = adj.get(edge.from);
    if (!fromList) {
      fromList = [];
      adj.set(edge.from, fromList);
    }
    fromList.push({
      toNode: edge.to,
      sectionId: section.id,
      lengthM: Math.max(0.1, section.lengthM),
    });

    if (edge.to !== edge.from) {
      let toList = adj.get(edge.to);
      if (!toList) {
        toList = [];
        adj.set(edge.to, toList);
      }
      toList.push({
        toNode: edge.from,
        sectionId: section.id,
        lengthM: Math.max(0.1, section.lengthM),
      });
    }
  }

  const fromEnds = endpointsBySection.get(fromSectionId);
  const toEnds = endpointsBySection.get(toSectionId);
  if (!fromEnds || !toEnds) {
    return [];
  }
  if (fromSectionId === toSectionId) {
    return [fromSectionId];
  }

  // Directly adjacent sections sharing a junction node
  const targetNodes = new Set<number>(toEnds);
  if (targetNodes.has(fromEnds[0]) || targetNodes.has(fromEnds[1])) {
    return [fromSectionId, toSectionId];
  }

  // Undirected Dijkstra from both endpoints of fromSectionId to either endpoint of toSectionId
  const dist = new Map<number, number>();
  const prev = new Map<number, { prevNode: number; sectionId: number }>();
  const visited = new Set<number>();

  // Lightweight binary min-heap for node exploration
  const heap: Array<{ node: number; cost: number }> = [];
  const push = (node: number, cost: number): void => {
    heap.push({ node, cost });
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >>> 1;
      const parent = heap[p]!;
      const cur = heap[i]!;
      if (cur.cost > parent.cost || (cur.cost === parent.cost && cur.node >= parent.node)) break;
      heap[p] = cur;
      heap[i] = parent;
      i = p;
    }
  };
  const pop = (): { node: number; cost: number } | undefined => {
    if (heap.length === 0) return undefined;
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let i = 0;
      const n = heap.length;
      while (true) {
        let smallest = i;
        const left = (i << 1) + 1;
        const right = left + 1;
        if (
          left < n &&
          (heap[left]!.cost < heap[smallest]!.cost ||
            (heap[left]!.cost === heap[smallest]!.cost && heap[left]!.node < heap[smallest]!.node))
        ) {
          smallest = left;
        }
        if (
          right < n &&
          (heap[right]!.cost < heap[smallest]!.cost ||
            (heap[right]!.cost === heap[smallest]!.cost &&
              heap[right]!.node < heap[smallest]!.node))
        ) {
          smallest = right;
        }
        if (smallest === i) break;
        const tmp = heap[i]!;
        heap[i] = heap[smallest]!;
        heap[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  };

  for (const startNode of new Set<number>(fromEnds)) {
    dist.set(startNode, 0);
    push(startNode, 0);
  }

  let reachedTarget: number | null = null;

  while (heap.length > 0) {
    const current = pop()!;
    if (visited.has(current.node)) continue;
    visited.add(current.node);

    if (targetNodes.has(current.node)) {
      reachedTarget = current.node;
      break;
    }

    const neighbors = adj.get(current.node);
    if (!neighbors) continue;

    for (const nb of neighbors) {
      if (nb.sectionId === fromSectionId || nb.sectionId === toSectionId) {
        continue;
      }
      if (visited.has(nb.toNode)) continue;
      const nextCost = current.cost + nb.lengthM;
      const existing = dist.get(nb.toNode) ?? Infinity;
      if (nextCost < existing - 1e-9) {
        dist.set(nb.toNode, nextCost);
        prev.set(nb.toNode, { prevNode: current.node, sectionId: nb.sectionId });
        push(nb.toNode, nextCost);
      }
    }
  }

  if (reachedTarget === null) {
    return [];
  }

  const middleReversed: number[] = [];
  let cursor: number | undefined = reachedTarget;
  while (cursor !== undefined) {
    const step = prev.get(cursor);
    if (!step) break;
    middleReversed.push(step.sectionId);
    cursor = step.prevNode;
  }
  middleReversed.reverse();

  return [fromSectionId, ...middleReversed, toSectionId];
}
