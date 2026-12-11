import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  decodePolyline,
  haversineM,
  type Address,
  type AnalysisResult,
  type Gateway,
  type NetworkBuild,
  type Place,
  type Section,
  type SectionRef,
} from "@deviation/engine";
import type { ClosureRow } from "./db/index.js";

export const ALLOWED_NETWORK_FILES = [
  "network.json",
  "addresses.json",
  "places.json",
  "gateways.json",
  "report.json",
] as const;

export type AllowedNetworkFile = (typeof ALLOWED_NETWORK_FILES)[number];

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const STALE_DATA_DAYS = 60;
const NEAR_DETOUR_THRESHOLD_M = 30;

export interface NetworkMetadata {
  buildId: string;
  osmTimestamp: string;
  dataAgeDays: number;
  isStale: boolean;
  files: Record<AllowedNetworkFile, string>;
  availableFiles: AllowedNetworkFile[];
}

function getCandidateDirs(customDataDir?: string): string[] {
  const cwd = process.cwd();
  const dirs: string[] = [];
  if (customDataDir) {
    dirs.push(path.resolve(customDataDir));
  }
  if (process.env.DATA_DIR) {
    dirs.push(path.resolve(process.env.DATA_DIR, "current"));
    dirs.push(path.resolve(process.env.DATA_DIR));
  }
  dirs.push(
    path.resolve(cwd, "data/current"),
    path.resolve(cwd, "static/data"),
    path.resolve(cwd, "pipeline/build"),
    path.resolve(cwd, "packages/engine/test/fixtures"),
    path.resolve(cwd, "../../data/current"),
    path.resolve(cwd, "../../pipeline/build"),
    path.resolve(cwd, "../../packages/engine/test/fixtures"),
    path.join(REPO_ROOT, "data/current"),
    path.join(REPO_ROOT, "pipeline/build"),
    path.join(REPO_ROOT, "packages/engine/test/fixtures"),
  );
  return dirs;
}

const FIXTURE_NAME_MAP: Readonly<Record<AllowedNetworkFile, string>> = {
  "network.json": "chateau-landon.network.json",
  "addresses.json": "chateau-landon.addresses.json",
  "places.json": "chateau-landon.places.json",
  "gateways.json": "chateau-landon.gateways.json",
  "report.json": "chateau-landon.report.json",
};

export function isAllowedNetworkFile(file: string): file is AllowedNetworkFile {
  return (ALLOWED_NETWORK_FILES as readonly string[]).includes(file);
}

/**
 * Resolves the on-disk path of one of the allowed network JSON build files,
 * checking `DATA_DIR/current`, `data/current`, `pipeline/build`, and engine fixtures in order.
 */
export function resolveNetworkFilePath(
  file: AllowedNetworkFile,
  customDataDir?: string,
): string | null {
  for (const dir of getCandidateDirs(customDataDir)) {
    const direct = path.join(dir, file);
    if (fs.existsSync(direct)) {
      return direct;
    }
    const fixtureNamed = path.join(dir, FIXTURE_NAME_MAP[file]);
    if (fs.existsSync(fixtureNamed)) {
      return fixtureNamed;
    }
  }
  return null;
}

export function readNetworkFileRaw(
  file: AllowedNetworkFile,
  customDataDir?: string,
): string | null {
  const resolved = resolveNetworkFilePath(file, customDataDir);
  if (!resolved) return null;
  return fs.readFileSync(resolved, "utf8");
}

let cachedNetworkPath: string | null = null;
let cachedNetwork: NetworkBuild | null = null;
let cachedAddressesPath: string | null = null;
let cachedAddresses: Address[] | null = null;

export function clearNetworkDataCache(): void {
  cachedNetworkPath = null;
  cachedNetwork = null;
  cachedAddressesPath = null;
  cachedAddresses = null;
}

export function loadCurrentNetwork(customDataDir?: string): NetworkBuild | null {
  const resolved = resolveNetworkFilePath("network.json", customDataDir);
  if (!resolved) return null;
  if (cachedNetwork && cachedNetworkPath === resolved) {
    return cachedNetwork;
  }
  const parsed = JSON.parse(fs.readFileSync(resolved, "utf8")) as NetworkBuild;
  cachedNetworkPath = resolved;
  cachedNetwork = parsed;
  return parsed;
}

export function loadCurrentAddresses(customDataDir?: string): Address[] {
  const resolved = resolveNetworkFilePath("addresses.json", customDataDir);
  if (!resolved) return [];
  if (cachedAddresses && cachedAddressesPath === resolved) {
    return cachedAddresses;
  }
  const parsed = JSON.parse(fs.readFileSync(resolved, "utf8")) as Address[];
  cachedAddressesPath = resolved;
  cachedAddresses = parsed;
  return parsed;
}

export function loadCurrentPlaces(customDataDir?: string): Place[] {
  const raw = readNetworkFileRaw("places.json", customDataDir);
  return raw ? (JSON.parse(raw) as Place[]) : [];
}

