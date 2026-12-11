/**
 * T-03: Fetch OpenStreetMap road network, turn restrictions, sensitive places,
 * residential landuse polygons, and commune administrative boundary via Overpass API
 * (with Geofabrik fallback support).
 *
 * Implements REQ-NET-01 and REQ-NET-02.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expandBboxByKm } from "./geo.js";
import type {
  Bbox,
  CommuneBoundaryGeoJson,
  CommuneConfig,
  GeoJsonPolygonGeometry,
  MultiPolygonCoords,
  OsmRawData,
  OsmRelationElement,
  PolygonRings,
} from "./types.js";

export const DEFAULT_OVERPASS_ENDPOINTS: readonly string[] = [
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://z.overpass-api.de/api/interpreter",
  "https://overpass.osm.jp/api/interpreter",
];

/**
 * Highway regex matching REQ-NET-02 and technical-architecture.md §4.
 */
export const OVERPASS_HIGHWAY_REGEX =
  "^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)(_link)?$";

/**
 * Build Overpass QL query to retrieve the commune administrative boundary by INSEE code.
 */
export function buildCommuneBoundaryQuery(insee: string): string {
  return [
    "[out:json][timeout:60];",
    `relation["ref:INSEE"="${insee}"]["boundary"="administrative"];`,
    "out geom;",
  ].join("\n");
}

/**
 * Build Overpass QL query for roads, turn restrictions, sensitive places, and residential areas
 * inside the study-area bounding box (commune bbox + bufferKm).
 * Note: Overpass bbox order is (south, west, north, east) = (minLat, minLon, maxLat, maxLon).
 */
export function buildStudyAreaQuery(studyBbox: Bbox): string {
  const [minLon, minLat, maxLon, maxLat] = studyBbox;
  const b = `${minLat},${minLon},${maxLat},${maxLon}`;
  return [
    "[out:json][timeout:120];",
    "(",
    `  way["highway"~"${OVERPASS_HIGHWAY_REGEX}"](${b});`,
    `  relation["type"="restriction"](${b});`,
    `  nwr["amenity"~"^(school|doctors|pharmacy|townhall)$"](${b});`,
    `  nwr["social_facility"="nursing_home"](${b});`,
    `  node["highway"="bus_stop"](${b});`,
    `  way["landuse"="residential"](${b});`,
    `  relation["landuse"="residential"](${b});`,
    ");",
    "(._;>;);",
    "out body;",
  ].join("\n");
}

/**
 * Geofabrik fallback configuration and osmium CLI command generator
 * (technical-architecture.md §4).
 */
export type GeofabrikFallbackPlan = {
  regionUrl: string;
  osmiumExtractArgs: string[];
  description: string;
};

export function buildGeofabrikFallbackPlan(
  studyBbox: Bbox,
  outputPath: string,
  regionUrl = "https://download.geofabrik.de/europe/france/ile-de-france-latest.osm.pbf",
): GeofabrikFallbackPlan {
  const [minLon, minLat, maxLon, maxLat] = studyBbox;
  const bboxArg = `${minLon},${minLat},${maxLon},${maxLat}`;
  return {
    regionUrl,
    osmiumExtractArgs: [
      "osmium",
      "extract",
      "-b",
      bboxArg,
      "ile-de-france-latest.osm.pbf",
      "-o",
      outputPath,
    ],
    description: `Download ${regionUrl}, clip with osmium extract -b ${bboxArg}, and pass --source=file --input=<clipped.osm.json>.`,
  };
}

function coordKey(c: [number, number]): string {
  return `${c[0].toFixed(7)},${c[1].toFixed(7)}`;
}

/**
 * Stitch unordered OSM relation member way segments into closed linear rings.
 */
