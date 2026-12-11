/**
 * Pure precision-6 polyline encoder/decoder and geodesic distance/bearing helpers.
 * Zero external dependencies — deterministic, browser & Node safe.
 */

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
  const a = sinHalfLat * sinHalfLat + Math.cos(rLat1) * Math.cos(rLat2) * sinHalfLon * sinHalfLon;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_M * c;
}

/**
 * Total geodesic length in metres of a polyline of [lon, lat] coordinates.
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
 * Initial forward azimuth (bearing) in degrees [0, 360) from point 1 to point 2,
 * measured clockwise from true North.
 */
export function bearingDeg(lon1: number, lat1: number, lon2: number, lat2: number): number {
  if (lon1 === lon2 && lat1 === lat2) {
    return 0;
  }
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dLambda = (lon2 - lon1) * DEG_TO_RAD;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const theta = Math.atan2(y, x) * RAD_TO_DEG;
  return (theta + 360) % 360;
}

/**
 * Absolute deflection (turn) angle in degrees [0, 180] between an incoming travel
 * bearing and an outgoing travel bearing.
 * 0° = straight ahead, 90° = right/left turn, 180° = U-turn.
 */
export function turnAngleDeg(bearingIn: number, bearingOut: number): number {
  const diff = Math.abs(bearingOut - bearingIn) % 360;
  return diff > 180 ? 360 - diff : diff;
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
 * Encode [lon, lat] coordinates using Google polyline format (lat first, then lon).
 * Default precision is 6 per specs/data-model.md §2.1.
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

/**
 * Decode a Google-encoded polyline string into [lon, lat] coordinates.
 * Default precision is 6 per specs/data-model.md §2.1.
 */
export function decodePolyline(encoded: string, precision = 6): [number, number][] {
  if (encoded.length === 0) {
    return [];
  }
  const factor = Math.pow(10, precision);
  const coords: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;

  while (index < encoded.length) {
    const latRes = decodeSignedVarint(encoded, index);
    lat += latRes.delta;
    index = latRes.nextIndex;

    if (index >= encoded.length) {
      break;
    }

    const lonRes = decodeSignedVarint(encoded, index);
    lon += lonRes.delta;
    index = lonRes.nextIndex;

    coords.push([lon / factor, lat / factor]);
  }
  return coords;
}

/**
 * Slice a polyline of [lon, lat] coordinates between normalised distance offsets
 * `startOffset` and `endOffset` in [0, 1] (used for partial closures).
 */
export function slicePolyline(
  coords: readonly [number, number][],
  startOffset: number,
  endOffset: number,
): [number, number][] {
  if (coords.length < 2) {
    return coords.map(([lon, lat]) => [lon, lat]);
  }
  const clampedStart = Math.max(0, Math.min(1, startOffset));
  const clampedEnd = Math.max(clampedStart, Math.min(1, endOffset));

  const segLengths: number[] = [];
  let totalLength = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const len = a && b ? haversineM(a[0], a[1], b[0], b[1]) : 0;
    segLengths.push(len);
    totalLength += len;
  }

  if (totalLength <= 1e-9) {
    const first = coords[0];
    return first ? [[first[0], first[1]]] : [];
  }

  const startDist = clampedStart * totalLength;
  const endDist = clampedEnd * totalLength;
  const result: [number, number][] = [];

  let acc = 0;
  let started = false;
  for (let i = 0; i < segLengths.length; i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const segLen = segLengths[i] ?? 0;
    if (!a || !b) continue;
    const nextAcc = acc + segLen;

    if (!started && startDist <= nextAcc + 1e-9) {
      const t = segLen > 1e-9 ? Math.max(0, Math.min(1, (startDist - acc) / segLen)) : 0;
      result.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      started = true;
    }

    if (started) {
      if (endDist <= nextAcc + 1e-9) {
        const t = segLen > 1e-9 ? Math.max(0, Math.min(1, (endDist - acc) / segLen)) : 1;
        const endPt: [number, number] = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
        const last = result[result.length - 1];
        if (!last || last[0] !== endPt[0] || last[1] !== endPt[1]) {
          result.push(endPt);
        }
        break;
      } else {
        const last = result[result.length - 1];
        if (!last || last[0] !== b[0] || last[1] !== b[1]) {
          result.push([b[0], b[1]]);
        }
      }
    }

    acc = nextAcc;
  }

  return result;
}

/**
 * Interpolate a [lon, lat] point at `distanceM` metres along a polyline (clamped to endpoints).
 */
export function pointAtDistanceAlongPolyline(
  coords: readonly [number, number][],
  distanceM: number,
): [number, number] {
  if (coords.length === 0) {
    return [0, 0];
  }
  if (coords.length === 1 || distanceM <= 0) {
    const first = coords[0]!;
    return [first[0], first[1]];
  }

  let acc = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!;
    const b = coords[i]!;
    const segLen = haversineM(a[0], a[1], b[0], b[1]);
    if (acc + segLen >= distanceM) {
      const t = segLen > 1e-9 ? Math.max(0, Math.min(1, (distanceM - acc) / segLen)) : 0;
      return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    }
    acc += segLen;
  }

  const last = coords[coords.length - 1]!;
  return [last[0], last[1]];
}

/**
 * Minimum geodesic distance in metres from [lon, lat] to a polyline of [lon, lat] coordinates.
 */
export function distancePointToPolylineM(
  lon: number,
  lat: number,
  coords: readonly [number, number][],
): number {
  const first = coords[0];
  if (!first) return Infinity;
  if (coords.length === 1) {
    return haversineM(lon, lat, first[0], first[1]);
  }

  const cosLat = Math.cos(lat * DEG_TO_RAD);
  const mPerDegLat = 111_320;
  const mPerDegLon = 111_320 * cosLat;

  let bestDistSq = Infinity;
  let bestLon = first[0];
  let bestLat = first[1];

  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!;
    const b = coords[i]!;
    const ax = (a[0] - lon) * mPerDegLon;
    const ay = (a[1] - lat) * mPerDegLat;
    const bx = (b[0] - lon) * mPerDegLon;
    const by = (b[1] - lat) * mPerDegLat;
    const dx = bx - ax;
    const dy = by - ay;
    const segLenSq = dx * dx + dy * dy;
    let t = 0;
    if (segLenSq > 1e-12) {
      t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / segLenSq));
    }
    const px = ax + t * dx;
    const py = ay + t * dy;
    const dSq = px * px + py * py;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestLon = a[0] + t * (b[0] - a[0]);
      bestLat = a[1] + t * (b[1] - a[1]);
    }
  }

  return haversineM(lon, lat, bestLon, bestLat);
}