export function loadCurrentGateways(customDataDir?: string): Gateway[] {
  const raw = readNetworkFileRaw("gateways.json", customDataDir);
  return raw ? (JSON.parse(raw) as Gateway[]) : [];
}

/**
 * Returns metadata and download URLs for the currently active network build (REQ-NET-07, REQ-NET-08).
 */
export function getCurrentNetworkMetadata(
  now: Date = new Date(),
  customDataDir?: string,
): NetworkMetadata {
  const network = loadCurrentNetwork(customDataDir);
  const buildId = network?.buildId ?? now.toISOString();
  const rawTimestamp = network?.osmTimestamp ?? buildId;
  const tsMs = Date.parse(rawTimestamp);
  const osmTimestamp = Number.isNaN(tsMs) ? now.toISOString() : rawTimestamp;
  const dataAgeDays = Number.isNaN(tsMs)
    ? 0
    : Math.max(0, Math.floor((now.getTime() - tsMs) / (24 * 60 * 60 * 1000)));

  const availableFiles = ALLOWED_NETWORK_FILES.filter(
    (file) => resolveNetworkFilePath(file, customDataDir) !== null,
  );

  return {
    buildId,
    osmTimestamp,
    dataAgeDays,
    isStale: dataAgeDays > STALE_DATA_DAYS,
    files: {
      "network.json": "/api/network/files/network.json",
      "addresses.json": "/api/network/files/addresses.json",
      "places.json": "/api/network/files/places.json",
      "gateways.json": "/api/network/files/gateways.json",
      "report.json": "/api/network/files/report.json",
    },
    availableFiles,
  };
}

/**
 * Normalizes French street / address text (lowercase, NFD accent removal, punctuation collapsed).
 */
export function normalizeFrenchText(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export interface AddressSearchMatch {
  address: Address;
  score: number;
}

/**
 * Pure fuzzy search against Château-Landon BAN addresses (no external geocoder, REQ-PUB-03, REQ-PUB-06).
 */
export function searchAddressesFuzzy(
  query: string,
  addresses: readonly Address[],
  limit: number = 5,
): AddressSearchMatch[] {
  const normalized = normalizeFrenchText(query);
  if (normalized.length < 2) {
    return [];
  }

  // Extract optional leading house number (e.g. "12", "12 bis", "14b")
  const numberMatch = /^(\d+(?:\s*(?:bis|ter|quater|[a-z]))?)\s+(.+)$/.exec(normalized);
  const queryNumber = numberMatch?.[1]?.replace(/\s+/g, " ") ?? null;
  const streetQuery = numberMatch?.[2] ?? normalized;
  const tokens = streetQuery.split(" ").filter((t) => t.length > 0);
  if (tokens.length === 0) return [];

  const matches: AddressSearchMatch[] = [];

  for (const addr of addresses) {
    const streetNorm = addr.streetNorm || normalizeFrenchText(addr.street);
    const addrNumNorm = normalizeFrenchText(addr.number);

    let score = 0;
    if (streetNorm === streetQuery) {
      score += 100;
    } else if (streetNorm.includes(streetQuery)) {
      score += 75;
    } else {
      let matchedTokens = 0;
      for (const token of tokens) {
        if (streetNorm.includes(token)) {
          matchedTokens += 1;
        }
      }
      if (matchedTokens === 0) continue;
      const ratio = matchedTokens / tokens.length;
      if (ratio < 0.5) continue;
      score += Math.round(ratio * 60);
    }

    if (queryNumber !== null) {
      if (addrNumNorm === queryNumber) {
        score += 50;
      } else if (addrNumNorm.startsWith(queryNumber)) {
        score += 20;
      } else {
        score -= 10;
      }
    }

    if (score >= 45) {
      matches.push({ address: addr, score });
    }
  }

  matches.sort(
    (a, b) => b.score - a.score || a.address.street.localeCompare(b.address.street, "fr"),
  );
  return matches.slice(0, limit);
}

function pointToSegmentDistanceM(
  point: [number, number],
  segA: [number, number],
  segB: [number, number],
): number {
  const cosLat = Math.cos(((point[1] + segA[1] + segB[1]) / 3) * (Math.PI / 180));
  const toXY = (p: [number, number]): [number, number] => [p[0] * cosLat, p[1]];
  const [px, py] = toXY(point);
  const [ax, ay] = toXY(segA);
  const [bx, by] = toXY(segB);
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const closest: [number, number] = [
    segA[0] + t * (segB[0] - segA[0]),
    segA[1] + t * (segB[1] - segA[1]),
  ];
  return haversineM(point[0], point[1], closest[0], closest[1]);
}

export function pointToPolylineDistanceM(
  point: [number, number],
  coords: readonly [number, number][],
): number {
  if (coords.length === 0) return Number.POSITIVE_INFINITY;
  if (coords.length === 1) {
    return haversineM(point[0], point[1], coords[0]![0], coords[0]![1]);
  }
  let min = Number.POSITIVE_INFINITY;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const d = pointToSegmentDistanceM(point, coords[i]!, coords[i + 1]!);
    if (d < min) min = d;
  }
  return min;
}

