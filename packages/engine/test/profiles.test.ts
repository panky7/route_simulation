import { describe, expect, it } from "vitest";
import {
  buildEmergencyContraflowGraph,
  buildRoutingGraph,
  computeProfileDetours,
  encodePolyline,
  findRoute,
  findRouteVia,
  haversineM,
  resolveBlockedEdges,
  type Access,
  type ClosureInput,
  type Edge,
  type EdgeLimits,
  type Gateway,
  type HighwayClass,
  type NetworkBuild,
  type NetworkNode,
  type Section,
  type TurnRestriction,
} from "../src/index.js";

function makeProfileNetwork(spec: {
  nodes: Array<{ id: number; lon: number; lat: number }>;
  sections: Array<{
    id: number;
    from: number;
    to: number;
    oneway?: "no" | "yes" | "-1";
    lengthM?: number;
    speedKmh?: number;
    car?: Access;
    hgv?: Access;
    bus?: Access;
    emergency?: Access;
    limits?: EdgeLimits;
    highway?: HighwayClass;
    name?: string | null;
  }>;
  turnRestrictions?: TurnRestriction[];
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
    const lengthM =
      s.lengthM ?? Math.max(1, Math.round(haversineM(fn.lon, fn.lat, tn.lon, tn.lat)));
    const speedKmh = s.speedKmh ?? 50;
    const oneway = s.oneway ?? "no";
    const allow = {
      car: s.car ?? "yes",
      hgv: s.hgv ?? s.car ?? "yes",
      bus: s.bus ?? s.car ?? "yes",
      emergency: s.emergency ?? "yes",
    };
    const limits: EdgeLimits = s.limits ? { ...s.limits } : {};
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
        allow: { ...allow },
        limits: { ...limits },
        widthKnown: limits.widthM !== undefined || limits.carriagewayWidthM !== undefined,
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
        allow: { ...allow },
        limits: { ...limits },
        widthKnown: limits.widthM !== undefined || limits.carriagewayWidthM !== undefined,
        corrected: [],
      });
    }

    sections.push({
      id: s.id,
      ref: {
        a: [Math.round(fn.lon * 1e5) / 1e5, Math.round(fn.lat * 1e5) / 1e5],
        b: [Math.round(tn.lon * 1e5) / 1e5, Math.round(tn.lat * 1e5) / 1e5],
        name: s.name ?? `Rue ${s.id}`,
        osmWayIds: [s.id],
      },
      name: s.name ?? `Rue ${s.id}`,
      ref_route: null,
      highway: s.highway ?? "secondary",
      geometry: encodePolyline(
        [
          [fn.lon, fn.lat],
          [tn.lon, tn.lat],
        ],
        6,
      ),
      lengthM,
      edgeIds,
      osmWayIds: [s.id],
      inCommune: true,
    });
  }

  return {
    buildId: "profiles-test",
    osmTimestamp: "2026-12-01T00:00:00Z",
    bbox: [2.69, 48.14, 2.72, 48.17],
    nodes,
    sections,
    edges,
    turnRestrictions: spec.turnRestrictions ?? [],
  };
}