export function stitchSegmentsToRings(
  segments: readonly [number, number][][],
): [number, number][][] {
  const remaining = segments
    .filter((seg) => seg.length >= 2)
    .map((seg) => seg.map((pt): [number, number] => [pt[0], pt[1]]));

  const rings: [number, number][][] = [];

  while (remaining.length > 0) {
    const current = remaining.shift();
    if (!current) break;
    let progressed = true;

    while (progressed) {
      progressed = false;
      const start = current[0];
      const end = current[current.length - 1];
      if (!start || !end) break;
      if (current.length >= 4 && coordKey(start) === coordKey(end)) {
        break;
      }

      const endKey = coordKey(end);
      const startKey = coordKey(start);

      for (let i = 0; i < remaining.length; i++) {
        const cand = remaining[i];
        if (!cand) continue;
        const cStart = cand[0];
        const cEnd = cand[cand.length - 1];
        if (!cStart || !cEnd) continue;
        const cStartKey = coordKey(cStart);
        const cEndKey = coordKey(cEnd);

        if (cStartKey === endKey) {
          current.push(...cand.slice(1));
          remaining.splice(i, 1);
          progressed = true;
          break;
        }
        if (cEndKey === endKey) {
          const rev = [...cand].reverse();
          current.push(...rev.slice(1));
          remaining.splice(i, 1);
          progressed = true;
          break;
        }
        if (cEndKey === startKey) {
          current.unshift(...cand.slice(0, -1));
          remaining.splice(i, 1);
          progressed = true;
          break;
        }
        if (cStartKey === startKey) {
          const rev = [...cand].reverse();
          current.unshift(...rev.slice(0, -1));
          remaining.splice(i, 1);
          progressed = true;
          break;
        }
      }
    }

    if (current.length >= 3) {
      const first = current[0];
      const last = current[current.length - 1];
      if (first && last && coordKey(first) !== coordKey(last)) {
        current.push([first[0], first[1]]);
      }
      rings.push(current);
    }
  }

  return rings;
}

/**
 * Extract a CommuneBoundaryGeoJson feature from an Overpass `out geom` response
 * for an administrative boundary relation.
 */
export function extractCommuneBoundaryFromOverpass(
  raw: OsmRawData,
  config: Pick<CommuneConfig, "name" | "insee" | "bufferKm">,
): CommuneBoundaryGeoJson {
  const relation = raw.elements.find(
    (el): el is OsmRelationElement =>
      el.type === "relation" &&
      el.tags?.["boundary"] === "administrative" &&
      el.tags?.["ref:INSEE"] === config.insee,
  );

  if (!relation) {
    throw new Error(
      `Commune administrative boundary relation with ref:INSEE="${config.insee}" not found in Overpass response.`,
    );
  }

  const outerSegments: [number, number][][] = [];
  const innerSegments: [number, number][][] = [];

  for (const member of relation.members) {
    if (member.type !== "way" || !member.geometry || member.geometry.length < 2) continue;
    const coords = member.geometry.map((pt): [number, number] => [pt.lon, pt.lat]);
    if (member.role === "inner") {
      innerSegments.push(coords);
    } else {
      outerSegments.push(coords);
    }
  }

  const outerRings = stitchSegmentsToRings(outerSegments);
  const innerRings = stitchSegmentsToRings(innerSegments);

  if (outerRings.length === 0) {
    throw new Error(
      `No outer boundary rings could be reconstructed for commune ${config.name} (${config.insee}).`,
    );
  }

  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const ring of outerRings) {
    for (const [lon, lat] of ring) {
      if (lon < minLon) minLon = lon;
      if (lat < minLat) minLat = lat;
      if (lon > maxLon) maxLon = lon;
      if (lat > maxLat) maxLat = lat;
    }
  }

  const bbox: Bbox = [
    Math.round(minLon * 1e6) / 1e6,
    Math.round(minLat * 1e6) / 1e6,
    Math.round(maxLon * 1e6) / 1e6,
    Math.round(maxLat * 1e6) / 1e6,
  ];
  const studyBbox = expandBboxByKm(bbox, config.bufferKm);

  let geometry: GeoJsonPolygonGeometry;
  if (outerRings.length === 1 && outerRings[0]) {
    const poly: PolygonRings = [outerRings[0], ...innerRings];
    geometry = { type: "Polygon", coordinates: poly };
  } else {
    const multi: MultiPolygonCoords = outerRings.map((ring, idx) =>
      idx === 0 ? [ring, ...innerRings] : [ring],
    );
    geometry = { type: "MultiPolygon", coordinates: multi };
  }

  return {
    type: "Feature",
    properties: {
      name: relation.tags?.["name"] ?? config.name,
      insee: config.insee,
      bbox,
      studyBbox,
      bufferKm: config.bufferKm,
      osmRelationId: relation.id,
    },
    geometry,
  };
}

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Execute an Overpass QL query against a list of endpoints with retry/fallback.
 */
