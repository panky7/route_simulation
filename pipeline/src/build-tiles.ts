/**
 * T-07: Build a self-hosted, valid PMTiles v3 vector-tile basemap for Château-Landon + 3 km
 * (`apps/web/static/tiles/chateau-landon.pmtiles`, budget < 15 MB per technical-architecture.md §9).
 *
 * Vector layers emitted (matching `apps/web/src/lib/map/style.ts` and `specs/design.md` §3.1 & §4):
 * - `landuse`: residential built-up tint (#E1E5E1), woods/forests/parks (#DCE3D8)
 * - `water`: Le Loing, Canal du Loing, rivers, streams, ponds (#BCD3DD)
 * - `buildings`: building footprints inside the study area (#DADFDB)
 * - `roads`: drivable roads with class/name/ref/oneway attributes
 * - `places`: commune, hamlets, neighbourhoods, and townhall labels
 *
 * Implements REQ-PUB-06 and REQ-NFR-06.
 */

import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import geojsonvt from "geojson-vt";
import vtpbf from "vt-pbf";
import { indexOsmNodes } from "./build-network.js";
import { queryOverpass } from "./fetch-osm.js";
import { parseHighwayClass } from "./parse-tags.js";
import { buildPmtilesV3Archive, type TileInput } from "./pmtiles-writer.js";
import type {
  Bbox,
  CommuneBoundaryGeoJson,
  CommuneConfig,
  OsmRawData,
  OsmWayElement,
} from "./types.js";

export const PMTILES_BUDGET_BYTES = 15 * 1024 * 1024;
export const DEFAULT_MIN_ZOOM = 10;
export const DEFAULT_MAX_ZOOM = 15;

type GeoJsonGeometry =
  | { type: "Point"; coordinates: [number, number] }
  | { type: "LineString"; coordinates: [number, number][] }
  | { type: "Polygon"; coordinates: [number, number][][] };

type GeoJsonFeature = {
  type: "Feature";
  properties: Record<string, string | number | boolean>;
  geometry: GeoJsonGeometry;
};

type GeoJsonFeatureCollection = {
  type: "FeatureCollection";
  features: GeoJsonFeature[];
};

export type BasemapLayerCollections = {
  landuse: GeoJsonFeatureCollection;
  water: GeoJsonFeatureCollection;
  buildings: GeoJsonFeatureCollection;
  roads: GeoJsonFeatureCollection;
  places: GeoJsonFeatureCollection;
};

/**
 * Build Overpass QL query for basemap polygons & features (water, waterways, woods/forests,
 * parks, buildings inside commune + margin, and place labels).
 */
export function buildBasemapOverpassQuery(studyBbox: Bbox, communeBbox: Bbox): string {
  const [sMinLon, sMinLat, sMaxLon, sMaxLat] = studyBbox;
  const sb = `${sMinLat},${sMinLon},${sMaxLat},${sMaxLon}`;
  // Fetch buildings slightly beyond commune boundary (+~1 km) to keep tiles crisp and compact
  const [cMinLon, cMinLat, cMaxLon, cMaxLat] = communeBbox;
  const cb = `${(cMinLat - 0.012).toFixed(6)},${(cMinLon - 0.016).toFixed(6)},${(cMaxLat + 0.012).toFixed(6)},${(cMaxLon + 0.016).toFixed(6)}`;

  return [
    "[out:json][timeout:120];",
    "(",
    `  way["natural"="water"](${sb});`,
    `  way["waterway"~"^(river|canal|stream|riverbank)$"](${sb});`,
    `  way["natural"="wood"](${sb});`,
    `  way["landuse"~"^(forest|wood|meadow|orchard|village_green|reservoir)$"](${sb});`,
    `  way["leisure"="park"](${sb});`,
    `  way["building"](${cb});`,
    `  node["place"~"^(town|village|hamlet|suburb|quarter|neighbourhood|locality)$"](${sb});`,
    ");",
    "(._;>;);",
    "out body;",
  ].join("\n");
}

function isClosedWay(way: OsmWayElement): boolean {
  return way.nodes.length >= 4 && way.nodes[0] === way.nodes[way.nodes.length - 1];
}

function wayCoordinates(
  way: OsmWayElement,
  nodeCoords: Map<number, [number, number]>,
): [number, number][] {
  const coords: [number, number][] = [];
  for (const nid of way.nodes) {
    const pt = nodeCoords.get(nid);
    if (pt) coords.push(pt);
  }
  return coords;
}

