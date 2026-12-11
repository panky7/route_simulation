/**
 * Signage plan proposal, merging, numbering, and manual edit persistence
 * per specs/technical-architecture.md §5.4 (REQ-SIG-01, REQ-SIG-02, REQ-SIG-03).
 */

import {
  ACCESS_NO,
  resolveBlockedEdges,
  resolveClosureSectionIds,
  type RoutingGraph,
} from "./graph.js";
import { effectiveGatewayWeight } from "./detours.js";
import { shortHash } from "./hash.js";
import { haversineM, pointAtDistanceAlongPolyline, turnAngleDeg } from "./polyline.js";
import type {
  ClosureInput,
  Gateway,
  Place,
  ProfileResult,
  Sign,
  SignEdit,
  SignType,
} from "./types.js";

const BARREE_OFFSET_M = 15;
const INFO_OFFSET_M = 50;
const RAPPEL_MIN_TURN_DEG = 45;
const MERGE_MAX_DIST_M = 25;
const MERGE_MAX_BEARING_DIFF_DEG = 45;

type RawSignCandidate = {
  key: string;
  type: SignType;
  lon: number;
  lat: number;
  facingDeg: number;
  street: string;
  label: string;
  closureId?: string;
  anchorWeight: number;
  anchorGatewayId: string;
  anchorLon: number;
  anchorLat: number;
};

function normalizeBearing(deg: number): number {
  return Math.round((((deg % 360) + 360) % 360) * 10) / 10;
}

function facingBucket45(deg: number): number {
  const norm = ((deg % 360) + 360) % 360;
  return Math.round(norm / 45) % 8;
}

function buildStableSignKey(type: SignType, nodeId: number, facingDeg: number): string {
  return shortHash(`${type}:${nodeId}:${facingBucket45(facingDeg)}`);
}

function normalizeStreetKey(name: string | null): string {
  if (!name) return "";
  return name.trim().toLowerCase();
}

function getEdgeOrientedCoords(
  graph: RoutingGraph,
  edgeIdx: number,
  reverseOrder = false,
): [number, number][] {
  const sIdx = graph.edgeSectionIdx[edgeIdx]!;
  const rawPts = sIdx >= 0 ? (graph.decodedSectionCoords[sIdx] ?? []) : [];
  const forward = graph.edgeForward[edgeIdx] === 1;
  const fromIdx = graph.edgeFromIdx[edgeIdx]!;
  const toIdx = graph.edgeToIdx[edgeIdx]!;

  let pts: [number, number][];
  if (rawPts.length >= 2) {
    pts = forward
      ? rawPts.map(([lon, lat]) => [lon, lat])
      : rawPts
          .slice()
          .reverse()
          .map(([lon, lat]) => [lon, lat]);
  } else {
    pts = [
      [graph.nodeLon[fromIdx]!, graph.nodeLat[fromIdx]!],
      [graph.nodeLon[toIdx]!, graph.nodeLat[toIdx]!],
    ];
  }

  return reverseOrder ? pts.reverse() : pts;
}

function typeSortOrder(type: SignType): number {
  switch (type) {
    case "info":
      return 0;
    case "deviation":
      return 1;
    case "rappel":
      return 2;
    case "barree":
      return 3;
  }
}

/**
 * Propose signage for an event based on closures and car detours (REQ-SIG-01, REQ-SIG-02):
 * - "barree" 15 m before each closure end node facing incoming traffic
 * - "deviation" at the first node where a detour diverges from its baseline
 * - "rappel" at junctions along a detour turning > 45° onto a different street name
 * - "info" 50 m inside each gateway that has >= 1 diverted trip
 * - merges same-type signs within 25 m facing the same direction (<= 45°)
 * - numbers signs sequentially starting from the highest-weight gateway
 */
