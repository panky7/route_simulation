/**
 * Pure geographic, polyline, spatial index, and hashing utilities for the pipeline.
 * Zero external dependencies — deterministic, strict TypeScript.
 */

import { createHash } from "node:crypto";
import type { Bbox, GeoJsonPolygonGeometry, MultiPolygonCoords, PolygonRings } from "./types.js";

const EARTH_RADIUS_M = 6_371_008.8;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Great-circle distance in metres between two [lon, lat] points (Haversine).
 */
export function haversineM(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const rLat1 = lat1 * DEG_TO_RAD;
  const rLat2 = lat2 * DEG_TO_RAD;
  const sinHalfLat = Math.sin(dLat / 2);
  const sinHalfLon = Math.sin(dLon / 2);
  const a =
    sinHalfLat * sinHalfLat + Math.cos(rLat1) * Math.cos(rLat2) * sinHalfLon * sinHalfLon;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_M * c;
}

/**
 * Total length in metres of a polyline of [lon, lat] coordinates.
 */
export function polylineLengthM(coords: readonly [number, number][]): number {
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const curr = coords[i];
    if (prev && curr) {
      total += haversineM(prev[0], prev[1], curr[0], curr[1]);
    }
  }
  return total;
}

/**
 * Round a coordinate to 1e-5 degrees (~1 m) for stable SectionRef endpoints (data-model.md §4).
 */
export function roundCoord1e5(coord: [number, number]): [number, number] {
  return [Math.round(coord[0] * 1e5) / 1e5, Math.round(coord[1] * 1e5) / 1e5];
}

/**
 * Expand a [minLon, minLat, maxLon, maxLat] bounding box by `bufferKm` in every direction.
 */
export function expandBboxByKm(bbox: Bbox, bufferKm: number): Bbox {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const midLatRad = ((minLat + maxLat) / 2) * DEG_TO_RAD;
  const kmPerDegLat = 111.32;
  const kmPerDegLon = Math.max(1e-6, 111.32 * Math.cos(midLatRad));
  const dLat = bufferKm / kmPerDegLat;
  const dLon = bufferKm / kmPerDegLon;
  return [
    Math.round((minLon - dLon) * 1e6) / 1e6,
    Math.round((minLat - dLat) * 1e6) / 1e6,
    Math.round((maxLon + dLon) * 1e6) / 1e6,
    Math.round((maxLat + dLat) * 1e6) / 1e6,
  ];
}

/**
 * Check whether [lon, lat] lies inside [minLon, minLat, maxLon, maxLat] (inclusive).
 */
export function pointInBbox(lon: number, lat: number, bbox: Bbox): boolean {
  return lon >= bbox[0] && lon <= bbox[2] && lat >= bbox[1] && lat <= bbox[3];
}

/**
 * Encode a list of [lon, lat] coordinates as a Google-style encoded polyline.
 * Default precision is 6 per data-model.md §2.1.
 * Note: Google polyline format encodes (lat, lon) pairs!
 */
export function encodePolyline(coords: readonly [number, number][], precision = 6): string {
  const factor = Math.pow(10, precision);
  let output = "";
  let prevLat = 0;
  let prevLon = 0;

  for (const [lon, lat] of coords) {
    const latInt = Math.round(lat * factor);
    const lonInt = Math.round(lon * factor);
    output += encodeSignedVarint(latInt - prevLat);
    output += encodeSignedVarint(lonInt - prevLon);
    prevLat = latInt;
    prevLon = lonInt;
  }
  return output;
}

function encodeSignedVarint(value: number): string {
  let v = value < 0 ? ~(value << 1) : value << 1;
  let chunk = "";
  while (v >= 0x20) {
    chunk += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
    v >>>= 5;
  }
  chunk += String.fromCharCode(v + 63);
  return chunk;
}

/**
 * Decode an encoded polyline into [lon, lat] coordinates.
 */
