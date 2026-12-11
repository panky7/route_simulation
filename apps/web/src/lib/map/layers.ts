/**
 * MapLibre overlay sources and layers implementing specs/design.md §4.1 & §4.2.
 *
 * Layer stack (bottom to top over basemap):
 *   gateways -> sensitive places -> unreachable addresses -> local corrections ->
 *   interactive sections (hit + hover) -> HGV warnings ->
 *   detours (casing + yellow core by load index + directional chevrons) ->
 *   closures (selected halo + 45° red/white stripes + barrier end-caps) ->
 *   sign markers (numbered rounded squares).
 */

import type { GeoJSONSource, LayerSpecification, Map as MapLibreMap } from "maplibre-gl";
import { PATTERN_NAMES } from "./patterns.js";
import { MAP_COLORS } from "./style.js";

export const OVERLAY_SOURCE_IDS = {
  sections: "deviation-sections",
  hover: "deviation-hover",
  closures: "deviation-closures",
  closureBarriers: "deviation-closure-barriers",
  detours: "deviation-detours",
  hgvWarnings: "deviation-hgv-warnings",
  corrections: "deviation-corrections",
  unreachable: "deviation-unreachable",
  places: "deviation-places",
  gateways: "deviation-gateways",
  signs: "deviation-signs",
} as const;

export const OVERLAY_LAYER_IDS = {
  gatewaysMarker: "deviation-gateways-marker",
  gatewaysLabel: "deviation-gateways-label",
  placesDisc: "deviation-places-disc",
  unreachableCircles: "deviation-unreachable-circles",
  correctionsLine: "deviation-corrections-line",
  sectionsHit: "deviation-sections-hit",
  sectionsHover: "deviation-sections-hover",
  hgvWarningsLine: "deviation-hgv-warnings-line",
  detoursCasing: "deviation-detours-casing",
  detoursLine: "deviation-detours-line",
  detoursChevrons: "deviation-detours-chevrons",
  closuresSelectedHalo: "deviation-closures-selected-halo",
  closuresLine: "deviation-closures-line",
  closuresBarriers: "deviation-closures-barriers",
  signsMarker: "deviation-signs-marker",
  signsNumber: "deviation-signs-number",
} as const;

export type EmptyFeatureCollection = {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    id?: string | number;
    properties: Record<string, string | number | boolean | null>;
    geometry:
      | { type: "Point"; coordinates: [number, number] }
      | { type: "LineString"; coordinates: [number, number][] }
      | { type: "MultiLineString"; coordinates: [number, number][][] };
  }[];
};

export function emptyFeatureCollection(): EmptyFeatureCollection {
  return { type: "FeatureCollection", features: [] };
}

export type OverlayLayerOptions = {
  /** Print/greyscale mode per design.md §5.7 (pure black slate, 2× stripe density, 40 px chevrons) */
  printMode?: boolean;
};

/**
 * Pure factory returning all MapLibre overlay layer specifications in exact visual stacking order.
 */
