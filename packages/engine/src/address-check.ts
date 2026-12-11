/**
 * Public address impact check ("Mon adresse est-elle concernée ?", REQ-PUB-03).
 * Pure function — no external geocoder, no logging, deterministic.
 */

import { isRoutingGraph } from "./detours.js";
import {
  buildRoutingGraph,
  isOffsetInClosure,
  resolveBlockedEdges,
  type RoutingGraph,
} from "./graph.js";
import { distancePointToPolylineM } from "./polyline.js";
import type {
  Address,
  AddressImpact,
  AnalysisResult,
  ClosureInput,
  NetworkBuild,
} from "./types.js";

export const DEFAULT_DETOUR_NEAR_RADIUS_M = 30;

/**
 * Determine whether a resident's snapped BAN address is:
 * 1. `closed`: on a closed street section (respecting partial closure offsets and `riverains` flag)
 * 2. `near`: within `nearRadiusM` metres (default 30 m) of a car detour edge
 * 3. `ok`: not affected
 */
export function checkAddressImpact(
  address: Address,
  networkOrGraph: NetworkBuild | RoutingGraph,
  closures: readonly ClosureInput[],
  analysis: Pick<AnalysisResult, "profiles">,
  nearRadiusM = DEFAULT_DETOUR_NEAR_RADIUS_M,
): AddressImpact {
  const graph = isRoutingGraph(networkOrGraph) ? networkOrGraph : buildRoutingGraph(networkOrGraph);
  const resolvedCar = resolveBlockedEdges(graph, closures, "car");
  const closureById = new Map<string, ClosureInput>();
  for (const c of closures) {
    closureById.set(c.id, c);
  }

  // 1. Check if the address lies on a closed section (within the closed offset span)
  if (
    address.sectionId !== null &&
    isOffsetInClosure(resolvedCar, address.sectionId, address.edgeOffset)
  ) {
    const spans = resolvedCar.partialSpans.get(address.sectionId) ?? [];
    const offset = Math.max(0, Math.min(1, address.edgeOffset));
    const matchingSpan =
      spans.find((sp) => offset >= sp.startOffset && offset <= sp.endOffset) ?? spans[0];
    if (matchingSpan) {
      const closure = closureById.get(matchingSpan.closureId);
      const sIdx = graph.sectionIdToIdx.get(address.sectionId);
      const secName = sIdx !== undefined ? graph.sectionsByIdx[sIdx]!.name : null;
      return {
        status: "closed",
        closureId: matchingSpan.closureId,
        street: address.street || secName || "Rue fermée",
        riverainsAllowed: matchingSpan.exceptions.riverains,
        startsAt: closure?.startsAt ?? null,
        endsAt: closure?.endsAt ?? null,
      };
    }
  }

  // 2. Collect unique section IDs carrying diverted car traffic (detour edges not in baseline)
  const detourSectionIds = new Set<number>();
  for (const entry of analysis.profiles.car.load) {
    detourSectionIds.add(entry.sectionId);
  }
  if (detourSectionIds.size === 0) {
    for (const d of analysis.profiles.car.detours) {
      const baseSet = new Set<number>(d.baseline);
      for (const eid of d.detour) {
        if (baseSet.has(eid)) continue;
        const eIdx = graph.edgeIdToIdx.get(eid);
        if (eIdx !== undefined) {
          detourSectionIds.add(graph.edgeSectionId[eIdx]!);
        }
      }
    }
  }

  // Fast degree-margin pre-filter around [address.lon, address.lat]
  const degMargin = Math.max(0.001, (nearRadiusM / 111_000) * 2.5);
  let bestDistM = Infinity;
  let bestSectionId = -1;
  let bestStreet = "";

  for (const sectionId of detourSectionIds) {
    const sIdx = graph.sectionIdToIdx.get(sectionId);
    if (sIdx === undefined) continue;
    const coords = graph.decodedSectionCoords[sIdx] ?? [];
    const sec = graph.sectionsByIdx[sIdx]!;
    const pts: readonly [number, number][] = coords.length >= 2 ? coords : [sec.ref.a, sec.ref.b];

    // Quick bounding-box check
    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const [lon, lat] = pts[i]!;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    if (
      address.lon < minLon - degMargin ||
      address.lon > maxLon + degMargin ||
      address.lat < minLat - degMargin ||
      address.lat > maxLat + degMargin
    ) {
      continue;
    }

    const dM = distancePointToPolylineM(address.lon, address.lat, pts);
    if (dM < bestDistM) {
      bestDistM = dM;
      bestSectionId = sectionId;
      bestStreet = sec.name ?? sec.ref_route ?? "Rue en déviation";
    }
  }

  if (bestDistM <= nearRadiusM && bestSectionId >= 0) {
    return {
      status: "near",
      distanceM: Math.round(bestDistM * 10) / 10,
      street: bestStreet,
      detourSectionId: bestSectionId,
    };
  }

  return { status: "ok" };
}
