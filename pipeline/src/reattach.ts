/**
 * T-22: Stable SectionRef re-attachment algorithm (specs/data-model.md §4)
 * and local correction overlay application (REQ-NET-05, REQ-COR-05).
 */

import { haversineM, normalizeStreetName } from "./geo.js";
import type { Access, Edge, NetworkBuild, Section, SectionRef } from "./types.js";

export type ReattachStrategy = "exact" | "nearby_15m" | "chain" | "orphaned";

export type ReattachResult =
  | { status: "attached"; sectionIds: number[]; strategy: Exclude<ReattachStrategy, "orphaned"> }
  | { status: "orphaned"; sectionIds: []; strategy: "orphaned" };

export type LocalCorrectionInput = {
  id: string;
  sectionRef: SectionRef;
  field: "oneway" | "hgv" | "width" | "weight" | "height" | "deadend" | "speed" | "note";
  value: string;
  reason: string;
  status?: "active" | "orphaned" | "obsolete";
  /** Optional known length in metres from previous build for step 3 (<= 1.3x length) */
  originalLengthM?: number;
};

function coordsEqualExact(p1: [number, number], p2: [number, number]): boolean {
  return p1[0] === p2[0] && p1[1] === p2[1];
}

function namesMatch(a: string | null, b: string | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return normalizeStreetName(a) === normalizeStreetName(b);
}

function sectionEndpoints(
  section: Section,
  edgeById: ReadonlyMap<number, Edge>,
): { fromNode: number; toNode: number } | null {
  const firstId = section.edgeIds[0];
  if (firstId === undefined) return null;
  const edge = edgeById.get(firstId);
  if (!edge) return null;
  return edge.forward
    ? { fromNode: edge.from, toNode: edge.to }
    : { fromNode: edge.to, toNode: edge.from };
}

/**
 * Re-attach a stored `SectionRef` onto a rebuilt `NetworkBuild` using the exact 4-step algorithm
 * in specs/data-model.md §4:
 * 1. Exact match on rounded `a` and `b` (either order) -> attach.
 * 2. Sections whose ends are both within 15 m of `a` and `b` and whose name matches -> attach.
 * 3. Chain of sections between nodes nearest `a` and `b` (shortest path <= 1.3 * original length)
 *    along same-name streets -> attach to the chain.
 * 4. Otherwise -> orphaned.
 */