function sectionRefMatchesSection(ref: SectionRef, section: Section): boolean {
  const tol = 2e-5;
  const sameOrder =
    Math.abs(ref.a[0] - section.ref.a[0]) <= tol &&
    Math.abs(ref.a[1] - section.ref.a[1]) <= tol &&
    Math.abs(ref.b[0] - section.ref.b[0]) <= tol &&
    Math.abs(ref.b[1] - section.ref.b[1]) <= tol;
  const reverseOrder =
    Math.abs(ref.a[0] - section.ref.b[0]) <= tol &&
    Math.abs(ref.a[1] - section.ref.b[1]) <= tol &&
    Math.abs(ref.b[0] - section.ref.a[0]) <= tol &&
    Math.abs(ref.b[1] - section.ref.a[1]) <= tol;
  return sameOrder || reverseOrder;
}

export type PublicAddressStatus = "closed" | "closedNoException" | "near" | "ok" | "notFound";

export interface PublicAddressCheckResult {
  status: PublicAddressStatus;
  address: {
    banId: string;
    label: string;
    street: string;
    number: string;
  } | null;
  closure: {
    label: string;
    startsAt: string | null;
    endsAt: string | null;
    excRiverains: boolean;
  } | null;
  suggestions: Array<{ banId: string; label: string }>;
}

/**
 * Evaluates how an event affects a Château-Landon address (REQ-PUB-03):
 * - `closed`: on a closed street with `riverains` exception
 * - `closedNoException`: on a closed street without `riverains` exception
 * - `near`: within 30 m of a car detour edge
 * - `ok`: not affected
 * - `notFound`: address not found in Château-Landon BAN
 */
export function evaluatePublicAddress(params: {
  query: string;
  addresses: readonly Address[];
  network: NetworkBuild | null;
  closures: readonly ClosureRow[];
  analysis: AnalysisResult | null;
}): PublicAddressCheckResult {
  const matches = searchAddressesFuzzy(params.query, params.addresses, 5);
  if (matches.length === 0) {
    return { status: "notFound", address: null, closure: null, suggestions: [] };
  }

  const best = matches[0]!.address;
  const suggestions = matches.map((m) => ({
    banId: m.address.banId,
    label: `${m.address.number} ${m.address.street}`.trim(),
  }));
  const addressSummary = {
    banId: best.banId,
    label: `${best.number} ${best.street}`.trim(),
    street: best.street,
    number: best.number,
  };

  const sectionById = new Map<number, Section>();
  if (params.network) {
    for (const section of params.network.sections) {
      sectionById.set(section.id, section);
    }
  }

  const snappedSection = best.sectionId !== null ? sectionById.get(best.sectionId) : undefined;
  const addrPoint: [number, number] = [best.lon, best.lat];

  // 1. Check if address lies on a closed street
  for (const closure of params.closures) {
    let refs: SectionRef[] = [];
    try {
      refs = JSON.parse(closure.sectionRefs) as SectionRef[];
    } catch {
      refs = [];
    }

    let onClosure = false;
    if (snappedSection && refs.some((r) => sectionRefMatchesSection(r, snappedSection))) {
      onClosure = true;
    } else if (refs.some((r) => r.name && normalizeFrenchText(r.name) === best.streetNorm)) {
      try {
        const geom = JSON.parse(closure.geometry) as { coordinates?: [number, number][] };
        if (geom.coordinates && pointToPolylineDistanceM(addrPoint, geom.coordinates) <= 40) {
          onClosure = true;
        }
      } catch {
        // ignore invalid geometry
      }
    }

    if (onClosure) {
      return {
        status: closure.excRiverains === 1 ? "closed" : "closedNoException",
        address: addressSummary,
        closure: {
          label: closure.label,
          startsAt: closure.startsAt,
          endsAt: closure.endsAt,
          excRiverains: closure.excRiverains === 1,
        },
        suggestions,
      };
    }
  }

  // 2. Check if address is within 30 m of any car detour edge
  if (params.analysis && params.network) {
    const detourEdgeIds = new Set<number>();
    for (const detour of params.analysis.profiles.car.detours) {
      const baselineSet = new Set(detour.baseline);
      for (const edgeId of detour.detour) {
        if (!baselineSet.has(edgeId)) {
          detourEdgeIds.add(edgeId);
        }
      }
    }

    if (detourEdgeIds.size > 0) {
      const detourSectionIds = new Set<number>();
      for (const edge of params.network.edges) {
        if (detourEdgeIds.has(edge.id)) {
          detourSectionIds.add(edge.sectionId);
        }
      }

      for (const secId of detourSectionIds) {
        const section = sectionById.get(secId);
        if (!section) continue;
        const coords = decodePolyline(section.geometry);
        if (pointToPolylineDistanceM(addrPoint, coords) <= NEAR_DETOUR_THRESHOLD_M) {
          return {
            status: "near",
            address: addressSummary,
            closure: null,
            suggestions,
          };
        }
      }
    }
  }

  return {
    status: "ok",
    address: addressSummary,
    closure: null,
    suggestions,
  };
}
