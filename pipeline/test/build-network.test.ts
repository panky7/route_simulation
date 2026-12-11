import { describe, expect, it } from "vitest";
import { buildNetwork } from "../src/build-network.js";
import { compressNetworkBrotli, NETWORK_BROTLI_BUDGET_BYTES } from "../src/cli.js";
import { detectGateways, gatewayWeightForClass } from "../src/gateways.js";
import { decodePolyline, normalizeStreetName } from "../src/geo.js";
import { extractSensitivePlaces } from "../src/places.js";
import { parseBanCsv, snapAddresses } from "../src/snap-addresses.js";
import type { CommuneBoundaryGeoJson, CommuneConfig, OsmRawData } from "../src/types.js";

const CONFIG: CommuneConfig = {
  name: "Château-Landon",
  postcode: "77570",
  insee: "77099",
  bufferKm: 3,
  timezone: "Europe/Paris",
  defaultSpeeds: { urban: 50, rural: 80, residential: 30, living_street: 20, service: 20 },
  hgvLimits: { minWidthM: 3.5, minWeightT: 19, minHeightM: 4.0 },
  emergency: {
    stationName: "TO_CONFIRM",
    stationLatLon: [0, 0],
    thresholdMin: 2,
    respectOneway: true,
  },
  publicContact: { phone: "TO_CONFIRM" },
};

const COMMUNE_BOUNDARY: CommuneBoundaryGeoJson = {
  type: "Feature",
  properties: {
    name: "Château-Landon",
    insee: "77099",
    bbox: [2.695, 48.145, 2.71, 48.155],
    studyBbox: [2.69, 48.14, 2.715, 48.16],
    bufferKm: 3,
  },
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [2.695, 48.145],
        [2.71, 48.145],
        [2.71, 48.155],
        [2.695, 48.155],
        [2.695, 48.145],
      ],
    ],
  },
};

function makeSampleOsm(): OsmRawData {
  return {
    osm3s: { timestamp_osm_base: "2026-12-01T03:00:00Z" },
    communeBbox: COMMUNE_BOUNDARY.properties.bbox,
    studyBbox: COMMUNE_BOUNDARY.properties.studyBbox,
    elements: [
      // Nodes along main east-west road D43 crossing west & east study boundary
      { type: "node", id: 1, lon: 2.685, lat: 48.15 }, // outside west studyBbox
      { type: "node", id: 2, lon: 2.7, lat: 48.15 }, // inside commune (junction)
      { type: "node", id: 3, lon: 2.705, lat: 48.15 }, // inside commune (junction)
      { type: "node", id: 4, lon: 2.72, lat: 48.15 }, // outside east studyBbox
      // North-south one-way street with bus contraflow
      { type: "node", id: 5, lon: 2.7, lat: 48.154 },
      // South street with HGV limit + conditional tag
      { type: "node", id: 6, lon: 2.705, lat: 48.146 },
      // Reversible way (must be excluded from edges and warned)
      { type: "node", id: 7, lon: 2.702, lat: 48.153 },
      { type: "node", id: 8, lon: 2.704, lat: 48.153 },
      // Non-motorized footway (must be ignored)
      { type: "node", id: 9, lon: 2.701, lat: 48.149 },
      { type: "node", id: 10, lon: 2.702, lat: 48.149 },
      // Sensitive places
      {
        type: "node",
        id: 100,
        lon: 2.7003,
        lat: 48.1502,
        tags: { amenity: "school", name: "École Élémentaire" },
      },
      {
        type: "node",
        id: 101,
        lon: 2.7048,
        lat: 48.1501,
        tags: { amenity: "townhall", name: "Mairie de Château-Landon" },
      },
      {
        type: "node",
        id: 102,
        lon: 2.701,
        lat: 48.1501,
        tags: { highway: "bus_stop", name: "Place du Marché" },
      },
      // Ways
      {
        type: "way",
        id: 1001,
        nodes: [1, 2, 3, 4],
        tags: {
          highway: "secondary",
          ref: "D43",
          name: "Rue de la Libération",
          destination: "Nemours",
        },
      },
      {
        type: "way",
        id: 1002,
        nodes: [2, 5],
        tags: {
          highway: "residential",
          name: "Rue du Marché",
          oneway: "yes",
          "oneway:bus": "no",
        },
      },
      {
        type: "way",
        id: 1003,
        nodes: [3, 6],
        tags: {
          highway: "tertiary",
          name: "Rue Basse",
          maxweight: "7.5 t",
          maxwidth: "3,2 m",
          "access:conditional": "no @ (Tu 07:00-13:00)",
        },
      },
      {
        type: "way",
        id: 1004,
        nodes: [7, 8],
        tags: {
          highway: "residential",
          name: "Passage Alterné",
          oneway: "reversible",
        },
      },
      {
        type: "way",
        id: 1005,
        nodes: [9, 10],
        tags: {
          highway: "footway",
          name: "Sentier Piéton",
        },
      },
      // Turn restriction: no_left_turn from way 1001 via node 2 to way 1002
      {
        type: "relation",
        id: 5001,
        tags: { type: "restriction", restriction: "no_left_turn" },
        members: [
          { type: "way", ref: 1001, role: "from" },
          { type: "node", ref: 2, role: "via" },
          { type: "way", ref: 1002, role: "to" },
        ],
      },
    ],
  };
}

