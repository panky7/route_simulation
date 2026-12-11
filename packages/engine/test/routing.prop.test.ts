import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  ACCESS_NO,
  buildRoutingGraph,
  computeProfileDetours,
  DEFAULT_HGV_LIMITS,
  findRoute,
  getProfileAccessCode,
  resolveBlockedEdges,
  turnAngleDeg,
  type Access,
  type ClosureDirection,
  type ClosureInput,
  type Edge,
  type EdgeLimits,
  type Gateway,
  type NetworkBuild,
  type NetworkNode,
  type Section,
  type TurnRestriction,
  type VehicleProfile,
} from "../src/index.js";

type RandomSectionSpec = {
  from: number;
  to: number;
  oneway: "no" | "yes" | "-1";
  carAccess: Access;
  hgvAccess: Access;
  emergencyAccess: Access;
  widthM?: number;
  weightT?: number;
  heightM?: number;
  lengthM: number;
  speedKmh: number;
  closed: boolean;
  closureDir: ClosureDirection;
  excBus: boolean;
  excSecours: boolean;
  startOffset: number;
  endOffset: number;
};

type RandomGraphCase = {
  nodeCount: number;
  nodeOffsets: Array<{ lon: number; lat: number }>;
  sections: RandomSectionSpec[];
  origin: number;
  target: number;
  profile: VehicleProfile;
  addTurnRestriction: boolean;
};

function buildRandomGraph(data: RandomGraphCase): {
  network: NetworkBuild;
  closures: ClosureInput[];
} {
  const nodes: NetworkNode[] = [];
  for (let i = 0; i < data.nodeCount; i++) {
    const off = data.nodeOffsets[i] ?? { lon: i * 0.001, lat: 0 };
    nodes.push({
      id: i,
      lon: 2.7 + off.lon,
      lat: 48.15 + off.lat,
    });
  }

  const sections: Section[] = [];
  const edges: Edge[] = [];
  const closures: ClosureInput[] = [];
  let edgeId = 0;

  for (let sIdx = 0; sIdx < data.sections.length; sIdx++) {
    const spec = data.sections[sIdx]!;
    const from = spec.from % data.nodeCount;
    let to = spec.to % data.nodeCount;
    if (to === from) {
      to = (from + 1) % data.nodeCount;
    }
    const fn = nodes[from]!;
    const tn = nodes[to]!;
    const edgeIds: number[] = [];
    const limits: EdgeLimits = {};
    if (spec.widthM !== undefined) limits.widthM = spec.widthM;
    if (spec.weightT !== undefined) limits.weightT = spec.weightT;
    if (spec.heightM !== undefined) limits.heightM = spec.heightM;

    if (spec.oneway === "no" || spec.oneway === "yes") {
      const id = edgeId++;
      edgeIds.push(id);
      edges.push({
        id,
        sectionId: sIdx,
        from,
        to,
        forward: true,
        lengthM: spec.lengthM,
        speedKmh: spec.speedKmh,
        speedSource: "default",
        allow: {
          car: spec.carAccess,
          hgv: spec.hgvAccess,
          bus: spec.hgvAccess,
          emergency: spec.emergencyAccess,
        },
        limits: { ...limits },
        widthKnown: spec.widthM !== undefined,
        corrected: [],
      });
    }

    if (spec.oneway === "no" || spec.oneway === "-1") {
      const id = edgeId++;
      edgeIds.push(id);
      edges.push({
        id,
        sectionId: sIdx,
        from: to,
        to: from,
        forward: false,
        lengthM: spec.lengthM,
        speedKmh: spec.speedKmh,
        speedSource: "default",
        allow: {
          car: spec.carAccess,
          hgv: spec.hgvAccess,
          bus: spec.hgvAccess,
          emergency: spec.emergencyAccess,
        },
        limits: { ...limits },
        widthKnown: spec.widthM !== undefined,
        corrected: [],
      });
    }

    sections.push({
      id: sIdx,
      ref: {
        a: [Math.round(fn.lon * 1e5) / 1e5, Math.round(fn.lat * 1e5) / 1e5],
        b: [Math.round(tn.lon * 1e5) / 1e5, Math.round(tn.lat * 1e5) / 1e5],
        name: `Rue ${sIdx}`,
        osmWayIds: [sIdx],
      },
      name: `Rue ${sIdx}`,
      ref_route: null,
      highway: "residential",
      geometry: "",
      lengthM: spec.lengthM,
      edgeIds,
      osmWayIds: [sIdx],
      inCommune: true,
    });

    if (spec.closed) {
      closures.push({
        id: `c-${sIdx}`,
        sectionIds: [sIdx],
        direction: spec.closureDir,
        startOffset: spec.startOffset,
        endOffset: spec.endOffset,
        exceptions: {
          bus: spec.excBus,
          secours: spec.excSecours,
        },
      });
    }
  }

  const turnRestrictions: TurnRestriction[] = [];
  if (data.addTurnRestriction && edges.length >= 2) {
    // Pick first connected pair of edges (e1.to === e2.from && e1.sectionId !== e2.sectionId)
    for (let i = 0; i < edges.length && turnRestrictions.length === 0; i++) {
      const e1 = edges[i]!;
      for (let j = 0; j < edges.length; j++) {
        const e2 = edges[j]!;
        if (e1.to === e2.from && e1.sectionId !== e2.sectionId) {
          turnRestrictions.push({
            viaNode: e1.to,
            fromEdge: e1.id,
            toEdge: e2.id,
            kind: "no",
          });
          break;
        }
      }
    }
  }

  return {
    network: {
      buildId: "prop-test",
      osmTimestamp: "2026-12-01T00:00:00Z",
      bbox: [2.69, 48.14, 2.72, 48.17],
      nodes,
      sections,
      edges,
      turnRestrictions,
    },
    closures,
  };
}

