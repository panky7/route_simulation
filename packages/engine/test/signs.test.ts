import { describe, expect, it } from "vitest";
import {
  applySignEdits,
  buildRoutingGraph,
  computeProfileDetours,
  encodePolyline,
  haversineM,
  proposeSigns,
  turnAngleDeg,
  type ClosureInput,
  type Edge,
  type Gateway,
  type NetworkBuild,
  type NetworkNode,
  type Section,
  type SignEdit,
} from "../src/index.js";

function makeSignsNetwork(): {
  network: NetworkBuild;
  gateways: Gateway[];
  closures: ClosureInput[];
} {
  // West (0) --200m--> (1) --200m closed--> (2) --200m--> East (3)
  // Detour from (1): North 200m to (4) -> East 200m to (5) -> South 200m to (2)
  const nodes: NetworkNode[] = [
    { id: 0, lon: 2.7, lat: 48.15 },
    { id: 1, lon: 2.7027, lat: 48.15 }, // ~200m East
    { id: 2, lon: 2.7054, lat: 48.15 }, // ~400m East
    { id: 3, lon: 2.7081, lat: 48.15 }, // ~600m East
    { id: 4, lon: 2.7027, lat: 48.1518 }, // ~200m North of 1
    { id: 5, lon: 2.7054, lat: 48.1518 }, // ~200m North of 2
  ];

  const sectionSpecs: Array<{ id: number; from: number; to: number; name: string }> = [
    { id: 0, from: 0, to: 1, name: "Avenue de Paris" },
    { id: 1, from: 1, to: 2, name: "Place du Marché" }, // closed
    { id: 2, from: 2, to: 3, name: "Avenue de Lyon" },
    { id: 3, from: 1, to: 4, name: "Rue du Nord" },
    { id: 4, from: 4, to: 5, name: "Boulevard Haut" },
    { id: 5, from: 5, to: 2, name: "Rue du Sud" },
  ];

  const sections: Section[] = [];
  const edges: Edge[] = [];
  let eid = 0;

  for (const s of sectionSpecs) {
    const fn = nodes[s.from]!;
    const tn = nodes[s.to]!;
    const len = Math.round(haversineM(fn.lon, fn.lat, tn.lon, tn.lat));
    const fwdId = eid++;
    const bwdId = eid++;
    edges.push(
      {
        id: fwdId,
        sectionId: s.id,
        from: s.from,
        to: s.to,
        forward: true,
        lengthM: len,
        speedKmh: 50,
        speedSource: "default",
        allow: { car: "yes", hgv: "yes", bus: "yes", emergency: "yes" },
        limits: {},
        widthKnown: true,
        corrected: [],
      },
      {
        id: bwdId,
        sectionId: s.id,
        from: s.to,
        to: s.from,
        forward: false,
        lengthM: len,
        speedKmh: 50,
        speedSource: "default",
        allow: { car: "yes", hgv: "yes", bus: "yes", emergency: "yes" },
        limits: {},
        widthKnown: true,
        corrected: [],
      },
    );
    sections.push({
      id: s.id,
      ref: {
        a: [Math.round(fn.lon * 1e5) / 1e5, Math.round(fn.lat * 1e5) / 1e5],
        b: [Math.round(tn.lon * 1e5) / 1e5, Math.round(tn.lat * 1e5) / 1e5],
        name: s.name,
        osmWayIds: [s.id],
      },
      name: s.name,
      ref_route: null,
      highway: s.id <= 2 ? "primary" : "secondary",
      geometry: encodePolyline(
        [
          [fn.lon, fn.lat],
          [tn.lon, tn.lat],
        ],
        6,
      ),
      lengthM: len,
      edgeIds: [fwdId, bwdId],
      osmWayIds: [s.id],
      inCommune: true,
    });
  }

  const network: NetworkBuild = {
    buildId: "signs-test",
    osmTimestamp: "2026-12-01T00:00:00Z",
    bbox: [2.69, 48.14, 2.72, 48.16],
    nodes,
    sections,
    edges,
    turnRestrictions: [],
  };

  const gateways: Gateway[] = [
    {
      id: "gw-west",
      name: "D43 vers Paris",
      nodeId: 0,
      sectionRef: sections[0]!.ref,
      roadClass: "primary",
      weight: 3,
      enabled: true,
    },
    {
      id: "gw-east",
      name: "D43 vers Lyon",
      nodeId: 3,
      sectionRef: sections[2]!.ref,
      roadClass: "secondary",
      weight: 2,
      enabled: true,
    },
  ];

  const closures: ClosureInput[] = [{ id: "c-marche", sectionIds: [1], direction: "both" }];

  return { network, gateways, closures };
}

