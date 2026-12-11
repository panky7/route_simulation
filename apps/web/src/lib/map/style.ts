/**
 * Self-hosted MapLibre GL JS basemap style for Château-Landon — Déviation.
 *
 * Implements specs/design.md §3.1 (exact stone/slate/river tokens) & §4 (Map style),
 * REQ-PUB-06 (zero third-party requests), and REQ-NFR-06 (OSM attribution).
 */

import type { AddProtocolAction, StyleSpecification } from "maplibre-gl";
import { Protocol } from "pmtiles";

export const OSM_ATTRIBUTION = "© les contributeurs d'OpenStreetMap";

export const CHATEAU_LANDON_CENTER: [number, number] = [2.7014, 48.1496];

export const CHATEAU_LANDON_BOUNDS: [[number, number], [number, number]] = [
  [2.599173, 48.093197],
  [2.796372, 48.204945],
];

/**
 * Exact design tokens from specs/design.md §3.1 (no saturated hues on the basemap).
 */
export const MAP_COLORS = {
  // Basemap derived colours (design.md §3.1)
  land: "#E8EBE8",
  builtUp: "#E1E5E1",
  woods: "#DCE3D8",
  water: "#BCD3DD",
  buildings: "#DADFDB",
  minorRoad: "#FFFFFF",
  minorRoadCasing: "#C9CFCB",
  majorRoad: "#F3F5F2",
  majorRoadCasing: "#AEB6B0",
  // Core interface & overlay tokens (design.md §3.1)
  paper: "#F8F9F7",
  slate: "#1E2A36",
  slate2: "#4A5664",
  slate3: "#8A949E",
  line: "#D2D7D3",
  yellow: "#FFC400",
  red: "#D3122B",
  river: "#2D6A86",
  green: "#2F7A4F",
} as const;

export const BASEMAP_SOURCE_ID = "chateau-landon-basemap";

function normalizeOrigin(origin: string): string {
  return origin.endsWith("/") ? origin.slice(0, -1) : origin;
}

/**
 * Create the custom desaturated stone-grey MapLibre StyleSpecification.
 * All URLs (PMTiles archive and SDF glyphs) are strictly same-origin / self-hosted (REQ-PUB-06).
 */
export function createBasemapStyle(origin = ""): StyleSpecification {
  const base = normalizeOrigin(origin);
  const pmtilesUrl = `pmtiles://${base}/tiles/chateau-landon.pmtiles`;
  const glyphsUrl = `${base}/fonts/glyphs/{fontstack}/{range}.pbf`;

  return {
    version: 8,
    name: "Déviation — Château-Landon",
    center: CHATEAU_LANDON_CENTER,
    zoom: 14,
    glyphs: glyphsUrl,
    sources: {
      [BASEMAP_SOURCE_ID]: {
        type: "vector",
        url: pmtilesUrl,
        attribution: OSM_ATTRIBUTION,
      },
    },
    layers: [
      {
        id: "background",
        type: "background",
        paint: {
          "background-color": MAP_COLORS.land,
        },
      },
      {
        id: "landuse-residential",
        type: "fill",
        source: BASEMAP_SOURCE_ID,
        "source-layer": "landuse",
        filter: ["==", ["get", "kind"], "residential"],
        paint: {
          "fill-color": MAP_COLORS.builtUp,
        },
      },
      {
        id: "landuse-woods",
        type: "fill",
        source: BASEMAP_SOURCE_ID,
        "source-layer": "landuse",
        filter: ["==", ["get", "kind"], "wood"],
        paint: {
          "fill-color": MAP_COLORS.woods,
        },
      },
      {
        id: "water-fill",
        type: "fill",
        source: BASEMAP_SOURCE_ID,
        "source-layer": "water",
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: {
          "fill-color": MAP_COLORS.water,
        },
      },
      {
        id: "water-line",
        type: "line",
        source: BASEMAP_SOURCE_ID,
        "source-layer": "water",
        filter: ["==", ["geometry-type"], "LineString"],
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": MAP_COLORS.water,
          "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            11,
            ["match", ["get", "kind"], ["river", "canal"], 2.5, 1],
            15,
            ["match", ["get", "kind"], ["river", "canal"], 7, 2.5],
          ],
        },
      },
      {
        id: "buildings",
        type: "fill",
        source: BASEMAP_SOURCE_ID,
        "source-layer": "buildings",
        minzoom: 13,
        paint: {
          "fill-color": MAP_COLORS.buildings,
          "fill-outline-color": MAP_COLORS.minorRoadCasing,
        },
      },
      {
        id: "roads-minor-casing",
        type: "line",
        source: BASEMAP_SOURCE_ID,
        "source-layer": "roads",
        filter: ["==", ["get", "major"], false],
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": MAP_COLORS.minorRoadCasing,
          "line-width": ["interpolate", ["linear"], ["zoom"], 11, 1.5, 14, 5, 16, 10],
        },
      },
      {
        id: "roads-minor",
        type: "line",
        source: BASEMAP_SOURCE_ID,
        "source-layer": "roads",
        filter: ["==", ["get", "major"], false],
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": MAP_COLORS.minorRoad,
          "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.8, 14, 3.4, 16, 8],
        },
      },
      {
        id: "roads-major-casing",
        type: "line",
        source: BASEMAP_SOURCE_ID,
        "source-layer": "roads",
        filter: ["==", ["get", "major"], true],
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": MAP_COLORS.majorRoadCasing,
          "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2, 13, 5.5, 15, 9.5, 16, 13],
        },
      },
      {
        id: "roads-major",
        type: "line",
        source: BASEMAP_SOURCE_ID,
        "source-layer": "roads",
        filter: ["==", ["get", "major"], true],
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": MAP_COLORS.majorRoad,
          "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1, 13, 3.5, 15, 7.5, 16, 10.5],
        },
      },
      {
        id: "roads-labels",
        type: "symbol",
        source: BASEMAP_SOURCE_ID,
        "source-layer": "roads",
        minzoom: 13,
        filter: ["has", "name"],
        layout: {
          "symbol-placement": "line",
          "text-field": ["get", "name"],
          "text-font": ["Archivo Condensed"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 13, 11, 16, 13.5],
          "text-max-angle": 35,
          "symbol-spacing": 280,
        },
        paint: {
          "text-color": MAP_COLORS.slate,
          "text-halo-color": MAP_COLORS.paper,
          "text-halo-width": 1.6,
        },
      },
      {
        id: "places-labels",
        type: "symbol",
        source: BASEMAP_SOURCE_ID,
        "source-layer": "places",
        minzoom: 11,
        filter: ["has", "name"],
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Archivo SemiBold"],
          "text-size": ["match", ["get", "kind"], "town", 15, "village", 13, 11.5],
          "text-padding": 4,
        },
        paint: {
          "text-color": MAP_COLORS.slate2,
          "text-halo-color": MAP_COLORS.paper,
          "text-halo-width": 1.8,
        },
      },
    ],
  };
}