const randomGraphArb: fc.Arbitrary<RandomGraphCase> = fc
  .integer({ min: 3, max: 10 })
  .chain((nodeCount) =>
    fc.record({
      nodeCount: fc.constant(nodeCount),
      nodeOffsets: fc.array(
        fc.record({
          lon: fc.integer({ min: -50, max: 50 }).map((v) => v * 0.0002),
          lat: fc.integer({ min: -50, max: 50 }).map((v) => v * 0.0002),
        }),
        { minLength: nodeCount, maxLength: nodeCount },
      ),
      sections: fc.array(
        fc.record({
          from: fc.integer({ min: 0, max: nodeCount - 1 }),
          to: fc.integer({ min: 0, max: nodeCount - 1 }),
          oneway: fc.constantFrom<"no" | "yes" | "-1">("no", "yes", "-1"),
          carAccess: fc.constantFrom<Access>("yes", "yes", "yes", "destination", "no"),
          hgvAccess: fc.constantFrom<Access>("yes", "yes", "destination", "no"),
          emergencyAccess: fc.constantFrom<Access>("yes", "yes", "yes", "no"),
          widthM: fc.constantFrom<number | undefined>(undefined, undefined, 2.8, 4.2),
          weightT: fc.constantFrom<number | undefined>(undefined, undefined, 12, 26),
          heightM: fc.constantFrom<number | undefined>(undefined, undefined, 3.5, 4.5),
          lengthM: fc.integer({ min: 15, max: 400 }),
          speedKmh: fc.constantFrom(20, 30, 50, 80),
          closed: fc.boolean(),
          closureDir: fc.constantFrom<ClosureDirection>("both", "forward", "backward"),
          excBus: fc.boolean(),
          excSecours: fc.boolean(),
          startOffset: fc.constantFrom(0, 0, 0.25),
          endOffset: fc.constantFrom(1, 1, 0.75),
        }),
        { minLength: 3, maxLength: 20 },
      ),
      origin: fc.integer({ min: 0, max: nodeCount - 1 }),
      target: fc.integer({ min: 0, max: nodeCount - 1 }),
      profile: fc.constantFrom<VehicleProfile>("car", "hgv", "emergency"),
      addTurnRestriction: fc.boolean(),
    }),
  );

