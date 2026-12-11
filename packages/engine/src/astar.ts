/**
 * Fast edge-based A* shortest-time router and one-to-all Dijkstra tree builder.
 *
 * Enforces:
 * - Directed one-way edges
 * - Profile access (`yes`, `destination` allowed only at start/end, `no` excluded)
 * - Blocked closure edges
 * - +6 s turn penalty for turns > 60° (configurable)
 * - No U-turns except at dead ends (node section degree <= 1)
 * - OSM turn restrictions (`no` and `only`)
 */

import {
  ACCESS_DESTINATION,
  ACCESS_NO,
  ACCESS_YES,
  getProfileAccessArray,
  type RoutingGraph,
} from "./graph.js";
import { haversineM, turnAngleDeg } from "./polyline.js";
import type { RouteResult, VehicleProfile } from "./types.js";

export const DEFAULT_TURN_PENALTY_S = 6;
export const DEFAULT_TURN_ANGLE_THRESHOLD_DEG = 60;

export type RouteOptions = {
  profile?: VehicleProfile;
  /** Dense edgeIdx -> 1 if blocked, 0 if open (from resolveBlockedEdges) */
  blockedEdgeIndices?: Uint8Array;
  /** Turn penalty in seconds when turn angle > turnAngleThresholdDeg (default 6) */
  turnPenaltyS?: number;
  /** Turn angle threshold in degrees (default 60) */
  turnAngleThresholdDeg?: number;
  /** Whether to enforce OSM turn restrictions (default true) */
  respectTurnRestrictions?: boolean;
  /** Whether `destination` edges are permitted at trip start/end (default true) */
  allowDestinationAtEnds?: boolean;
  /** Optional section IDs exempted from closure blocking (e.g. riverains destination) */
  exceptedSectionIds?: ReadonlySet<number>;
};

/**
 * Reusable flat-array binary min-heap storing (state, priority) with zero per-push allocations.
 */
class StateMinHeap {
  private states: Int32Array;
  private priorities: Float64Array;
  private count = 0;

  constructor(initialCapacity = 1024) {
    this.states = new Int32Array(initialCapacity);
    this.priorities = new Float64Array(initialCapacity);
  }

  get size(): number {
    return this.count;
  }

  clear(): void {
    this.count = 0;
  }

  push(state: number, priority: number): void {
    let i = this.count;
    if (i >= this.states.length) {
      const nextCap = this.states.length * 2;
      const nextStates = new Int32Array(nextCap);
      const nextPriorities = new Float64Array(nextCap);
      nextStates.set(this.states);
      nextPriorities.set(this.priorities);
      this.states = nextStates;
      this.priorities = nextPriorities;
    }
    this.count = i + 1;
    while (i > 0) {
      const parent = (i - 1) >>> 1;
      const pPri = this.priorities[parent]!;
      const pState = this.states[parent]!;
      if (priority > pPri || (priority === pPri && state >= pState)) {
        break;
      }
      this.states[i] = pState;
      this.priorities[i] = pPri;
      i = parent;
    }
    this.states[i] = state;
    this.priorities[i] = priority;
  }

  popState(): number {
    const topState = this.states[0]!;
    const lastIdx = --this.count;
    if (lastIdx > 0) {
      const state = this.states[lastIdx]!;
      const priority = this.priorities[lastIdx]!;
      let i = 0;
      const half = lastIdx >>> 1;
      while (i < half) {
        let child = (i << 1) + 1;
        const right = child + 1;
        if (
          right < lastIdx &&
          (this.priorities[right]! < this.priorities[child]! ||
            (this.priorities[right]! === this.priorities[child]! &&
              this.states[right]! < this.states[child]!))
        ) {
          child = right;
        }
        const cPri = this.priorities[child]!;
        const cState = this.states[child]!;
        if (priority < cPri || (priority === cPri && state <= cState)) {
          break;
        }
        this.states[i] = cState;
        this.priorities[i] = cPri;
        i = child;
      }
      this.states[i] = state;
      this.priorities[i] = priority;
    }
    return topState;
  }
}

