/**
 * T-22: Compare two `NetworkBuild` snapshots inside the commune to produce a structured
 * change report, stale-data check, and obsolete/orphaned local correction diagnostics.
 *
 * Implements REQ-NET-06, REQ-NET-08, REQ-COR-04, REQ-COR-05.
 */

import { reattachSectionRef, type LocalCorrectionInput } from "./reattach.js";
import type { Edge, NetworkBuild, Section, SectionRef } from "./types.js";

export const STALE_NETWORK_DAYS = 60;

export type SectionTagDiff = {
  field:
    | "oneway"
    | "allow.car"
    | "allow.hgv"
    | "allow.bus"
    | "allow.emergency"
    | "widthM"
    | "weightT"
    | "heightM"
    | "lengthM";
  before: string;
  after: string;
};

export type ChangedSectionReport = {
  sectionId: number;
  name: string | null;
  refRoute: string | null;
  sectionRef: SectionRef;
  changes: SectionTagDiff[];
};

export type SectionSummary = {
  sectionId: number;
  name: string | null;
  refRoute: string | null;
  sectionRef: SectionRef;
};

export type CorrectionStatusReport = {
  correctionId: string;
  field: LocalCorrectionInput["field"];
  value: string;
  streetName: string | null;
  reason: string;
};

export type NetworkChangeReport = {
  previousBuildId: string | null;
  currentBuildId: string;
  osmTimestamp: string;
  generatedAt: string;
  stale: boolean;
  ageDays: number;
  addedSections: SectionSummary[];
  removedSections: SectionSummary[];
  changedSections: ChangedSectionReport[];
  obsoleteCorrections: CorrectionStatusReport[];
  orphanedCorrections: CorrectionStatusReport[];
};

/**
 * Check whether network OSM data is older than `maxAgeDays` (default 60 days per REQ-NET-08).
 */
export function checkNetworkStaleness(
  osmTimestamp: string,
  now: Date = new Date(),
  maxAgeDays = STALE_NETWORK_DAYS,
): { stale: boolean; ageDays: number } {
  const parsed = new Date(osmTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return { stale: true, ageDays: Infinity };
  }
  const diffMs = Math.max(0, now.getTime() - parsed.getTime());
  const ageDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  return { stale: ageDays > maxAgeDays, ageDays };
}

function summarizeDirection(edges: readonly Edge[]): "forward" | "backward" | "both" | "none" {
  const hasF = edges.some((e) => e.forward && e.allow.car !== "no");
  const hasB = edges.some((e) => !e.forward && e.allow.car !== "no");
  if (hasF && hasB) return "both";
  if (hasF) return "forward";
  if (hasB) return "backward";
  return "none";
}

/**
 * Determine whether the rebuilt OSM section now matches an active local correction,
 * allowing the UI to suggest removing it (REQ-COR-04).
 */
export function doesOsmMatchCorrection(
  correction: LocalCorrectionInput,
  sectionEdges: readonly Edge[],
): boolean {
  if (sectionEdges.length === 0) return false;
  const first = sectionEdges[0];
  if (!first) return false;

  switch (correction.field) {
    case "oneway": {
      const target = correction.value.trim().toLowerCase();
      return summarizeDirection(sectionEdges) === target;
    }
    case "hgv": {
      const target = correction.value.trim().toLowerCase();
      return sectionEdges.every((e) => e.allow.hgv === target);
    }
    case "width": {
      const target = Number.parseFloat(correction.value.replace(",", "."));
      return (
        Number.isFinite(target) &&
        first.limits.widthM !== undefined &&
        Math.abs(first.limits.widthM - target) < 0.05
      );
    }
    case "weight": {
      const target = Number.parseFloat(correction.value.replace(",", "."));
      return (
        Number.isFinite(target) &&
        first.limits.weightT !== undefined &&
        Math.abs(first.limits.weightT - target) < 0.05
      );
    }
    case "height": {
      const target = Number.parseFloat(correction.value.replace(",", "."));
      return (
        Number.isFinite(target) &&
        first.limits.heightM !== undefined &&
        Math.abs(first.limits.heightM - target) < 0.05
      );
    }
    case "speed": {
      const target = Number.parseFloat(correction.value.replace(",", "."));
      return (
        Number.isFinite(target) &&
        first.speedSource === "maxspeed" &&
        Math.abs(first.speedKmh - target) <= 1
      );
    }
    case "deadend":
    case "note":
      return false;
  }
}

