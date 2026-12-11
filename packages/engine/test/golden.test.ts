import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildRoutingGraph,
  computeProfileDetours,
  findShortestSectionChain,
  resolveBlockedEdges,
  type ClosureInput,
  type Gateway,
  type NetworkBuild,
  type Place,
} from "../src/index.js";

const FIXTURES_DIR = resolve(import.meta.dirname, "fixtures");

const network = JSON.parse(
  readFileSync(resolve(FIXTURES_DIR, "chateau-landon.network.json"), "utf8"),
) as NetworkBuild;
const gateways = JSON.parse(
  readFileSync(resolve(FIXTURES_DIR, "chateau-landon.gateways.json"), "utf8"),
) as Gateway[];
const places = JSON.parse(
  readFileSync(resolve(FIXTURES_DIR, "chateau-landon.places.json"), "utf8"),
) as Place[];

const graph = buildRoutingGraph(network);

function verifyDetoursLegal(
  closures: ClosureInput[],
  detours: ReturnType<typeof computeProfileDetours>["detours"],
): void {
  const resolved = resolveBlockedEdges(graph, closures, "car");
  const violations: string[] = [];

  for (const d of detours) {
    if (!d.baseline.some((eid) => resolved.blockedEdgeIds.has(eid))) {
      violations.push(`Baseline ${d.from}->${d.to} does not touch any blocked edge`);
    }
    if (d.deltaS < -0.1) {
      violations.push(`Detour ${d.from}->${d.to} has negative deltaS=${d.deltaS}`);
    }
    for (let i = 0; i < d.detour.length; i++) {
      const eid = d.detour[i]!;
      if (resolved.blockedEdgeIds.has(eid)) {
        violations.push(`Detour ${d.from}->${d.to} uses blocked edge ${eid}`);
      }
      const eIdx = graph.edgeIdToIdx.get(eid);
      if (eIdx === undefined) {
        violations.push(`Detour ${d.from}->${d.to} uses unknown edge ${eid}`);
        continue;
      }
      const edge = graph.edgesByIdx[eIdx]!;
      if (edge.allow.car === "no") {
        violations.push(`Detour ${d.from}->${d.to} uses car=no edge ${eid}`);
      }
      if (i > 0) {
        const prevIdx = graph.edgeIdToIdx.get(d.detour[i - 1]!)!;
        if (edge.from !== graph.edgesByIdx[prevIdx]!.to) {
          violations.push(`Detour ${d.from}->${d.to} non-contiguous at index ${i}`);
        }
      }
      if (violations.length >= 10) break;
    }
    if (violations.length >= 10) break;
  }

  expect(violations).toEqual([]);
}