/**
 * Reusable O(1)-reset scratch buffers for repeated A* or Dijkstra searches on the same graph.
 *
 * State encoding for edge-based search (`stateCount = 2 * edgeCount`):
 * - `state = edgeIdx` (`0 <= state < edgeCount`):
 *     * if access(edgeIdx) === YES -> phase MAIN (can go to YES or DESTINATION->END_DEST)
 *     * if access(edgeIdx) === DESTINATION -> phase START_DEST (only traversed destination edges so far;
 *       can go to DESTINATION->START_DEST or YES->MAIN)
 * - `state = edgeCount + edgeIdx`:
 *     * always access(edgeIdx) === DESTINATION -> phase END_DEST (entered after at least one YES edge;
 *       can ONLY go to DESTINATION->END_DEST, NEVER back to YES)
 */
export class SearchScratch {
  readonly edgeCount: number;
  readonly nodeCount: number;
  readonly stateCount: number;
  readonly gScore: Float64Array;
  readonly parentState: Int32Array;
  readonly seenGen: Int32Array;
  readonly closedGen: Int32Array;
  readonly bestNodeTime: Float64Array;
  readonly bestNodeState: Int32Array;
  readonly nodeSeenGen: Int32Array;
  readonly heap: StateMinHeap;
  generation = 0;

  constructor(graph: RoutingGraph) {
    this.edgeCount = graph.edgeCount;
    this.nodeCount = graph.nodeCount;
    this.stateCount = graph.edgeCount * 2;
    this.gScore = new Float64Array(this.stateCount);
    this.parentState = new Int32Array(this.stateCount);
    this.seenGen = new Int32Array(this.stateCount);
    this.closedGen = new Int32Array(this.stateCount);
    this.bestNodeTime = new Float64Array(this.nodeCount);
    this.bestNodeState = new Int32Array(this.nodeCount);
    this.nodeSeenGen = new Int32Array(this.nodeCount);
    this.heap = new StateMinHeap(Math.max(1024, graph.edgeCount));
  }

  nextGeneration(): number {
    this.generation += 1;
    if (this.generation >= 0x7fffffff) {
      this.seenGen.fill(0);
      this.closedGen.fill(0);
      this.nodeSeenGen.fill(0);
      this.generation = 1;
    }
    this.heap.clear();
    return this.generation;
  }
}

function isEdgeAllowed(
  graph: RoutingGraph,
  edgeIdx: number,
  accessArr: Uint8Array,
  blockedEdgeIndices: Uint8Array | undefined,
  exceptedSectionIds: ReadonlySet<number> | undefined,
  allowDestinationAtEnds: boolean,
): number {
  const access = accessArr[edgeIdx]!;
  if (access === ACCESS_NO) {
    return ACCESS_NO;
  }
  if (access === ACCESS_DESTINATION && !allowDestinationAtEnds) {
    return ACCESS_NO;
  }
  if (blockedEdgeIndices && blockedEdgeIndices[edgeIdx] === 1) {
    if (!exceptedSectionIds || !exceptedSectionIds.has(graph.edgeSectionId[edgeIdx]!)) {
      return ACCESS_NO;
    }
  }
  return access;
}

function reconstructRouteFromState(
  graph: RoutingGraph,
  endState: number,
  totalTimeS: number,
  parentState: Int32Array,
  startNodeId: number,
): RouteResult {
  const edgeCount = graph.edgeCount;
  const revEdgeIndices: number[] = [];
  let cur = endState;
  while (cur >= 0) {
    const edgeIdx = cur >= edgeCount ? cur - edgeCount : cur;
    revEdgeIndices.push(edgeIdx);
    cur = parentState[cur]!;
  }

  const len = revEdgeIndices.length;
  const edgeIds: number[] = new Array(len);
  const nodeIds: number[] = new Array(len + 1);
  nodeIds[0] = startNodeId;
  let distanceM = 0;

  for (let i = 0; i < len; i++) {
    const edgeIdx = revEdgeIndices[len - 1 - i]!;
    edgeIds[i] = graph.edgeIds[edgeIdx]!;
    nodeIds[i + 1] = graph.nodeIds[graph.edgeToIdx[edgeIdx]!]!;
    distanceM += graph.edgeLengthM[edgeIdx]!;
  }

  return {
    edgeIds,
    nodeIds,
    distanceM,
    timeS: totalTimeS,
  };
}

/**
 * Point-to-point A* shortest-time router with an admissible haversine / max-speed heuristic.
 * Returns `null` if no legal path exists.
 */