/**
 * Convert raw OSM road data and optional basemap OSM data into the 5 GeoJSON layer collections.
 */
export function buildBasemapFeatureCollections(
  roadsOsm: OsmRawData,
  basemapOsm?: OsmRawData,
): BasemapLayerCollections {
  const landuse: GeoJsonFeature[] = [];
  const water: GeoJsonFeature[] = [];
  const buildings: GeoJsonFeature[] = [];
  const roads: GeoJsonFeature[] = [];
  const places: GeoJsonFeature[] = [];

  const seenWayIds = new Set<number>();
  const seenPlaceIds = new Set<number>();

  const processOsm = (osm: OsmRawData): void => {
    const nodeCoords = indexOsmNodes(osm.elements);

    for (const el of osm.elements) {
      if (el.type === "node") {
        const tags = el.tags;
        if (!tags) continue;
        const placeTag = tags["place"]?.trim().toLowerCase();
        const name = tags["name"]?.trim();
        if (placeTag && name && !seenPlaceIds.has(el.id)) {
          seenPlaceIds.add(el.id);
          places.push({
            type: "Feature",
            properties: { kind: placeTag, name },
            geometry: { type: "Point", coordinates: [el.lon, el.lat] },
          });
        }
        continue;
      }

      if (el.type !== "way" || !el.tags) continue;
      if (seenWayIds.has(el.id)) continue;

      const tags = el.tags;
      const coords = wayCoordinates(el, nodeCoords);
      if (coords.length < 2) continue;

      // 1. Roads
      const hwClass = parseHighwayClass(tags["highway"]);
      if (hwClass) {
        seenWayIds.add(el.id);
        const props: Record<string, string | number | boolean> = {
          class: hwClass,
          major:
            hwClass === "motorway" ||
            hwClass === "trunk" ||
            hwClass === "primary" ||
            hwClass === "secondary" ||
            hwClass === "tertiary",
        };
        if (tags["name"]?.trim()) props["name"] = tags["name"].trim();
        if (tags["ref"]?.trim()) props["ref"] = tags["ref"].trim();
        if (tags["oneway"]?.trim()) props["oneway"] = tags["oneway"].trim();
        roads.push({
          type: "Feature",
          properties: props,
          geometry: { type: "LineString", coordinates: coords },
        });
        continue;
      }

      const closed = isClosedWay(el) && coords.length >= 4;

      // 2. Buildings
      if (tags["building"] && closed) {
        seenWayIds.add(el.id);
        buildings.push({
          type: "Feature",
          properties: { kind: "building" },
          geometry: { type: "Polygon", coordinates: [coords] },
        });
        continue;
      }

      // 3. Water (polygons and linear waterways)
      const natural = tags["natural"]?.trim().toLowerCase();
      const waterway = tags["waterway"]?.trim().toLowerCase();
      const landuseTag = tags["landuse"]?.trim().toLowerCase();
      const leisureTag = tags["leisure"]?.trim().toLowerCase();

      if (
        (natural === "water" || waterway === "riverbank" || landuseTag === "reservoir") &&
        closed
      ) {
        seenWayIds.add(el.id);
        const props: Record<string, string | number | boolean> = { kind: "water" };
        if (tags["name"]?.trim()) props["name"] = tags["name"].trim();
        water.push({
          type: "Feature",
          properties: props,
          geometry: { type: "Polygon", coordinates: [coords] },
        });
        continue;
      }

      if (waterway === "river" || waterway === "canal" || waterway === "stream") {
        seenWayIds.add(el.id);
        const props: Record<string, string | number | boolean> = { kind: waterway };
        if (tags["name"]?.trim()) props["name"] = tags["name"].trim();
        water.push({
          type: "Feature",
          properties: props,
          geometry: { type: "LineString", coordinates: coords },
        });
        continue;
      }

      // 4. Landuse (residential built-up tint & woods/parks)
      if (closed) {
        if (landuseTag === "residential") {
          seenWayIds.add(el.id);
          landuse.push({
            type: "Feature",
            properties: { kind: "residential" },
            geometry: { type: "Polygon", coordinates: [coords] },
          });
          continue;
        }
        if (
          natural === "wood" ||
          landuseTag === "forest" ||
          landuseTag === "wood" ||
          landuseTag === "village_green" ||
          leisureTag === "park"
        ) {
          seenWayIds.add(el.id);
          landuse.push({
            type: "Feature",
            properties: { kind: "wood" },
            geometry: { type: "Polygon", coordinates: [coords] },
          });
          continue;
        }
      }
    }
  };

  processOsm(roadsOsm);
  if (basemapOsm) {
    processOsm(basemapOsm);
  }

  return {
    landuse: { type: "FeatureCollection", features: landuse },
    water: { type: "FeatureCollection", features: water },
    buildings: { type: "FeatureCollection", features: buildings },
    roads: { type: "FeatureCollection", features: roads },
    places: { type: "FeatureCollection", features: places },
  };
}

