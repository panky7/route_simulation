import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzeEvent,
  buildRoutingGraph,
  checkAddressImpact,
  computeProfileDetours,
  findShortestSectionChain,
  resolveBlockedEdges,
  type Address,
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

/** Synthesise realistic snapped addresses on town-centre Château-Landon sections for golden tests. */
const sampleAddresses: Address[] = network.sections
  .filter((s) => s.inCommune && s.name !== null)
  .slice(0, 60)
  .map((s, idx) => ({
    banId: `ban-cl-${idx}`,
    number: String(idx + 1),
    street: s.name!,
    streetNorm: s.name!.toLowerCase(),
    lon: (s.ref.a[0] + s.ref.b[0]) / 2,
    lat: (s.ref.a[1] + s.ref.b[1]) / 2,
    sectionId: s.id,
    edgeOffset: 0.5,
  }));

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

  it("REQ-IMP-01 REQ-IMP-03 REQ-IMP-05 REQ-IMP-06 REQ-EVT-10 REQ-SIG-01 REQ-PUB-03 full Château-Landon event analysis produces deterministic multi-profile detours, alerts, signs, and address impact", () => {
    const placeDuMarcheIds = network.sections
      .filter((s) => s.inCommune && s.name === "Place du Marché")
      .map((s) => s.id);
    const d7Section = network.sections.find(
      (s) => s.inCommune && s.name === "Rue du Gâtinais" && s.ref_route === "D 7",
    );
    expect(d7Section).toBeDefined();

    const closures: ClosureInput[] = [
      {
        id: "marche",
        sectionIds: placeDuMarcheIds,
        direction: "both",
        exceptions: { riverains: false, secours: false, bus: false, livraisons: false },
      },
      {
        id: "d7-acces",
        sectionIds: [d7Section!.id],
        direction: "both",
        exceptions: { riverains: true, secours: true, bus: false, livraisons: false },
      },
    ];

    const result1 = analyzeEvent({
      network: graph,
      gateways,
      places,
      addresses: sampleAddresses,
      closures,
      settings: {
        emergency: {
          stationName: "CIS Château-Landon",
          stationLatLon: [48.150117, 2.704466],
          thresholdMin: 2,
          respectOneway: true,
        },
      },
    });
    const result2 = analyzeEvent({
      network: graph,
      gateways,
      places,
      addresses: sampleAddresses,
      closures,
      settings: {
        emergency: {
          stationName: "CIS Château-Landon",
          stationLatLon: [48.150117, 2.704466],
          thresholdMin: 2,
          respectOneway: true,
        },
      },
    });

    // Strict determinism and stable SHA-256 inputHash
    expect(result1.inputHash).toBe(result2.inputHash);
    expect(result1.inputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(result1).toEqual(result2);

    // All three profiles computed
    expect(result1.profiles.car.detours.length).toBeGreaterThan(0);
    expect(result1.profiles.hgv.detours.length).toBeGreaterThan(0);
    expect(result1.profiles.emergency.detours.length).toBeGreaterThan(0);

    // Real Château-Landon alerts: blocking sensitive place (Pharmacie Centrale) + RD reminder (D 7)
    expect(result1.alerts.some((a) => a.kind === "place" && a.severity === "bloquant")).toBe(true);
    expect(result1.alerts.some((a) => a.kind === "rd" && a.severity === "a_verifier")).toBe(true);
    // HGV detours in town centre raise hgv.unknown on residential streets without width
    expect(result1.alerts.some((a) => a.kind === "hgv.unknown")).toBe(true);

    // Proposed signage includes barree, deviation, and info signs numbered 1..N
    expect(result1.signs.length).toBeGreaterThan(0);
    expect(result1.signs.some((s) => s.type === "barree")).toBe(true);
    expect(result1.signs.some((s) => s.type === "deviation")).toBe(true);
    expect(result1.signs.some((s) => s.type === "info")).toBe(true);
    expect(result1.signs.map((s) => s.number)).toEqual(result1.signs.map((_, i) => i + 1));

    // Public address check on closed D 7 section returns closed + riverainsAllowed=true
    const addrOnD7: Address = {
      banId: "test-d7",
      number: "12",
      street: "Rue du Gâtinais",
      streetNorm: "rue du gatinais",
      lon: (d7Section!.ref.a[0] + d7Section!.ref.b[0]) / 2,
      lat: (d7Section!.ref.a[1] + d7Section!.ref.b[1]) / 2,
      sectionId: d7Section!.id,
      edgeOffset: 0.5,
    };
    const impact = checkAddressImpact(addrOnD7, graph, closures, result1);
    expect(impact.status).toBe("closed");
    if (impact.status === "closed") {
      expect(impact.riverainsAllowed).toBe(true);
    }
  }, 20_000);

  it("REQ-DEV-06 computes full 3-profile analyzeEvent for 20 closures on Château-Landon in under 1500 ms", () => {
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
    const result = analyzeEvent({
      network: graph,
      gateways,
      places,
      addresses: sampleAddresses,
      closures,
    });
    const elapsedMs = performance.now() - startMs;

    expect(result.profiles.car.detours.length).toBeGreaterThan(0);
    expect(result.profiles.hgv.detours.length).toBeGreaterThan(0);
    expect(result.signs.length).toBeGreaterThan(0);
    verifyDetoursLegal(closures, result.profiles.car.detours);
    expect(elapsedMs).toBeLessThan(1500);
  });
});