function verifyRouteInvariants(
  data: RandomGraphCase,
  profile: VehicleProfile,
  network: NetworkBuild,
  closures: ClosureInput[],
): boolean {
  const graph = buildRoutingGraph(network);
  const resolved = resolveBlockedEdges(graph, closures, profile);

  const route = findRoute(graph, data.origin, data.target, {
    profile,
    blockedEdgeIndices: resolved.blockedEdgeIndices,
    hgvLimits: DEFAULT_HGV_LIMITS,
  });

  if (route === null) {
    return false;
  }

  if (data.origin === data.target) {
    if (route.edgeIds.length !== 0 || route.nodeIds.length !== 1) {
      throw new Error("Trivial self-route must have 0 edges");
    }
    return false;
  }

  if (
    route.nodeIds[0] !== data.origin ||
    route.nodeIds[route.nodeIds.length - 1] !== data.target ||
    route.nodeIds.length !== route.edgeIds.length + 1
  ) {
    throw new Error("Route nodeIds do not match origin/target/edgeIds length");
  }

  let seenYes = false;
  let seenEndDest = false;
  let expectedDist = 0;
  let expectedTime = 0;

  for (let i = 0; i < route.edgeIds.length; i++) {
    const edgeId = route.edgeIds[i]!;
    const edgeIdx = graph.edgeIdToIdx.get(edgeId);
    if (edgeIdx === undefined) {
      throw new Error(`Unknown edgeId ${edgeId}`);
    }
    const edge = graph.edgesByIdx[edgeIdx]!;

    // 1. Respects directed edge orientation (never against one-way)
    if (edge.from !== route.nodeIds[i] || edge.to !== route.nodeIds[i + 1]) {
      throw new Error(`Directed edge mismatch at step ${i}`);
    }

    // 2. Never uses a forbidden edge or physical-limit-violating edge for the profile
    const accessCode = getProfileAccessCode(graph, edgeIdx, profile, DEFAULT_HGV_LIMITS);
    if (accessCode === ACCESS_NO) {
      throw new Error(`Profile ${profile} used forbidden edge ${edgeId}`);
    }
    if (profile === "hgv") {
      if (
        (edge.limits.widthM !== undefined && edge.limits.widthM < DEFAULT_HGV_LIMITS.minWidthM) ||
        (edge.limits.weightT !== undefined &&
          edge.limits.weightT < DEFAULT_HGV_LIMITS.minWeightT) ||
        (edge.limits.heightM !== undefined && edge.limits.heightM < DEFAULT_HGV_LIMITS.minHeightM)
      ) {
        throw new Error(`HGV violated physical limit on edge ${edgeId}`);
      }
    }

    // 3. Never routes through an unexcepted blocked closure edge
    if (resolved.blockedEdgeIds.has(edgeId)) {
      throw new Error(`Profile ${profile} used blocked closure edge ${edgeId}`);
    }

    // 4. Never uses a destination-only edge for through-transit (yes -> destination -> yes)
    if (accessCode === 1) {
      if (seenEndDest) {
        throw new Error(`Transited through destination edge before yes edge ${edgeId}`);
      }
      seenYes = true;
    } else if (accessCode === 2 && seenYes) {
      seenEndDest = true;
    }

    // 5. Never makes an illegal U-turn or violates a turn restriction
    expectedDist += edge.lengthM;
    expectedTime += graph.edgeTravelTimeS[edgeIdx]!;
    if (i > 0) {
      const prevEdgeIdx = graph.edgeIdToIdx.get(route.edgeIds[i - 1]!)!;
      const prevEdge = graph.edgesByIdx[prevEdgeIdx]!;
      const viaNodeIdx = graph.nodeIdToIdx.get(edge.from)!;
      const isUTurn = edge.sectionId === prevEdge.sectionId && edge.to === prevEdge.from;
      if (isUTurn && graph.nodeSectionDegree[viaNodeIdx]! > 1) {
        throw new Error(`Illegal U-turn at non-dead-end node ${edge.from}`);
      }
      for (const tr of network.turnRestrictions) {
        if (tr.viaNode === edge.from && tr.fromEdge === prevEdge.id) {
          if (tr.kind === "no" && tr.toEdge === edge.id) {
            throw new Error(`Violated 'no' turn restriction ${prevEdge.id} -> ${edge.id}`);
          }
          if (tr.kind === "only" && tr.toEdge !== edge.id) {
            throw new Error(`Violated 'only' turn restriction from ${prevEdge.id}`);
          }
        }
      }
      const angle = turnAngleDeg(
        graph.edgeEndBearing[prevEdgeIdx]!,
        graph.edgeStartBearing[edgeIdx!]!,
      );
      if (angle > 60) {
        expectedTime += 6;
      }
    }
  }

  if (Math.abs(route.distanceM - expectedDist) > 1e-4) {
    throw new Error(`distanceM mismatch: ${route.distanceM} vs ${expectedDist}`);
  }
  if (Math.abs(route.timeS - expectedTime) > 1e-4) {
    throw new Error(`timeS mismatch: ${route.timeS} vs ${expectedTime}`);
  }
  return true;
}