export function decodePolyline(encoded: string, precision = 6): [number, number][] {
  const factor = Math.pow(10, precision);
  const coords: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;

  while (index < encoded.length) {
    const latRes = decodeSignedVarint(encoded, index);
    lat += latRes.delta;
    index = latRes.nextIndex;

    const lonRes = decodeSignedVarint(encoded, index);
    lon += lonRes.delta;
    index = lonRes.nextIndex;

    coords.push([lon / factor, lat / factor]);
  }
  return coords;
}

function decodeSignedVarint(
  encoded: string,
  startIndex: number,
): { delta: number; nextIndex: number } {
  let result = 0;
  let shift = 0;
  let index = startIndex;
  let b = 0;
  do {
    b = encoded.charCodeAt(index++) - 63;
    result |= (b & 0x1f) << shift;
    shift += 5;
  } while (b >= 0x20 && index < encoded.length);
  const delta = (result & 1) !== 0 ? ~(result >>> 1) : result >>> 1;
  return { delta, nextIndex: index };
}

/**
 * Ray-casting point-in-ring test for a closed or unclosed linear ring of [lon, lat].
 */
export function pointInRing(lon: number, lat: number, ring: readonly [number, number][]): boolean {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const pi = ring[i];
    const pj = ring[j];
    if (!pi || !pj) continue;
    const xi = pi[0];
    const yi = pi[1];
    const xj = pj[0];
    const yj = pj[1];
    const intersects = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/**
 * Point-in-polygon test supporting holes (first ring outer, remaining rings inner holes).
 */
export function pointInPolygonRings(lon: number, lat: number, rings: PolygonRings): boolean {
  const outer = rings[0];
  if (!outer || !pointInRing(lon, lat, outer)) {
    return false;
  }
  for (let i = 1; i < rings.length; i++) {
    const hole = rings[i];
    if (hole && pointInRing(lon, lat, hole)) {
      return false;
    }
  }
  return true;
}

/**
 * Point-in-MultiPolygon test.
 */
export function pointInMultiPolygon(
  lon: number,
  lat: number,
  polygons: MultiPolygonCoords,
): boolean {
  for (const poly of polygons) {
    if (pointInPolygonRings(lon, lat, poly)) {
      return true;
    }
  }
  return false;
}

/**
 * Point-in-GeoJSON Polygon or MultiPolygon test.
 */
export function pointInGeometry(
  lon: number,
  lat: number,
  geometry: GeoJsonPolygonGeometry,
): boolean {
  if (geometry.type === "Polygon") {
    return pointInPolygonRings(lon, lat, geometry.coordinates);
  }
  return pointInMultiPolygon(lon, lat, geometry.coordinates);
}

/**
 * Project a point [lon, lat] onto a polyline of [lon, lat] coordinates using local equirectangular
 * projection around the query point (accurate to < 0.05 m over street distances).
 * Returns distance in metres and normalized offset along the polyline in [0, 1].
 */
export function projectPointOntoPolyline(
  lon: number,
  lat: number,
  coords: readonly [number, number][],
): { distanceM: number; edgeOffset: number; projectedLon: number; projectedLat: number } {
  const first = coords[0];
  if (!first) {
    return { distanceM: Infinity, edgeOffset: 0, projectedLon: lon, projectedLat: lat };
  }
  if (coords.length === 1) {
    return {
      distanceM: haversineM(lon, lat, first[0], first[1]),
      edgeOffset: 0,
      projectedLon: first[0],
      projectedLat: first[1],
    };
  }

  const cosLat = Math.cos(lat * DEG_TO_RAD);
  const mPerDegLat = 111_320;
  const mPerDegLon = 111_320 * cosLat;

  let bestDistSq = Infinity;
  let bestCumLen = 0;
  let bestProjLon = first[0];
  let bestProjLat = first[1];
  let totalLen = 0;

  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    if (!a || !b) continue;
    const ax = (a[0] - lon) * mPerDegLon;
    const ay = (a[1] - lat) * mPerDegLat;
    const bx = (b[0] - lon) * mPerDegLon;
    const by = (b[1] - lat) * mPerDegLat;
    const dx = bx - ax;
    const dy = by - ay;
    const segLenSq = dx * dx + dy * dy;
    const segLen = Math.sqrt(segLenSq);

    let t = 0;
    if (segLenSq > 1e-12) {
      t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / segLenSq));
    }
    const px = ax + t * dx;
    const py = ay + t * dy;
    const distSq = px * px + py * py;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestCumLen = totalLen + t * segLen;
      bestProjLon = a[0] + t * (b[0] - a[0]);
      bestProjLat = a[1] + t * (b[1] - a[1]);
    }
    totalLen += segLen;
  }

  const distanceM = haversineM(lon, lat, bestProjLon, bestProjLat);
  const edgeOffset = totalLen > 1e-9 ? Math.max(0, Math.min(1, bestCumLen / totalLen)) : 0;
  return {
    distanceM,
    edgeOffset: Math.round(edgeOffset * 1e4) / 1e4,
    projectedLon: bestProjLon,
    projectedLat: bestProjLat,
  };
}

