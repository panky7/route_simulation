import {
  decodePolyline,
  haversineM,
  type Alert,
  type AnalysisResult,
  type Detour,
  type Edge,
  type Gateway,
  type LoadLevel,
  type NetworkBuild,
  type Place,
  type ProfileResult,
  type Section,
  type Sign,
} from "@deviation/engine";
import { t, type TranslationKey } from "../i18n/index.js";
import type { EmptyFeatureCollection } from "../map/layers.js";
import type { EditorClosure } from "./state.js";

export interface NetworkIndex {
  sectionById: Map<number, Section>;
  edgeById: Map<number, Edge>;
  nodeCoords: Map<number, [number, number]>;
  decodedSectionCoords: Map<number, [number, number][]>;
}

export interface DetourDisplayRow {
  index: number;
  fromName: string;
  toName: string;
  viaStreets: string[];
  deltaM: number;
  deltaS: number;
  level: LoadLevel;
  coords: [number, number][];
}

export interface LoadStreetRow {
  name: string;
  sectionIds: number[];
  value: number;
  level: LoadLevel;
}

export function buildNetworkIndex(network: NetworkBuild): NetworkIndex {
  const sectionById = new Map<number, Section>();
  const decodedSectionCoords = new Map<number, [number, number][]>();
  for (const section of network.sections) {
    sectionById.set(section.id, section);
    decodedSectionCoords.set(section.id, decodePolyline(section.geometry));
  }

  const edgeById = new Map<number, Edge>();
  for (const edge of network.edges) {
    edgeById.set(edge.id, edge);
  }

  const nodeCoords = new Map<number, [number, number]>();
  for (const node of network.nodes) {
    nodeCoords.set(node.id, [node.lon, node.lat]);
  }

  return { sectionById, edgeById, nodeCoords, decodedSectionCoords };
}

export function buildSectionsGeoJson(
  network: NetworkBuild,
  index: NetworkIndex,
): EmptyFeatureCollection {
  const features: EmptyFeatureCollection["features"] = [];
  for (const section of network.sections) {
    if (!section.inCommune) continue;
    const coords = index.decodedSectionCoords.get(section.id);
    if (!coords || coords.length < 2) continue;
    features.push({
      type: "Feature",
      id: section.id,
      properties: {
        sectionId: section.id,
        name: section.name ?? section.ref_route ?? "",
        refRoute: section.ref_route ?? "",
        lengthM: Math.round(section.lengthM),
      },
      geometry: {
        type: "LineString",
        coordinates: coords,
      },
    });
  }
  return { type: "FeatureCollection", features };
}

export function buildHoverGeoJson(
  index: NetworkIndex,
  sectionId: number | null,
): EmptyFeatureCollection {
  if (sectionId === null) {
    return { type: "FeatureCollection", features: [] };
  }
  const coords = index.decodedSectionCoords.get(sectionId);
  if (!coords || coords.length < 2) {
    return { type: "FeatureCollection", features: [] };
  }
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        id: sectionId,
        properties: { sectionId },
        geometry: {
          type: "LineString",
          coordinates: coords,
        },
      },
    ],
  };
}

export function buildGatewaysGeoJson(
  index: NetworkIndex,
  gateways: readonly Gateway[],
): EmptyFeatureCollection {
  const features: EmptyFeatureCollection["features"] = [];
  for (const gw of gateways) {
    if (!gw.enabled) continue;
    const coords = index.nodeCoords.get(gw.nodeId);
    if (!coords) continue;
    features.push({
      type: "Feature",
      properties: {
        id: gw.id,
        name: gw.name,
      },
      geometry: {
        type: "Point",
        coordinates: coords,
      },
    });
  }
  return { type: "FeatureCollection", features };
}

export function buildPlacesGeoJson(places: readonly Place[]): EmptyFeatureCollection {
  return {
    type: "FeatureCollection",
    features: places.map((place) => ({
      type: "Feature",
      properties: {
        id: place.id,
        name: place.name,
        kind: place.kind,
        flagged: false,
      },
      geometry: {
        type: "Point",
        coordinates: [place.lon, place.lat],
      },
    })),
  };
}

