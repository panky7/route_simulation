import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  departmentFromInsee,
  fetchBanData,
  filterBanCsvByInsee,
  getBanDepartmentUrls,
} from "../src/fetch-ban.js";
import {
  buildCommuneBoundaryQuery,
  buildGeofabrikFallbackPlan,
  buildStudyAreaQuery,
  extractCommuneBoundaryFromOverpass,
  fetchOsmData,
  stitchSegmentsToRings,
} from "../src/fetch-osm.js";
import { expandBboxByKm, haversineM } from "../src/geo.js";
import type { CommuneConfig, OsmRawData } from "../src/types.js";

const SAMPLE_CONFIG: CommuneConfig = {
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

describe("T-03 fetch-osm and fetch-ban (REQ-NET-01, REQ-NET-09)", () => {
  it("REQ-NET-01 builds Overpass queries for INSEE 77099 and expands bbox by 3 km buffer", () => {
    const boundaryQuery = buildCommuneBoundaryQuery("77099");
    expect(boundaryQuery).toContain('ref:INSEE"="77099');
    expect(boundaryQuery).toContain('"boundary"="administrative"');

    const tightBbox: [number, number, number, number] = [2.67, 48.13, 2.74, 48.17];
    const expanded = expandBboxByKm(tightBbox, 3);
    const northDeltaM = haversineM(2.7, tightBbox[3], 2.7, expanded[3]);
    const eastDeltaM = haversineM(tightBbox[2], 48.15, expanded[2], 48.15);

    expect(northDeltaM).toBeGreaterThan(2950);
    expect(northDeltaM).toBeLessThan(3050);
    expect(eastDeltaM).toBeGreaterThan(2950);
    expect(eastDeltaM).toBeLessThan(3050);

    const studyQuery = buildStudyAreaQuery(expanded);
    expect(studyQuery).toContain(`${expanded[1]},${expanded[0]},${expanded[3]},${expanded[2]}`);
    expect(studyQuery).toContain('relation["type"="restriction"]');
    expect(studyQuery).toContain('way["landuse"="residential"]');
    expect(studyQuery).toContain('social_facility"="nursing_home');
  });

  it("REQ-NET-01 stitches unordered OSM boundary segments and creates Geofabrik fallback plan", () => {
    // 3 unordered segments forming a square ring (with one reversed)
    const segs: [number, number][][] = [
      [
        [2.68, 48.14],
        [2.72, 48.14],
      ],
      [
        [2.72, 48.16],
        [2.68, 48.16],
        [2.68, 48.14],
      ],
      [
        [2.72, 48.16],
        [2.72, 48.14],
      ],
    ];
    const rings = stitchSegmentsToRings(segs);
    expect(rings).toHaveLength(1);
    expect(rings[0]!.length).toBeGreaterThanOrEqual(5);
    expect(rings[0]![0]).toEqual(rings[0]![rings[0]!.length - 1]);

    const overpassResp: OsmRawData = {
      elements: [
        {
          type: "relation",
          id: 99999,
          tags: { boundary: "administrative", "ref:INSEE": "77099", name: "Château-Landon" },
          members: segs.map((s, idx) => ({
            type: "way",
            ref: idx + 1,
            role: "outer",
            geometry: s.map(([lon, lat]) => ({ lon, lat })),
          })),
        },
      ],
    };

    const feature = extractCommuneBoundaryFromOverpass(overpassResp, SAMPLE_CONFIG);
    expect(feature.properties.insee).toBe("77099");
    expect(feature.properties.bufferKm).toBe(3);
    expect(feature.geometry.type).toBe("Polygon");

    const fallback = buildGeofabrikFallbackPlan(
      feature.properties.studyBbox,
      "pipeline/raw/osm.pbf",
    );
    expect(fallback.regionUrl).toContain("ile-de-france-latest.osm.pbf");
    expect(fallback.osmiumExtractArgs).toContain("extract");
  });

  it("REQ-NET-01 fetches OSM boundary and study-area elements reproducibly with mocked Overpass", async () => {
    const dir = await mkdtemp(join(tmpdir(), "deviation-osm-"));
    try {
      const boundaryResp: OsmRawData = {
        osm3s: { timestamp_osm_base: "2026-12-01T00:00:00Z" },
        elements: [
          {
            type: "relation",
            id: 42,
            tags: { boundary: "administrative", "ref:INSEE": "77099", name: "Château-Landon" },
            members: [
              {
                type: "way",
                ref: 1,
                role: "outer",
                geometry: [
                  { lon: 2.68, lat: 48.14 },
                  { lon: 2.72, lat: 48.14 },
                  { lon: 2.72, lat: 48.16 },
                  { lon: 2.68, lat: 48.16 },
                  { lon: 2.68, lat: 48.14 },
                ],
              },
            ],
          },
        ],
      };

      const studyResp: OsmRawData = {
        osm3s: { timestamp_osm_base: "2026-12-01T03:00:00Z" },
        elements: [
          { type: "node", id: 1, lon: 2.7, lat: 48.15 },
          { type: "node", id: 2, lon: 2.702, lat: 48.15 },
          {
            type: "way",
            id: 10,
            nodes: [1, 2],
            tags: { highway: "residential", name: "Rue Test" },
          },
        ],
      };

      let callCount = 0;
      const mockFetch = async (): Promise<Response> => {
        callCount++;
        const payload = callCount === 1 ? boundaryResp : studyResp;
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      };

      const rawOsmPath = join(dir, "osm.json");
      const boundaryGeoJsonPath = join(dir, "commune-boundary.geojson");
      const result = await fetchOsmData({
        config: SAMPLE_CONFIG,
        rawOsmPath,
        boundaryGeoJsonPath,
        endpoints: ["https://overpass.test/api/interpreter"],
        fetchFn: mockFetch,
      });

      expect(callCount).toBe(2);
      expect(result.osmElementCount).toBe(3);
      expect(result.osmTimestamp).toBe("2026-12-01T03:00:00Z");

      const writtenOsm = JSON.parse(await readFile(rawOsmPath, "utf8")) as OsmRawData;
      expect(writtenOsm.studyBbox).toEqual(result.studyBbox);
      expect(writtenOsm.elements).toHaveLength(3);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("REQ-NET-09 derives BAN departmental URL and filters gzipped BAN CSV to INSEE 77099", async () => {
    expect(departmentFromInsee("77099")).toBe("77");
    expect(departmentFromInsee("97105")).toBe("971");
    expect(getBanDepartmentUrls("77099")[0]).toContain("adresses-77.csv.gz");

    const sampleCsv = [
      "id;id_fantoir;numero;rep;nom_voie;code_postal;code_insee;nom_commune;lon;lat",
      "77099_0010_00012;;12;;Rue de la Libération;77570;77099;Château-Landon;2.7012;48.1495",
      "77333_0001_00001;;1;;Rue de Paris;77140;77333;Nemours;2.6950;48.2680",
      "77099_0010_00014_bis;;14;bis;Rue de la Libération;77570;77099;Château-Landon;2.7015;48.1496",
    ].join("\n");

    const filtered = filterBanCsvByInsee(sampleCsv, "77099");
    expect(filtered.rowCount).toBe(2);
    expect(filtered.csv).toContain("77099_0010_00012");
    expect(filtered.csv).not.toContain("77333_0001_00001");

    const dir = await mkdtemp(join(tmpdir(), "deviation-ban-"));
    try {
      const gz = gzipSync(Buffer.from(sampleCsv, "utf8"));
      const mockFetch = async (): Promise<Response> => new Response(gz, { status: 200 });
      const outPath = join(dir, "ban.csv");
      const res = await fetchBanData({
        insee: "77099",
        outputPath: outPath,
        urls: ["https://ban.test/adresses-77.csv.gz"],
        fetchFn: mockFetch,
      });

      expect(res.rowCount).toBe(2);
      const written = await readFile(outPath, "utf8");
      expect(written).toContain("Rue de la Libération");
      expect(written).not.toContain("Nemours");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