export function findRoute(
  graph: RoutingGraph,
  fromNodeId: number,
  toNodeId: number,
  options: RouteOptions = {},
  scratch?: SearchScratch,
): RouteResult | null {
  const fromIdx = graph.nodeIdToIdx.get(fromNodeId);
  const toIdx = graph.nodeIdToIdx.get(toNodeId);
  if (fromIdx === undefined || toIdx === undefined) {
    return null;
  }
  if (fromIdx === toIdx) {
    return {
      edgeIds: [],
      nodeIds: [fromNodeId],
      distanceM: 0,
      timeS: 0,
    };
  }

  const profile = options.profile ?? "car";
  const blockedEdgeIndices = options.blockedEdgeIndices;
  const turnPenaltyS = options.turnPenaltyS ?? DEFAULT_TURN_PENALTY_S;
  const turnAngleThresholdDeg = options.turnAngleThresholdDeg ?? DEFAULT_TURN_ANGLE_THRESHOLD_DEG;
  const respectTurnRestrictions = options.respectTurnRestrictions ?? true;
  const allowDestinationAtEnds = options.allowDestinationAtEnds ?? true;
  const exceptedSectionIds = options.exceptedSectionIds;

  const accessArr = getProfileAccessArray(graph, profile);
  const buf = scratch && scratch.edgeCount === graph.edgeCount ? scratch : new SearchScratch(graph);
  const gen = buf.nextGeneration();

  const { gScore, parentState, seenGen, closedGen, heap } = buf;
  const edgeCount = graph.edgeCount;
  const adjOffsets = graph.adjOffsets;
  const adjEdgeIndices = graph.adjEdgeIndices;
  const edgeFromIdx = graph.edgeFromIdx;
  const edgeToIdx = graph.edgeToIdx;
  const edgeSectionIdx = graph.edgeSectionIdx;
  const edgeTravelTimeS = graph.edgeTravelTimeS;
  const edgeStartBearing = graph.edgeStartBearing;
  const edgeEndBearing = graph.edgeEndBearing;
  const nodeSectionDegree = graph.nodeSectionDegree;
  const nodeLon = graph.nodeLon;
  const nodeLat = graph.nodeLat;
  const targetLon = nodeLon[toIdx]!;
  const targetLat = nodeLat[toIdx]!;
  const invMaxSpeedMps = 1 / graph.maxSpeedMps;
  const checkTR = respectTurnRestrictions && graph.hasTurnRestrictions;
  const edgeHasTurnRestriction = graph.edgeHasTurnRestriction;
  const forbiddenTurns = graph.forbiddenTurns;
  const onlyTurns = graph.onlyTurns;

  // Seed all legal outgoing edges from origin node (no turn penalty or U-turn restriction on first edge)
  const startBegin = adjOffsets[fromIdx]!;
  const startEnd = adjOffsets[fromIdx + 1]!;
  for (let k = startBegin; k < startEnd; k++) {
    const eIdx = adjEdgeIndices[k]!;
    const access = isEdgeAllowed(
      graph,
      eIdx,
      accessArr,
      blockedEdgeIndices,
      exceptedSectionIds,
      allowDestinationAtEnds,
    );
    if (access === ACCESS_NO) {
      continue;
    }

    const cost = edgeTravelTimeS[eIdx]!;
    const state = eIdx; // Both YES (MAIN) and DESTINATION (START_DEST) start at state = eIdx
    seenGen[state] = gen;
    gScore[state] = cost;
    parentState[state] = -1;

    const nextNode = edgeToIdx[eIdx]!;
    const h =
      nextNode === toIdx
        ? 0
        : haversineM(nodeLon[nextNode]!, nodeLat[nextNode]!, targetLon, targetLat) * invMaxSpeedMps;
    heap.push(state, cost + h);
  }

  while (heap.size > 0) {
    const state = heap.popState();
    if (closedGen[state] === gen) {
      continue;
    }
    closedGen[state] = gen;

    const curCost = gScore[state]!;
    const isEndDest = state >= edgeCount;
    const prevEdgeIdx = isEndDest ? state - edgeCount : state;
    const prevAccess = accessArr[prevEdgeIdx]!;
    const currNode = edgeToIdx[prevEdgeIdx]!;

    // Goal check: because heuristic is admissible (h(target) = 0), first popped state arriving at toIdx is optimal
    if (currNode === toIdx) {
      return reconstructRouteFromState(graph, state, curCost, parentState, fromNodeId);
    }

    const prevFromNode = edgeFromIdx[prevEdgeIdx]!;
    const prevSectionIdx = edgeSectionIdx[prevEdgeIdx]!;
    const prevEndBearing = edgeEndBearing[prevEdgeIdx]!;
    const isDeadEnd = nodeSectionDegree[currNode]! <= 1;

    const hasTR = checkTR && edgeHasTurnRestriction[prevEdgeIdx] === 1;
    const onlySet = hasTR ? onlyTurns.get(prevEdgeIdx) : undefined;
    const forbidSet = hasTR && !onlySet ? forbiddenTurns.get(prevEdgeIdx) : undefined;

    const outBegin = adjOffsets[currNode]!;
    const outEnd = adjOffsets[currNode + 1]!;

    for (let k = outBegin; k < outEnd; k++) {
      const nextEdgeIdx = adjEdgeIndices[k]!;

      // Check OSM turn restrictions
      if (onlySet !== undefined) {
        if (!onlySet.has(nextEdgeIdx)) continue;
      } else if (forbidSet !== undefined && forbidSet.has(nextEdgeIdx)) {
        continue;
      }

      const nextAccess = isEdgeAllowed(
        graph,
        nextEdgeIdx,
        accessArr,
        blockedEdgeIndices,
        exceptedSectionIds,
        allowDestinationAtEnds,
      );
      if (nextAccess === ACCESS_NO) {
        continue;
      }

      // Enforce destination-only transition rules:
      // Once in END_DEST (entered a destination edge after a YES edge), cannot return to a YES edge.
      if (isEndDest && nextAccess === ACCESS_YES) {
        continue;
      }

      // Enforce U-turn prohibition except at dead ends (degree <= 1)
      const nextToNode = edgeToIdx[nextEdgeIdx]!;
      const nextSectionIdx = edgeSectionIdx[nextEdgeIdx]!;
      if (
        !isDeadEnd &&
        nextToNode === prevFromNode &&
        nextSectionIdx === prevSectionIdx &&
        prevSectionIdx >= 0
      ) {
        continue;
      }

      // Determine next search state
      let nextState: number;
      if (nextAccess === ACCESS_YES) {
        nextState = nextEdgeIdx; // MAIN
      } else if (isEndDest || prevAccess === ACCESS_YES) {
        nextState = edgeCount + nextEdgeIdx; // END_DEST
      } else {
        nextState = nextEdgeIdx; // START_DEST (still exiting origin destination zone)
      }

      if (closedGen[nextState] === gen) {
        continue;
      }

      // Travel time + turn penalty (> 60° = +6 s)
      const angle = turnAngleDeg(prevEndBearing, edgeStartBearing[nextEdgeIdx]!);
      const penalty = angle > turnAngleThresholdDeg ? turnPenaltyS : 0;
      const newCost = curCost + edgeTravelTimeS[nextEdgeIdx]! + penalty;

      const wasSeen = seenGen[nextState] === gen;
      const existingCost = wasSeen ? gScore[nextState]! : Infinity;

      if (
        newCost < existingCost - 1e-12 ||
        (wasSeen && Math.abs(newCost - existingCost) <= 1e-12 && state < parentState[nextState]!)
      ) {
        seenGen[nextState] = gen;
        gScore[nextState] = newCost;
        parentState[nextState] = state;
        const h =
          nextToNode === toIdx
            ? 0
            : haversineM(nodeLon[nextToNode]!, nodeLat[nextToNode]!, targetLon, targetLat) *
              invMaxSpeedMps;
        heap.push(nextState, newCost + h);
      }
    }
  }

  return null;
}

