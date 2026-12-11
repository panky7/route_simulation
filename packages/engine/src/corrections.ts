/**
 * Pure local corrections applicator so browser and server apply mairie corrections
 * immediately on top of OpenStreetMap data with precedence (REQ-NET-05, REQ-COR-01).
 */

import { sectionRefMatches } from "./graph.js";
import type { Access, Edge, LocalCorrection, NetworkBuild, Section } from "./types.js";

function parseAccessValue(raw: string): Access | null {
  const norm = raw.trim().toLowerCase();
  if (norm === "yes" || norm === "oui" || norm === "autorise" || norm === "autorisé") return "yes";
  if (norm === "destination" || norm === "riverains" || norm === "desserte") return "destination";
  if (norm === "no" || norm === "non" || norm === "interdit") return "no";
  return null;
}

function parsePositiveNumber(raw: string): number | null {
  const normalized = raw.trim().replace(",", ".");
  const match = normalized.match(/^(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function addCorrectionId(existing: readonly string[], id: string): string[] {
  if (existing.includes(id)) return [...existing];
  return [...existing, id];
}

/**
 * Apply local corrections on top of a `NetworkBuild` without mutating the original build.
 * Active local corrections always take precedence over OSM values (`REQ-NET-05`).
 */
export function applyLocalCorrections(
  network: NetworkBuild,
  corrections: readonly LocalCorrection[],
): NetworkBuild {
  const active = corrections.filter((c) => c.status !== "orphaned" && c.status !== "obsolete");
  if (active.length === 0) {
    return network;
  }

  // Deep-clone sections and edges so input NetworkBuild stays immutable
  const sections: Section[] = network.sections.map((s) => ({
    ...s,
    ref: {
      a: [s.ref.a[0], s.ref.a[1]],
      b: [s.ref.b[0], s.ref.b[1]],
      name: s.ref.name,
      osmWayIds: [...s.ref.osmWayIds],
    },
    edgeIds: [...s.edgeIds],
    osmWayIds: [...s.osmWayIds],
  }));

  const edgesById = new Map<number, Edge>();
  let maxEdgeId = 0;
  for (const e of network.edges) {
    if (e.id > maxEdgeId) maxEdgeId = e.id;
    edgesById.set(e.id, {
      ...e,
      allow: { ...e.allow },
      limits: { ...e.limits },
      corrected: [...e.corrected],
    });
  }

  const sectionById = new Map<number, Section>();
  for (const s of sections) {
    sectionById.set(s.id, s);
  }

  for (const cor of active) {
    let targetSection: Section | undefined;
    if (cor.sectionId !== undefined) {
      targetSection = sectionById.get(cor.sectionId);
    }
    if (!targetSection) {
      targetSection = sections.find((s) => sectionRefMatches(s.ref, cor.sectionRef));
    }
    if (!targetSection) {
      continue;
    }

    const secEdges: Edge[] = targetSection.edgeIds
      .map((id) => edgesById.get(id))
      .filter((e): e is Edge => e !== undefined);
    if (secEdges.length === 0) {
      continue;
    }

    switch (cor.field) {
      case "oneway": {
        const dir = cor.value.trim().toLowerCase();
        const fwd = secEdges.find((e) => e.forward);
        const bwd = secEdges.find((e) => !e.forward);

        if (dir === "forward" || dir === "yes" || dir === "1") {
          if (bwd) {
            edgesById.delete(bwd.id);
          }
          if (fwd) {
            fwd.corrected = addCorrectionId(fwd.corrected, cor.id);
            targetSection.edgeIds = [fwd.id];
          } else if (bwd) {
            maxEdgeId += 1;
            const created: Edge = {
              ...bwd,
              id: maxEdgeId,
              from: bwd.to,
              to: bwd.from,
              forward: true,
              allow: { ...bwd.allow },
              limits: { ...bwd.limits },
              corrected: addCorrectionId(bwd.corrected, cor.id),
            };
            edgesById.set(created.id, created);
            targetSection.edgeIds = [created.id];
          }
        } else if (dir === "backward" || dir === "-1" || dir === "reverse") {
          if (fwd) {
            edgesById.delete(fwd.id);
          }
          if (bwd) {
            bwd.corrected = addCorrectionId(bwd.corrected, cor.id);
            targetSection.edgeIds = [bwd.id];
          } else if (fwd) {
            maxEdgeId += 1;
            const created: Edge = {
              ...fwd,
              id: maxEdgeId,
              from: fwd.to,
              to: fwd.from,
              forward: false,
              allow: { ...fwd.allow },
              limits: { ...fwd.limits },
              corrected: addCorrectionId(fwd.corrected, cor.id),
            };
            edgesById.set(created.id, created);
            targetSection.edgeIds = [created.id];
          }
        } else if (dir === "both" || dir === "no") {
          let finalFwd = fwd;
          let finalBwd = bwd;
          if (!finalFwd && finalBwd) {
            maxEdgeId += 1;
            finalFwd = {
              ...finalBwd,
              id: maxEdgeId,
              from: finalBwd.to,
              to: finalBwd.from,
              forward: true,
              allow: { ...finalBwd.allow },
              limits: { ...finalBwd.limits },
              corrected: [...finalBwd.corrected],
            };
            edgesById.set(finalFwd.id, finalFwd);
          } else if (!finalBwd && finalFwd) {
            maxEdgeId += 1;
            finalBwd = {
              ...finalFwd,
              id: maxEdgeId,
              from: finalFwd.to,
              to: finalFwd.from,
              forward: false,
              allow: { ...finalFwd.allow },
              limits: { ...finalFwd.limits },
              corrected: [...finalFwd.corrected],
            };
            edgesById.set(finalBwd.id, finalBwd);
          }
          const ids: number[] = [];
          if (finalFwd) {
            finalFwd.corrected = addCorrectionId(finalFwd.corrected, cor.id);
            ids.push(finalFwd.id);
          }
          if (finalBwd) {
            finalBwd.corrected = addCorrectionId(finalBwd.corrected, cor.id);
            ids.push(finalBwd.id);
          }
          targetSection.edgeIds = ids;
        }
        break;
      }

      case "hgv": {
        const access = parseAccessValue(cor.value);
        if (access !== null) {
          for (const e of secEdges) {
            e.allow.hgv = access;
            e.corrected = addCorrectionId(e.corrected, cor.id);
          }
        }
        break;
      }

      case "width": {
        const widthM = parsePositiveNumber(cor.value);
        if (widthM !== null) {
          for (const e of secEdges) {
            e.limits.widthM = widthM;
            e.widthKnown = true;
            e.corrected = addCorrectionId(e.corrected, cor.id);
          }
        }
        break;
      }

      case "weight": {
        const weightT = parsePositiveNumber(cor.value);
        if (weightT !== null) {
          for (const e of secEdges) {
            e.limits.weightT = weightT;
            e.corrected = addCorrectionId(e.corrected, cor.id);
          }
        }
        break;
      }

      case "height": {
        const heightM = parsePositiveNumber(cor.value);
        if (heightM !== null) {
          for (const e of secEdges) {
            e.limits.heightM = heightM;
            e.corrected = addCorrectionId(e.corrected, cor.id);
          }
        }
        break;
      }

      case "deadend": {
        const isDeadEnd = cor.value.trim().toLowerCase() !== "false" && cor.value.trim() !== "0";
        if (isDeadEnd) {
          for (const e of secEdges) {
            e.allow.car = "no";
            e.allow.hgv = "no";
            e.allow.bus = "no";
            e.allow.emergency = "no";
            e.corrected = addCorrectionId(e.corrected, cor.id);
          }
        }
        break;
      }

      case "speed": {
        const speedKmh = parsePositiveNumber(cor.value);
        if (speedKmh !== null) {
          for (const e of secEdges) {
            e.speedKmh = speedKmh;
            e.speedSource = "correction";
            e.corrected = addCorrectionId(e.corrected, cor.id);
          }
        }
        break;
      }

      case "note": {
        for (const e of secEdges) {
          e.corrected = addCorrectionId(e.corrected, cor.id);
        }
        break;
      }
    }
  }

  // Filter turn restrictions referencing removed edges
  const validEdgeIds = new Set(edgesById.keys());
  const turnRestrictions = network.turnRestrictions.filter(
    (tr) => validEdgeIds.has(tr.fromEdge) && validEdgeIds.has(tr.toEdge),
  );

  const edges = [...edgesById.values()].sort((a, b) => a.id - b.id);

  return {
    ...network,
    sections,
    edges,
    turnRestrictions,
  };
}
