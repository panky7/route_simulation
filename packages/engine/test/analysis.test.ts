import { describe, expect, it } from "vitest";
import {
  analyzeEvent,
  applyLocalCorrections,
  buildRoutingGraph,
  checkAddressImpact,
  encodePolyline,
  findRoute,
  haversineM,
  inspectHgvDetourEdges,
  type Access,
  type Address,
  type ClosureInput,
  type Edge,
  type EdgeLimits,
  type Gateway,
  type HighwayClass,
  type LocalCorrection,
  type NetworkBuild,
  type NetworkNode,
  type Place,
  type Section,
} from "../src/index.js";

function makeAnalysisNetwork(spec: {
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
    emergency?: Access;
    limits?: EdgeLimits;
    widthKnown?: boolean;
    highway?: HighwayClass;
    name?: string | null;
    ref_route?: string | null;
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
    const lengthM =
      s.lengthM ?? Math.max(1, Math.round(haversineM(fn.lon, fn.lat, tn.lon, tn.lat)));
    const speedKmh = s.speedKmh ?? 50;
    const oneway = s.oneway ?? "no";
    const allow = {
      car: s.car ?? "yes",
      hgv: s.hgv ?? s.car ?? "yes",
      bus: s.car ?? "yes",
      emergency: s.emergency ?? "yes",
    };
    const limits: EdgeLimits = s.limits ? { ...s.limits } : {};
    const widthKnown =
      s.widthKnown ?? (limits.widthM !== undefined || limits.carriagewayWidthM !== undefined);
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
        widthKnown,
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
        widthKnown,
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
      ref_route: s.ref_route ?? null,
      highway: s.highway ?? "residential",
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
    buildId: "analysis-test",
    osmTimestamp: "2026-12-01T00:00:00Z",
    bbox: [2.69, 48.14, 2.72, 48.17],
    nodes,
    sections,
    edges,
    turnRestrictions: [],
  };
}