export function buildClosuresGeoJson(
  index: NetworkIndex,
  closures: readonly EditorClosure[],
  selectedClosureId: string | null,
): { closuresFc: EmptyFeatureCollection; barriersFc: EmptyFeatureCollection } {
  const closureFeatures: EmptyFeatureCollection["features"] = [];
  const barrierFeatures: EmptyFeatureCollection["features"] = [];

  for (const closure of closures) {
    const selected = closure.id === selectedClosureId;
    const oneDirection = closure.direction !== "both";

    const firstSecCoords =
      closure.sectionIds.length > 0
        ? index.decodedSectionCoords.get(closure.sectionIds[0]!)
        : undefined;
    const lastSecCoords =
      closure.sectionIds.length > 0
        ? index.decodedSectionCoords.get(closure.sectionIds[closure.sectionIds.length - 1]!)
        : undefined;

    for (const sid of closure.sectionIds) {
      const coords = index.decodedSectionCoords.get(sid);
      if (!coords || coords.length < 2) continue;
      closureFeatures.push({
        type: "Feature",
        properties: {
          closureId: closure.id,
          sectionId: sid,
          selected,
          oneDirection,
        },
        geometry: {
          type: "LineString",
          coordinates: coords,
        },
      });
    }

    if (firstSecCoords && firstSecCoords.length >= 2) {
      const startPt = firstSecCoords[0]!;
      barrierFeatures.push({
        type: "Feature",
        properties: { closureId: closure.id, end: "start" },
        geometry: { type: "Point", coordinates: startPt },
      });
    }
    if (lastSecCoords && lastSecCoords.length >= 2) {
      const endPt = lastSecCoords[lastSecCoords.length - 1]!;
      barrierFeatures.push({
        type: "Feature",
        properties: { closureId: closure.id, end: "end" },
        geometry: { type: "Point", coordinates: endPt },
      });
    }
  }

  return {
    closuresFc: { type: "FeatureCollection", features: closureFeatures },
    barriersFc: { type: "FeatureCollection", features: barrierFeatures },
  };
}

function stitchEdgeCoordinates(
  index: NetworkIndex,
  edgeIds: readonly number[],
): [number, number][] {
  const result: [number, number][] = [];

  for (const edgeId of edgeIds) {
    const edge = index.edgeById.get(edgeId);
    if (!edge) continue;
    const raw = index.decodedSectionCoords.get(edge.sectionId);
    if (!raw || raw.length < 2) continue;

    const ordered = edge.forward ? raw : [...raw].reverse();
    for (let i = 0; i < ordered.length; i++) {
      const pt = ordered[i]!;
      if (result.length > 0 && i === 0) {
        const prev = result[result.length - 1]!;
        if (prev[0] === pt[0] && prev[1] === pt[1]) {
          continue;
        }
      }
      result.push(pt);
    }
  }

  return result;
}

/**
 * Clips a polyline to the first `fraction` (0..1) of its geodesic length.
 * Used for the 700 ms ease-out detour draw-in animation (design.md §7).
 */
export function clipPolylineByFraction(
  coords: readonly [number, number][],
  fraction: number,
): [number, number][] {
  if (coords.length < 2 || fraction <= 0) return [];
  if (fraction >= 1) return [...coords];

  const segLengths: number[] = [];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!;
    const b = coords[i]!;
    const len = haversineM(a[0], a[1], b[0], b[1]);
    segLengths.push(len);
    total += len;
  }

  if (total <= 0) return [...coords];

  const target = total * fraction;
  const out: [number, number][] = [coords[0]!];
  let acc = 0;

  for (let i = 0; i < segLengths.length; i++) {
    const len = segLengths[i]!;
    const a = coords[i]!;
    const b = coords[i + 1]!;
    if (acc + len >= target) {
      const ratio = len > 0 ? (target - acc) / len : 0;
      out.push([a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio]);
      break;
    }
    out.push(b);
    acc += len;
  }

  return out;
}

