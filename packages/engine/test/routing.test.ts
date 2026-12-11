import { describe, expect, it } from "vitest";
import {
  bearingDeg,
  buildRoutingGraph,
  buildShortestPathTree,
  classifyLoadLevel,
  computeProfileDetours,
  decodePolyline,
  encodePolyline,
  findRoute,
  findShortestSectionChain,
  gatewayClassWeight,
  haversineM,
  isOffsetInClosure,
  resolveBlockedEdges,
  roundMinutesToHalf,
  slicePolyline,
  turnAngleDeg,
  type Access,
  type ClosureInput,
  type Edge,
  type Gateway,
  type HighwayClass,
  type NetworkBuild,
  type NetworkNode,
  type Place,
  type Section,
} from "../src/index.js";

/**
 * Helper to construct minimal valid NetworkBuild fixtures for unit tests.
 */
function makeTestNetwork(spec: {
  nodes: Array<{ id: number; lon: number; lat: number }>;
  sections: Array<{
    id: number;
    from: number;
    to: number;
    oneway?: "no" | "yes" | "-1";
    lengthM?: number;
    speedKmh?: number;
    carAccess?: Access;
    highway?: HighwayClass;
    name?: string | null;
    coords?: [number, number][];
  }>;
}): NetworkBuild {
  const nodeMap = new Map<number, NetworkNode>();
  const nodes: NetworkNode[] = spec.nodes.map((n) => {
    const node: NetworkNode = { id: n.id, lon: n.lon, lat: n.lat };
    nodeMap.set(n.id, node);
    return node;
  });

  const sections: Section[] = [];
  const edges: Edge[] = [];
  let nextEdgeId = 0;

  for (const s of spec.sections) {
    const fn = nodeMap.get(s.from)!;
    const tn = nodeMap.get(s.to)!;
    const coords: [number, number][] = s.coords ?? [
      [fn.lon, fn.lat],
      [tn.lon, tn.lat],
    ];
    const lengthM =
      s.lengthM ?? Math.max(1, Math.round(haversineM(fn.lon, fn.lat, tn.lon, tn.lat)));
    const speedKmh = s.speedKmh ?? 50;
    const carAccess: Access = s.carAccess ?? "yes";
    const oneway = s.oneway ?? "no";
    const edgeIds: number[] = [];

    if (oneway === "no" || oneway === "yes") {
      const id = nextEdgeId++;
      edgeIds.push(id);
      edges.push({
        id,
        sectionId: s.id,
        from: s.from,
        to: s.to,
        forward: true,
        lengthM,
        speedKmh,
        speedSource: "default",
        allow: { car: carAccess, hgv: carAccess, bus: carAccess, emergency: carAccess },
        limits: {},
        widthKnown: true,
        corrected: [],
      });
    }

    if (oneway === "no" || oneway === "-1") {
      const id = nextEdgeId++;
      edgeIds.push(id);
      edges.push({
        id,
        sectionId: s.id,
        from: s.to,
        to: s.from,
        forward: false,
        lengthM,
        speedKmh,
        speedSource: "default",
        allow: { car: carAccess, hgv: carAccess, bus: carAccess, emergency: carAccess },
        limits: {},
        widthKnown: true,
        corrected: [],
      });
    }

    sections.push({
      id: s.id,
      ref: {
        a: [Math.round(fn.lon * 1e5) / 1e5, Math.round(fn.lat * 1e5) / 1e5],
        b: [Math.round(tn.lon * 1e5) / 1e5, Math.round(tn.lat * 1e5) / 1e5],
        name: s.name ?? `Rue ${s.id}`,
        osmWayIds: [1000 + s.id],
      },
      name: s.name ?? `Rue ${s.id}`,
      ref_route: null,
      highway: s.highway ?? "residential",
      geometry: encodePolyline(coords, 6),
      lengthM,
      edgeIds,
      osmWayIds: [1000 + s.id],
      inCommune: true,
    });
  }

  return {
    buildId: "test-build",
    osmTimestamp: "2026-12-01T00:00:00Z",
    bbox: [2.6, 48.1, 2.8, 48.2],
    nodes,
    sections,
    edges,
    turnRestrictions: [],
  };
}