describe("T-20 signage plan proposal, merging, numbering, and edit persistence", () => {
  it("REQ-SIG-01 REQ-SIG-02 proposes barree, deviation, rappel, and info signs with valid metadata and numbering", () => {
    const { network, gateways, closures } = makeSignsNetwork();
    const graph = buildRoutingGraph(network);
    const carResult = computeProfileDetours(graph, gateways, [], closures, { profile: "car" });

    const signs = proposeSigns(graph, gateways, [], closures, carResult);

    // All 4 sign types are proposed
    const types = new Set(signs.map((s) => s.type));
    expect(types).toEqual(new Set(["barree", "deviation", "rappel", "info"]));

    // Every sign has sequential number 1..N, valid coords, facingDeg [0,360), street, and label
    expect(signs.map((s) => s.number)).toEqual(signs.map((_, idx) => idx + 1));
    for (const s of signs) {
      expect(s.key.length).toBeGreaterThanOrEqual(8);
      expect(s.facingDeg).toBeGreaterThanOrEqual(0);
      expect(s.facingDeg).toBeLessThan(360);
      expect(s.street.length).toBeGreaterThan(0);
      expect(s.label.length).toBeGreaterThan(0);
    }

    // "barree" signs sit ~15 m before closure end nodes (1 and 2), facing incoming traffic
    const barreeSigns = signs.filter((s) => s.type === "barree");
    expect(barreeSigns.length).toBeGreaterThanOrEqual(2);
    const westBarree = barreeSigns.find((s) => s.street === "Avenue de Paris");
    expect(westBarree).toBeDefined();
    // Node 1 is at (2.7027, 48.15); incoming traffic comes East (90°), so sign faces West (~270°)
    expect(turnAngleDeg(westBarree!.facingDeg, 270)).toBeLessThan(15);
    expect(haversineM(westBarree!.lon, westBarree!.lat, 2.7027, 48.15)).toBeCloseTo(15, 0);

    // "info" sign for highest-weight gateway (gw-west, weight 3) sits ~50 m inside study area
    const westInfo = signs.find((s) => s.type === "info" && s.label.includes("Paris"));
    expect(westInfo).toBeDefined();
    expect(haversineM(westInfo!.lon, westInfo!.lat, 2.7, 48.15)).toBeCloseTo(50, 0);

    // Highest-weight gateway (gw-west) signs are numbered first
    expect(signs[0]!.type).toBe("info");
    expect(signs[0]!.label).toContain("Paris");

    // Merging guarantee: no two signs of the same type are within 25 m facing within 45°
    for (let i = 0; i < signs.length; i++) {
      for (let j = i + 1; j < signs.length; j++) {
        const a = signs[i]!;
        const b = signs[j]!;
        if (a.type !== b.type) continue;
        const dist = haversineM(a.lon, a.lat, b.lon, b.lat);
        const angleDiff = turnAngleDeg(a.facingDeg, b.facingDeg);
        expect(dist <= 25 && angleDiff <= 45).toBe(false);
      }
    }
  });

  it("REQ-SIG-03 applySignEdits preserves move, relabel, delete, and add across recalculation and drops edits for deleted closures", () => {
    const { network, gateways, closures } = makeSignsNetwork();
    const graph = buildRoutingGraph(network);
    const carResult = computeProfileDetours(graph, gateways, [], closures, { profile: "car" });

    const proposed = proposeSigns(graph, gateways, [], closures, carResult);
    const barreeSign = proposed.find((s) => s.type === "barree")!;
    const devSign = proposed.find((s) => s.type === "deviation")!;
    const infoSign = proposed.find((s) => s.type === "info")!;

    const edits: SignEdit[] = [
      {
        signKey: barreeSign.key,
        action: "move",
        payload: { lon: 2.7025, lat: 48.1501, facingDeg: 265, closureId: "c-marche" },
      },
      {
        signKey: devSign.key,
        action: "relabel",
        payload: { label: "Déviation centre-ville" },
      },
      {
        signKey: infoSign.key,
        action: "delete",
        payload: {},
      },
      {
        signKey: "manual:custom-1",
        action: "add",
        payload: {
          type: "info",
          lon: 2.701,
          lat: 48.1502,
          facingDeg: 180,
          street: "Rue Ajoutée",
          label: "Brocante samedi",
          closureId: "c-marche",
        },
      },
    ];

    // Recalculate with c-marche still active: all 4 edits survive!
    const afterRecalc = applySignEdits(proposed, edits, new Set(["c-marche"]));
    const moved = afterRecalc.find((s) => s.key === barreeSign.key);
    expect(moved!.lon).toBe(2.7025);
    expect(moved!.lat).toBe(48.1501);
    expect(moved!.facingDeg).toBe(265);

    const relabelled = afterRecalc.find((s) => s.key === devSign.key);
    expect(relabelled!.label).toBe("Déviation centre-ville");

    expect(afterRecalc.find((s) => s.key === infoSign.key)).toBeUndefined();

    const manual = afterRecalc.find((s) => s.key === "manual:custom-1");
    expect(manual).toBeDefined();
    expect(manual!.label).toBe("Brocante samedi");

    // Re-numbered sequentially 1..N
    expect(afterRecalc.map((s) => s.number)).toEqual(afterRecalc.map((_, i) => i + 1));

    // When c-marche is deleted (no longer in activeClosureIds), edits tied to c-marche are dropped
    const afterClosureDeleted = applySignEdits(proposed, edits, new Set(["other-closure"]));
    expect(afterClosureDeleted.find((s) => s.key === "manual:custom-1")).toBeUndefined();
    const unmoved = afterClosureDeleted.find((s) => s.key === barreeSign.key);
    expect(unmoved!.lon).toBe(barreeSign.lon);
  });
});