describe("property-based routing invariants (fast-check)", () => {
  it("REQ-DEV-02 car profile never routes against a one-way street, through a closure, or on a forbidden edge", () => {
    let checkedNonTrivial = 0;

    fc.assert(
      fc.property(randomGraphArb, (data) => {
        const { network, closures } = buildRandomGraph(data);
        if (verifyRouteInvariants(data, "car", network, closures)) {
          checkedNonTrivial += 1;
        }
        return true;
      }),
      { numRuns: 10_000, seed: 20261211 },
    );

    expect(checkedNonTrivial).toBeGreaterThan(1000);
  }, 30_000);

  it("REQ-DEV-02 REQ-NET-04 REQ-IMP-07 all three profiles (car, hgv, emergency) never route against one-ways, through unexcepted closures, or on forbidden/over-limit edges", () => {
    const checkedByProfile: Record<VehicleProfile, number> = {
      car: 0,
      hgv: 0,
      emergency: 0,
    };

    fc.assert(
      fc.property(randomGraphArb, (data) => {
        const { network, closures } = buildRandomGraph(data);
        if (verifyRouteInvariants(data, data.profile, network, closures)) {
          checkedByProfile[data.profile] += 1;
        }
        return true;
      }),
      { numRuns: 10_000, seed: 20261217 },
    );

    expect(checkedByProfile.car).toBeGreaterThan(300);
    expect(checkedByProfile.hgv).toBeGreaterThan(200);
    expect(checkedByProfile.emergency).toBeGreaterThan(300);
  }, 30_000);

  it("REQ-DEV-02 REQ-DEV-03 REQ-DEV-04 computeProfileDetours always returns legal, non-blocked detours with valid load", () => {
    fc.assert(
      fc.property(randomGraphArb, (data) => {
        const { network, closures } = buildRandomGraph(data);
        const graph = buildRoutingGraph(network);
        const resolved = resolveBlockedEdges(graph, closures, data.profile);

        const gateways: Gateway[] = [0, 1, 2].map((nodeId) => ({
          id: `gw-${nodeId}`,
          name: `Entrée ${nodeId}`,
          nodeId,
          sectionRef: { a: [2.7, 48.15], b: [2.701, 48.15], name: null, osmWayIds: [] },
          roadClass: nodeId === 0 ? "primary" : "secondary",
          weight: nodeId === 0 ? 3 : 2,
          enabled: true,
        }));

        const res = computeProfileDetours(graph, gateways, [], closures, {
          profile: data.profile,
        });
        for (const d of res.detours) {
          if (d.deltaS < -0.1) {
            throw new Error(`Negative deltaS=${d.deltaS}`);
          }
          if (!d.baseline.some((eid) => resolved.blockedEdgeIds.has(eid))) {
            throw new Error(`Baseline for ${d.from}->${d.to} did not touch a blocked edge`);
          }
          for (const eid of d.detour) {
            if (resolved.blockedEdgeIds.has(eid)) {
              throw new Error(`Detour used blocked edge ${eid}`);
            }
            const idx = graph.edgeIdToIdx.get(eid)!;
            if (getProfileAccessCode(graph, idx, data.profile) === ACCESS_NO) {
              throw new Error(`Detour used forbidden edge ${eid} for ${data.profile}`);
            }
          }
        }
        for (const l of res.load) {
          if (!(l.value > 0 && l.value <= 1)) {
            throw new Error(`Invalid normalised load value ${l.value}`);
          }
        }
        return true;
      }),
      { numRuns: 500, seed: 20261212 },
    );
  }, 15_000);
});