export function createOverlayLayerSpecs(options?: OverlayLayerOptions): LayerSpecification[] {
  const printMode = options?.printMode ?? false;
  const slateColor = printMode ? "#000000" : MAP_COLORS.slate;
  const stripePattern = printMode
    ? PATTERN_NAMES.closureStripesPrint
    : PATTERN_NAMES.closureStripes;
  const chevronSpacing = printMode ? 40 : 60;

  return [
    // 1. Gateways (entrées de commune)
    {
      id: OVERLAY_LAYER_IDS.gatewaysMarker,
      type: "circle",
      source: OVERLAY_SOURCE_IDS.gateways,
      paint: {
        "circle-radius": 6,
        "circle-color": slateColor,
        "circle-stroke-color": MAP_COLORS.paper,
        "circle-stroke-width": 2,
      },
    },
    {
      id: OVERLAY_LAYER_IDS.gatewaysLabel,
      type: "symbol",
      source: OVERLAY_SOURCE_IDS.gateways,
      layout: {
        "text-field": ["get", "name"],
        "text-font": ["Archivo Condensed"],
        "text-size": 12,
        "text-offset": [0, 1.3],
        "text-anchor": "top",
      },
      paint: {
        "text-color": slateColor,
        "text-halo-color": MAP_COLORS.paper,
        "text-halo-width": 1.6,
      },
    },
    // 2. Sensitive places (white disc, slate border, red ring when flagged)
    {
      id: OVERLAY_LAYER_IDS.placesDisc,
      type: "circle",
      source: OVERLAY_SOURCE_IDS.places,
      paint: {
        "circle-radius": 7,
        "circle-color": "#FFFFFF",
        "circle-stroke-color": [
          "case",
          ["==", ["get", "flagged"], true],
          MAP_COLORS.red,
          slateColor,
        ],
        "circle-stroke-width": ["case", ["==", ["get", "flagged"], true], 3, 1.8],
      },
    },
    // 3. Unreachable addresses (small red hollow circles)
    {
      id: OVERLAY_LAYER_IDS.unreachableCircles,
      type: "circle",
      source: OVERLAY_SOURCE_IDS.unreachable,
      paint: {
        "circle-radius": 5,
        "circle-color": MAP_COLORS.paper,
        "circle-stroke-color": MAP_COLORS.red,
        "circle-stroke-width": 2.2,
      },
    },
    // 4. Local corrections (river-blue dotted line)
    {
      id: OVERLAY_LAYER_IDS.correctionsLine,
      type: "line",
      source: OVERLAY_SOURCE_IDS.corrections,
      paint: {
        "line-color": MAP_COLORS.river,
        "line-width": 3,
        "line-dasharray": [1, 2],
        "line-offset": 5,
      },
    },
    // 5. Interactive street sections hit target (transparent, clickable in closure mode)
    {
      id: OVERLAY_LAYER_IDS.sectionsHit,
      type: "line",
      source: OVERLAY_SOURCE_IDS.sections,
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": MAP_COLORS.river,
        "line-opacity": 0.01,
        "line-width": 14,
      },
    },
    // 6. Hover highlight (6 px river-blue outline per design.md §4.2)
    {
      id: OVERLAY_LAYER_IDS.sectionsHover,
      type: "line",
      source: OVERLAY_SOURCE_IDS.hover,
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": MAP_COLORS.river,
        "line-width": 6,
        "line-opacity": 0.85,
      },
    },
    // 7. Heavy-vehicle warnings (slate dashed outline)
    {
      id: OVERLAY_LAYER_IDS.hgvWarningsLine,
      type: "line",
      source: OVERLAY_SOURCE_IDS.hgvWarnings,
      paint: {
        "line-color": slateColor,
        "line-width": 13,
        "line-dasharray": [3, 2],
        "line-opacity": 0.85,
      },
    },
    // 8. Detours — slate casing (+4 px around core for 2 px casing each side)
    {
      id: OVERLAY_LAYER_IDS.detoursCasing,
      type: "line",
      source: OVERLAY_SOURCE_IDS.detours,
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": slateColor,
        "line-width": ["match", ["get", "level"], "fort", 15, "moyen", 12, 9],
        "line-opacity": ["coalesce", ["get", "opacity"], 1],
      },
    },
    // 8b. Detours — yellow core (faible 5 px, moyen 8 px, fort 11 px per design.md §4.1)
    {
      id: OVERLAY_LAYER_IDS.detoursLine,
      type: "line",
      source: OVERLAY_SOURCE_IDS.detours,
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": MAP_COLORS.yellow,
        "line-width": ["match", ["get", "level"], "fort", 11, "moyen", 8, 5],
        "line-opacity": ["coalesce", ["get", "opacity"], 1],
      },
    },
    // 8c. Detours — directional chevrons every 60 px (40 px in print mode)
    {
      id: OVERLAY_LAYER_IDS.detoursChevrons,
      type: "symbol",
      source: OVERLAY_SOURCE_IDS.detours,
      layout: {
        "symbol-placement": "line",
        "symbol-spacing": chevronSpacing,
        "icon-image": PATTERN_NAMES.detourChevron,
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
        "icon-rotation-alignment": "map",
      },
      paint: {
        "icon-opacity": ["coalesce", ["get", "opacity"], 1],
      },
    },
    // 9. Selected closure river-blue halo (3 px halo, 4 px offset per design.md §4.1)
    {
      id: OVERLAY_LAYER_IDS.closuresSelectedHalo,
      type: "line",
      source: OVERLAY_SOURCE_IDS.closures,
      filter: ["==", ["get", "selected"], true],
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": MAP_COLORS.river,
        "line-width": 18,
        "line-opacity": 0.9,
      },
    },
    // 9b. Closures — 10 px red/white 45° stripes (5 px half-width for one-direction)
    {
      id: OVERLAY_LAYER_IDS.closuresLine,
      type: "line",
      source: OVERLAY_SOURCE_IDS.closures,
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-pattern": stripePattern,
        "line-width": ["case", ["==", ["get", "oneDirection"], true], 5, 10],
        "line-offset": ["case", ["==", ["get", "oneDirection"], true], 3, 0],
      },
    },
    // 9c. Barrier end-cap pictograms
    {
      id: OVERLAY_LAYER_IDS.closuresBarriers,
      type: "symbol",
      source: OVERLAY_SOURCE_IDS.closureBarriers,
      layout: {
        "icon-image": PATTERN_NAMES.barrierIcon,
        "icon-allow-overlap": true,
        "icon-size": 0.9,
      },
    },
    // 10. Sign markers (numbered rounded squares)
    {
      id: OVERLAY_LAYER_IDS.signsMarker,
      type: "symbol",
      source: OVERLAY_SOURCE_IDS.signs,
      layout: {
        "icon-image": [
          "match",
          ["get", "type"],
          "barree",
          PATTERN_NAMES.signBarree,
          "info",
          PATTERN_NAMES.signInfo,
          PATTERN_NAMES.signDeviation,
        ],
        "icon-allow-overlap": true,
      },
    },
    {
      id: OVERLAY_LAYER_IDS.signsNumber,
      type: "symbol",
      source: OVERLAY_SOURCE_IDS.signs,
      layout: {
        "text-field": ["to-string", ["get", "number"]],
        "text-font": ["Archivo SemiBold"],
        "text-size": 11,
        "text-offset": [0, 0.3],
        "text-allow-overlap": true,
      },
      paint: {
        "text-color": slateColor,
      },
    },
  ];
}