let pmtilesProtocolRegistered = false;
let sharedProtocol: Protocol | null = null;

type AddProtocolCapable = {
  addProtocol: (customProtocol: string, loadFn: AddProtocolAction) => void;
};

/**
 * Idempotently register the `pmtiles://` protocol handler with MapLibre GL JS.
 */
export function registerPmtilesProtocol(maplibre: AddProtocolCapable): Protocol {
  if (!sharedProtocol) {
    sharedProtocol = new Protocol();
  }
  if (!pmtilesProtocolRegistered) {
    const protocol = sharedProtocol;
    maplibre.addProtocol("pmtiles", (params, abortController) =>
      protocol.tile(params, abortController),
    );
    pmtilesProtocolRegistered = true;
  }
  return sharedProtocol;
}

/**
 * Inspect a StyleSpecification and return any URLs pointing to an external host
 * (used by REQ-PUB-06 automated tests).
 */
export function collectStyleExternalUrls(
  style: StyleSpecification,
  allowedOrigins: readonly string[] = ["http://localhost", "http://127.0.0.1"],
): string[] {
  const candidates: string[] = [];

  if (typeof style.glyphs === "string") {
    candidates.push(style.glyphs);
  }
  if (typeof style.sprite === "string") {
    candidates.push(style.sprite);
  } else if (Array.isArray(style.sprite)) {
    for (const s of style.sprite) {
      if (typeof s.url === "string") candidates.push(s.url);
    }
  }

  for (const source of Object.values(style.sources)) {
    if ("url" in source && typeof source.url === "string") {
      candidates.push(source.url);
    }
    if ("tiles" in source && Array.isArray(source.tiles)) {
      for (const tileUrl of source.tiles) {
        if (typeof tileUrl === "string") candidates.push(tileUrl);
      }
    }
  }

  const external: string[] = [];
  for (const raw of candidates) {
    const stripped = raw.replace(/^pmtiles:\/\//, "");
    if (!/^https?:\/\//i.test(stripped)) continue;
    const isAllowed = allowedOrigins.some((prefix) =>
      stripped.toLowerCase().startsWith(prefix.toLowerCase()),
    );
    if (!isAllowed) {
      external.push(raw);
    }
  }
  return external;
}
