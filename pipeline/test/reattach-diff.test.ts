import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkNetworkStaleness, diffNetworkBuilds } from "../src/diff.js";
import { encodePolyline } from "../src/geo.js";
import {
  applyLocalCorrectionsToBuild,
  reattachSectionRef,
  type LocalCorrectionInput,
} from "../src/reattach.js";
import { loadCurrentNetwork, readCurrentPointer, runDataRefresh } from "../src/refresh.js";
import type { NetworkBuild, SectionRef } from "../src/types.js";

function makeTinyNetwork(overrides?: {
  buildId?: string;
  osmTimestamp?: string;
  onewayMain?: "both" | "forward";
  splitMain?: boolean;
  shiftMainLat?: number;
  removeSideStreet?: boolean;
  addNewStreet?: boolean;
  mainHgv?: "yes" | "no";
  mainMaxWeight?: number;
}): NetworkBuild {
  const shift = overrides?.shiftMainLat ?? 0;
  const onewayMain = overrides?.onewayMain ?? "both";
  const mainHgv = overrides?.mainHgv ?? "yes";
  const mainLimits =
    overrides?.mainMaxWeight !== undefined ? { weightT: overrides.mainMaxWeight } : {};

  const nodes = [
    { id: 0, lon: 2.7, lat: 48.15 + shift },
    { id: 1, lon: 2.702, lat: 48.15 + shift },
    { id: 2, lon: 2.702, lat: 48.151 },
    { id: 3, lon: 2.701, lat: 48.15 + shift }, // optional split midpoint
    { id: 4, lon: 2.704, lat: 48.151 },
  ];

  const sections: NetworkBuild["sections"] = [];
  const edges: NetworkBuild["edges"] = [];

  const pushSection = (
    from: number,
    to: number,
    name: string,
    lengthM: number,
    dir: "both" | "forward",
    hgv: "yes" | "no",
    limits: { weightT?: number },
  ): void => {
    const secId = sections.length;
    const nFrom = nodes[from]!;
    const nTo = nodes[to]!;
    const edgeIds: number[] = [];

    const addE = (u: number, v: number, forward: boolean): void => {
      const eid = edges.length;
      edges.push({
        id: eid,
        sectionId: secId,
        from: u,
        to: v,
        forward,
        lengthM,
        speedKmh: 50,
        speedSource: "default",
        allow: { car: "yes", hgv, bus: "yes", emergency: "yes" },
        limits: { ...limits },
        widthKnown: false,
        corrected: [],
      });
      edgeIds.push(eid);
    };

    addE(from, to, true);
    if (dir === "both") {
      addE(to, from, false);
    }

    sections.push({
      id: secId,
      ref: {
        a: [Math.round(nFrom.lon * 1e5) / 1e5, Math.round(nFrom.lat * 1e5) / 1e5],
        b: [Math.round(nTo.lon * 1e5) / 1e5, Math.round(nTo.lat * 1e5) / 1e5],
        name,
        osmWayIds: [100 + secId],
      },
      name,
      ref_route: secId === 0 ? "D43" : null,
      highway: "secondary",
      geometry: encodePolyline(
        [
          [nFrom.lon, nFrom.lat],
          [nTo.lon, nTo.lat],
        ],
        6,
      ),
      lengthM,
      edgeIds,
      osmWayIds: [100 + secId],
      inCommune: true,
    });
  };

  if (overrides?.splitMain) {
    pushSection(0, 3, "Rue de la Libération", 75, onewayMain, mainHgv, mainLimits);
    pushSection(3, 1, "Rue de la Libération", 75, onewayMain, mainHgv, mainLimits);
  } else {
    pushSection(0, 1, "Rue de la Libération", 150, onewayMain, mainHgv, mainLimits);
  }

  if (!overrides?.removeSideStreet) {
    pushSection(1, 2, "Rue du Marché", 111, "both", "yes", {});
  }

  if (overrides?.addNewStreet) {
    pushSection(2, 4, "Rue Neuve", 150, "both", "yes", {});
  }

  return {
    buildId: overrides?.buildId ?? "2026-12-01T03:00:00Z",
    osmTimestamp: overrides?.osmTimestamp ?? "2026-12-01T03:00:00Z",
    bbox: [2.69, 48.14, 2.71, 48.16],
    nodes,
    sections,
    edges,
    turnRestrictions: [],
  };
}