export async function queryOverpass(
  query: string,
  options?: {
    endpoints?: readonly string[];
    fetchFn?: FetchFn;
    userAgent?: string;
    retryDelayMs?: number;
  },
): Promise<OsmRawData> {
  const endpoints = options?.endpoints ?? DEFAULT_OVERPASS_ENDPOINTS;
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const userAgent =
    options?.userAgent ?? "Deviation-Chateau-Landon/0.1 (Mairie de Chateau-Landon; OpenStreetMap)";
  const retryDelayMs = options?.retryDelayMs ?? 1500;

  const errors: string[] = [];

  for (const endpoint of endpoints) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const body = `data=${encodeURIComponent(query)}`;
        const response = await fetchFn(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            Accept: "application/json",
            "User-Agent": userAgent,
          },
          body,
        });

        if (!response.ok) {
          const text = await response.text().catch(() => "");
          errors.push(
            `${endpoint} (attempt ${attempt}): HTTP ${response.status} ${text.slice(0, 160)}`,
          );
          if (response.status === 429 || response.status >= 500) {
            await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
            continue;
          }
          break;
        }

        const data = (await response.json()) as OsmRawData;
        if (!Array.isArray(data.elements)) {
          errors.push(`${endpoint}: response missing elements array`);
          break;
        }
        return data;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        errors.push(`${endpoint} (attempt ${attempt}): ${message}`);
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
      }
    }
  }

  throw new Error(`Overpass query failed on all endpoints:\n${errors.join("\n")}`);
}

export type FetchOsmOptions = {
  config: CommuneConfig;
  rawOsmPath: string;
  boundaryGeoJsonPath: string;
  source?: "overpass" | "geofabrik-file";
  localOsmJsonPath?: string;
  localBoundaryPath?: string;
  endpoints?: readonly string[];
  fetchFn?: FetchFn;
};

export type FetchOsmResult = {
  boundary: CommuneBoundaryGeoJson;
  osmElementCount: number;
  osmTimestamp: string;
  studyBbox: Bbox;
  communeBbox: Bbox;
};

/**
 * Full T-03 OSM fetch step: fetches commune boundary + buffered study-area network,
 * or loads a pre-clipped Geofabrik JSON extract when `source === "geofabrik-file"`.
 */