/**
 * Snapshot of a one-to-all shortest-time tree from a single origin node.
 * Produces exact optimal costs identical to point-to-point A* (with h = 0).
 */
export class ShortestPathTree {
  readonly graph: RoutingGraph;
  readonly fromNodeId: number;
  readonly fromNodeIdx: number;
  private readonly gScore: Float64Array;
  private readonly parentState: Int32Array;
  private readonly seenGen: Int32Array;
  private readonly bestNodeTime: Float64Array;
  private readonly bestNodeState: Int32Array;
  private readonly nodeSeenGen: Int32Array;
  private readonly gen: number;

  constructor(
    graph: RoutingGraph,
    fromNodeId: number,
    fromNodeIdx: number,
    gScore: Float64Array,
    parentState: Int32Array,
    seenGen: Int32Array,
    bestNodeTime: Float64Array,
    bestNodeState: Int32Array,
    nodeSeenGen: Int32Array,
    gen: number,
  ) {
    this.graph = graph;
    this.fromNodeId = fromNodeId;
    this.fromNodeIdx = fromNodeIdx;
    this.gScore = gScore;
    this.parentState = parentState;
    this.seenGen = seenGen;
    this.bestNodeTime = bestNodeTime;
    this.bestNodeState = bestNodeState;
    this.nodeSeenGen = nodeSeenGen;
    this.gen = gen;
  }

