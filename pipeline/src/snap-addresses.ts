/**
 * T-04: Parse BAN CSV and snap commune addresses to the nearest drivable road section within 80 m.
 *
 * Implements specs/data-model.md §2.2 and REQ-NET-09, REQ-NET-10.
 */

import { detectCsvDelimiter, parseCsvLine } from "./fetch-ban.js";
import {
  decodePolyline,
  normalizeStreetName,
  projectPointOntoPolyline,
  SpatialGridIndex,
} from "./geo.js";
import type {
  Address,
  NetworkBuild,
  Section,
  UnsnappedAddressReport,
} from "./types.js";

export const MAX_SNAP_DISTANCE_M = 80;

export type RawBanAddress = {
  banId: string;
  number: string;
  street: string;
  lon: number;
  lat: number;
};

/**
 * Parse a BAN CSV string (commune-filtered or full) into typed raw address records.
 */
export function parseBanCsv(csvText: string): RawBanAddress[] {
  const lines = csvText.replace(/^\uFEFF/, "").split(/\r?\n/);
  const headerLine = lines[0]?.trim();
  if (!headerLine) return [];

  const delimiter = detectCsvDelimiter(headerLine);
  const headers = parseCsvLine(headerLine, delimiter).map((h) => h.trim().toLowerCase());

  const idxId = headers.indexOf("id");
  const idxNumero = headers.indexOf("numero");
  const idxRep = headers.indexOf("rep");
  const idxNomVoie = headers.indexOf("nom_voie");
  const idxLon = headers.indexOf("lon");
  const idxLat = headers.indexOf("lat");

  if (idxId === -1 || idxNomVoie === -1 || idxLon === -1 || idxLat === -1) {
    throw new Error(
      `BAN CSV missing required columns (id, nom_voie, lon, lat): found [${headers.join(", ")}]`,
    );
  }

  const records: RawBanAddress[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.trim().length === 0) continue;
    const cols = parseCsvLine(line, delimiter);

    const banId = cols[idxId]?.trim() ?? "";
    const numero = idxNumero >= 0 ? (cols[idxNumero]?.trim() ?? "") : "";
    const rep = idxRep >= 0 ? (cols[idxRep]?.trim() ?? "") : "";
    const street = cols[idxNomVoie]?.trim() ?? "";
    const lon = Number.parseFloat(cols[idxLon]?.trim() ?? "");
    const lat = Number.parseFloat(cols[idxLat]?.trim() ?? "");

    if (!banId || !street || !Number.isFinite(lon) || !Number.isFinite(lat)) {
      continue;
    }

    const number = rep ? `${numero} ${rep}`.trim() : numero;
    records.push({ banId, number, street, lon, lat });
  }

  return records;
}

type IndexedSection = {
  section: Section;
  coords: [number, number][];
};

/**
 * Build a spatial index of all car-drivable sections in the network.
 */
export function buildDrivableSectionIndex(network: NetworkBuild): {
  index: SpatialGridIndex<IndexedSection>;
  sections: IndexedSection[];
} {
  const edgeById = new Map(network.edges.map((e) => [e.id, e]));
  const index = new SpatialGridIndex<IndexedSection>(0.002);
  const indexed: IndexedSection[] = [];

  for (const section of network.sections) {
    // Include sections drivable by cars (yes or destination)
    const carDrivable = section.edgeIds.some((eid) => {
      const edge = edgeById.get(eid);
      return edge !== undefined && edge.allow.car !== "no";
    });
    if (!carDrivable) continue;

    const coords = decodePolyline(section.geometry, 6);
    if (coords.length < 2) continue;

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

    const entry: IndexedSection = { section, coords };
    indexed.push(entry);
    index.insertBbox(minLon, minLat, maxLon, maxLat, entry);
  }

  return { index, sections: indexed };
}

export type SnapAddressesResult = {
  addresses: Address[];
  unsnapped: UnsnappedAddressReport[];
  snappedCount: number;
  unsnappedCount: number;
};

/**
 * Snap BAN addresses to the nearest drivable road section within `maxDistanceM` (default 80 m).
 * Unsnapped addresses have `sectionId: null` and are returned in `unsnapped` for the data report (REQ-NET-10).
 */
export function snapAddresses(
  rawAddresses: readonly RawBanAddress[],
  network: NetworkBuild,
  maxDistanceM = MAX_SNAP_DISTANCE_M,
): SnapAddressesResult {
  const { index, sections: allIndexed } = buildDrivableSectionIndex(network);
  // 80 m is ~0.00072 deg lat and ~0.0011 deg lon at 48°N; query 0.002 deg (~150-220 m) for safety
  const searchRadiusDeg = Math.max(0.002, (maxDistanceM / 111_000) * 2);

  const addresses: Address[] = [];
  const unsnapped: UnsnappedAddressReport[] = [];
  let snappedCount = 0;

  for (const raw of rawAddresses) {
    const candidates = index.queryPoint(raw.lon, raw.lat, searchRadiusDeg);
    let bestSectionId: number | null = null;
    let bestOffset = 0;
    let bestDistanceM = Infinity;

    for (const cand of candidates) {
      const proj = projectPointOntoPolyline(raw.lon, raw.lat, cand.coords);
      if (proj.distanceM < bestDistanceM) {
        bestDistanceM = proj.distanceM;
        bestSectionId = cand.section.id;
        bestOffset = proj.edgeOffset;
      }
    }

    if (bestSectionId !== null && bestDistanceM <= maxDistanceM) {
      snappedCount++;
      addresses.push({
        banId: raw.banId,
        number: raw.number,
        street: raw.street,
        streetNorm: normalizeStreetName(raw.street),
        lon: raw.lon,
        lat: raw.lat,
        sectionId: bestSectionId,
        edgeOffset: bestOffset,
      });
    } else {
      // Compute nearest distance across wider search if nothing found in immediate neighborhood
      let reportedNearest: number | null = Number.isFinite(bestDistanceM)
        ? Math.round(bestDistanceM * 10) / 10
        : null;
      if (reportedNearest === null && allIndexed.length > 0) {
        let fallbackBest = Infinity;
        for (const cand of allIndexed) {
          const proj = projectPointOntoPolyline(raw.lon, raw.lat, cand.coords);
          if (proj.distanceM < fallbackBest) {
            fallbackBest = proj.distanceM;
          }
        }
        if (Number.isFinite(fallbackBest)) {
          reportedNearest = Math.round(fallbackBest * 10) / 10;
        }
      }

      addresses.push({
        banId: raw.banId,
        number: raw.number,
        street: raw.street,
        streetNorm: normalizeStreetName(raw.street),
        lon: raw.lon,
        lat: raw.lat,
        sectionId: null,
        edgeOffset: 0,
      });

      unsnapped.push({
        banId: raw.banId,
        number: raw.number,
        street: raw.street,
        lon: raw.lon,
        lat: raw.lat,
        nearestDistanceM: reportedNearest,
      });
    }
  }

  return {
    addresses,
    unsnapped,
    snappedCount,
    unsnappedCount: unsnapped.length,
  };
}