function makeGateway(
  id: string,
  nodeId: number,
  roadClass: HighwayClass = "secondary",
  weight?: number,
  enabled = true,
): Gateway {
  return {
    id,
    name: id,
    nodeId,
    sectionRef: { a: [2.7, 48.15], b: [2.71, 48.15], name: id, osmWayIds: [1] },
    roadClass,
    weight: weight ?? gatewayClassWeight(roadClass),
    enabled,
  };
}

describe("polyline and geodesic helpers", () => {
  it("encodes and decodes precision-6 polylines accurately", () => {
    const coords: [number, number][] = [
      [2.704466, 48.150117],
      [2.705123, 48.150891],
      [2.706789, 48.149234],
    ];
    const encoded = encodePolyline(coords, 6);
    const decoded = decodePolyline(encoded, 6);
    expect(decoded).toHaveLength(3);
    for (let i = 0; i < coords.length; i++) {
      expect(decoded[i]![0]).toBeCloseTo(coords[i]![0], 6);
      expect(decoded[i]![1]).toBeCloseTo(coords[i]![1], 6);
    }
  });

  it("computes bearings, turn angles, and polyline slices correctly", () => {
    expect(bearingDeg(2.7, 48.15, 2.7, 48.16)).toBeCloseTo(0, 1); // North
    expect(bearingDeg(2.7, 48.15, 2.71, 48.15)).toBeCloseTo(90, 1); // East
    expect(bearingDeg(2.7, 48.15, 2.7, 48.14)).toBeCloseTo(180, 1); // South
    expect(bearingDeg(2.7, 48.15, 2.69, 48.15)).toBeCloseTo(270, 1); // West

    expect(turnAngleDeg(90, 90)).toBe(0);
    expect(turnAngleDeg(90, 150)).toBe(60);
    expect(turnAngleDeg(350, 10)).toBe(20);
    expect(turnAngleDeg(350, 280)).toBe(70);
    expect(turnAngleDeg(0, 180)).toBe(180);

    const sliced = slicePolyline(
      [
        [2.7, 48.15],
        [2.71, 48.15],
      ],
      0.25,
      0.75,
    );
    expect(sliced).toHaveLength(2);
    expect(sliced[0]![0]).toBeCloseTo(2.7025, 4);
    expect(sliced[1]![0]).toBeCloseTo(2.7075, 4);
  });
});