describe("T-17 HGV & emergency profiles, turn restrictions, and via-points", () => {
  it("REQ-NET-04 REQ-DEV-02 hgv profile excludes maxwidth<3.5, maxweight<19, maxheight<4.0, hgv=no, and through hgv=destination", () => {
    // 0 -> 1 -> 6 has 5 parallel links from 1 to 5, plus 1 -> 2 (hgv=yes safe detour) -> 5 -> 6
    const net = makeProfileNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.701, lat: 48.15 },
        { id: 2, lon: 2.702, lat: 48.152 }, // safe wide detour node
        { id: 3, lon: 2.702, lat: 48.149 }, // narrow bridge
        { id: 4, lon: 2.702, lat: 48.148 }, // low weight bridge
        { id: 5, lon: 2.703, lat: 48.15 },
        { id: 6, lon: 2.704, lat: 48.15 },
        { id: 7, lon: 2.702, lat: 48.147 }, // low height bridge
        { id: 8, lon: 2.702, lat: 48.146 }, // hgv=no
        { id: 9, lon: 2.702, lat: 48.145 }, // hgv=destination
      ],
      sections: [
        { id: 0, from: 0, to: 1, lengthM: 100 },
        // Short restricted shortcuts that cars CAN take, HGVs CANNOT
        { id: 1, from: 1, to: 3, lengthM: 40, limits: { widthM: 3.0 } },
        { id: 2, from: 3, to: 5, lengthM: 40 },
        { id: 3, from: 1, to: 4, lengthM: 45, limits: { weightT: 12 } },
        { id: 4, from: 4, to: 5, lengthM: 45 },
        { id: 5, from: 1, to: 7, lengthM: 50, limits: { heightM: 3.6 } },
        { id: 6, from: 7, to: 5, lengthM: 50 },
        { id: 7, from: 1, to: 8, lengthM: 55, hgv: "no" },
        { id: 8, from: 8, to: 5, lengthM: 55 },
        { id: 9, from: 1, to: 9, lengthM: 60, hgv: "destination" },
        { id: 10, from: 9, to: 5, lengthM: 60 },
        // Longer unrestricted HGV route
        { id: 11, from: 1, to: 2, lengthM: 250 },
        { id: 12, from: 2, to: 5, lengthM: 250 },
        { id: 13, from: 5, to: 6, lengthM: 100 },
      ],
    });

    const graph = buildRoutingGraph(net);

    // Car uses shortest path via narrow bridge (node 3)
    const carRoute = findRoute(graph, 0, 6, { profile: "car" });
    expect(carRoute!.nodeIds).toEqual([0, 1, 3, 5, 6]);

    // HGV skips all 5 restricted shortcuts and uses safe detour via node 2
    const hgvRoute = findRoute(graph, 0, 6, { profile: "hgv" });
    expect(hgvRoute).not.toBeNull();
    expect(hgvRoute!.nodeIds).toEqual([0, 1, 2, 5, 6]);

    // HGV CAN reach node 9 at end of trip because section 9 is hgv=destination
    const hgvToDest = findRoute(graph, 0, 9, { profile: "hgv" });
    expect(hgvToDest).not.toBeNull();
    expect(hgvToDest!.nodeIds).toEqual([0, 1, 9]);

    // Custom relaxed HGV limits allow weightT=12 when minWeightT=10
    const hgvRelaxed = findRoute(graph, 0, 6, {
      profile: "hgv",
      hgvLimits: { minWidthM: 3.5, minWeightT: 10, minHeightM: 4.0 },
    });
    expect(hgvRelaxed!.nodeIds).toEqual([0, 1, 4, 5, 6]);
  });

  it("REQ-DEV-02 hgv profile honours bus exception on closures and blocks closures without it", () => {
    const net = makeProfileNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.702, lat: 48.15 },
        { id: 2, lon: 2.701, lat: 48.152 },
      ],
      sections: [
        { id: 0, from: 0, to: 1, lengthM: 100 },
        { id: 1, from: 0, to: 2, lengthM: 250 },
        { id: 2, from: 2, to: 1, lengthM: 250 },
      ],
    });
    const graph = buildRoutingGraph(net);

    const noBus: ClosureInput[] = [
      { id: "c1", sectionIds: [0], direction: "both", exceptions: { bus: false } },
    ];
    const withBus: ClosureInput[] = [
      { id: "c1", sectionIds: [0], direction: "both", exceptions: { bus: true } },
    ];

    const resBlocked = resolveBlockedEdges(graph, noBus, "hgv");
    expect(
      findRoute(graph, 0, 1, { profile: "hgv", blockedEdgeIndices: resBlocked.blockedEdgeIndices })!
        .nodeIds,
    ).toEqual([0, 2, 1]);

    const resExcepted = resolveBlockedEdges(graph, withBus, "hgv");
    expect(
      findRoute(graph, 0, 1, {
        profile: "hgv",
        blockedEdgeIndices: resExcepted.blockedEdgeIndices,
      })!.nodeIds,
    ).toEqual([0, 1]);
  });

  it("REQ-IMP-07 REQ-DEV-02 emergency profile honours secours exception and configurable respectOneway", () => {
    const net = makeProfileNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.702, lat: 48.15 },
        { id: 2, lon: 2.701, lat: 48.152 },
      ],
      sections: [
        // One-way 1 -> 0 only
        { id: 0, from: 0, to: 1, oneway: "-1", lengthM: 100 },
        // Longer two-way detour 0 <-> 2 <-> 1
        { id: 1, from: 0, to: 2, oneway: "no", lengthM: 250 },
        { id: 2, from: 2, to: 1, oneway: "no", lengthM: 250 },
      ],
    });
    const graph = buildRoutingGraph(net);

    // Default respectOneway=true: emergency obeys oneway=-1 and takes 0 -> 2 -> 1
    expect(findRoute(graph, 0, 1, { profile: "emergency" })!.nodeIds).toEqual([0, 2, 1]);

    // Configurable respectOneway=false: emergency can go contraflow 0 -> 1 directly
    const contraflowGraph = buildEmergencyContraflowGraph(graph);
    expect(findRoute(contraflowGraph, 0, 1, { profile: "emergency" })!.nodeIds).toEqual([0, 1]);

    // Closures: secours=true passes through; secours=false blocks
    const closedSecoursOk: ClosureInput[] = [
      { id: "c1", sectionIds: [1], direction: "both", exceptions: { secours: true } },
    ];
    const closedSecoursNo: ClosureInput[] = [
      { id: "c1", sectionIds: [1], direction: "both", exceptions: { secours: false } },
    ];

    const rOk = resolveBlockedEdges(graph, closedSecoursOk, "emergency");
    expect(
      findRoute(graph, 0, 1, { profile: "emergency", blockedEdgeIndices: rOk.blockedEdgeIndices })!
        .nodeIds,
    ).toEqual([0, 2, 1]);

    const rNo = resolveBlockedEdges(graph, closedSecoursNo, "emergency");
    expect(
      findRoute(graph, 0, 1, { profile: "emergency", blockedEdgeIndices: rNo.blockedEdgeIndices }),
    ).toBeNull();
  });

  it("REQ-DEV-02 enforces OSM turn restrictions (kind='no' and kind='only')", () => {
    // Crossroad at node 1:
    //   0 -> 1 (edge 0, East)
    //   1 -> 2 (edge 1, North - short 100m to target 2)
    //   1 -> 3 (edge 2, East) -> 3 -> 4 (edge 3, North) -> 4 -> 2 (edge 4, West)
    const netNoTurn = makeProfileNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.701, lat: 48.15 },
        { id: 2, lon: 2.701, lat: 48.151 },
        { id: 3, lon: 2.702, lat: 48.15 },
        { id: 4, lon: 2.702, lat: 48.151 },
      ],
      sections: [
        { id: 0, from: 0, to: 1, oneway: "yes", lengthM: 100 }, // edge 0
        { id: 1, from: 1, to: 2, oneway: "yes", lengthM: 100 }, // edge 1
        { id: 2, from: 1, to: 3, oneway: "yes", lengthM: 120 }, // edge 2
        { id: 3, from: 3, to: 4, oneway: "yes", lengthM: 100 }, // edge 3
        { id: 4, from: 4, to: 2, oneway: "yes", lengthM: 120 }, // edge 4
      ],
      turnRestrictions: [{ viaNode: 1, fromEdge: 0, toEdge: 1, kind: "no" }],
    });

    const gNo = buildRoutingGraph(netNoTurn);
    expect(findRoute(gNo, 0, 2)!.nodeIds).toEqual([0, 1, 3, 4, 2]);
    // Without turn restrictions, direct turn 0->1->2 would be taken
    expect(findRoute(gNo, 0, 2, { respectTurnRestrictions: false })!.nodeIds).toEqual([0, 1, 2]);

    // kind='only': arriving at node 1 from edge 0 MUST go straight onto edge 2
    const netOnlyStraight: NetworkBuild = {
      ...netNoTurn,
      turnRestrictions: [{ viaNode: 1, fromEdge: 0, toEdge: 2, kind: "only" }],
    };
    const gOnly = buildRoutingGraph(netOnlyStraight);
    expect(findRoute(gOnly, 0, 2)!.nodeIds).toEqual([0, 1, 3, 4, 2]);
  });

  it("REQ-DEV-08 REQ-DEV-02 findRouteVia forces a detour through a chosen section while obeying all rules", () => {
    // 0 -> 1 -> 2 (short direct 200m, section 0 + 1)
    // 0 -> 3 -> 2 (alternative 400m, section 2 + 3)
    // 0 -> 4 -> 2 (forbidden hgv=no, section 4 + 5)
    const net = makeProfileNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.701, lat: 48.15 },
        { id: 2, lon: 2.702, lat: 48.15 },
        { id: 3, lon: 2.701, lat: 48.152 },
        { id: 4, lon: 2.701, lat: 48.148 },
      ],
      sections: [
        { id: 0, from: 0, to: 1, lengthM: 100 },
        { id: 1, from: 1, to: 2, lengthM: 100 },
        { id: 2, from: 0, to: 3, lengthM: 200 },
        { id: 3, from: 3, to: 2, lengthM: 200 },
        { id: 4, from: 0, to: 4, lengthM: 150, hgv: "no" },
        { id: 5, from: 4, to: 2, lengthM: 150 },
      ],
    });
    const graph = buildRoutingGraph(net);

    // Force car route from 0 to 2 via section 2 (node 3)
    const forced = findRouteVia(graph, 0, 2, 2, { profile: "car" });
    expect(forced).not.toBeNull();
    expect(forced!.nodeIds).toEqual([0, 3, 2]);

    // Trying to force HGV through hgv=no section 4 returns null (REQ-DEV-02 obeyed!)
    expect(findRouteVia(graph, 0, 4, 2, { profile: "hgv" })).toBeNull();

    // Trying to force car through a closed section returns null
    const closed = resolveBlockedEdges(
      graph,
      [{ id: "c1", sectionIds: [2], direction: "both" }],
      "car",
    );
    expect(
      findRouteVia(graph, 0, 2, 2, {
        profile: "car",
        blockedEdgeIndices: closed.blockedEdgeIndices,
      }),
    ).toBeNull();

    // Also works seamlessly via computeProfileDetours forcedVias option
    const gateways: Gateway[] = [
      {
        id: "gw0",
        name: "Nord",
        nodeId: 0,
        sectionRef: net.sections[0]!.ref,
        roadClass: "primary",
        weight: 3,
        enabled: true,
      },
      {
        id: "gw2",
        name: "Sud",
        nodeId: 2,
        sectionRef: net.sections[1]!.ref,
        roadClass: "primary",
        weight: 3,
        enabled: true,
      },
    ];
    const detourRes = computeProfileDetours(graph, gateways, [], [], {
      profile: "car",
      forcedVias: [{ from: "gw0", to: "gw2", viaSectionId: 2, profile: "car" }],
    });
    const forcedDetour = detourRes.detours.find((d) => d.from === "gw0" && d.to === "gw2");
    expect(forcedDetour).toBeDefined();
    expect(forcedDetour!.deltaM).toBeCloseTo(200, 1);
  });
});