function compareSectionTags(
  oldEdges: readonly Edge[],
  newEdges: readonly Edge[],
): SectionTagDiff[] {
  const diffs: SectionTagDiff[] = [];
  const oldDir = summarizeDirection(oldEdges);
  const newDir = summarizeDirection(newEdges);
  if (oldDir !== newDir) {
    diffs.push({ field: "oneway", before: oldDir, after: newDir });
  }

  const oldRep = oldEdges[0];
  const newRep = newEdges[0];
  if (!oldRep || !newRep) return diffs;

  const profiles = ["car", "hgv", "bus", "emergency"] as const;
  for (const p of profiles) {
    if (oldRep.allow[p] !== newRep.allow[p]) {
      diffs.push({
        field: `allow.${p}`,
        before: oldRep.allow[p],
        after: newRep.allow[p],
      });
    }
  }

  const limitFields = ["widthM", "weightT", "heightM", "lengthM"] as const;
  for (const lf of limitFields) {
    const before = oldRep.limits[lf];
    const after = newRep.limits[lf];
    if (before !== after) {
      diffs.push({
        field: lf,
        before: before === undefined ? "aucune" : String(before),
        after: after === undefined ? "aucune" : String(after),
      });
    }
  }

  return diffs;
}

function toSummary(section: Section): SectionSummary {
  return {
    sectionId: section.id,
    name: section.name,
    refRoute: section.ref_route,
    sectionRef: section.ref,
  };
}

/**
 * Compare two `NetworkBuild` snapshots inside the commune (`inCommune: true`) and evaluate
 * active local corrections against the new OSM build (REQ-NET-06, REQ-NET-08, REQ-COR-04, REQ-COR-05).
 */
export function diffNetworkBuilds(
  previousNetwork: NetworkBuild | null,
  newNetwork: NetworkBuild,
  corrections: readonly LocalCorrectionInput[] = [],
  now: Date = new Date(),
): NetworkChangeReport {
  const { stale, ageDays } = checkNetworkStaleness(newNetwork.osmTimestamp, now);
  const newEdgesBySection = new Map<number, Edge[]>();
  for (const e of newNetwork.edges) {
    let list = newEdgesBySection.get(e.sectionId);
    if (!list) {
      list = [];
      newEdgesBySection.set(e.sectionId, list);
    }
    list.push(e);
  }

  const addedSections: SectionSummary[] = [];
  const removedSections: SectionSummary[] = [];
  const changedSections: ChangedSectionReport[] = [];

  if (previousNetwork) {
    const oldEdgesBySection = new Map<number, Edge[]>();
    for (const e of previousNetwork.edges) {
      let list = oldEdgesBySection.get(e.sectionId);
      if (!list) {
        list = [];
        oldEdgesBySection.set(e.sectionId, list);
      }
      list.push(e);
    }

    const newSectionById = new Map(newNetwork.sections.map((s) => [s.id, s]));
    const matchedNewSectionIds = new Set<number>();

    for (const oldSec of previousNetwork.sections) {
      if (!oldSec.inCommune) continue;
      const match = reattachSectionRef(oldSec.ref, newNetwork, oldSec.lengthM);
      if (match.status === "orphaned") {
        removedSections.push(toSummary(oldSec));
        continue;
      }

      for (const newSecId of match.sectionIds) {
        matchedNewSectionIds.add(newSecId);
        const newSec = newSectionById.get(newSecId);
        if (!newSec) continue;
        const changes = compareSectionTags(
          oldEdgesBySection.get(oldSec.id) ?? [],
          newEdgesBySection.get(newSec.id) ?? [],
        );
        if (changes.length > 0) {
          changedSections.push({
            sectionId: newSec.id,
            name: newSec.name,
            refRoute: newSec.ref_route,
            sectionRef: newSec.ref,
            changes,
          });
        }
      }
    }

    for (const newSec of newNetwork.sections) {
      if (!newSec.inCommune) continue;
      if (!matchedNewSectionIds.has(newSec.id)) {
        addedSections.push(toSummary(newSec));
      }
    }
  }

  // Evaluate local corrections against the raw rebuilt OSM network (REQ-COR-04, REQ-COR-05)
  const obsoleteCorrections: CorrectionStatusReport[] = [];
  const orphanedCorrections: CorrectionStatusReport[] = [];

  for (const cor of corrections) {
    if (cor.status && cor.status !== "active") continue;
    const match = reattachSectionRef(cor.sectionRef, newNetwork, cor.originalLengthM);
    const baseReport: CorrectionStatusReport = {
      correctionId: cor.id,
      field: cor.field,
      value: cor.value,
      streetName: cor.sectionRef.name,
      reason: cor.reason,
    };

    if (match.status === "orphaned") {
      orphanedCorrections.push(baseReport);
      continue;
    }

    const allMatchOsm = match.sectionIds.every((secId) =>
      doesOsmMatchCorrection(cor, newEdgesBySection.get(secId) ?? []),
    );
    if (allMatchOsm) {
      obsoleteCorrections.push(baseReport);
    }
  }

  return {
    previousBuildId: previousNetwork?.buildId ?? null,
    currentBuildId: newNetwork.buildId,
    osmTimestamp: newNetwork.osmTimestamp,
    generatedAt: now.toISOString(),
    stale,
    ageDays,
    addedSections,
    removedSections,
    changedSections,
    obsoleteCorrections,
    orphanedCorrections,
  };
}