describe("car routing rules (REQ-DEV-02, REQ-EVT-06)", () => {
  it("REQ-DEV-02 honours oneway=yes and oneway=-1 and never routes against one-way", () => {
    // 0 --(oneway=yes)--> 1 --(oneway=-1, so 2->1)--> 2
    // Alternate two-way path: 0 <-> 3 <-> 2
    const net = makeTestNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.702, lat: 48.15 },
        { id: 2, lon: 2.704, lat: 48.15 },
        { id: 3, lon: 2.702, lat: 48.152 },
      ],
      sections: [
        { id: 0, from: 0, to: 1, oneway: "yes", lengthM: 100, speedKmh: 50 },
        { id: 1, from: 1, to: 2, oneway: "-1", lengthM: 100, speedKmh: 50 }, // only 2 -> 1
        { id: 2, from: 0, to: 3, oneway: "no", lengthM: 250, speedKmh: 50 },
        { id: 3, from: 3, to: 2, oneway: "no", lengthM: 250, speedKmh: 50 },
      ],
    });
    const graph = buildRoutingGraph(net);

    // 0 -> 2 cannot go 0->1->2 because section 1 is oneway=-1 (only 2->1). Must go 0->3->2.
    const r02 = findRoute(graph, 0, 2);
    expect(r02).not.toBeNull();
    expect(r02!.nodeIds).toEqual([0, 3, 2]);

    // 2 -> 1 CAN go directly via backward edge of section 1
    const r21 = findRoute(graph, 2, 1);
    expect(r21).not.toBeNull();
    expect(r21!.nodeIds).toEqual([2, 1]);

    // 1 -> 0 has NO direct edge (section 0 is oneway=yes 0->1) and cannot go 1->2 (oneway=-1)
    const r10 = findRoute(graph, 1, 0);
    expect(r10).toBeNull();
  });

  it("REQ-EVT-06 closes a street in one direction only while keeping the opposite direction open", () => {
    // 0 <-> 1 (direct 100m, section 0) and 0 <-> 2 <-> 1 (detour 400m)
    const net = makeTestNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.702, lat: 48.15 },
        { id: 2, lon: 2.701, lat: 48.153 },
      ],
      sections: [
        { id: 0, from: 0, to: 1, oneway: "no", lengthM: 100, speedKmh: 50 },
        { id: 1, from: 0, to: 2, oneway: "no", lengthM: 200, speedKmh: 50 },
        { id: 2, from: 2, to: 1, oneway: "no", lengthM: 200, speedKmh: 50 },
      ],
    });
    const graph = buildRoutingGraph(net);

    const forwardOnly: ClosureInput = {
      id: "c1",
      sectionIds: [0],
      direction: "forward", // blocks 0 -> 1 only
    };
    const resolvedFwd = resolveBlockedEdges(graph, [forwardOnly], "car");

    // 0 -> 1 must take detour 0 -> 2 -> 1
    const r01 = findRoute(graph, 0, 1, { blockedEdgeIndices: resolvedFwd.blockedEdgeIndices });
    expect(r01).not.toBeNull();
    expect(r01!.nodeIds).toEqual([0, 2, 1]);

    // 1 -> 0 stays open on direct section 0 (backward edge)!
    const r10 = findRoute(graph, 1, 0, { blockedEdgeIndices: resolvedFwd.blockedEdgeIndices });
    expect(r10).not.toBeNull();
    expect(r10!.nodeIds).toEqual([1, 0]);

    // Backward-only closure reverses the effect
    const backwardOnly: ClosureInput = {
      id: "c2",
      sectionIds: [0],
      direction: "backward", // blocks 1 -> 0 only
    };
    const resolvedBwd = resolveBlockedEdges(graph, [backwardOnly], "car");
    expect(
      findRoute(graph, 0, 1, { blockedEdgeIndices: resolvedBwd.blockedEdgeIndices })!.nodeIds,
    ).toEqual([0, 1]);
    expect(
      findRoute(graph, 1, 0, { blockedEdgeIndices: resolvedBwd.blockedEdgeIndices })!.nodeIds,
    ).toEqual([1, 2, 0]);
  });

  it("REQ-DEV-02 blocks both directions and tracks partial closure offsets", () => {
    const net = makeTestNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.702, lat: 48.15 },
      ],
      sections: [{ id: 0, from: 0, to: 1, oneway: "no", lengthM: 100, speedKmh: 50 }],
    });
    const graph = buildRoutingGraph(net);

    const partialClosure: ClosureInput = {
      id: "c-part",
      sectionIds: [0],
      startOffset: 0.3,
      endOffset: 0.7,
      direction: "both",
    };
    const resolved = resolveBlockedEdges(graph, [partialClosure], "car");

    // Through-traffic is blocked in both directions
    expect(findRoute(graph, 0, 1, { blockedEdgeIndices: resolved.blockedEdgeIndices })).toBeNull();
    expect(findRoute(graph, 1, 0, { blockedEdgeIndices: resolved.blockedEdgeIndices })).toBeNull();

    // Offset checks reflect the partial span [0.3, 0.7]
    expect(isOffsetInClosure(resolved, 0, 0.1)).toBe(false);
    expect(isOffsetInClosure(resolved, 0, 0.5)).toBe(true);
    expect(isOffsetInClosure(resolved, 0, 0.9)).toBe(false);
  });

  it("applies +6 s turn penalty for turns > 60° and 0 s for turns <= 60°", () => {
    // Route A (straight East, 0° turn): 0 -> 1 -> 2, total 250 m at 36 km/h (10 m/s) = 25 s
    // Route B (sharp 90° turn North then 90° East then 90° South): 0 -> 1 -> 3 -> 4 -> 2
    // Simpler comparison:
    // Start 0 (West) -> 1 (origin hub)
    // From 1 to target 4:
    //   Path 1 (straight East 1 -> 2 -> 4): length 100 + 140 = 240 m at 36 km/h = 24 s (no >60° turn)
    //   Path 2 (90° North at 1 -> 3, then straight to 4): length 100 + 100 = 200 m at 36 km/h = 20 s + 6 s (at 1) + 6 s (at 3) = 32 s
    const net = makeTestNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.701, lat: 48.15 },
        { id: 2, lon: 2.702, lat: 48.15 }, // straight East from 1
        { id: 3, lon: 2.701, lat: 48.151 }, // 90° North from 1
        { id: 4, lon: 2.703, lat: 48.15 }, // East of 2
      ],
      sections: [
        { id: 0, from: 0, to: 1, lengthM: 100, speedKmh: 36 }, // 10 s, heading East (90°)
        { id: 1, from: 1, to: 2, lengthM: 120, speedKmh: 36 }, // 12 s, heading East (90° -> 0° turn)
        { id: 2, from: 2, to: 4, lengthM: 120, speedKmh: 36 }, // 12 s, heading East (90° -> 0° turn)
        { id: 3, from: 1, to: 3, lengthM: 100, speedKmh: 36 }, // 10 s, heading North (0° -> 90° turn, +6 s)
        { id: 4, from: 3, to: 4, lengthM: 100, speedKmh: 36 }, // 10 s, heading ~SE (~116° -> >60° turn, +6 s)
      ],
    });
    const graph = buildRoutingGraph(net);

    // With +6 s turn penalty:
    // Straight path 0->1->2->4 = 10 + 12 + 12 = 34 s
    // Turning path  0->1->3->4 = 10 + (10+6) + (10+6) = 42 s
    const routeWithPenalty = findRoute(graph, 0, 4);
    expect(routeWithPenalty).not.toBeNull();
    expect(routeWithPenalty!.nodeIds).toEqual([0, 1, 2, 4]);
    expect(routeWithPenalty!.timeS).toBeCloseTo(34, 5);

    // Without turn penalty, 0->1->3->4 is 30 s < 34 s
    const routeNoPenalty = findRoute(graph, 0, 4, { turnPenaltyS: 0 });
    expect(routeNoPenalty).not.toBeNull();
    expect(routeNoPenalty!.nodeIds).toEqual([0, 1, 3, 4]);
    expect(routeNoPenalty!.timeS).toBeCloseTo(30, 5);

    // Direct 0 -> 3 must pay exactly +6 s for the 90° turn at node 1: 10 + 10 + 6 = 26 s
    const r03 = findRoute(graph, 0, 3);
    expect(r03).not.toBeNull();
    expect(r03!.timeS).toBeCloseTo(26, 5);
  });

  it("forbids U-turns at normal junctions (degree >= 2) but allows U-turns at dead ends (degree 1)", () => {
    // 0 -> 1 (oneway=yes), 1 <-> 2 (two-way stub), 1 -> 3 (oneway=yes)
    // Turn restriction: coming from edge (0->1), cannot turn directly onto (1->3)!
    // So to reach 3 from 0, a car must go 0 -> 1 -> 2, U-turn at 2 (2 -> 1), then 1 -> 3!
    // Case A: node 2 is a dead end (degree 1) -> U-turn at 2 IS allowed!
    // Case B: node 2 has an extra section 2 <-> 4 (degree 2) -> U-turn at 2 is FORBIDDEN!
    const netDeadEnd = makeTestNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.701, lat: 48.15 },
        { id: 2, lon: 2.702, lat: 48.15 },
        { id: 3, lon: 2.701, lat: 48.151 },
      ],
      sections: [
        { id: 0, from: 0, to: 1, oneway: "yes", lengthM: 100, speedKmh: 36 }, // edge 0
        { id: 1, from: 1, to: 2, oneway: "no", lengthM: 100, speedKmh: 36 }, // edges 1 (1->2), 2 (2->1)
        { id: 2, from: 1, to: 3, oneway: "yes", lengthM: 100, speedKmh: 36 }, // edge 3
      ],
    });
    netDeadEnd.turnRestrictions.push({
      viaNode: 1,
      fromEdge: 0,
      toEdge: 3,
      kind: "no",
    });

    const graphDeadEnd = buildRoutingGraph(netDeadEnd);
    const routeDeadEnd = findRoute(graphDeadEnd, 0, 3);
    expect(routeDeadEnd).not.toBeNull();
    expect(routeDeadEnd!.nodeIds).toEqual([0, 1, 2, 1, 3]);

    // Now add a one-way outgoing stub from node 2 to node 4 (so node 2 has section degree 2, NOT a dead end)
    const netNotDeadEnd = makeTestNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.701, lat: 48.15 },
        { id: 2, lon: 2.702, lat: 48.15 },
        { id: 3, lon: 2.701, lat: 48.151 },
        { id: 4, lon: 2.703, lat: 48.15 },
      ],
      sections: [
        { id: 0, from: 0, to: 1, oneway: "yes", lengthM: 100, speedKmh: 36 }, // edge 0
        { id: 1, from: 1, to: 2, oneway: "no", lengthM: 100, speedKmh: 36 }, // edges 1 (1->2), 2 (2->1)
        { id: 2, from: 1, to: 3, oneway: "yes", lengthM: 100, speedKmh: 36 }, // edge 3
        { id: 3, from: 2, to: 4, oneway: "yes", lengthM: 100, speedKmh: 36 }, // edge 4 (no return from 4)
      ],
    });
    netNotDeadEnd.turnRestrictions.push({
      viaNode: 1,
      fromEdge: 0,
      toEdge: 3,
      kind: "no",
    });

    const graphNotDeadEnd = buildRoutingGraph(netNotDeadEnd);
    // Cannot turn 0->1->3 directly (restriction), cannot U-turn at 2 (degree 2), cannot return from 4 (one-way)
    expect(findRoute(graphNotDeadEnd, 0, 3)).toBeNull();
  });

  it("REQ-DEV-02 allows destination access at start/end, forbids through-transit, and excludes no", () => {
    // 0 --(yes)--> 1 --(destination, 50m fast)--> 2 --(yes)--> 3
    //              1 --(yes, 300m slower)------> 4 --(yes)--> 2
    //              0 --(no, 10m super fast)----> 3
    const net = makeTestNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.701, lat: 48.15 },
        { id: 2, lon: 2.702, lat: 48.15 },
        { id: 3, lon: 2.703, lat: 48.15 },
        { id: 4, lon: 2.7015, lat: 48.152 },
      ],
      sections: [
        { id: 0, from: 0, to: 1, lengthM: 100, speedKmh: 50, carAccess: "yes" },
        { id: 1, from: 1, to: 2, lengthM: 50, speedKmh: 50, carAccess: "destination" },
        { id: 2, from: 2, to: 3, lengthM: 100, speedKmh: 50, carAccess: "yes" },
        { id: 3, from: 1, to: 4, lengthM: 200, speedKmh: 50, carAccess: "yes" },
        { id: 4, from: 4, to: 2, lengthM: 200, speedKmh: 50, carAccess: "yes" },
        { id: 5, from: 0, to: 3, lengthM: 10, speedKmh: 90, carAccess: "no" },
      ],
    });
    const graph = buildRoutingGraph(net);

    // 0 -> 3 MUST NOT use section 5 (no) AND MUST NOT cut through section 1 (destination in the middle)
    const r03 = findRoute(graph, 0, 3);
    expect(r03).not.toBeNull();
    expect(r03!.nodeIds).toEqual([0, 1, 4, 2, 3]);

    // 1 -> 3 starts on destination section 1 -> allowed at start!
    const r13 = findRoute(graph, 1, 3);
    expect(r13).not.toBeNull();
    expect(r13!.nodeIds).toEqual([1, 2, 3]);

    // 0 -> 2 ends on destination section 1 -> allowed at end!
    const r02 = findRoute(graph, 0, 2);
    expect(r02).not.toBeNull();
    expect(r02!.nodeIds).toEqual([0, 1, 2]);
  });

  it("matches A* point-to-point results with one-to-all ShortestPathTree", () => {
    const net = makeTestNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.702, lat: 48.15 },
        { id: 2, lon: 2.704, lat: 48.15 },
        { id: 3, lon: 2.702, lat: 48.152 },
        { id: 4, lon: 2.704, lat: 48.152 },
      ],
      sections: [
        { id: 0, from: 0, to: 1, lengthM: 150, speedKmh: 50 },
        { id: 1, from: 1, to: 2, lengthM: 150, speedKmh: 50 },
        { id: 2, from: 0, to: 3, lengthM: 220, speedKmh: 30 },
        { id: 3, from: 3, to: 4, lengthM: 150, speedKmh: 30 },
        { id: 4, from: 4, to: 2, lengthM: 200, speedKmh: 50 },
        { id: 5, from: 1, to: 3, lengthM: 120, speedKmh: 30 },
      ],
    });
    const graph = buildRoutingGraph(net);
    const tree = buildShortestPathTree(graph, 0)!;

    for (const target of [1, 2, 3, 4]) {
      const astar = findRoute(graph, 0, target);
      const dijkstra = tree.getRouteToNode(target);
      expect(dijkstra).not.toBeNull();
      expect(astar).not.toBeNull();
      expect(dijkstra!.timeS).toBeCloseTo(astar!.timeS, 6);
    }
  });
});