export function reattachSectionRef(
  ref: SectionRef,
  newNetwork: NetworkBuild,
  originalLengthM?: number,
): ReattachResult {
  // Step 1: Exact match on rounded a and b (either order)
  for (const section of newNetwork.sections) {
    const sameOrder =
      coordsEqualExact(ref.a, section.ref.a) && coordsEqualExact(ref.b, section.ref.b);
    const reverseOrder =
      coordsEqualExact(ref.a, section.ref.b) && coordsEqualExact(ref.b, section.ref.a);
    if (sameOrder || reverseOrder) {
      return { status: "attached", sectionIds: [section.id], strategy: "exact" };
    }
  }

  // Step 2: Both endpoints within 15 m of a and b (either order) AND matching street name
  let bestNearbyId: number | null = null;
  let bestNearbyScore = Infinity;
  for (const section of newNetwork.sections) {
    if (!namesMatch(ref.name, section.name)) continue;
    const dSameA = haversineM(ref.a[0], ref.a[1], section.ref.a[0], section.ref.a[1]);
    const dSameB = haversineM(ref.b[0], ref.b[1], section.ref.b[0], section.ref.b[1]);
    if (dSameA <= 15 && dSameB <= 15) {
      const score = dSameA + dSameB;
      if (score < bestNearbyScore) {
        bestNearbyScore = score;
        bestNearbyId = section.id;
      }
    }
    const dRevA = haversineM(ref.a[0], ref.a[1], section.ref.b[0], section.ref.b[1]);
    const dRevB = haversineM(ref.b[0], ref.b[1], section.ref.a[0], section.ref.a[1]);
    if (dRevA <= 15 && dRevB <= 15) {
      const score = dRevA + dRevB;
      if (score < bestNearbyScore) {
        bestNearbyScore = score;
        bestNearbyId = section.id;
      }
    }
  }
  if (bestNearbyId !== null) {
    return { status: "attached", sectionIds: [bestNearbyId], strategy: "nearby_15m" };
  }

  // Step 3: Shortest path chain along same-name streets between nodes nearest a and b (<= 1.3x length)
  if (ref.name !== null && newNetwork.nodes.length > 0) {
    let nearestA: number | null = null;
    let nearestADist = Infinity;
    let nearestB: number | null = null;
    let nearestBDist = Infinity;

    for (const node of newNetwork.nodes) {
      const da = haversineM(ref.a[0], ref.a[1], node.lon, node.lat);
      if (da < nearestADist) {
        nearestADist = da;
        nearestA = node.id;
      }
      const db = haversineM(ref.b[0], ref.b[1], node.lon, node.lat);
      if (db < nearestBDist) {
        nearestBDist = db;
        nearestB = node.id;
      }
    }

    if (
      nearestA !== null &&
      nearestB !== null &&
      nearestA !== nearestB &&
      nearestADist <= 25 &&
      nearestBDist <= 25
    ) {
      const edgeById = new Map(newNetwork.edges.map((e) => [e.id, e]));
      const adj = new Map<number, { to: number; sectionId: number; lengthM: number }[]>();

      for (const section of newNetwork.sections) {
        if (!namesMatch(ref.name, section.name)) continue;
        const eps = sectionEndpoints(section, edgeById);
        if (!eps) continue;
        let listA = adj.get(eps.fromNode);
        if (!listA) {
          listA = [];
          adj.set(eps.fromNode, listA);
        }
        listA.push({ to: eps.toNode, sectionId: section.id, lengthM: section.lengthM });

        let listB = adj.get(eps.toNode);
        if (!listB) {
          listB = [];
          adj.set(eps.toNode, listB);
        }
        listB.push({ to: eps.fromNode, sectionId: section.id, lengthM: section.lengthM });
      }

      // Dijkstra over same-name sections
      const dist = new Map<number, number>([[nearestA, 0]]);
      const prev = new Map<number, { prevNode: number; sectionId: number }>();
      const visited = new Set<number>();

      while (true) {
        let curr: number | null = null;
        let currDist = Infinity;
        for (const [nodeId, d] of dist.entries()) {
          if (!visited.has(nodeId) && d < currDist) {
            currDist = d;
            curr = nodeId;
          }
        }
        if (curr === null || curr === nearestB) break;
        visited.add(curr);

        for (const step of adj.get(curr) ?? []) {
          const nd = currDist + step.lengthM;
          if (nd < (dist.get(step.to) ?? Infinity)) {
            dist.set(step.to, nd);
            prev.set(step.to, { prevNode: curr, sectionId: step.sectionId });
          }
        }
      }

      const chainDist = dist.get(nearestB);
      const chordLengthM = haversineM(ref.a[0], ref.a[1], ref.b[0], ref.b[1]);
      const baseLengthM = Math.max(originalLengthM ?? chordLengthM, chordLengthM, 1);

      if (chainDist !== undefined && chainDist <= 1.3 * baseLengthM) {
        const chain: number[] = [];
        let cursor = nearestB;
        while (cursor !== nearestA) {
          const p = prev.get(cursor);
          if (!p) break;
          chain.push(p.sectionId);
          cursor = p.prevNode;
        }
        if (cursor === nearestA && chain.length > 0) {
          chain.reverse();
          return { status: "attached", sectionIds: chain, strategy: "chain" };
        }
      }
    }
  }

  // Step 4: Orphaned
  return { status: "orphaned", sectionIds: [], strategy: "orphaned" };
}

function cloneNetwork(network: NetworkBuild): NetworkBuild {
  return {
    ...network,
    bbox: [...network.bbox],
    nodes: network.nodes.map((n) => ({ ...n })),
    sections: network.sections.map((s) => ({
      ...s,
      ref: { ...s.ref, a: [...s.ref.a], b: [...s.ref.b], osmWayIds: [...s.ref.osmWayIds] },
      edgeIds: [...s.edgeIds],
      osmWayIds: [...s.osmWayIds],
    })),
    edges: network.edges.map((e) => ({
      ...e,
      allow: { ...e.allow },
      limits: { ...e.limits },
      corrected: [...e.corrected],
    })),
    turnRestrictions: network.turnRestrictions.map((tr) => ({ ...tr })),
  };
}

/**
 * Apply local mairie corrections on top of an OSM `NetworkBuild` so local corrections
 * take precedence over OSM tags (REQ-NET-05).
 */