/**
 * Bearing in degrees [0, 360) from point 1 to point 2 (clockwise from North).
 */
export function bearingDeg(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dLambda = (lon2 - lon1) * DEG_TO_RAD;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const theta = Math.atan2(y, x) * RAD_TO_DEG;
  return (theta + 360) % 360;
}

/**
 * French cardinal direction label for gateway naming ("vers le nord", "vers l'est", etc.).
 */
export function frenchCardinalDirection(deg: number): string {
  const normalized = ((deg % 360) + 360) % 360;
  const dirs = [
    "le nord",
    "le nord-est",
    "l'est",
    "le sud-est",
    "le sud",
    "le sud-ouest",
    "l'ouest",
    "le nord-ouest",
  ] as const;
  const idx = Math.round(normalized / 45) % 8;
  return dirs[idx] ?? "le nord";
}

/**
 * Lightweight uniform spatial grid index for fast nearest-section queries.
 * Cell size defaults to ~0.002° (~150-220 m at French latitudes), so a 1-cell radius
 * always covers the 80 m snapping threshold with negligible memory overhead.
 */
export class SpatialGridIndex<T> {
  private readonly cellSizeDeg: number;
  private readonly cells = new Map<string, T[]>();

  constructor(cellSizeDeg = 0.002) {
    this.cellSizeDeg = cellSizeDeg;
  }

  insertBbox(minLon: number, minLat: number, maxLon: number, maxLat: number, item: T): void {
    const x0 = Math.floor(minLon / this.cellSizeDeg);
    const x1 = Math.floor(maxLon / this.cellSizeDeg);
    const y0 = Math.floor(minLat / this.cellSizeDeg);
    const y1 = Math.floor(maxLat / this.cellSizeDeg);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const key = `${x}:${y}`;
        let bucket = this.cells.get(key);
        if (!bucket) {
          bucket = [];
          this.cells.set(key, bucket);
        }
        bucket.push(item);
      }
    }
  }

  queryPoint(lon: number, lat: number, radiusDeg: number): Set<T> {
    const x0 = Math.floor((lon - radiusDeg) / this.cellSizeDeg);
    const x1 = Math.floor((lon + radiusDeg) / this.cellSizeDeg);
    const y0 = Math.floor((lat - radiusDeg) / this.cellSizeDeg);
    const y1 = Math.floor((lat + radiusDeg) / this.cellSizeDeg);
    const results = new Set<T>();
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const bucket = this.cells.get(`${x}:${y}`);
        if (bucket) {
          for (const item of bucket) {
            results.add(item);
          }
        }
      }
    }
    return results;
  }
}

/**
 * Stable short SHA-256 hex digest for deterministic IDs.
 */
export function stableHash(input: string, length = 12): string {
  return createHash("sha256").update(input).digest("hex").slice(0, length);
}

/**
 * Normalise a French street name for BAN address search (data-model.md §2.2):
 * lowercase, Unicode NFD diacritics stripped, punctuation normalised, whitespace collapsed.
 */
export function normalizeStreetName(street: string): string {
  return street
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