describe("detour calculation, noRoute, load index, and section chains", () => {
  it("REQ-DEV-01 REQ-DEV-03 REQ-DEV-07 computes car detours, deltaM, deltaS, 0.5-min rounding, and noRoute", () => {
    // 0 (gwA) <-> 1 <-> 2 (gwB)  [direct 200m at 36 km/h = 20s]
    // 0 <-> 3 <-> 2              [detour 500m at 36 km/h = 50s + turn penalties]
    // 2 <-> 4 (gwC)              [bridge to isolated gwC]
    const net = makeTestNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.701, lat: 48.15 },
        { id: 2, lon: 2.702, lat: 48.15 },
        { id: 3, lon: 2.701, lat: 48.152 },
        { id: 4, lon: 2.704, lat: 48.15 },
      ],
      sections: [
        { id: 0, from: 0, to: 1, lengthM: 100, speedKmh: 36 },
        { id: 1, from: 1, to: 2, lengthM: 100, speedKmh: 36 },
        { id: 2, from: 0, to: 3, lengthM: 250, speedKmh: 36 },
        { id: 3, from: 3, to: 2, lengthM: 250, speedKmh: 36 },
        { id: 4, from: 2, to: 4, lengthM: 150, speedKmh: 36 },
      ],
    });
    const gateways: Gateway[] = [
      makeGateway("gwA", 0, "primary"),
      makeGateway("gwB", 2, "secondary"),
      makeGateway("gwC", 4, "tertiary"),
    ];
    const places: Place[] = [
      {
        id: "place:mairie",
        kind: "mairie",
        name: "Mairie",
        lon: 2.701,
        lat: 48.15,
        sectionId: 1,
        source: "mairie",
      },
    ];

    // Close section 0 (0<->1) and section 4 (2<->4)
    const closures: ClosureInput[] = [
      { id: "c1", sectionIds: [0], direction: "both" },
      { id: "c2", sectionIds: [4], direction: "both" },
    ];

    const result = computeProfileDetours(net, gateways, places, closures, { profile: "car" });

    // gwA <-> gwB should detour via node 3
    const ab = result.detours.find((d) => d.from === "gwA" && d.to === "gwB");
    expect(ab).toBeDefined();
    expect(ab!.deltaM).toBeCloseTo(300, 1); // 500 - 200
    expect(ab!.deltaS).toBeGreaterThan(30); // 30s extra travel + turn penalty at node 3
    expect(roundMinutesToHalf(ab!.deltaS)).toBe(0.5);

    // gwC is cut off by section 4 -> noRoute pairs involving gwC
    expect(result.noRoute).toContainEqual({ from: "gwA", to: "gwC" });
    expect(result.noRoute).toContainEqual({ from: "gwC", to: "gwA" });
    expect(result.noRoute).toContainEqual({ from: "gwB", to: "gwC" });

    // Helper rounding checks (REQ-DEV-03)
    expect(roundMinutesToHalf(0)).toBe(0);
    expect(roundMinutesToHalf(14)).toBe(0);
    expect(roundMinutesToHalf(16)).toBe(0.5);
    expect(roundMinutesToHalf(45)).toBe(1);
    expect(roundMinutesToHalf(95)).toBe(1.5);
  });

  it("REQ-DEV-04 computes weighted diverted-traffic load index (faible / moyen / fort)", () => {
    // Three independent detour branches of different gateway weights sharing no edges:
    // - Primary (3) -> Primary (3): weight 9 -> normalised 1.0 -> "fort"
    // - Secondary (2) -> Secondary (2): weight 4 -> normalised 4/9 = 0.4444 -> "moyen"
    // - Other (1) -> Other (1): weight 1 -> normalised 1/9 = 0.1111 -> "faible"
    const net = makeTestNetwork({
      nodes: [
        // Component 1 (primary)
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.702, lat: 48.15 },
        { id: 2, lon: 2.701, lat: 48.151 },
        // Component 2 (secondary)
        { id: 10, lon: 2.71, lat: 48.15 },
        { id: 11, lon: 2.712, lat: 48.15 },
        { id: 12, lon: 2.711, lat: 48.151 },
        // Component 3 (residential)
        { id: 20, lon: 2.72, lat: 48.15 },
        { id: 21, lon: 2.722, lat: 48.15 },
        { id: 22, lon: 2.721, lat: 48.151 },
      ],
      sections: [
        // Primary direct (closed) + detour (sections 1, 2)
        { id: 0, from: 0, to: 1, oneway: "yes", lengthM: 100, speedKmh: 50, highway: "primary" },
        { id: 1, from: 0, to: 2, oneway: "yes", lengthM: 200, speedKmh: 50, highway: "primary" },
        { id: 2, from: 2, to: 1, oneway: "yes", lengthM: 200, speedKmh: 50, highway: "primary" },
        // Secondary direct (closed) + detour (sections 11, 12)
        {
          id: 10,
          from: 10,
          to: 11,
          oneway: "yes",
          lengthM: 100,
          speedKmh: 50,
          highway: "secondary",
        },
        {
          id: 11,
          from: 10,
          to: 12,
          oneway: "yes",
          lengthM: 200,
          speedKmh: 50,
          highway: "secondary",
        },
        {
          id: 12,
          from: 12,
          to: 11,
          oneway: "yes",
          lengthM: 200,
          speedKmh: 50,
          highway: "secondary",
        },
        // Residential direct (closed) + detour (sections 21, 22)
        {
          id: 20,
          from: 20,
          to: 21,
          oneway: "yes",
          lengthM: 100,
          speedKmh: 30,
          highway: "residential",
        },
        {
          id: 21,
          from: 20,
          to: 22,
          oneway: "yes",
          lengthM: 200,
          speedKmh: 30,
          highway: "residential",
        },
        {
          id: 22,
          from: 22,
          to: 21,
          oneway: "yes",
          lengthM: 200,
          speedKmh: 30,
          highway: "residential",
        },
      ],
    });

    const gateways: Gateway[] = [
      makeGateway("pA", 0, "primary"),
      makeGateway("pB", 1, "primary"),
      makeGateway("sA", 10, "secondary"),
      makeGateway("sB", 11, "secondary"),
      makeGateway("rA", 20, "residential"),
      makeGateway("rB", 21, "residential"),
    ];

    const closures: ClosureInput[] = [{ id: "c1", sectionIds: [0, 10, 20], direction: "both" }];

    const result = computeProfileDetours(net, gateways, [], closures, { profile: "car" });
    const loadBySection = new Map(result.load.map((l) => [l.sectionId, l]));

    expect(loadBySection.get(1)!.level).toBe("fort");
    expect(loadBySection.get(1)!.value).toBeCloseTo(1.0, 3);

    expect(loadBySection.get(11)!.level).toBe("moyen");
    expect(loadBySection.get(11)!.value).toBeCloseTo(4 / 9, 3);

    expect(loadBySection.get(21)!.level).toBe("faible");
    expect(loadBySection.get(21)!.value).toBeCloseTo(1 / 9, 3);

    // Threshold boundary checks
    expect(classifyLoadLevel(0.339)).toBe("faible");
    expect(classifyLoadLevel(0.34)).toBe("moyen");
    expect(classifyLoadLevel(0.669)).toBe("moyen");
    expect(classifyLoadLevel(0.67)).toBe("fort");
    expect(gatewayClassWeight("trunk")).toBe(3);
    expect(gatewayClassWeight("primary")).toBe(3);
    expect(gatewayClassWeight("secondary")).toBe(2);
    expect(gatewayClassWeight("tertiary")).toBe(1.5);
    expect(gatewayClassWeight("unclassified")).toBe(1);
  });

  it("REQ-EVT-03 finds the shortest connected section chain for Shift-click closure extension", () => {
    // Chain: s0 (0-1, oneway) -> s1 (1-2, oneway) -> s2 (2-3, two-way)
    // Plus longer parallel route: s3 (1-4) -> s4 (4-2)
    // Plus disconnected section: s5 (10-11)
    const net = makeTestNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.701, lat: 48.15 },
        { id: 2, lon: 2.702, lat: 48.15 },
        { id: 3, lon: 2.703, lat: 48.15 },
        { id: 4, lon: 2.7015, lat: 48.152 },
        { id: 10, lon: 2.75, lat: 48.15 },
        { id: 11, lon: 2.751, lat: 48.15 },
      ],
      sections: [
        { id: 0, from: 0, to: 1, oneway: "yes", lengthM: 80 },
        { id: 1, from: 1, to: 2, oneway: "yes", lengthM: 80 },
        { id: 2, from: 2, to: 3, oneway: "no", lengthM: 80 },
        { id: 3, from: 1, to: 4, oneway: "no", lengthM: 300 },
        { id: 4, from: 4, to: 2, oneway: "no", lengthM: 300 },
        { id: 5, from: 10, to: 11, oneway: "no", lengthM: 50 },
      ],
    });

    expect(findShortestSectionChain(net, 0, 0)).toEqual([0]);
    expect(findShortestSectionChain(net, 0, 1)).toEqual([0, 1]);
    expect(findShortestSectionChain(net, 0, 2)).toEqual([0, 1, 2]);
    // Works undirected even when clicking upstream on a one-way street
    expect(findShortestSectionChain(net, 2, 0)).toEqual([2, 1, 0]);
    // Disconnected or unknown section returns []
    expect(findShortestSectionChain(net, 0, 5)).toEqual([]);
    expect(findShortestSectionChain(net, 0, 999)).toEqual([]);
  });
});
