import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  buildRoutingGraph,
  computeProfileDetours,
  findRoute,
  resolveBlockedEdges,
  turnAngleDeg,
  type Access,
  type ClosureDirection,
  type ClosureInput,
  type Edge,
  type Gateway,
  type NetworkBuild,
  type NetworkNode,
  type Section,
} from "../src/index.js";

type RandomSectionSpec = {
  from: number;
  to: number;
  oneway: "no" | "yes" | "-1";
  carAccess: Access;
  lengthM: number;
  speedKmh: number;
  closed: boolean;
  closureDir: ClosureDirection;
  startOffset: number;
  endOffset: number;
};

type RandomGraphCase = {
  nodeCount: number;
  nodeOffsets: Array<{ lon: number; lat: number }>;
  sections: RandomSectionSpec[];
  origin: number;
  target: number;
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
          hgv: spec.carAccess,
          bus: spec.carAccess,
          emergency: "yes",
        },
        limits: {},
        widthKnown: true,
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
          hgv: spec.carAccess,
          bus: spec.carAccess,
          emergency: "yes",
        },
        limits: {},
        widthKnown: true,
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
      });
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
      turnRestrictions: [],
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
          lengthM: fc.integer({ min: 15, max: 400 }),
          speedKmh: fc.constantFrom(20, 30, 50, 80),
          closed: fc.boolean(),
          closureDir: fc.constantFrom<ClosureDirection>("both", "forward", "backward"),
          startOffset: fc.constantFrom(0, 0, 0.25),
          endOffset: fc.constantFrom(1, 1, 0.75),
        }),
        { minLength: 3, maxLength: 20 },
      ),
      origin: fc.integer({ min: 0, max: nodeCount - 1 }),
      target: fc.integer({ min: 0, max: nodeCount - 1 }),
    }),
  );

describe("property-based routing invariants (fast-check)", () => {
  it("REQ-DEV-02 car profile never routes against a one-way street, through a closure, or on a forbidden edge", () => {
    let checkedNonTrivial = 0;

    fc.assert(
      fc.property(randomGraphArb, (data) => {
        const { network, closures } = buildRandomGraph(data);
        const graph = buildRoutingGraph(network);
        const resolved = resolveBlockedEdges(graph, closures, "car");

        const route = findRoute(graph, data.origin, data.target, {
          profile: "car",
          blockedEdgeIndices: resolved.blockedEdgeIndices,
        });

        if (route === null) {
          return true;
        }

        if (data.origin === data.target) {
          if (route.edgeIds.length !== 0 || route.nodeIds.length !== 1) {
            throw new Error("Trivial self-route must have 0 edges");
          }
          return true;
        }

        checkedNonTrivial += 1;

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

          // 2. Never uses a forbidden edge for car
          if (edge.allow.car === "no") {
            throw new Error(`Used forbidden car=no edge ${edgeId}`);
          }

          // 3. Never routes through a blocked closure edge
          if (resolved.blockedEdgeIds.has(edgeId)) {
            throw new Error(`Used blocked closure edge ${edgeId}`);
          }

          // 4. Never uses a destination-only edge for through-transit (yes -> destination -> yes)
          if (edge.allow.car === "yes") {
            if (seenEndDest) {
              throw new Error(`Transited through destination edge before yes edge ${edgeId}`);
            }
            seenYes = true;
          } else if (edge.allow.car === "destination" && seenYes) {
            seenEndDest = true;
          }

          // 5. Never makes an illegal U-turn at a non-dead-end junction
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
            const angle = turnAngleDeg(
              graph.edgeEndBearing[prevEdgeIdx]!,
              graph.edgeStartBearing[edgeIdx]!,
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
      }),
      { numRuns: 10_000, seed: 20261211 },
    );

    expect(checkedNonTrivial).toBeGreaterThan(1000);
  }, 30_000);

  it("REQ-DEV-02 REQ-DEV-03 REQ-DEV-04 computeProfileDetours always returns legal, non-blocked detours with valid load", () => {
    fc.assert(
      fc.property(randomGraphArb, (data) => {
        const { network, closures } = buildRandomGraph(data);
        const graph = buildRoutingGraph(network);
        const resolved = resolveBlockedEdges(graph, closures, "car");

        const gateways: Gateway[] = [0, 1, 2].map((nodeId) => ({
          id: `gw-${nodeId}`,
          name: `Entrée ${nodeId}`,
          nodeId,
          sectionRef: { a: [2.7, 48.15], b: [2.701, 48.15], name: null, osmWayIds: [] },
          roadClass: nodeId === 0 ? "primary" : "secondary",
          weight: nodeId === 0 ? 3 : 2,
          enabled: true,
        }));

        const res = computeProfileDetours(graph, gateways, [], closures, { profile: "car" });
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
            if (graph.edgesByIdx[idx]!.allow.car === "no") {
              throw new Error(`Detour used car=no edge ${eid}`);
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