describe("T-18 full impact analysis & alert classification", () => {
  it("REQ-IMP-01 REQ-IMP-02 flags unreachable addresses grouped by street and respects riverains exception", () => {
    // 0 (gw) <-> 1 <-> 2 (closed street) <-> 3 (cul-de-sac behind closed street)
    const net = makeAnalysisNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.701, lat: 48.15 },
        { id: 2, lon: 2.702, lat: 48.15 },
        { id: 3, lon: 2.703, lat: 48.15 },
      ],
      sections: [
        { id: 0, from: 0, to: 1, lengthM: 100, name: "Avenue Principale" },
        { id: 1, from: 1, to: 2, lengthM: 100, name: "Rue du Marché" },
        { id: 2, from: 2, to: 3, lengthM: 100, name: "Impasse des Lilas" },
      ],
    });
    const gateways: Gateway[] = [
      {
        id: "gw0",
        name: "Entrée Ouest",
        nodeId: 0,
        sectionRef: net.sections[0]!.ref,
        roadClass: "secondary",
        weight: 2,
        enabled: true,
      },
    ];
    const addresses: Address[] = [
      {
        banId: "ban-1",
        number: "1",
        street: "Rue du Marché",
        streetNorm: "rue du marche",
        lon: 2.7015,
        lat: 48.15,
        sectionId: 1,
        edgeOffset: 0.5,
      },
      {
        banId: "ban-2",
        number: "3",
        street: "Rue du Marché",
        streetNorm: "rue du marche",
        lon: 2.7016,
        lat: 48.15,
        sectionId: 1,
        edgeOffset: 0.6,
      },
      {
        banId: "ban-3",
        number: "2",
        street: "Impasse des Lilas",
        streetNorm: "impasse des lilas",
        lon: 2.7025,
        lat: 48.15,
        sectionId: 2,
        edgeOffset: 0.5,
      },
    ];

    // Without riverains: BOTH Rue du Marché (2 addresses) and Impasse des Lilas (1 address) are unreachable
    const resNoRiv = analyzeEvent({
      network: net,
      gateways,
      places: [],
      addresses,
      closures: [
        { id: "c1", sectionIds: [1], direction: "both", exceptions: { riverains: false } },
      ],
    });
    expect(resNoRiv.unreachable).toHaveLength(2);
    const marcheGroup = resNoRiv.unreachable.find((g) => g.street === "Rue du Marché");
    expect(marcheGroup!.banIds).toEqual(["ban-1", "ban-2"]);
    expect(resNoRiv.alerts.filter((a) => a.kind === "unreachable")).toHaveLength(2);

    // With riverains=true on Rue du Marché: addresses on Rue du Marché are excepted (REQ-IMP-02),
    // while Impasse des Lilas behind the closure remains unreachable!
    const resWithRiv = analyzeEvent({
      network: net,
      gateways,
      places: [],
      addresses,
      closures: [{ id: "c1", sectionIds: [1], direction: "both", exceptions: { riverains: true } }],
    });
    expect(resWithRiv.unreachable).toHaveLength(1);
    expect(resWithRiv.unreachable[0]!.street).toBe("Impasse des Lilas");
    expect(resWithRiv.unreachable[0]!.banIds).toEqual(["ban-3"]);
  });

  it("REQ-IMP-03 REQ-IMP-08 detects unreachable sensitive place (bloquant) and delayed > 3 min sensitive place (a_verifier)", () => {
    // 0 (gw) <-> 1 (fast 100m, closed) <-> 2 (École, section 2)
    // 0 <-> 3 (long detour 2500m at 30 km/h = 300s = 5 min!) <-> 2
    // 1 <-> 4 (Pharmacie on closed branch -> unreachable!)
    const net = makeAnalysisNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.701, lat: 48.15 },
        { id: 2, lon: 2.702, lat: 48.15 },
        { id: 3, lon: 2.701, lat: 48.16 },
        { id: 4, lon: 2.701, lat: 48.149 },
        { id: 5, lon: 2.703, lat: 48.15 },
      ],
      sections: [
        { id: 0, from: 0, to: 1, lengthM: 100, speedKmh: 50, name: "Rue Directe" },
        {
          id: 1,
          from: 1,
          to: 2,
          oneway: "yes",
          lengthM: 100,
          speedKmh: 50,
          name: "Rue de l'École",
        },
        { id: 2, from: 0, to: 3, lengthM: 1500, speedKmh: 30, name: "Chemin Long Nord" },
        { id: 3, from: 3, to: 2, lengthM: 1500, speedKmh: 30, name: "Chemin Long Est" },
        { id: 4, from: 1, to: 4, lengthM: 80, speedKmh: 30, name: "Place Pharmacie" },
        { id: 5, from: 2, to: 5, lengthM: 60, speedKmh: 50, name: "Allée de l'École" },
      ],
    });
    const gateways: Gateway[] = [
      {
        id: "gw0",
        name: "Entrée",
        nodeId: 0,
        sectionRef: net.sections[0]!.ref,
        roadClass: "primary",
        weight: 3,
        enabled: true,
      },
    ];
    const places: Place[] = [
      {
        id: "place:ecole",
        kind: "ecole",
        name: "École élémentaire",
        lon: 2.7025,
        lat: 48.15,
        sectionId: 5,
        source: "osm",
      },
      {
        id: "place:pharmacie",
        kind: "pharmacie",
        name: "Pharmacie Centrale",
        lon: 2.701,
        lat: 48.1495,
        sectionId: 4,
        source: "osm",
      },
    ];

    // Closing section 0 cuts off Pharmacie (bloquant) and delays École by > 5 min (a_verifier)
    const res = analyzeEvent({
      network: net,
      gateways,
      places,
      addresses: [],
      closures: [{ id: "c0", sectionIds: [0], direction: "both" }],
    });

    const pharmAlert = res.alerts.find((a) => a.kind === "place");
    expect(pharmAlert).toBeDefined();
    expect(pharmAlert!.severity).toBe("bloquant");
    expect(pharmAlert!.params).toEqual({ place: "Pharmacie Centrale" });

    const ecoleAlert = res.alerts.find((a) => a.kind === "placeSlow");
    expect(ecoleAlert).toBeDefined();
    expect(ecoleAlert!.severity).toBe("a_verifier");
    expect(ecoleAlert!.params.place).toBe("École élémentaire");
    expect(Number(ecoleAlert!.params.min)).toBeGreaterThanOrEqual(3);
  });

  it("REQ-IMP-04 REQ-IMP-05 REQ-IMP-08 flags every HGV alert kind (narrow, weight, height, forbidden, unknown)", () => {
    // 0 (gwA) <-> 1 (closed main road) <-> 2 (gwB)
    // Detour for HGV: 0 -> 3 (residential, widthKnown=false -> hgv.unknown) -> 4 (carriageway 4.0m -> hgv.narrow) -> 2
    const net = makeAnalysisNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.701, lat: 48.15 },
        { id: 2, lon: 2.702, lat: 48.15 },
        { id: 3, lon: 2.7005, lat: 48.152 },
        { id: 4, lon: 2.7015, lat: 48.152 },
        { id: 5, lon: 2.702, lat: 48.154 },
      ],
      sections: [
        {
          id: 0,
          from: 0,
          to: 1,
          lengthM: 100,
          highway: "primary",
          name: "D 43",
          ref_route: "D 43",
        },
        {
          id: 1,
          from: 1,
          to: 2,
          lengthM: 100,
          highway: "primary",
          name: "D 43",
          ref_route: "D 43",
        },
        {
          id: 2,
          from: 0,
          to: 3,
          lengthM: 150,
          highway: "residential",
          widthKnown: false,
          name: "Rue Résidentielle",
        },
        {
          id: 3,
          from: 3,
          to: 4,
          lengthM: 150,
          highway: "secondary",
          limits: { carriagewayWidthM: 4.0 },
          widthKnown: true,
          name: "Rue Étroite",
        },
        {
          id: 4,
          from: 4,
          to: 2,
          lengthM: 150,
          highway: "secondary",
          widthKnown: true,
          name: "Avenue Large",
        },
        // Extra sections for direct inspectHgvDetourEdges verification of weight, height, forbidden
        {
          id: 5,
          from: 4,
          to: 5,
          lengthM: 100,
          highway: "tertiary",
          limits: { widthM: 3.1, weightT: 12, heightM: 3.5 },
          hgv: "no",
          name: "Pont Bas",
        },
      ],
    });
    const gateways: Gateway[] = [
      {
        id: "gwA",
        name: "Ouest",
        nodeId: 0,
        sectionRef: net.sections[0]!.ref,
        roadClass: "primary",
        weight: 3,
        enabled: true,
      },
      {
        id: "gwB",
        name: "Est",
        nodeId: 2,
        sectionRef: net.sections[1]!.ref,
        roadClass: "primary",
        weight: 3,
        enabled: true,
      },
    ];

    const res = analyzeEvent({
      network: net,
      gateways,
      places: [],
      addresses: [],
      closures: [{ id: "c-rd", sectionIds: [0], direction: "both" }],
    });

    // Check REQ-IMP-05 (hgv.unknown), REQ-IMP-04 (hgv.narrow carriageway), and REQ-EVT-10 (rd)
    expect(res.alerts.some((a) => a.kind === "hgv.unknown" && a.severity === "a_verifier")).toBe(
      true,
    );
    expect(res.alerts.some((a) => a.kind === "hgv.narrow" && a.severity === "a_verifier")).toBe(
      true,
    );
    expect(
      res.alerts.some(
        (a) => a.kind === "rd" && a.severity === "a_verifier" && a.params.ref === "D 43",
      ),
    ).toBe(true);

    // Direct check of all 4 REQ-IMP-04 kinds on edge with width/weight/height/forbidden limits
    const graph = buildRoutingGraph(net);
    const pontEdgeId = net.sections[5]!.edgeIds[0]!;
    const inspected = inspectHgvDetourEdges(graph, [pontEdgeId], {
      minWidthM: 3.5,
      minWeightT: 19,
      minHeightM: 4.0,
    });
    expect(inspected.map((a) => a.kind).sort()).toEqual([
      "hgv.forbidden",
      "hgv.height",
      "hgv.narrow",
      "hgv.weight",
    ]);
    expect(inspected.every((a) => a.severity === "a_verifier")).toBe(true);
  });

  it("REQ-IMP-06 REQ-IMP-07 REQ-EVT-10 computes emergency delays (> threshold), emergency.none (bloquant), and clears when secours=true", () => {
    // 0 (fire station) <-> 1 (closed D 7) <-> 2 (address A)
    // 0 <-> 3 (long 2500m detour at 40 km/h = 225s > 120s threshold) <-> 2
    // 1 <-> 4 (address B cut off when secours=false)
    const net = makeAnalysisNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.701, lat: 48.15 },
        { id: 2, lon: 2.702, lat: 48.15 },
        { id: 3, lon: 2.701, lat: 48.16 },
        { id: 4, lon: 2.701, lat: 48.149 },
        { id: 5, lon: 2.703, lat: 48.15 },
      ],
      sections: [
        {
          id: 0,
          from: 0,
          to: 1,
          lengthM: 100,
          speedKmh: 50,
          name: "Rue du Gâtinais",
          ref_route: "D 7",
        },
        { id: 1, from: 1, to: 2, oneway: "yes", lengthM: 100, speedKmh: 50, name: "Rue Haute" },
        { id: 2, from: 0, to: 3, lengthM: 1300, speedKmh: 40, name: "Route Nord" },
        { id: 3, from: 3, to: 2, lengthM: 1300, speedKmh: 40, name: "Route Est" },
        { id: 4, from: 1, to: 4, lengthM: 60, speedKmh: 30, name: "Impasse Sud" },
        { id: 5, from: 2, to: 5, lengthM: 60, speedKmh: 50, name: "Rue Finale" },
      ],
    });
    const addresses: Address[] = [
      {
        banId: "addr-a",
        number: "10",
        street: "Rue Finale",
        streetNorm: "rue finale",
        lon: 2.7025,
        lat: 48.15,
        sectionId: 5,
        edgeOffset: 0.5,
      },
      {
        banId: "addr-b",
        number: "4",
        street: "Impasse Sud",
        streetNorm: "impasse sud",
        lon: 2.701,
        lat: 48.1495,
        sectionId: 4,
        edgeOffset: 0.5,
      },
    ];

    const settings = {
      emergency: {
        stationName: "CIS Château-Landon",
        stationLatLon: [48.15, 2.7] as [number, number],
        thresholdMin: 2,
        respectOneway: true,
      },
    };

    // With secours=false: addr-b unreachable (bloquant), addr-a delayed > 2 min (a_verifier)
    const resBlocked = analyzeEvent({
      network: net,
      gateways: [],
      places: [],
      addresses,
      closures: [{ id: "c0", sectionIds: [0], direction: "both", exceptions: { secours: false } }],
      settings,
    });

    expect(resBlocked.emergency.unreachable).toEqual(["addr-b"]);
    expect(resBlocked.emergency.delayed.map((d) => d.banId)).toEqual(["addr-a"]);
    expect(
      resBlocked.alerts.some((a) => a.kind === "emergency.none" && a.severity === "bloquant"),
    ).toBe(true);
    expect(
      resBlocked.alerts.some((a) => a.kind === "emergency.time" && a.severity === "a_verifier"),
    ).toBe(true);
    expect(resBlocked.alerts.some((a) => a.kind === "rd" && a.params.ref === "D 7")).toBe(true);

    // With secours=true (REQ-IMP-07): ZERO emergency alerts!
    const resSecours = analyzeEvent({
      network: net,
      gateways: [],
      places: [],
      addresses,
      closures: [{ id: "c0", sectionIds: [0], direction: "both", exceptions: { secours: true } }],
      settings,
    });
    expect(resSecours.emergency.unreachable).toEqual([]);
    expect(resSecours.emergency.delayed).toEqual([]);
    expect(resSecours.alerts.some((a) => a.kind.startsWith("emergency."))).toBe(false);
  });

  it("REQ-NET-05 applyLocalCorrections overrides OSM tags immutably with full precedence", () => {
    const net = makeAnalysisNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.702, lat: 48.15 },
      ],
      sections: [
        {
          id: 0,
          from: 0,
          to: 1,
          oneway: "no",
          lengthM: 100,
          speedKmh: 50,
          hgv: "yes",
          widthKnown: false,
          name: "Rue du Centre",
        },
      ],
    });

    const corrections: LocalCorrection[] = [
      {
        id: "cor-1",
        sectionRef: net.sections[0]!.ref,
        field: "oneway",
        value: "forward",
        reason: "Sens unique arrêté municipal",
      },
      {
        id: "cor-2",
        sectionRef: net.sections[0]!.ref,
        field: "hgv",
        value: "no",
        reason: "Interdit aux PL",
      },
      {
        id: "cor-3",
        sectionRef: net.sections[0]!.ref,
        field: "width",
        value: "2,8 m",
        reason: "Mesuré sur place",
      },
      {
        id: "cor-4",
        sectionRef: net.sections[0]!.ref,
        field: "speed",
        value: "30",
        reason: "Zone 30",
      },
      {
        id: "cor-orphaned",
        sectionRef: net.sections[0]!.ref,
        field: "deadend",
        value: "true",
        reason: "Ignoré car orphelin",
        status: "orphaned",
      },
    ];

    const updated = applyLocalCorrections(net, corrections);

    // Original network is NOT mutated
    expect(net.sections[0]!.edgeIds).toHaveLength(2);
    expect(net.edges[0]!.speedKmh).toBe(50);

    // Updated network reflects all active corrections
    expect(updated.sections[0]!.edgeIds).toHaveLength(1);
    const updatedEdge = updated.edges[0]!;
    expect(updatedEdge.forward).toBe(true);
    expect(updatedEdge.allow.hgv).toBe("no");
    expect(updatedEdge.limits.widthM).toBe(2.8);
    expect(updatedEdge.widthKnown).toBe(true);
    expect(updatedEdge.speedKmh).toBe(30);
    expect(updatedEdge.speedSource).toBe("correction");
    expect(updatedEdge.corrected).toEqual(["cor-1", "cor-2", "cor-3", "cor-4"]);

    const graph = buildRoutingGraph(updated);
    expect(findRoute(graph, 0, 1, { profile: "car" })).not.toBeNull();
    expect(findRoute(graph, 1, 0, { profile: "car" })).toBeNull(); // now one-way forward!
    expect(findRoute(graph, 0, 1, { profile: "hgv" })).toBeNull(); // now interdit aux PL!
  });

  it("REQ-PUB-03 checkAddressImpact classifies closed (with riverains flag), near (<= 30 m of detour), and ok", () => {
    // 0 (gwA) <-> 1 (closed street, lat 48.1500)
    // 0 <-> 2 (detour street, lat 48.1510) <-> 1
    const net = makeAnalysisNetwork({
      nodes: [
        { id: 0, lon: 2.7, lat: 48.15 },
        { id: 1, lon: 2.702, lat: 48.15 },
        { id: 2, lon: 2.701, lat: 48.151 },
      ],
      sections: [
        { id: 0, from: 0, to: 1, lengthM: 150, name: "Rue Fermée" },
        { id: 1, from: 0, to: 2, lengthM: 200, name: "Rue de Déviation" },
        { id: 2, from: 2, to: 1, lengthM: 200, name: "Rue de Déviation" },
      ],
    });
    const gateways: Gateway[] = [
      {
        id: "gwA",
        name: "Ouest",
        nodeId: 0,
        sectionRef: net.sections[0]!.ref,
        roadClass: "secondary",
        weight: 2,
        enabled: true,
      },
      {
        id: "gwB",
        name: "Est",
        nodeId: 1,
        sectionRef: net.sections[0]!.ref,
        roadClass: "secondary",
        weight: 2,
        enabled: true,
      },
    ];
    const closures: ClosureInput[] = [
      {
        id: "c1",
        sectionIds: [0],
        direction: "both",
        exceptions: { riverains: true },
        startsAt: "2027-06-13T07:00:00+02:00",
        endsAt: "2027-06-13T19:00:00+02:00",
      },
    ];

    const analysis = analyzeEvent({
      network: net,
      gateways,
      places: [],
      addresses: [],
      closures,
    });

    const onClosed: Address = {
      banId: "b1",
      number: "5",
      street: "Rue Fermée",
      streetNorm: "rue fermee",
      lon: 2.701,
      lat: 48.15,
      sectionId: 0,
      edgeOffset: 0.5,
    };
    const nearDetour: Address = {
      banId: "b2",
      number: "8",
      street: "Allée Voisine",
      streetNorm: "allee voisine",
      lon: 2.701,
      lat: 48.1511, // ~11 m north of node 2 on detour
      sectionId: 1,
      edgeOffset: 0.9,
    };
    const farAway: Address = {
      banId: "b3",
      number: "99",
      street: "Rue Lointaine",
      streetNorm: "rue lointaine",
      lon: 2.71,
      lat: 48.16,
      sectionId: null,
      edgeOffset: 0,
    };

    const r1 = checkAddressImpact(onClosed, net, closures, analysis);
    expect(r1.status).toBe("closed");
    if (r1.status === "closed") {
      expect(r1.riverainsAllowed).toBe(true);
      expect(r1.closureId).toBe("c1");
    }

    const r2 = checkAddressImpact(nearDetour, net, closures, analysis);
    expect(r2.status).toBe("near");
    if (r2.status === "near") {
      expect(r2.distanceM).toBeLessThanOrEqual(30);
      expect(r2.street).toBe("Rue de Déviation");
    }

    const r3 = checkAddressImpact(farAway, net, closures, analysis);
    expect(r3).toEqual({ status: "ok" });
  });
});