describe("T-04 build-network, snap-addresses, places, gateways", () => {
  it("REQ-NET-02 REQ-NET-03 REQ-NET-04 splits ways at junctions, encodes polylines, creates SectionRefs and turn restrictions", () => {
    const built = buildNetwork({
      osm: makeSampleOsm(),
      config: CONFIG,
      communeBoundary: COMMUNE_BOUNDARY,
      buildId: "2026-12-01T03:00:00Z",
    });

    // Way 1001 (nodes 1-2-3-4) splits into 3 sections at junctions 2 and 3;
    // Way 1002 (2-5) -> 1 section; Way 1003 (3-6) -> 1 section;
    // Way 1004 (reversible) excluded; Way 1005 (footway) excluded.
    expect(built.network.sections).toHaveLength(5);

    // Verify encoded polyline round-trips cleanly at precision 6
    const sec0 = built.network.sections[0]!;
    const decoded = decodePolyline(sec0.geometry, 6);
    expect(decoded).toHaveLength(2);
    expect(decoded[0]![0]).toBeCloseTo(2.685, 5);
    expect(sec0.ref.a).toEqual([2.685, 48.15]);
    expect(sec0.lengthM).toBeGreaterThan(500);

    // One-way street with oneway:bus=no creates 1 forward (all profiles) + 1 backward (bus only)
    const rueDuMarche = built.network.sections.find((s) => s.name === "Rue du Marché");
    expect(rueDuMarche).toBeDefined();
    expect(rueDuMarche!.edgeIds).toHaveLength(2);
    const marchEdges = rueDuMarche!.edgeIds.map((id) =>
      built.network.edges.find((e) => e.id === id)!,
    );
    const forwardEdge = marchEdges.find((e) => e.forward)!;
    const backwardEdge = marchEdges.find((e) => !e.forward)!;
    expect(forwardEdge.allow.car).toBe("yes");
    expect(backwardEdge.allow).toEqual({ car: "no", hgv: "no", bus: "yes", emergency: "no" });

    // Rue Basse has weightT=7.5, widthM=3.2, widthKnown=true
    const rueBasse = built.network.sections.find((s) => s.name === "Rue Basse");
    expect(rueBasse).toBeDefined();
    const basseEdge = built.network.edges.find((e) => e.sectionId === rueBasse!.id)!;
    expect(basseEdge.limits.weightT).toBe(7.5);
    expect(basseEdge.limits.widthM).toBe(3.2);
    expect(basseEdge.widthKnown).toBe(true);

    // Warnings include both reversible way and conditional tag
    expect(built.warnings.some((w) => w.kind === "oneway_reversible")).toBe(true);
    expect(built.warnings.some((w) => w.kind === "conditional_tag")).toBe(true);

    // Turn restriction resolved on viaNode corresponding to OSM node 2
    expect(built.network.turnRestrictions.length).toBeGreaterThanOrEqual(1);
    expect(built.network.turnRestrictions[0]!.kind).toBe("no");

    // Brotli size well below 400 KB budget
    const compressed = compressNetworkBrotli(JSON.stringify(built.network));
    expect(compressed.byteLength).toBeLessThan(NETWORK_BROTLI_BUDGET_BYTES);
  });

  it("REQ-NET-09 REQ-NET-10 snaps addresses within 80 m and reports unsnapped addresses > 80 m", () => {
    expect(normalizeStreetName("Rue de la Libération")).toBe("rue de la liberation");
    expect(normalizeStreetName("Allée d'Orléans")).toBe("allee d orleans");

    const built = buildNetwork({
      osm: makeSampleOsm(),
      config: CONFIG,
      communeBoundary: COMMUNE_BOUNDARY,
    });

    const csv = [
      "id;numero;rep;nom_voie;code_insee;lon;lat",
      // ~22 m north of Rue de la Libération (48.15) -> snapped
      "77099_1;12;bis;Rue de la Libération;77099;2.7025;48.1502",
      // ~350 m north of all roads -> unsnapped (> 80 m)
      "77099_2;99;;Chemin Isolé;77099;2.7085;48.1535",
    ].join("\n");

    const raw = parseBanCsv(csv);
    expect(raw).toHaveLength(2);
    expect(raw[0]!.number).toBe("12 bis");

    const snapped = snapAddresses(raw, built.network);
    expect(snapped.snappedCount).toBe(1);
    expect(snapped.unsnappedCount).toBe(1);
    expect(snapped.addresses[0]!.sectionId).not.toBeNull();
    expect(snapped.addresses[0]!.streetNorm).toBe("rue de la liberation");
    expect(snapped.addresses[0]!.edgeOffset).toBeGreaterThan(0);
    expect(snapped.addresses[0]!.edgeOffset).toBeLessThan(1);

    expect(snapped.addresses[1]!.sectionId).toBeNull();
    expect(snapped.unsnapped[0]!.banId).toBe("77099_2");
    expect(snapped.unsnapped[0]!.nearestDistanceM).toBeGreaterThan(80);
  });

  it("REQ-NET-11 identifies boundary-crossing gateways with class weights and extracts sensitive places", () => {
    const built = buildNetwork({
      osm: makeSampleOsm(),
      config: CONFIG,
      communeBoundary: COMMUNE_BOUNDARY,
    });

    const gateways = detectGateways(built.network, {
      studyBbox: COMMUNE_BOUNDARY.properties.studyBbox,
      sectionDestinations: built.sectionDestinations,
      communeCenter: [2.7025, 48.15],
    });

    // D43 crosses both west and east study-area boundaries -> 2 gateways
    expect(gateways).toHaveLength(2);
    expect(gateways[0]!.roadClass).toBe("secondary");
    expect(gateways[0]!.weight).toBe(2);
    expect(gateways[0]!.id).toMatch(/^gw:[0-9a-f]{12}$/);
    expect(gateways[0]!.name).toContain("D43 vers Nemours");

    expect(gatewayWeightForClass("primary")).toBe(3);
    expect(gatewayWeightForClass("trunk")).toBe(3);
    expect(gatewayWeightForClass("secondary")).toBe(2);
    expect(gatewayWeightForClass("tertiary")).toBe(1.5);
    expect(gatewayWeightForClass("unclassified")).toBe(1);

    const places = extractSensitivePlaces(makeSampleOsm(), built.network, {
      communeBoundary: COMMUNE_BOUNDARY,
      communeOnly: true,
    });
    expect(places.map((p) => p.kind).sort()).toEqual(["arret_bus", "ecole", "mairie"]);
    expect(places.every((p) => typeof p.sectionId === "number")).toBe(true);
  });
});
