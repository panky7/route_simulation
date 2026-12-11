/**
 * T-04: Extract sensitive places (lieux sensibles) from OSM data and snap each to the nearest
 * drivable road section.
 *
 * Implements specs/data-model.md §2.3 and specs/technical-architecture.md §4 step 5.
 */

import { indexOsmNodes } from "./build-network.js";
import { pointInGeometry, projectPointOntoPolyline } from "./geo.js";
import { buildDrivableSectionIndex } from "./snap-addresses.js";
import type {
  CommuneBoundaryGeoJson,
  NetworkBuild,
  OsmElement,
  OsmRawData,
  OsmWayElement,
  Place,
  PlaceKind,
} from "./types.js";

const DEFAULT_PLACE_NAMES: Readonly<Record<PlaceKind, string>> = {
  ecole: "École",
  ehpad: "EHPAD",
  medecin: "Cabinet médical",
  pharmacie: "Pharmacie",
  arret_bus: "Arrêt de bus",
  mairie: "Mairie",
  autre: "Lieu sensible",
};

/**
 * Classify OSM tags into a sensitive place kind per technical-architecture.md §4 step 5.
 */
export function classifySensitivePlace(
  tags: Readonly<Record<string, string>> | undefined,
): PlaceKind | null {
  if (!tags) return null;
  const amenity = tags["amenity"]?.trim().toLowerCase();
  const socialFacility = tags["social_facility"]?.trim().toLowerCase();
  const highway = tags["highway"]?.trim().toLowerCase();

  if (amenity === "school") return "ecole";
  if (socialFacility === "nursing_home") return "ehpad";
  if (amenity === "doctors") return "medecin";
  if (amenity === "pharmacy") return "pharmacie";
  if (amenity === "townhall") return "mairie";
  if (highway === "bus_stop") return "arret_bus";
  return null;
}

function computeCentroid(coords: readonly [number, number][]): [number, number] | null {
  if (coords.length === 0) return null;
  let sumLon = 0;
  let sumLat = 0;
  for (const [lon, lat] of coords) {
    sumLon += lon;
    sumLat += lat;
  }
  return [
    Math.round((sumLon / coords.length) * 1e6) / 1e6,
    Math.round((sumLat / coords.length) * 1e6) / 1e6,
  ];
}

function elementCentroid(
  el: OsmElement,
  nodeCoords: Map<number, [number, number]>,
  wayMap: Map<number, OsmWayElement>,
): [number, number] | null {
  if (el.type === "node") {
    return [el.lon, el.lat];
  }
  if (el.type === "way") {
    const pts: [number, number][] = [];
    for (const nid of el.nodes) {
      const pt = nodeCoords.get(nid);
      if (pt) pts.push(pt);
    }
    return computeCentroid(pts);
  }
  // Relation: gather points from member nodes and member ways
  const pts: [number, number][] = [];
  for (const member of el.members) {
    if (member.type === "node") {
      const pt = nodeCoords.get(member.ref);
      if (pt) pts.push(pt);
    } else if (member.type === "way") {
      const w = wayMap.get(member.ref);
      if (w) {
        for (const nid of w.nodes) {
          const pt = nodeCoords.get(nid);
          if (pt) pts.push(pt);
        }
      }
    }
  }
  return computeCentroid(pts);
}

/**
 * Extract OSM sensitive places, optionally restricted to the commune polygon,
 * and snap each to its nearest drivable section.
 */
export function extractSensitivePlaces(
  osm: OsmRawData,
  network: NetworkBuild,
  options?: {
    communeBoundary?: CommuneBoundaryGeoJson;
    communeOnly?: boolean;
  },
): Place[] {
  const nodeCoords = indexOsmNodes(osm.elements);
  const wayMap = new Map<number, OsmWayElement>();
  for (const el of osm.elements) {
    if (el.type === "way") {
      wayMap.set(el.id, el);
    }
  }

  const { index, sections: allIndexed } = buildDrivableSectionIndex(network);
  if (allIndexed.length === 0) return [];

  const communeOnly = options?.communeOnly ?? true;
  const communeBoundary = options?.communeBoundary;

  const places: Place[] = [];
  const seenIds = new Set<string>();

  for (const el of osm.elements) {
    const kind = classifySensitivePlace(el.tags);
    if (!kind) continue;

    const centroid = elementCentroid(el, nodeCoords, wayMap);
    if (!centroid) continue;
    const [lon, lat] = centroid;

    if (communeOnly && communeBoundary && !pointInGeometry(lon, lat, communeBoundary.geometry)) {
      continue;
    }

    const prefix = el.type === "node" ? "n" : el.type === "way" ? "w" : "r";
    const id = `osm:${prefix}${el.id}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    // Find nearest drivable section (first via spatial grid, then global fallback)
    let candidates = Array.from(index.queryPoint(lon, lat, 0.005));
    if (candidates.length === 0) {
      candidates = allIndexed;
    }

    let bestSectionId: number | null = null;
    let bestDist = Infinity;
    for (const cand of candidates) {
      const proj = projectPointOntoPolyline(lon, lat, cand.coords);
      if (proj.distanceM < bestDist) {
        bestDist = proj.distanceM;
        bestSectionId = cand.section.id;
      }
    }

    if (bestSectionId === null) continue;

    const rawName = el.tags?.["name"]?.trim();
    const name = rawName && rawName.length > 0 ? rawName : DEFAULT_PLACE_NAMES[kind];

    places.push({
      id,
      kind,
      name,
      lon: Math.round(lon * 1e6) / 1e6,
      lat: Math.round(lat * 1e6) / 1e6,
      sectionId: bestSectionId,
      source: "osm",
    });
  }

  // Deterministic ordering: by kind, then name, then id
  places.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind.localeCompare(b.kind, "fr");
    if (a.name !== b.name) return a.name.localeCompare(b.name, "fr");
    return a.id.localeCompare(b.id);
  });

  return places;
}
