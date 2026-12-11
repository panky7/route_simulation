import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildNetwork } from "../src/build-network.js";
import { detectGateways } from "../src/gateways.js";
import { extractSensitivePlaces } from "../src/places.js";
import { parseBanCsv, snapAddresses } from "../src/snap-addresses.js";
import type {
  CommuneBoundaryGeoJson,
  CommuneConfig,
  OsmRawData,
  PipelineReport,
} from "../src/types.js";
import { collectConfigPlaceholders, generateWorkshopPack } from "../src/workshop-report.js";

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
  builtUpArea: null,
};

const BOUNDARY: CommuneBoundaryGeoJson = {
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

const SAMPLE_OSM: OsmRawData = {
  osm3s: { timestamp_osm_base: "2026-12-01T03:00:00Z" },
  communeBbox: BOUNDARY.properties.bbox,
  studyBbox: BOUNDARY.properties.studyBbox,
  elements: [
    { type: "node", id: 1, lon: 2.685, lat: 48.15 },
    { type: "node", id: 2, lon: 2.7, lat: 48.15 },
    { type: "node", id: 3, lon: 2.705, lat: 48.15 },
    { type: "node", id: 4, lon: 2.7, lat: 48.153 },
    { type: "node", id: 5, lon: 2.702, lat: 48.152 },
    { type: "node", id: 6, lon: 2.704, lat: 48.152 },
    {
      type: "node",
      id: 20,
      lon: 2.7002,
      lat: 48.1501,
      tags: { amenity: "townhall", name: "Mairie" },
    },
    {
      type: "way",
      id: 100,
      nodes: [1, 2, 3],
      tags: { highway: "secondary", ref: "D43", name: "Rue de la Libération", maxweight: "12 t" },
    },
    {
      type: "way",
      id: 101,
      nodes: [2, 4],
      tags: {
        highway: "residential",
        name: "Rue du Marché",
        oneway: "yes",
        "access:conditional": "no @ (Th 07:00-13:00)",
      },
    },
    {
      type: "way",
      id: 102,
      nodes: [5, 6],
      tags: { highway: "residential", name: "Pont Alterné", oneway: "alternating" },
    },
  ],
};

describe("T-05 printable data check workshop pack", () => {
  it("generates self-contained French HTML, Markdown, and GeoJSON with all required workshop sections", () => {
    const built = buildNetwork({ osm: SAMPLE_OSM, config: CONFIG, communeBoundary: BOUNDARY });
    const rawBan = parseBanCsv(
      [
        "id;numero;rep;nom_voie;code_insee;lon;lat",
        "77099_1;1;;Rue de la Libération;77099;2.701;48.1501",
        "77099_2;42;;Ferme Éloignée;77099;2.709;48.154",
      ].join("\n"),
    );
    const snapped = snapAddresses(rawBan, built.network);
    const places = extractSensitivePlaces(SAMPLE_OSM, built.network, { communeBoundary: BOUNDARY });
    const gateways = detectGateways(built.network, {
      studyBbox: BOUNDARY.properties.studyBbox,
      sectionDestinations: built.sectionDestinations,
    });

    const report: PipelineReport = {
      buildId: built.network.buildId,
      osmTimestamp: built.network.osmTimestamp,
      communeName: CONFIG.name,
      insee: CONFIG.insee,
      bufferKm: CONFIG.bufferKm,
      stats: {
        nodes: built.network.nodes.length,
        sections: built.network.sections.length,
        sectionsInCommune: built.network.sections.filter((s) => s.inCommune).length,
        edges: built.network.edges.length,
        turnRestrictions: built.network.turnRestrictions.length,
        addressesTotal: rawBan.length,
        addressesSnapped: snapped.snappedCount,
        addressesUnsnapped: snapped.unsnappedCount,
        places: places.length,
        gateways: gateways.length,
        networkJsonBytes: 5000,
        networkBrotliBytes: 1200,
      },
      oneWayStreets: built.oneWayStreets,
      limitedStreets: built.limitedStreets,
      warnings: built.warnings,
      unsnappedAddresses: snapped.unsnapped,
    };

    const placeholders = collectConfigPlaceholders(CONFIG);
    expect(placeholders.some((p) => p.field === "emergency.stationName")).toBe(true);
    expect(placeholders.some((p) => p.field === "publicContact.phone")).toBe(true);

    const pack = generateWorkshopPack({
      config: CONFIG,
      network: built.network,
      report,
      places,
      gateways,
      communeBoundary: BOUNDARY,
    });

    // HTML checks: French, design tokens, print CSS, inline SVG, all required sections, zero external URLs
    expect(pack.html).toContain('<html lang="fr">');
    expect(pack.html).toContain("@page");
    expect(pack.html).toContain("#F8F9F7");
    expect(pack.html).toContain("#1E2A36");
    expect(pack.html).toContain("#D2D7D3");
    expect(pack.html).toContain("<svg ");
    expect(pack.html).toContain("Rue du Marché");
    expect(pack.html).toContain("Rue de la Libération");
    expect(pack.html).toContain("Pont Alterné");
    expect(pack.html).toContain("access:conditional");
    expect(pack.html).toContain("42 Ferme Éloignée");
    expect(pack.html).toContain("Entrées de commune détectées");
    expect(pack.html).toContain("Lieux sensibles recensés");
    expect(pack.html).toContain("TO_CONFIRM");
    expect(pack.html).toContain("© les contributeurs d'OpenStreetMap");
    // Must not load any external CSS, fonts, or scripts
    expect(pack.html).not.toMatch(/https?:\/\/|fonts\.googleapis|<script/i);

    // Markdown checks
    expect(pack.markdown).toContain("# Atelier de vérification des données — Château-Landon");
    expect(pack.markdown).toContain("- [ ]");
    expect(pack.markdown).toContain("Rue du Marché");
    expect(pack.markdown).toContain("42 Ferme Éloignée");

    // GeoJSON checks
    const geo = JSON.parse(pack.geojson) as {
      type: string;
      features: { properties: { kind: string } }[];
    };
    expect(geo.type).toBe("FeatureCollection");
    const kinds = new Set(geo.features.map((f) => f.properties.kind));
    expect(kinds.has("limite_commune")).toBe(true);
    expect(kinds.has("sens_unique")).toBe(true);
    expect(kinds.has("restriction")).toBe(true);
    expect(kinds.has("adresse_non_rattachee")).toBe(true);
    expect(kinds.has("entree_commune")).toBe(true);
    expect(kinds.has("lieu_sensible")).toBe(true);
  });

  it("generated Château-Landon workshop pack artifacts exist, are self-contained French, and valid GeoJSON", async () => {
    const reportsDir = resolve(dirname(fileURLToPath(import.meta.url)), "../reports");
    const [html, md, geoText] = await Promise.all([
      readFile(resolve(reportsDir, "atelier-verification-donnees.html"), "utf8"),
      readFile(resolve(reportsDir, "atelier-verification-donnees.md"), "utf8"),
      readFile(resolve(reportsDir, "atelier-verification-donnees.geojson"), "utf8"),
    ]);

    expect(html).toContain('<html lang="fr">');
    expect(html).toContain("Château-Landon");
    expect(html).toContain("77099");
    expect(html).toContain("TO_CONFIRM");
    expect(html).toContain("<svg ");
    expect(html).not.toMatch(/https?:\/\/|fonts\.googleapis|<script/i);

    expect(md).toContain("# Atelier de vérification des données — Château-Landon");
    expect(md).toContain("Rues en sens unique");
    expect(md).toContain("Adresses BAN non rattachées");

    const geo = JSON.parse(geoText) as { type: string; features: unknown[] };
    expect(geo.type).toBe("FeatureCollection");
    expect(geo.features.length).toBeGreaterThan(50);
  });
});