export function applyLocalCorrectionsToBuild(
  network: NetworkBuild,
  corrections: readonly LocalCorrectionInput[],
): { network: NetworkBuild; appliedIds: string[]; orphanedIds: string[] } {
  const out = cloneNetwork(network);
  const sectionById = new Map(out.sections.map((s) => [s.id, s]));
  const edgeById = new Map(out.edges.map((e) => [e.id, e]));
  const appliedIds: string[] = [];
  const orphanedIds: string[] = [];

  for (const cor of corrections) {
    if (cor.status && cor.status !== "active") continue;
    const match = reattachSectionRef(cor.sectionRef, out, cor.originalLengthM);
    if (match.status === "orphaned") {
      orphanedIds.push(cor.id);
      continue;
    }

    appliedIds.push(cor.id);
    for (const secId of match.sectionIds) {
      const section = sectionById.get(secId);
      if (!section) continue;
      const sectionEdges = section.edgeIds
        .map((eid) => edgeById.get(eid))
        .filter((e): e is Edge => e !== undefined);
      if (sectionEdges.length === 0) continue;

      const template = sectionEdges[0];
      if (!template) continue;
      const startNode = template.forward ? template.from : template.to;
      const endNode = template.forward ? template.to : template.from;

      if (cor.field === "oneway") {
        const dir = cor.value.trim().toLowerCase();
        const ensureEdge = (forward: boolean): Edge => {
          const existing = sectionEdges.find((e) => e.forward === forward);
          if (existing) return existing;
          const newId = out.edges.length;
          const created: Edge = {
            ...template,
            id: newId,
            from: forward ? startNode : endNode,
            to: forward ? endNode : startNode,
            forward,
            allow: { ...template.allow },
            limits: { ...template.limits },
            corrected: [...template.corrected],
          };
          out.edges.push(created);
          edgeById.set(newId, created);
          section.edgeIds.push(newId);
          return created;
        };

        if (dir === "forward" || dir === "backward") {
          const keepForward = dir === "forward";
          const kept = ensureEdge(keepForward);
          if (!kept.corrected.includes(cor.id)) kept.corrected.push(cor.id);
          const removedIds = new Set(section.edgeIds.filter((eid) => eid !== kept.id));
          section.edgeIds = [kept.id];
          out.edges = out.edges.filter((e) => !removedIds.has(e.id));
          for (const rid of removedIds) edgeById.delete(rid);
        } else if (dir === "both") {
          const f = ensureEdge(true);
          const b = ensureEdge(false);
          if (!f.corrected.includes(cor.id)) f.corrected.push(cor.id);
          if (!b.corrected.includes(cor.id)) b.corrected.push(cor.id);
        }
        continue;
      }

      for (const edge of sectionEdges) {
        if (!edge.corrected.includes(cor.id)) {
          edge.corrected.push(cor.id);
        }
        switch (cor.field) {
          case "hgv": {
            const val = cor.value.trim().toLowerCase();
            if (val === "no" || val === "destination" || val === "yes") {
              edge.allow.hgv = val as Access;
            }
            break;
          }
          case "width": {
            const num = Number.parseFloat(cor.value.replace(",", "."));
            if (Number.isFinite(num) && num > 0) {
              edge.limits.widthM = num;
              edge.widthKnown = true;
            }
            break;
          }
          case "weight": {
            const num = Number.parseFloat(cor.value.replace(",", "."));
            if (Number.isFinite(num) && num > 0) {
              edge.limits.weightT = num;
            }
            break;
          }
          case "height": {
            const num = Number.parseFloat(cor.value.replace(",", "."));
            if (Number.isFinite(num) && num > 0) {
              edge.limits.heightM = num;
            }
            break;
          }
          case "speed": {
            const num = Number.parseFloat(cor.value.replace(",", "."));
            if (Number.isFinite(num) && num > 0) {
              edge.speedKmh = Math.round(num);
              edge.speedSource = "correction";
            }
            break;
          }
          case "deadend": {
            // Mark non-through access (destination only for cars/HGV/bus)
            edge.allow.car = "destination";
            edge.allow.hgv = "destination";
            edge.allow.bus = "destination";
            break;
          }
          case "note":
            break;
        }
      }
    }
  }

  return { network: out, appliedIds, orphanedIds };
}