export async function fetchOsmData(options: FetchOsmOptions): Promise<FetchOsmResult> {
  const { config, rawOsmPath, boundaryGeoJsonPath } = options;

  let boundary: CommuneBoundaryGeoJson;
  let osmData: OsmRawData;

  if (options.source === "geofabrik-file") {
    if (!options.localOsmJsonPath || !options.localBoundaryPath) {
      throw new Error(
        "Geofabrik file mode requires both localOsmJsonPath and localBoundaryPath.",
      );
    }
    const boundaryRaw = await readFile(options.localBoundaryPath, "utf8");
    boundary = JSON.parse(boundaryRaw) as CommuneBoundaryGeoJson;
    const osmRaw = await readFile(options.localOsmJsonPath, "utf8");
    osmData = JSON.parse(osmRaw) as OsmRawData;
    osmData.communeBbox = boundary.properties.bbox;
    osmData.studyBbox = boundary.properties.studyBbox;
  } else {
    const boundaryQuery = buildCommuneBoundaryQuery(config.insee);
    try {
      const boundaryOverpass = await queryOverpass(boundaryQuery, {
        endpoints: options.endpoints,
        fetchFn: options.fetchFn,
      });
      boundary = extractCommuneBoundaryFromOverpass(boundaryOverpass, config);
    } catch (overpassBoundaryErr) {
      // Fallback to official French geo.api.gouv.fr commune contour if Overpass boundary lookup fails
      const fetchFn = options.fetchFn ?? globalThis.fetch;
      const geoUrl = `https://geo.api.gouv.fr/communes/${encodeURIComponent(config.insee)}?fields=nom,code,contour&format=geojson&geometry=contour`;
      const res = await fetchFn(geoUrl, {
        headers: {
          Accept: "application/geo+json, application/json",
          "User-Agent": "Deviation-Chateau-Landon/0.1 (Mairie de Chateau-Landon)",
        },
      });
      if (!res.ok) {
        throw overpassBoundaryErr;
      }
      const feature = (await res.json()) as {
        properties?: { nom?: string; code?: string };
        geometry?: GeoJsonPolygonGeometry;
      };
      if (!feature.geometry) {
        throw overpassBoundaryErr;
      }
      let minLon = Infinity;
      let minLat = Infinity;
      let maxLon = -Infinity;
      let maxLat = -Infinity;
      const allRings =
        feature.geometry.type === "Polygon"
          ? feature.geometry.coordinates
          : feature.geometry.coordinates.flat();
      for (const ring of allRings) {
        for (const [lon, lat] of ring) {
          if (lon < minLon) minLon = lon;
          if (lat < minLat) minLat = lat;
          if (lon > maxLon) maxLon = lon;
          if (lat > maxLat) maxLat = lat;
        }
      }
      const bbox: Bbox = [
        Math.round(minLon * 1e6) / 1e6,
        Math.round(minLat * 1e6) / 1e6,
        Math.round(maxLon * 1e6) / 1e6,
        Math.round(maxLat * 1e6) / 1e6,
      ];
      boundary = {
        type: "Feature",
        properties: {
          name: feature.properties?.nom ?? config.name,
          insee: config.insee,
          bbox,
          studyBbox: expandBboxByKm(bbox, config.bufferKm),
          bufferKm: config.bufferKm,
        },
        geometry: feature.geometry,
      };
    }

    const studyQuery = buildStudyAreaQuery(boundary.properties.studyBbox);
    osmData = await queryOverpass(studyQuery, {
      endpoints: options.endpoints,
      fetchFn: options.fetchFn,
    });
    osmData.communeBbox = boundary.properties.bbox;
    osmData.studyBbox = boundary.properties.studyBbox;
  }

  await mkdir(dirname(rawOsmPath), { recursive: true });
  await mkdir(dirname(boundaryGeoJsonPath), { recursive: true });

  await writeFile(boundaryGeoJsonPath, JSON.stringify(boundary, null, 2), "utf8");
  await writeFile(rawOsmPath, JSON.stringify(osmData), "utf8");

  return {
    boundary,
    osmElementCount: osmData.elements.length,
    osmTimestamp: osmData.osm3s?.timestamp_osm_base ?? new Date().toISOString(),
    studyBbox: boundary.properties.studyBbox,
    communeBbox: boundary.properties.bbox,
  };
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isEntrypoint) {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const config = JSON.parse(
    await readFile(resolve(repoRoot, "config/commune.json"), "utf8"),
  ) as CommuneConfig;
  const sourceArg = process.argv.find((a) => a.startsWith("--source="))?.split("=")[1];
  const localOsmJsonPath = process.argv.find((a) => a.startsWith("--osm="))?.split("=")[1];
  const localBoundaryPath = process.argv.find((a) => a.startsWith("--boundary="))?.split("=")[1];

  fetchOsmData({
    config,
    rawOsmPath: resolve(repoRoot, "pipeline/raw/osm.json"),
    boundaryGeoJsonPath: resolve(repoRoot, "pipeline/raw/commune-boundary.geojson"),
    source: sourceArg === "geofabrik-file" ? "geofabrik-file" : "overpass",
    localOsmJsonPath,
    localBoundaryPath,
  })
    .then((res) => {
      console.log(
        `[fetch-osm] Saved ${res.osmElementCount} OSM elements (timestamp ${res.osmTimestamp}), studyBbox=${JSON.stringify(res.studyBbox)}`,
      );
    })
    .catch((err: unknown) => {
      console.error(err);
      process.exitCode = 1;
    });
}