  /**
   * Shortest travel time in seconds to a target node, or null if unreachable.
   */
  getTimeToNode(toNodeId: number): number | null {
    const toIdx = this.graph.nodeIdToIdx.get(toNodeId);
    if (toIdx === undefined) return null;
    if (toIdx === this.fromNodeIdx) return 0;
    if (this.nodeSeenGen[toIdx] !== this.gen) return null;
    return this.bestNodeTime[toIdx]!;
  }

  /**
   * Reconstruct the shortest-time route to a target node, or null if unreachable.
   */
  getRouteToNode(toNodeId: number): RouteResult | null {
    const toIdx = this.graph.nodeIdToIdx.get(toNodeId);
    if (toIdx === undefined) return null;
    if (toIdx === this.fromNodeIdx) {
      return {
        edgeIds: [],
        nodeIds: [this.fromNodeId],
        distanceM: 0,
        timeS: 0,
      };
    }
    if (this.nodeSeenGen[toIdx] !== this.gen) return null;
    const endState = this.bestNodeState[toIdx]!;
    return reconstructRouteFromState(
      this.graph,
      endState,
      this.bestNodeTime[toIdx]!,
      this.parentState,
      this.fromNodeId,
    );
  }

  /**
   * Find the best arriving state for a section (used when routing from a gateway to a Place).
   */
  private getBestStateForSection(sectionId: number): number {
    const sectionIdx = this.graph.sectionIdToIdx.get(sectionId);
    if (sectionIdx === undefined) return -1;
    const edgeIndices = this.graph.sectionEdgeIndices[sectionIdx]!;
    const edgeCount = this.graph.edgeCount;
    let bestState = -1;
    let bestTime = Infinity;

    for (let k = 0; k < edgeIndices.length; k++) {
      const eIdx = edgeIndices[k]!;
      // Check both state = eIdx (MAIN/START_DEST) and state = edgeCount + eIdx (END_DEST)
      if (this.seenGen[eIdx] === this.gen) {
        const t = this.gScore[eIdx]!;
        if (
          t < bestTime - 1e-12 ||
          (Math.abs(t - bestTime) <= 1e-12 && (bestState < 0 || eIdx < bestState))
        ) {
          bestTime = t;
          bestState = eIdx;
        }
      }
      const endDestState = edgeCount + eIdx;
      if (this.seenGen[endDestState] === this.gen) {
        const t = this.gScore[endDestState]!;
        if (
          t < bestTime - 1e-12 ||
          (Math.abs(t - bestTime) <= 1e-12 && (bestState < 0 || endDestState < bestState))
        ) {
          bestTime = t;
          bestState = endDestState;
        }
      }
    }
    return bestState;
  }

  /**
   * Reconstruct the shortest-time route arriving along a traversable directed edge of `sectionId`.
   */
  getRouteToSection(sectionId: number): RouteResult | null {
    const endState = this.getBestStateForSection(sectionId);
    if (endState < 0) return null;
    return reconstructRouteFromState(
      this.graph,
      endState,
      this.gScore[endState]!,
      this.parentState,
      this.fromNodeId,
    );
  }