function lonToTileX(lon: number, zoom: number): number {
  return Math.floor(((lon + 180) / 360) * Math.pow(2, zoom));
}

function latToTileY(lat: number, zoom: number): number {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, zoom),
  );
}

type GeojsonVtTile = { features: unknown[] };

type GeojsonVtIndex = {
  getTile: (z: number, x: number, y: number) => GeojsonVtTile | null;
};

type GeojsonVtCtor = new (
  data: GeoJsonFeatureCollection,
  options: Record<string, unknown>,
) => GeojsonVtIndex;

function createVtIndex(
  data: GeoJsonFeatureCollection,
  options: Record<string, unknown>,
): GeojsonVtIndex {
  const Ctor = geojsonvt as unknown as GeojsonVtCtor;
  return new Ctor(data, options);
}

/**
 * Slice GeoJSON basemap layers into MVT protobuf tiles and pack into a PMTiles v3 binary buffer.
 */
export function buildBasemapPmtilesBuffer(
  collections: BasemapLayerCollections,
  options: {
    bounds: Bbox;
    center: [number, number];
    minZoom?: number;
    maxZoom?: number;
    centerZoom?: number;
    communeName?: string;
  },
): { buffer: Buffer; tileCount: number } {
  const minZoom = options.minZoom ?? DEFAULT_MIN_ZOOM;
  const maxZoom = options.maxZoom ?? DEFAULT_MAX_ZOOM;
  const centerZoom = options.centerZoom ?? 14;

  // Build geojson-vt tile indices for every vector layer
  const vtOptions = {
    maxZoom,
    indexMaxZoom: maxZoom,
    indexMaxPoints: 0,
    tolerance: 3,
    extent: 4096,
    buffer: 64,
  };

  const indices = {
    landuse: createVtIndex(collections.landuse, vtOptions),
    water: createVtIndex(collections.water, vtOptions),
    buildings: createVtIndex(collections.buildings, { ...vtOptions, tolerance: 5 }),
    roads: createVtIndex(collections.roads, vtOptions),
    places: createVtIndex(collections.places, vtOptions),
  };

  const tiles: TileInput[] = [];
  const [minLon, minLat, maxLon, maxLat] = options.bounds;

  for (let z = minZoom; z <= maxZoom; z++) {
    const xMin = lonToTileX(minLon, z);
    const xMax = lonToTileX(maxLon, z);
    const yMin = latToTileY(maxLat, z);
    const yMax = latToTileY(minLat, z);

    for (let x = xMin; x <= xMax; x++) {
      for (let y = yMin; y <= yMax; y++) {
        const layers: Record<string, GeojsonVtTile> = {};
        let hasFeatures = false;

        const lu = indices.landuse.getTile(z, x, y);
        if (lu && lu.features.length > 0) {
          layers["landuse"] = lu;
          hasFeatures = true;
        }
        const wt = indices.water.getTile(z, x, y);
        if (wt && wt.features.length > 0) {
          layers["water"] = wt;
          hasFeatures = true;
        }
        // Only emit building polygons at z >= 13 so low zooms stay fast & lightweight
        if (z >= 13) {
          const bld = indices.buildings.getTile(z, x, y);
          if (bld && bld.features.length > 0) {
            layers["buildings"] = bld;
            hasFeatures = true;
          }
        }
        const rd = indices.roads.getTile(z, x, y);
        if (rd && rd.features.length > 0) {
          layers["roads"] = rd;
          hasFeatures = true;
        }
        const pl = indices.places.getTile(z, x, y);
        if (pl && pl.features.length > 0) {
          layers["places"] = pl;
          hasFeatures = true;
        }

        if (!hasFeatures) continue;

        const mvt = vtpbf.fromGeojsonVt(layers, { version: 2 });
        tiles.push({ z, x, y, mvt });
      }
    }
  }

  const buffer = buildPmtilesV3Archive(tiles, {
    minZoom,
    maxZoom,
    bounds: options.bounds,
    center: options.center,
    centerZoom,
    metadata: {
      name: `${options.communeName ?? "Château-Landon"} — Déviation`,
      attribution: "© les contributeurs d'OpenStreetMap",
      type: "baselayer",
      format: "pbf",
      vector_layers: [
        { id: "landuse", minzoom: minZoom, maxzoom: maxZoom, fields: { kind: "String" } },
        {
          id: "water",
          minzoom: minZoom,
          maxzoom: maxZoom,
          fields: { kind: "String", name: "String" },
        },
        {
          id: "buildings",
          minzoom: Math.max(13, minZoom),
          maxzoom: maxZoom,
          fields: { kind: "String" },
        },
        {
          id: "roads",
          minzoom: minZoom,
          maxzoom: maxZoom,
          fields: { class: "String", major: "Boolean", name: "String", ref: "String" },
        },
        {
          id: "places",
          minzoom: minZoom,
          maxzoom: maxZoom,
          fields: { kind: "String", name: "String" },
        },
      ],
    },
  });

  if (buffer.byteLength >= PMTILES_BUDGET_BYTES) {
    throw new Error(
      `PMTiles archive (${(buffer.byteLength / (1024 * 1024)).toFixed(2)} MB) exceeds 15 MB budget (technical-architecture.md §9).`,
    );
  }

  return { buffer, tileCount: tiles.length };
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function runBuildTiles(options: {
  repoRoot: string;
  fetchBasemap?: boolean;
}): Promise<{
  outputPath: string;
  sizeBytes: number;
  tileCount: number;
  layerCounts: Record<keyof BasemapLayerCollections, number>;
}> {
  const { repoRoot } = options;
  const config = JSON.parse(
    await readFile(resolve(repoRoot, "config/commune.json"), "utf8"),
  ) as CommuneConfig;
  const boundary = JSON.parse(
    await readFile(resolve(repoRoot, "pipeline/raw/commune-boundary.geojson"), "utf8"),
  ) as CommuneBoundaryGeoJson;
  const roadsOsm = JSON.parse(
    await readFile(resolve(repoRoot, "pipeline/raw/osm.json"), "utf8"),
  ) as OsmRawData;

  const basemapOsmPath = resolve(repoRoot, "pipeline/raw/osm-basemap.json");
  let basemapOsm: OsmRawData | undefined;

  if (options.fetchBasemap) {
    console.log("[build-tiles] Fetching OSM basemap layers (water, woods, buildings, places)...");
    const query = buildBasemapOverpassQuery(
      boundary.properties.studyBbox,
      boundary.properties.bbox,
    );
    basemapOsm = await queryOverpass(query);
    await mkdir(dirname(basemapOsmPath), { recursive: true });
    await writeFile(basemapOsmPath, JSON.stringify(basemapOsm), "utf8");
    console.log(`[build-tiles] Saved ${basemapOsm.elements.length} basemap OSM elements.`);
  } else if (await fileExists(basemapOsmPath)) {
    basemapOsm = JSON.parse(await readFile(basemapOsmPath, "utf8")) as OsmRawData;
  }

  const collections = buildBasemapFeatureCollections(roadsOsm, basemapOsm);
  const cBbox = boundary.properties.bbox;
  const center: [number, number] = [(cBbox[0] + cBbox[2]) / 2, (cBbox[1] + cBbox[3]) / 2];

  const { buffer, tileCount } = buildBasemapPmtilesBuffer(collections, {
    bounds: boundary.properties.studyBbox,
    center,
    communeName: config.name,
  });

  const outputPath = resolve(repoRoot, "apps/web/static/tiles/chateau-landon.pmtiles");
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, buffer);

  return {
    outputPath,
    sizeBytes: buffer.byteLength,
    tileCount,
    layerCounts: {
      landuse: collections.landuse.features.length,
      water: collections.water.features.length,
      buildings: collections.buildings.features.length,
      roads: collections.roads.features.length,
      places: collections.places.features.length,
    },
  };
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isEntrypoint) {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const fetchBasemap = process.argv.includes("--fetch-basemap");

  runBuildTiles({ repoRoot, fetchBasemap })
    .then((res) => {
      console.log(
        `[build-tiles] Wrote ${res.outputPath} (${(res.sizeBytes / 1024).toFixed(1)} KB, ${res.tileCount} tiles)`,
      );
      console.log(`[build-tiles] Layer feature counts: ${JSON.stringify(res.layerCounts)}`);
    })
    .catch((err: unknown) => {
      console.error(err);
      process.exitCode = 1;
    });
}