describe("Château-Landon golden scenarios and performance benchmark", () => {
  it("REQ-DEV-01 REQ-DEV-02 REQ-DEV-03 closes Place du Marché deterministically with legal car detours", () => {
    const placeDuMarcheIds = network.sections
      .filter((s) => s.inCommune && s.name === "Place du Marché")
      .map((s) => s.id);
    expect(placeDuMarcheIds.length).toBeGreaterThan(0);

    const closures: ClosureInput[] = [
      {
        id: "marche-centre",
        sectionIds: placeDuMarcheIds,
        direction: "both",
      },
    ];

    const run1 = computeProfileDetours(graph, gateways, places, closures, { profile: "car" });
    const run2 = computeProfileDetours(graph, gateways, places, closures, { profile: "car" });

    // Strict determinism
    expect(run1).toEqual(run2);
    expect(run1.detours.length).toBeGreaterThan(0);
    expect(run1.load.length).toBeGreaterThan(0);

    // Every computed detour uses zero blocked or forbidden edges and respects one-ways
    verifyDetoursLegal(closures, run1.detours);

    // Pharmacie Centrale is snapped directly onto Place du Marché (section 2040) -> noRoute from gateways
    const pharmacie = places.find((p) => p.name === "Pharmacie Centrale");
    expect(pharmacie).toBeDefined();
    expect(run1.noRoute.some((nr) => nr.to === pharmacie!.id)).toBe(true);

    // Max normalised load is 1.0 ("fort")
    const maxLoad = Math.max(...run1.load.map((l) => l.value));
    expect(maxLoad).toBeCloseTo(1.0, 4);
    expect(run1.load.some((l) => l.level === "fort")).toBe(true);
  });

  it("REQ-EVT-06 closing Rue du Gâtinais (D 7) in one direction keeps opposite direction open", () => {
    const gatinaisTwoWay = network.sections.find(
      (s) => s.inCommune && s.name === "Rue du Gâtinais" && s.edgeIds.length === 2,
    );
    expect(gatinaisTwoWay).toBeDefined();

    const bothClosures: ClosureInput[] = [
      { id: "d7-both", sectionIds: [gatinaisTwoWay!.id], direction: "both" },
    ];
    const forwardClosures: ClosureInput[] = [
      { id: "d7-fwd", sectionIds: [gatinaisTwoWay!.id], direction: "forward" },
    ];

    const resBoth = computeProfileDetours(graph, gateways, places, bothClosures, {
      profile: "car",
    });
    const resFwd = computeProfileDetours(graph, gateways, places, forwardClosures, {
      profile: "car",
    });

    verifyDetoursLegal(bothClosures, resBoth.detours);
    verifyDetoursLegal(forwardClosures, resFwd.detours);

    expect(resBoth.detours.length).toBeGreaterThan(0);
    expect(resFwd.detours.length).toBeGreaterThan(0);
    expect(resFwd.detours.length).toBeLessThan(resBoth.detours.length);
  });

  it("REQ-EVT-03 extends a Shift-click chain along Rue du Gâtinais in Château-Landon", () => {
    const gatinaisIds = network.sections
      .filter((s) => s.inCommune && s.name === "Rue du Gâtinais")
      .map((s) => s.id);
    expect(gatinaisIds.length).toBeGreaterThanOrEqual(2);

    const first = gatinaisIds[0]!;
    const last = gatinaisIds[gatinaisIds.length - 1]!;
    const chain = findShortestSectionChain(network, first, last);

    expect(chain.length).toBeGreaterThanOrEqual(2);
    expect(chain[0]).toBe(first);
    expect(chain[chain.length - 1]).toBe(last);

    // Every consecutive pair of sections in the chain must share a junction node
    const edgeById = new Map(network.edges.map((e) => [e.id, e]));
    const sectionById = new Map(network.sections.map((s) => [s.id, s]));
    for (let i = 1; i < chain.length; i++) {
      const prevSec = sectionById.get(chain[i - 1]!)!;
      const curSec = sectionById.get(chain[i]!)!;
      const prevEdge = edgeById.get(prevSec.edgeIds[0]!)!;
      const curEdge = edgeById.get(curSec.edgeIds[0]!)!;
      const prevNodes = new Set([prevEdge.from, prevEdge.to]);
      expect(prevNodes.has(curEdge.from) || prevNodes.has(curEdge.to)).toBe(true);
    }
  });

  it("REQ-DEV-06 computes car detours for 20 closures on Château-Landon in under 1500 ms", () => {
    // Select 20 distinct drivable sections inside Château-Landon town centre (tertiary/secondary/residential)
    const candidateSections = network.sections
      .filter(
        (s) =>
          s.inCommune &&
          s.name !== null &&
          (s.highway === "tertiary" || s.highway === "secondary" || s.highway === "residential"),
      )
      .slice(0, 20);
    expect(candidateSections).toHaveLength(20);

    const closures: ClosureInput[] = candidateSections.map((s, idx) => ({
      id: `bench-${idx}`,
      sectionIds: [s.id],
      direction: "both",
    }));

    const startMs = performance.now();
    const result = computeProfileDetours(graph, gateways, places, closures, { profile: "car" });
    const elapsedMs = performance.now() - startMs;

    expect(result.detours.length).toBeGreaterThan(0);
    verifyDetoursLegal(closures, result.detours);
    expect(elapsedMs).toBeLessThan(1500);
  });
});