function getDetourDivergedStreets(index: NetworkIndex, detour: Detour): string[] {
  const baselineSet = new Set<number>(detour.baseline);
  const streets: string[] = [];
  const seen = new Set<string>();

  const collect = (edgeIds: readonly number[], onlyDiverged: boolean): void => {
    for (const edgeId of edgeIds) {
      if (onlyDiverged && baselineSet.has(edgeId)) continue;
      const edge = index.edgeById.get(edgeId);
      if (!edge) continue;
      const sec = index.sectionById.get(edge.sectionId);
      if (!sec) continue;
      const label = sec.name ?? sec.ref_route;
      if (label && !seen.has(label)) {
        seen.add(label);
        streets.push(label);
      }
    }
  };

  collect(detour.detour, true);
  if (streets.length === 0) {
    collect(detour.detour, false);
  }
  return streets.slice(0, 4);
}

function maxLoadLevel(a: LoadLevel, b: LoadLevel): LoadLevel {
  const rank: Record<LoadLevel, number> = { faible: 0, moyen: 1, fort: 2 };
  return rank[b] > rank[a] ? b : a;
}

export function buildDetourDisplayRows(
  index: NetworkIndex,
  profileResult: ProfileResult,
  gateways: readonly Gateway[],
  places: readonly Place[],
): DetourDisplayRow[] {
  const gatewayNameById = new Map<string, string>(gateways.map((g) => [g.id, g.name]));
  const placeNameById = new Map<string, string>(places.map((p) => [p.id, p.name]));
  const loadBySection = new Map<number, LoadLevel>(
    profileResult.load.map((l) => [l.sectionId, l.level]),
  );

  return profileResult.detours.map((detour, idx) => {
    const baselineSet = new Set<number>(detour.baseline);
    let level: LoadLevel = "faible";
    for (const edgeId of detour.detour) {
      if (baselineSet.has(edgeId)) continue;
      const edge = index.edgeById.get(edgeId);
      if (!edge) continue;
      const secLevel = loadBySection.get(edge.sectionId);
      if (secLevel) {
        level = maxLoadLevel(level, secLevel);
      }
    }

    return {
      index: idx,
      fromName: gatewayNameById.get(detour.from) ?? detour.from,
      toName: gatewayNameById.get(detour.to) ?? placeNameById.get(detour.to) ?? detour.to,
      viaStreets: getDetourDivergedStreets(index, detour),
      deltaM: Math.max(0, detour.deltaM),
      deltaS: Math.max(0, detour.deltaS),
      level,
      coords: stitchEdgeCoordinates(index, detour.detour),
    };
  });
}

export function buildDetoursGeoJson(
  rows: readonly DetourDisplayRow[],
  selectedDetourIndex: number | null,
  progressByIndex?: readonly number[],
): EmptyFeatureCollection {
  const features: EmptyFeatureCollection["features"] = [];

  for (const row of rows) {
    const progress = progressByIndex ? (progressByIndex[row.index] ?? 1) : 1;
    const coords = clipPolylineByFraction(row.coords, progress);
    if (coords.length < 2) continue;

    const opacity = selectedDetourIndex === null || selectedDetourIndex === row.index ? 1 : 0.3;

    features.push({
      type: "Feature",
      id: row.index,
      properties: {
        detourIndex: row.index,
        level: row.level,
        opacity,
      },
      geometry: {
        type: "LineString",
        coordinates: coords,
      },
    });
  }

  return { type: "FeatureCollection", features };
}

export function buildLoadStreetRows(
  index: NetworkIndex,
  profileResult: ProfileResult,
): LoadStreetRow[] {
  const byStreet = new Map<string, LoadStreetRow>();

  for (const item of profileResult.load) {
    const sec = index.sectionById.get(item.sectionId);
    if (!sec) continue;
    const name = sec.name ?? sec.ref_route;
    if (!name) continue;

    const existing = byStreet.get(name);
    if (!existing) {
      byStreet.set(name, {
        name,
        sectionIds: [item.sectionId],
        value: item.value,
        level: item.level,
      });
    } else {
      existing.sectionIds.push(item.sectionId);
      if (item.value > existing.value) {
        existing.value = item.value;
        existing.level = item.level;
      }
    }
  }

  return [...byStreet.values()].sort(
    (a, b) => b.value - a.value || a.name.localeCompare(b.name, "fr"),
  );
}