describe("T-22 SectionRef re-attach, diff report, and atomic data refresh", () => {
  it("REQ-COR-05 implements all 4 steps of SectionRef re-attach (exact, 15 m nearby, <=1.3x chain, orphaned)", () => {
    const base = makeTinyNetwork();
    const mainRef = base.sections[0]!.ref;
    const sideRef = base.sections[1]!.ref;

    // Step 1: Exact match (including reversed a/b order)
    const reversedRef: SectionRef = { ...mainRef, a: mainRef.b, b: mainRef.a };
    expect(reattachSectionRef(mainRef, base)).toEqual({
      status: "attached",
      sectionIds: [0],
      strategy: "exact",
    });
    expect(reattachSectionRef(reversedRef, base)).toEqual({
      status: "attached",
      sectionIds: [0],
      strategy: "exact",
    });

    // Step 2: Shifted ~6 m north (< 15 m) with matching street name
    const shifted = makeTinyNetwork({ shiftMainLat: 0.00005 });
    expect(reattachSectionRef(mainRef, shifted)).toEqual({
      status: "attached",
      sectionIds: [0],
      strategy: "nearby_15m",
    });

    // Step 3: Way split into a 2-section same-name chain (length 150 m <= 1.3 * 150 m)
    const split = makeTinyNetwork({ splitMain: true });
    expect(reattachSectionRef(mainRef, split, 150)).toEqual({
      status: "attached",
      sectionIds: [0, 1],
      strategy: "chain",
    });

    // Step 4: Removed street -> orphaned
    const removed = makeTinyNetwork({ removeSideStreet: true });
    expect(reattachSectionRef(sideRef, removed)).toEqual({
      status: "orphaned",
      sectionIds: [],
      strategy: "orphaned",
    });
  });

  it("REQ-NET-05 applies local corrections on top of OSM data with precedence", () => {
    const base = makeTinyNetwork({ onewayMain: "both", mainHgv: "yes" });
    const mainRef = base.sections[0]!.ref;
    const corrections: LocalCorrectionInput[] = [
      {
        id: "cor-1",
        sectionRef: mainRef,
        field: "oneway",
        value: "forward",
        reason: "Sens unique instauré par arrêté",
      },
      {
        id: "cor-2",
        sectionRef: mainRef,
        field: "hgv",
        value: "no",
        reason: "Interdit aux poids lourds",
      },
      {
        id: "cor-3",
        sectionRef: mainRef,
        field: "width",
        value: "2,8",
        reason: "Rétrécissement mesuré sur place",
      },
    ];

    const { network, appliedIds, orphanedIds } = applyLocalCorrectionsToBuild(base, corrections);
    expect(appliedIds).toEqual(["cor-1", "cor-2", "cor-3"]);
    expect(orphanedIds).toEqual([]);

    const mainSection = network.sections[0]!;
    expect(mainSection.edgeIds).toHaveLength(1);
    const edge = network.edges.find((e) => e.id === mainSection.edgeIds[0])!;
    expect(edge.forward).toBe(true);
    expect(edge.allow.hgv).toBe("no");
    expect(edge.limits.widthM).toBe(2.8);
    expect(edge.widthKnown).toBe(true);
    expect(edge.corrected).toEqual(["cor-1", "cor-2", "cor-3"]);
  });

  it("REQ-NET-06 REQ-NET-08 REQ-COR-04 REQ-COR-05 diffs builds inside commune and flags stale data, obsolete & orphaned corrections", () => {
    const oldNet = makeTinyNetwork({
      buildId: "2026-09-01T03:00:00Z",
      osmTimestamp: "2026-09-01T03:00:00Z",
      onewayMain: "both",
      mainHgv: "yes",
    });
    const newNet = makeTinyNetwork({
      buildId: "2026-12-01T03:00:00Z",
      osmTimestamp: "2026-09-15T03:00:00Z", // > 60 days before 2026-12-01
      onewayMain: "forward",
      mainHgv: "no",
      mainMaxWeight: 7.5,
      removeSideStreet: true,
      addNewStreet: true,
    });

    const corrections: LocalCorrectionInput[] = [
      {
        id: "cor-obsolete",
        sectionRef: oldNet.sections[0]!.ref,
        field: "hgv",
        value: "no",
        reason: "Interdit PL — désormais dans OSM",
      },
      {
        id: "cor-orphan",
        sectionRef: oldNet.sections[1]!.ref,
        field: "width",
        value: "3.0",
        reason: "Rue supprimée dans OSM",
      },
    ];

    const now = new Date("2026-12-01T12:00:00Z");
    const report = diffNetworkBuilds(oldNet, newNet, corrections, now);

    expect(report.addedSections.map((s) => s.name)).toEqual(["Rue Neuve"]);
    expect(report.removedSections.map((s) => s.name)).toEqual(["Rue du Marché"]);
    expect(report.changedSections).toHaveLength(1);
    const fieldsChanged = report.changedSections[0]!.changes.map((c) => c.field);
    expect(fieldsChanged).toContain("oneway");
    expect(fieldsChanged).toContain("allow.hgv");
    expect(fieldsChanged).toContain("weightT");

    // REQ-COR-04 & REQ-COR-05
    expect(report.obsoleteCorrections.map((c) => c.correctionId)).toEqual(["cor-obsolete"]);
    expect(report.orphanedCorrections.map((c) => c.correctionId)).toEqual(["cor-orphan"]);

    // REQ-NET-08: > 60 days stale warning
    expect(report.stale).toBe(true);
    expect(report.ageDays).toBeGreaterThan(60);
    expect(checkNetworkStaleness("2026-11-20T00:00:00Z", now).stale).toBe(false);
  });

  it("REQ-NET-06 publishes builds atomically, keeps last 3 builds, and preserves previous live build on failure", async () => {
    const dir = await mkdtemp(join(tmpdir(), "deviation-refresh-"));
    try {
      const timestamps = [
        "2026-09-01T03:00:00Z",
        "2026-10-01T03:00:00Z",
        "2026-11-01T03:00:00Z",
        "2026-12-01T03:00:00Z",
      ];

      for (const ts of timestamps) {
        const res = await runDataRefresh({
          dataDir: dir,
          produceBuild: async () => ({
            rawNetwork: makeTinyNetwork({ buildId: ts, osmTimestamp: ts }),
            addresses: [],
            places: [],
            gateways: [],
          }),
          keepLast: 3,
        });
        expect(res.ok).toBe(true);
        if (res.ok) {
          expect(res.retainedBuilds.length).toBeLessThanOrEqual(3);
        }
      }

      const ptrBeforeFailure = await readCurrentPointer(dir);
      expect(ptrBeforeFailure?.buildId).toBe("2026-12-01T03:00:00Z");

      // Simulate a failing refresh (e.g. Overpass outage) -> previous build must stay live
      const failed = await runDataRefresh({
        dataDir: dir,
        produceBuild: async () => {
          throw new Error("Overpass 504 timeout");
        },
      });
      expect(failed.ok).toBe(false);
      if (!failed.ok) {
        expect(failed.previousBuildPreserved).toBe(true);
        expect(failed.previousBuildId).toBe("2026-12-01T03:00:00Z");
      }

      const liveAfterFailure = await loadCurrentNetwork(dir);
      expect(liveAfterFailure?.buildId).toBe("2026-12-01T03:00:00Z");
      const currentCopy = JSON.parse(
        await readFile(join(dir, "current", "network.json"), "utf8"),
      ) as NetworkBuild;
      expect(currentCopy.buildId).toBe("2026-12-01T03:00:00Z");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