  /**
   * Fast allocation-free check: does the shortest path to `toNodeId` traverse any blocked edge?
   */
  touchesBlockedEdgeToNode(toNodeId: number, blockedEdgeIndices: Uint8Array): boolean {
    const toIdx = this.graph.nodeIdToIdx.get(toNodeId);
    if (toIdx === undefined || toIdx === this.fromNodeIdx) return false;
    if (this.nodeSeenGen[toIdx] !== this.gen) return false;
    return this.stateTouchesBlocked(this.bestNodeState[toIdx]!, blockedEdgeIndices);
  }

  /**
   * Fast allocation-free check: does the shortest path to `sectionId` traverse any blocked edge?
   */
  touchesBlockedEdgeToSection(sectionId: number, blockedEdgeIndices: Uint8Array): boolean {
    const endState = this.getBestStateForSection(sectionId);
    if (endState < 0) return false;
    return this.stateTouchesBlocked(endState, blockedEdgeIndices);
  }

  private stateTouchesBlocked(endState: number, blockedEdgeIndices: Uint8Array): boolean {
    const edgeCount = this.graph.edgeCount;
    let cur = endState;
    while (cur >= 0) {
      const eIdx = cur >= edgeCount ? cur - edgeCount : cur;
      if (blockedEdgeIndices[eIdx] === 1) {
        return true;
      }
      cur = this.parentState[cur]!;
    }
    return false;
  }
}

/**
 * Run a one-to-all edge-based Dijkstra search from `fromNodeId` using the exact same rules
 * as `findRoute` (turn penalties, dead-end U-turn rule, destination access, turn restrictions).
 *
 * NOTE: When passing a reusable `scratch`, the returned `ShortestPathTree` shares `scratch`'s
 * backing arrays until the next search on the same `scratch`. Pass no `scratch` (or a dedicated
 * one) if you want to retain the tree across multiple searches.
 */