export function proposeSigns(
  graph: RoutingGraph,
  gateways: readonly Gateway[],
  places: readonly Place[],
  closures: readonly ClosureInput[],
  carResult: ProfileResult,
): Sign[] {
  const gatewayById = new Map<string, Gateway>();
  for (const g of gateways) {
    gatewayById.set(g.id, g);
  }
  const placeById = new Map<string, Place>();
  for (const p of places) {
    placeById.set(p.id, p);
  }

  const enabledGateways = gateways
    .filter((g) => g.enabled && graph.nodeIdToIdx.has(g.nodeId))
    .slice()
    .sort((a, b) => {
      const wDiff = effectiveGatewayWeight(b) - effectiveGatewayWeight(a);
      if (Math.abs(wDiff) > 1e-9) return wDiff;
      return a.id.localeCompare(b.id);
    });

  const topGateway = enabledGateways[0];
  const defaultAnchorWeight = topGateway ? effectiveGatewayWeight(topGateway) : 1;
  const defaultAnchorId = topGateway?.id ?? "";
  const defaultAnchorIdx = topGateway ? (graph.nodeIdToIdx.get(topGateway.nodeId) ?? 0) : 0;
  const defaultAnchorLon = graph.nodeCount > 0 ? (graph.nodeLon[defaultAnchorIdx] ?? 0) : 0;
  const defaultAnchorLat = graph.nodeCount > 0 ? (graph.nodeLat[defaultAnchorIdx] ?? 0) : 0;

  const destinationLabel = (targetId: string): string => {
    const gw = gatewayById.get(targetId);
    if (gw) return gw.name;
    const pl = placeById.get(targetId);
    if (pl) return pl.name;
    return targetId;
  };

  const resolvedCar = resolveBlockedEdges(graph, closures, "car");
  const candidates: RawSignCandidate[] = [];

  // 1. "barree" signs: 15 m before each closure end node on incoming open car edges
  for (const closure of closures) {
    const sectionIds = resolveClosureSectionIds(graph, closure);
    if (sectionIds.length === 0) continue;

    const closureSectionSet = new Set<number>(sectionIds);
    const closureEntryNodeIndices = new Set<number>();
    let closedStreetName: string | null = null;

    for (const sId of sectionIds) {
      const sIdx = graph.sectionIdToIdx.get(sId);
      if (sIdx === undefined) continue;
      const sec = graph.sectionsByIdx[sIdx]!;
      if (!closedStreetName && sec.name) {
        closedStreetName = sec.name;
      }
      const edgeIndices = graph.sectionEdgeIndices[sIdx]!;
      for (let k = 0; k < edgeIndices.length; k++) {
        const eIdx = edgeIndices[k]!;
        if (resolvedCar.blockedEdgeIndices[eIdx] === 1) {
          // Traffic approaching edgeFromIdx[eIdx] would try to enter this blocked edge
          closureEntryNodeIndices.add(graph.edgeFromIdx[eIdx]!);
        }
      }
    }

    for (const nodeIdx of closureEntryNodeIndices) {
      const nodeId = graph.nodeIds[nodeIdx]!;
      const revBegin = graph.revAdjOffsets[nodeIdx]!;
      const revEnd = graph.revAdjOffsets[nodeIdx + 1]!;

      let placedOnIncoming = false;
      for (let k = revBegin; k < revEnd; k++) {
        const inEdgeIdx = graph.revAdjEdgeIndices[k]!;
        if (graph.edgeAllowCar[inEdgeIdx] === ACCESS_NO) continue;
        if (resolvedCar.blockedEdgeIndices[inEdgeIdx] === 1) continue;
        if (closureSectionSet.has(graph.edgeSectionId[inEdgeIdx]!)) continue;

        placedOnIncoming = true;
        const revCoords = getEdgeOrientedCoords(graph, inEdgeIdx, true);
        const [lon, lat] = pointAtDistanceAlongPolyline(revCoords, BARREE_OFFSET_M);
        const facingDeg = normalizeBearing(graph.edgeEndBearing[inEdgeIdx]! + 180);
        const inSecIdx = graph.edgeSectionIdx[inEdgeIdx]!;
        const inSec = inSecIdx >= 0 ? graph.sectionsByIdx[inSecIdx] : undefined;
        const street = inSec?.name ?? closedStreetName ?? "Rue sans nom";
        const label = closedStreetName ? `Route barrée — ${closedStreetName}` : "Route barrée";

        candidates.push({
          key: buildStableSignKey("barree", nodeId, facingDeg),
          type: "barree",
          lon,
          lat,
          facingDeg,
          street,
          label,
          closureId: closure.id,
          anchorWeight: defaultAnchorWeight,
          anchorGatewayId: defaultAnchorId,
          anchorLon: defaultAnchorLon,
          anchorLat: defaultAnchorLat,
        });
      }

      // Fallback: if closure touches a boundary node with no open incoming edge, place at the node itself
      if (!placedOnIncoming) {
        const lon = graph.nodeLon[nodeIdx]!;
        const lat = graph.nodeLat[nodeIdx]!;
        const facingDeg = 0;
        const street = closedStreetName ?? "Rue sans nom";
        const label = closedStreetName ? `Route barrée — ${closedStreetName}` : "Route barrée";
        candidates.push({
          key: buildStableSignKey("barree", nodeId, facingDeg),
          type: "barree",
          lon,
          lat,
          facingDeg,
          street,
          label,
          closureId: closure.id,
          anchorWeight: defaultAnchorWeight,
          anchorGatewayId: defaultAnchorId,
          anchorLon: defaultAnchorLon,
          anchorLat: defaultAnchorLat,
        });
      }
    }
  }

  // Track gateways that have at least one diverted trip (and their preferred first detour edge)
  const divertedGatewayFirstEdge = new Map<string, number>();

  // 2. "deviation" (divergence from baseline) and 3. "rappel" (turns > 45° onto a new street)
  for (const detour of carResult.detours) {
    if (detour.detour.length === 0) continue;

    const originGw = gatewayById.get(detour.from);
    const originWeight = originGw ? effectiveGatewayWeight(originGw) : defaultAnchorWeight;
    const originNodeIdx = originGw
      ? (graph.nodeIdToIdx.get(originGw.nodeId) ?? defaultAnchorIdx)
      : defaultAnchorIdx;
    const anchorLon = graph.nodeLon[originNodeIdx] ?? defaultAnchorLon;
    const anchorLat = graph.nodeLat[originNodeIdx] ?? defaultAnchorLat;
    const destName = destinationLabel(detour.to);

    if (originGw && !divertedGatewayFirstEdge.has(originGw.id)) {
      const firstEdgeIdx = graph.edgeIdToIdx.get(detour.detour[0]!);
      if (firstEdgeIdx !== undefined) {
        divertedGatewayFirstEdge.set(originGw.id, firstEdgeIdx);
      }
    }

    // First divergence index between detour and baseline
    let divIdx = 0;
    const minLen = Math.min(detour.baseline.length, detour.detour.length);
    while (divIdx < minLen && detour.baseline[divIdx] === detour.detour[divIdx]) {
      divIdx += 1;
    }

    if (divIdx < detour.detour.length) {
      const divEdgeIdx = graph.edgeIdToIdx.get(detour.detour[divIdx]!);
      if (divEdgeIdx !== undefined) {
        const divNodeIdx = graph.edgeFromIdx[divEdgeIdx]!;
        const divNodeId = graph.nodeIds[divNodeIdx]!;
        const prevEdgeIdx =
          divIdx > 0 ? graph.edgeIdToIdx.get(detour.detour[divIdx - 1]!) : undefined;

        let lon = graph.nodeLon[divNodeIdx]!;
        let lat = graph.nodeLat[divNodeIdx]!;
        let facingDeg: number;
        let street: string;

        if (prevEdgeIdx !== undefined) {
          const revCoords = getEdgeOrientedCoords(graph, prevEdgeIdx, true);
          [lon, lat] = pointAtDistanceAlongPolyline(revCoords, 10);
          facingDeg = normalizeBearing(graph.edgeEndBearing[prevEdgeIdx]! + 180);
          const prevSecIdx = graph.edgeSectionIdx[prevEdgeIdx]!;
          const prevSec = prevSecIdx >= 0 ? graph.sectionsByIdx[prevSecIdx] : undefined;
          const divSecIdx = graph.edgeSectionIdx[divEdgeIdx]!;
          const divSec = divSecIdx >= 0 ? graph.sectionsByIdx[divSecIdx] : undefined;
          street = prevSec?.name ?? divSec?.name ?? "Rue sans nom";
        } else {
          facingDeg = normalizeBearing(graph.edgeStartBearing[divEdgeIdx]! + 180);
          const divSecIdx = graph.edgeSectionIdx[divEdgeIdx]!;
          const divSec = divSecIdx >= 0 ? graph.sectionsByIdx[divSecIdx] : undefined;
          street = divSec?.name ?? "Rue sans nom";
        }

        candidates.push({
          key: buildStableSignKey("deviation", divNodeId, facingDeg),
          type: "deviation",
          lon,
          lat,
          facingDeg,
          street,
          label: `Déviation → ${destName}`,
          anchorWeight: originWeight,
          anchorGatewayId: detour.from,
          anchorLon,
          anchorLat,
        });
      }
    }

    // "rappel" along detour wherever turn > 45° onto a different street name
    for (let i = 1; i < detour.detour.length; i++) {
      const prevEdgeIdx = graph.edgeIdToIdx.get(detour.detour[i - 1]!);
      const currEdgeIdx = graph.edgeIdToIdx.get(detour.detour[i]!);
      if (prevEdgeIdx === undefined || currEdgeIdx === undefined) continue;

      const angle = turnAngleDeg(
        graph.edgeEndBearing[prevEdgeIdx]!,
        graph.edgeStartBearing[currEdgeIdx]!,
      );
      if (angle <= RAPPEL_MIN_TURN_DEG) continue;

      const prevSecIdx = graph.edgeSectionIdx[prevEdgeIdx]!;
      const currSecIdx = graph.edgeSectionIdx[currEdgeIdx]!;
      const prevSec = prevSecIdx >= 0 ? graph.sectionsByIdx[prevSecIdx] : undefined;
      const currSec = currSecIdx >= 0 ? graph.sectionsByIdx[currSecIdx] : undefined;

      const prevNameNorm = normalizeStreetKey(prevSec?.name ?? null);
      const currNameNorm = normalizeStreetKey(currSec?.name ?? null);
      if (prevNameNorm === currNameNorm) continue;

      const turnNodeIdx = graph.edgeFromIdx[currEdgeIdx]!;
      const turnNodeId = graph.nodeIds[turnNodeIdx]!;
      const facingDeg = normalizeBearing(graph.edgeEndBearing[prevEdgeIdx]! + 180);
      const street = currSec?.name ?? prevSec?.name ?? "Rue sans nom";

      candidates.push({
        key: buildStableSignKey("rappel", turnNodeId, facingDeg),
        type: "rappel",
        lon: graph.nodeLon[turnNodeIdx]!,
        lat: graph.nodeLat[turnNodeIdx]!,
        facingDeg,
        street,
        label: `Rappel déviation → ${destName}`,
        anchorWeight: originWeight,
        anchorGatewayId: detour.from,
        anchorLon,
        anchorLat,
      });
    }
  }

  // 4. "info" signs: 50 m inside each gateway with >= 1 diverted trip
  for (const gw of enabledGateways) {
    const firstDetourEdgeIdx = divertedGatewayFirstEdge.get(gw.id);
    if (firstDetourEdgeIdx === undefined) continue;

    const gwNodeIdx = graph.nodeIdToIdx.get(gw.nodeId);
    if (gwNodeIdx === undefined) continue;

    const fwdCoords = getEdgeOrientedCoords(graph, firstDetourEdgeIdx, false);
    const [lon, lat] = pointAtDistanceAlongPolyline(fwdCoords, INFO_OFFSET_M);
    const facingDeg = normalizeBearing(graph.edgeStartBearing[firstDetourEdgeIdx]! + 180);
    const secIdx = graph.edgeSectionIdx[firstDetourEdgeIdx]!;
    const sec = secIdx >= 0 ? graph.sectionsByIdx[secIdx] : undefined;
    const street = sec?.name ?? gw.name;

    candidates.push({
      key: buildStableSignKey("info", gw.nodeId, facingDeg),
      type: "info",
      lon,
      lat,
      facingDeg,
      street,
      label: `Information préalable — ${gw.name}`,
      anchorWeight: effectiveGatewayWeight(gw),
      anchorGatewayId: gw.id,
      anchorLon: graph.nodeLon[gwNodeIdx]!,
      anchorLat: graph.nodeLat[gwNodeIdx]!,
    });
  }

  // Deterministic pre-sort so highest-weight gateway signs take precedence when merging
  candidates.sort((a, b) => {
    const wDiff = b.anchorWeight - a.anchorWeight;
    if (Math.abs(wDiff) > 1e-9) return wDiff;
    const tDiff = typeSortOrder(a.type) - typeSortOrder(b.type);
    if (tDiff !== 0) return tDiff;
    const kDiff = a.key.localeCompare(b.key);
    if (kDiff !== 0) return kDiff;
    return a.label.localeCompare(b.label);
  });

  // 5. Merge same-type signs within 25 m facing the same direction (<= 45°)
  const merged: RawSignCandidate[] = [];
  for (const cand of candidates) {
    let wasMerged = false;
    for (const kept of merged) {
      if (kept.type !== cand.type) continue;
      if (
        haversineM(kept.lon, kept.lat, cand.lon, cand.lat) <= MERGE_MAX_DIST_M &&
        turnAngleDeg(kept.facingDeg, cand.facingDeg) <= MERGE_MAX_BEARING_DIFF_DEG
      ) {
        wasMerged = true;
        break;
      }
    }
    if (!wasMerged) {
      merged.push(cand);
    }
  }

  // 6. Number signs sequentially along main roads starting from the highest-weight gateway
  merged.sort((a, b) => {
    const wDiff = b.anchorWeight - a.anchorWeight;
    if (Math.abs(wDiff) > 1e-9) return wDiff;
    const gwDiff = a.anchorGatewayId.localeCompare(b.anchorGatewayId);
    if (gwDiff !== 0) return gwDiff;
    const dA = haversineM(a.anchorLon, a.anchorLat, a.lon, a.lat);
    const dB = haversineM(b.anchorLon, b.anchorLat, b.lon, b.lat);
    if (Math.abs(dA - dB) > 1e-3) return dA - dB;
    const tDiff = typeSortOrder(a.type) - typeSortOrder(b.type);
    if (tDiff !== 0) return tDiff;
    return a.key.localeCompare(b.key);
  });

  // Deduplicate keys cleanly if two spatially separated signs ever collided on hash
  const usedKeys = new Set<string>();
  return merged.map((item, idx) => {
    let key = item.key;
    if (usedKeys.has(key)) {
      key = shortHash(`${item.key}:${Math.round(item.lon * 1e5)}:${Math.round(item.lat * 1e5)}`);
    }
    usedKeys.add(key);

    const sign: Sign = {
      key,
      number: idx + 1,
      type: item.type,
      lon: Math.round(item.lon * 1e6) / 1e6,
      lat: Math.round(item.lat * 1e6) / 1e6,
      facingDeg: item.facingDeg,
      street: item.street,
      label: item.label,
    };
    if (item.closureId !== undefined) {
      sign.closureId = item.closureId;
    }
    return sign;
  });
}