export function computeBoundsForCoords(
  coords: readonly [number, number][],
): [[number, number], [number, number]] | null {
  if (coords.length === 0) return null;
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of coords) {
    if (lon < minLon) minLon = lon;
    if (lat < minLat) minLat = lat;
    if (lon > maxLon) maxLon = lon;
    if (lat > maxLat) maxLat = lat;
  }
  if (!Number.isFinite(minLon)) return null;
  return [
    [minLon, minLat],
    [maxLon, maxLat],
  ];
}

export function buildSignsGeoJson(signs: readonly Sign[]): EmptyFeatureCollection {
  return {
    type: "FeatureCollection",
    features: signs.map((sign) => ({
      type: "Feature",
      properties: {
        key: sign.key,
        number: sign.number,
        type: sign.type,
        street: sign.street,
        label: sign.label,
      },
      geometry: {
        type: "Point",
        coordinates: [sign.lon, sign.lat],
      },
    })),
  };
}

export function buildHgvWarningsGeoJson(alerts: readonly Alert[]): EmptyFeatureCollection {
  const features: EmptyFeatureCollection["features"] = [];
  for (const alert of alerts) {
    if (!alert.kind.startsWith("hgv.")) continue;
    if (alert.geometry.type === "LineString") {
      features.push({
        type: "Feature",
        properties: { key: alert.key, kind: alert.kind },
        geometry: { type: "LineString", coordinates: alert.geometry.coordinates },
      });
    } else if (alert.geometry.type === "MultiLineString") {
      features.push({
        type: "Feature",
        properties: { key: alert.key, kind: alert.kind },
        geometry: { type: "MultiLineString", coordinates: alert.geometry.coordinates },
      });
    }
  }
  return { type: "FeatureCollection", features };
}

export function buildUnreachableGeoJson(analysis: AnalysisResult): EmptyFeatureCollection {
  const features: EmptyFeatureCollection["features"] = [];
  for (const group of analysis.unreachable) {
    const midLon = (group.sectionRef.a[0] + group.sectionRef.b[0]) / 2;
    const midLat = (group.sectionRef.a[1] + group.sectionRef.b[1]) / 2;
    features.push({
      type: "Feature",
      properties: {
        street: group.street,
        count: group.banIds.length,
      },
      geometry: {
        type: "Point",
        coordinates: [midLon, midLat],
      },
    });
  }
  return { type: "FeatureCollection", features };
}

const ALERT_KIND_TO_KEY: Record<Alert["kind"], TranslationKey> = {
  noRoute: "alert.noRoute",
  unreachable: "alert.unreachable",
  place: "alert.place",
  placeSlow: "alert.placeSlow",
  "hgv.narrow": "alert.hgv.narrow",
  "hgv.weight": "alert.hgv.weight",
  "hgv.height": "alert.hgv.height",
  "hgv.forbidden": "alert.hgv.forbidden",
  "hgv.unknown": "alert.hgv.unknown",
  "emergency.time": "alert.emergency.time",
  "emergency.none": "alert.emergency.none",
  rd: "closure.rd",
  overlap: "closure.overlap",
};

export function formatAlertMessage(alert: Alert): string {
  const key = ALERT_KIND_TO_KEY[alert.kind];
  return t(key, alert.params);
}

export function extractCoordsFromAlert(alert: Alert): [number, number][] {
  if (alert.geometry.type === "Point") {
    return [alert.geometry.coordinates];
  }
  if (alert.geometry.type === "LineString") {
    return alert.geometry.coordinates;
  }
  if (alert.geometry.type === "MultiLineString") {
    return alert.geometry.coordinates.flat();
  }
  if (alert.geometry.type === "Polygon") {
    return alert.geometry.coordinates.flat();
  }
  return alert.geometry.coordinates.flat(2);
}