export function buildShortestPathTree(
  graph: RoutingGraph,
  fromNodeId: number,
  options: RouteOptions = {},
  scratch?: SearchScratch,
): ShortestPathTree | null {
  const fromIdx = graph.nodeIdToIdx.get(fromNodeId);
  if (fromIdx === undefined) {
    return null;
  }

  const profile = options.profile ?? "car";
  const blockedEdgeIndices = options.blockedEdgeIndices;
  const turnPenaltyS = options.turnPenaltyS ?? DEFAULT_TURN_PENALTY_S;
  const turnAngleThresholdDeg = options.turnAngleThresholdDeg ?? DEFAULT_TURN_ANGLE_THRESHOLD_DEG;
  const respectTurnRestrictions = options.respectTurnRestrictions ?? true;
  const allowDestinationAtEnds = options.allowDestinationAtEnds ?? true;
  const exceptedSectionIds = options.exceptedSectionIds;

  const accessArr = getProfileAccessArray(graph, profile);
  const buf = scratch && scratch.edgeCount === graph.edgeCount ? scratch : new SearchScratch(graph);
  const gen = buf.nextGeneration();

  const {
    gScore,
    parentState,
    seenGen,
    closedGen,
    bestNodeTime,
    bestNodeState,
    nodeSeenGen,
    heap,
  } = buf;
  const edgeCount = graph.edgeCount;
  const adjOffsets = graph.adjOffsets;
  const adjEdgeIndices = graph.adjEdgeIndices;
  const edgeFromIdx = graph.edgeFromIdx;
  const edgeToIdx = graph.edgeToIdx;
  const edgeSectionIdx = graph.edgeSectionIdx;
  const edgeTravelTimeS = graph.edgeTravelTimeS;
  const edgeStartBearing = graph.edgeStartBearing;
  const edgeEndBearing = graph.edgeEndBearing;
  const nodeSectionDegree = graph.nodeSectionDegree;
  const checkTR = respectTurnRestrictions && graph.hasTurnRestrictions;
  const edgeHasTurnRestriction = graph.edgeHasTurnRestriction;
  const forbiddenTurns = graph.forbiddenTurns;
  const onlyTurns = graph.onlyTurns;

  // Seed outgoing edges from origin
  const startBegin = adjOffsets[fromIdx]!;
  const startEnd = adjOffsets[fromIdx + 1]!;
  for (let k = startBegin; k < startEnd; k++) {
    const eIdx = adjEdgeIndices[k]!;
    const access = isEdgeAllowed(
      graph,
      eIdx,
      accessArr,
      blockedEdgeIndices,
      exceptedSectionIds,
      allowDestinationAtEnds,
    );
    if (access === ACCESS_NO) {
      continue;
    }

    const cost = edgeTravelTimeS[eIdx]!;
    seenGen[eIdx] = gen;
    gScore[eIdx] = cost;
    parentState[eIdx] = -1;
    heap.push(eIdx, cost);
  }

  while (heap.size > 0) {
    const state = heap.popState();
    if (closedGen[state] === gen) {
      continue;
    }
    closedGen[state] = gen;

    const curCost = gScore[state]!;
    const isEndDest = state >= edgeCount;
    const prevEdgeIdx = isEndDest ? state - edgeCount : state;
    const prevAccess = accessArr[prevEdgeIdx]!;
    const currNode = edgeToIdx[prevEdgeIdx]!;

    // Record best arrival state for currNode (first popped state arriving at currNode is optimal)
    if (nodeSeenGen[currNode] !== gen) {
      nodeSeenGen[currNode] = gen;
      bestNodeTime[currNode] = curCost;
      bestNodeState[currNode] = state;
    }

    const prevFromNode = edgeFromIdx[prevEdgeIdx]!;
    const prevSectionIdx = edgeSectionIdx[prevEdgeIdx]!;
    const prevEndBearing = edgeEndBearing[prevEdgeIdx]!;
    const isDeadEnd = nodeSectionDegree[currNode]! <= 1;

    const hasTR = checkTR && edgeHasTurnRestriction[prevEdgeIdx] === 1;
    const onlySet = hasTR ? onlyTurns.get(prevEdgeIdx) : undefined;
    const forbidSet = hasTR && !onlySet ? forbiddenTurns.get(prevEdgeIdx) : undefined;

    const outBegin = adjOffsets[currNode]!;
    const outEnd = adjOffsets[currNode + 1]!;

    for (let k = outBegin; k < outEnd; k++) {
      const nextEdgeIdx = adjEdgeIndices[k]!;

      if (onlySet !== undefined) {
        if (!onlySet.has(nextEdgeIdx)) continue;
      } else if (forbidSet !== undefined && forbidSet.has(nextEdgeIdx)) {
        continue;
      }

      const nextAccess = isEdgeAllowed(
        graph,
        nextEdgeIdx,
        accessArr,
        blockedEdgeIndices,
        exceptedSectionIds,
        allowDestinationAtEnds,
      );
      if (nextAccess === ACCESS_NO) {
        continue;
      }

      if (isEndDest && nextAccess === ACCESS_YES) {
        continue;
      }

      const nextToNode = edgeToIdx[nextEdgeIdx]!;
      const nextSectionIdx = edgeSectionIdx[nextEdgeIdx]!;
      if (
        !isDeadEnd &&
        nextToNode === prevFromNode &&
        nextSectionIdx === prevSectionIdx &&
        prevSectionIdx >= 0
      ) {
        continue;
      }

      let nextState: number;
      if (nextAccess === ACCESS_YES) {
        nextState = nextEdgeIdx;
      } else if (isEndDest || prevAccess === ACCESS_YES) {
        nextState = edgeCount + nextEdgeIdx;
      } else {
        nextState = nextEdgeIdx;
      }

      if (closedGen[nextState] === gen) {
        continue;
      }

      const angle = turnAngleDeg(prevEndBearing, edgeStartBearing[nextEdgeIdx]!);
      const penalty = angle > turnAngleThresholdDeg ? turnPenaltyS : 0;
      const newCost = curCost + edgeTravelTimeS[nextEdgeIdx]! + penalty;

      const wasSeen = seenGen[nextState] === gen;
      const existingCost = wasSeen ? gScore[nextState]! : Infinity;

      if (
        newCost < existingCost - 1e-12 ||
        (wasSeen && Math.abs(newCost - existingCost) <= 1e-12 && state < parentState[nextState]!)
      ) {
        seenGen[nextState] = gen;
        gScore[nextState] = newCost;
        parentState[nextState] = state;
        heap.push(nextState, newCost);
      }
    }
  }

  return new ShortestPathTree(
    graph,
    fromNodeId,
    fromIdx,
    gScore,
    parentState,
    seenGen,
    bestNodeTime,
    bestNodeState,
    nodeSeenGen,
    gen,
  );
}