/**
 * Add all empty overlay GeoJSON sources and layers to a MapLibre map instance (idempotent).
 */
export function ensureOverlayLayers(map: MapLibreMap, options?: OverlayLayerOptions): void {
  for (const sourceId of Object.values(OVERLAY_SOURCE_IDS)) {
    if (!map.getSource(sourceId)) {
      map.addSource(sourceId, {
        type: "geojson",
        data: emptyFeatureCollection(),
      });
    }
  }

  for (const layer of createOverlayLayerSpecs(options)) {
    if (!map.getLayer(layer.id)) {
      map.addLayer(layer);
    }
  }
}

export type OverlaySourceKey = keyof typeof OVERLAY_SOURCE_IDS;

/**
 * Update one or more overlay GeoJSON sources cleanly.
 */
export function updateOverlayData(
  map: MapLibreMap,
  updates: Partial<Record<OverlaySourceKey, EmptyFeatureCollection>>,
): void {
  for (const [key, fc] of Object.entries(updates) as [
    OverlaySourceKey,
    EmptyFeatureCollection | undefined,
  ][]) {
    if (!fc) continue;
    const sourceId = OVERLAY_SOURCE_IDS[key];
    const source = map.getSource(sourceId) as GeoJSONSource | undefined;
    if (source && typeof source.setData === "function") {
      source.setData(fc);
    }
  }
}