/**
 * Apply manual sign edits (`move`, `relabel`, `delete`, `add`) on top of proposed signs (REQ-SIG-03).
 *
 * Manual edits survive recalculation unless their related closure was deleted
 * (when `activeClosureIds` is supplied and `edit.payload.closureId` is no longer active).
 */
export function applySignEdits(
  proposed: readonly Sign[],
  edits: readonly SignEdit[],
  activeClosureIds?: ReadonlySet<string>,
): Sign[] {
  const activeEdits = edits.filter((edit) => {
    if (activeClosureIds && edit.payload.closureId !== undefined) {
      return activeClosureIds.has(edit.payload.closureId);
    }
    return true;
  });

  const editsByKey = new Map<string, SignEdit[]>();
  const additions: SignEdit[] = [];

  for (const edit of activeEdits) {
    if (edit.action === "add") {
      additions.push(edit);
      continue;
    }
    let list = editsByKey.get(edit.signKey);
    if (!list) {
      list = [];
      editsByKey.set(edit.signKey, list);
    }
    list.push(edit);
  }

  const result: Sign[] = [];

  for (const base of proposed) {
    const signEdits = editsByKey.get(base.key);
    if (!signEdits || signEdits.length === 0) {
      result.push({ ...base });
      continue;
    }

    let deleted = false;
    let current: Sign = { ...base };
    for (const edit of signEdits) {
      if (edit.action === "delete") {
        deleted = true;
        break;
      }
      if (edit.action === "move") {
        current = {
          ...current,
          lon: edit.payload.lon ?? current.lon,
          lat: edit.payload.lat ?? current.lat,
          facingDeg:
            edit.payload.facingDeg !== undefined
              ? normalizeBearing(edit.payload.facingDeg)
              : current.facingDeg,
        };
      } else if (edit.action === "relabel") {
        current = {
          ...current,
          label: edit.payload.label ?? current.label,
          street: edit.payload.street ?? current.street,
        };
      }
    }

    if (!deleted) {
      result.push(current);
    }
  }

  // Append manually added signs (preserving any subsequent move/relabel/delete on the added key)
  for (const addEdit of additions) {
    const subsequent = editsByKey.get(addEdit.signKey) ?? [];
    if (subsequent.some((e) => e.action === "delete")) {
      continue;
    }
    let added: Sign = {
      key: addEdit.signKey,
      number: 0,
      type: addEdit.payload.type ?? "info",
      lon: addEdit.payload.lon ?? 0,
      lat: addEdit.payload.lat ?? 0,
      facingDeg: normalizeBearing(addEdit.payload.facingDeg ?? 0),
      street: addEdit.payload.street ?? "Rue sans nom",
      label: addEdit.payload.label ?? "Panneau",
      ...(addEdit.payload.closureId !== undefined ? { closureId: addEdit.payload.closureId } : {}),
    };

    for (const edit of subsequent) {
      if (edit.action === "move") {
        added = {
          ...added,
          lon: edit.payload.lon ?? added.lon,
          lat: edit.payload.lat ?? added.lat,
          facingDeg:
            edit.payload.facingDeg !== undefined
              ? normalizeBearing(edit.payload.facingDeg)
              : added.facingDeg,
        };
      } else if (edit.action === "relabel") {
        added = {
          ...added,
          label: edit.payload.label ?? added.label,
          street: edit.payload.street ?? added.street,
        };
      }
    }

    result.push(added);
  }

  return result.map((s, idx) => ({ ...s, number: idx + 1 }));
}
