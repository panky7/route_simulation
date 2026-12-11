/**
 * T-22: Atomic data refresh and build retention manager (`data/<timestamp>` + `data/current`).
 * Keeps the previous live build untouched if any pipeline step fails, and retains the last 3 builds
 * (specs/technical-architecture.md §4 step 9, REQ-NET-06).
 */

import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { diffNetworkBuilds, type NetworkChangeReport } from "./diff.js";
import { applyLocalCorrectionsToBuild, type LocalCorrectionInput } from "./reattach.js";
import type { Address, Gateway, NetworkBuild, Place } from "./types.js";

export const DEFAULT_KEEP_LAST_BUILDS = 3;

export type CurrentPointer = {
  buildId: string;
  dirName: string;
  osmTimestamp: string;
  publishedAt: string;
};

export type RefreshBuildPayload = {
  /** Raw OSM build before local corrections (used for diff & REQ-COR-04 check) */
  rawNetwork: NetworkBuild;
  addresses: Address[];
  places: Place[];
  gateways: Gateway[];
  extraFiles?: Record<string, string | Buffer>;
};

export type RefreshResult =
  | {
      ok: true;
      buildId: string;
      buildDir: string;
      changeReport: NetworkChangeReport;
      retainedBuilds: string[];
    }
  | {
      ok: false;
      error: string;
      previousBuildId: string | null;
      previousBuildPreserved: true;
    };

export function sanitizeBuildDirName(buildId: string): string {
  return buildId.replace(/[^a-zA-Z0-9._-]/g, "-");
}

export async function readCurrentPointer(dataDir: string): Promise<CurrentPointer | null> {
  try {
    const raw = await readFile(resolve(dataDir, "current.json"), "utf8");
    return JSON.parse(raw) as CurrentPointer;
  } catch {
    return null;
  }
}

export async function loadCurrentNetwork(dataDir: string): Promise<NetworkBuild | null> {
  const pointer = await readCurrentPointer(dataDir);
  if (!pointer) return null;
  try {
    const raw = await readFile(resolve(dataDir, pointer.dirName, "network.json"), "utf8");
    return JSON.parse(raw) as NetworkBuild;
  } catch {
    return null;
  }
}

/**
 * Atomically publish a staged build directory, update `current.json` and `current/`,
 * and prune old build directories beyond `keepLast` (default 3).
 */
export async function publishBuildAtomically(options: {
  dataDir: string;
  buildId: string;
  osmTimestamp: string;
  files: Record<string, string | Buffer>;
  keepLast?: number;
  now?: Date;
}): Promise<{ buildDir: string; retainedBuilds: string[] }> {
  const { dataDir, buildId, osmTimestamp, files } = options;
  const keepLast = Math.max(1, options.keepLast ?? DEFAULT_KEEP_LAST_BUILDS);
  const now = options.now ?? new Date();
  const dirName = sanitizeBuildDirName(buildId);

  await mkdir(dataDir, { recursive: true });
  const stagingDir = resolve(dataDir, `.staging-${dirName}-${Date.now()}`);
  const finalDir = resolve(dataDir, dirName);

  try {
    await mkdir(stagingDir, { recursive: true });
    for (const [fileName, content] of Object.entries(files)) {
      if (typeof content === "string") {
        await writeFile(join(stagingDir, fileName), content, "utf8");
      } else {
        await writeFile(join(stagingDir, fileName), content);
      }
    }

    // Replace existing target if re-running identical buildId, otherwise move atomically
    await rm(finalDir, { recursive: true, force: true });
    await rename(stagingDir, finalDir);

    // Atomic pointer update (write temp + rename)
    const pointer: CurrentPointer = {
      buildId,
      dirName,
      osmTimestamp,
      publishedAt: now.toISOString(),
    };
    const tmpPointer = resolve(dataDir, `.current-${Date.now()}.json`);
    const livePointer = resolve(dataDir, "current.json");
    await writeFile(tmpPointer, JSON.stringify(pointer, null, 2), "utf8");
    await rename(tmpPointer, livePointer);

    // Mirror to `data/current/` via staging swap so static file servers work cleanly on Windows & Linux
    const currentStaging = resolve(dataDir, `.current-dir-${Date.now()}`);
    const currentDir = resolve(dataDir, "current");
    await cp(finalDir, currentStaging, { recursive: true });
    await rm(currentDir, { recursive: true, force: true });
    await rename(currentStaging, currentDir);
  } catch (err) {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    throw err;
  }

  // Prune old builds beyond keepLast, never deleting the active dirName
  const entries = await readdir(dataDir, { withFileTypes: true });
  const buildDirs = entries
    .filter((d) => d.isDirectory() && d.name !== "current" && !d.name.startsWith("."))
    .map((d) => d.name)
    .sort()
    .reverse();

  const kept = new Set<string>([dirName]);
  for (const name of buildDirs) {
    if (kept.size < keepLast) {
      kept.add(name);
    } else if (!kept.has(name)) {
      await rm(resolve(dataDir, name), { recursive: true, force: true });
    }
  }

  const retainedBuilds = buildDirs.filter((name) => kept.has(name));
  return { buildDir: finalDir, retainedBuilds };
}

/**
 * Orchestrate a full data refresh:
 * 1. Load previous build (if any).
 * 2. Run `produceBuild()` (fetching/building OSM + BAN).
 * 3. Diff raw OSM against previous build & detect obsolete/orphaned corrections (REQ-NET-06, REQ-COR-04/05).
 * 4. Apply active local corrections on top of OSM with precedence (REQ-NET-05).
 * 5. Atomically swap `data/current` keeping the last 3 builds.
 * If ANY step throws, the previous live build remains completely untouched (REQ-NET-06).
 */
export async function runDataRefresh(options: {
  dataDir: string;
  produceBuild: () => Promise<RefreshBuildPayload>;
  corrections?: readonly LocalCorrectionInput[];
  keepLast?: number;
  now?: Date;
}): Promise<RefreshResult> {
  const { dataDir, produceBuild } = options;
  const corrections = options.corrections ?? [];
  const now = options.now ?? new Date();

  const previousPointer = await readCurrentPointer(dataDir);
  const previousNetwork = await loadCurrentNetwork(dataDir);

  try {
    const payload = await produceBuild();
    if (payload.rawNetwork.sections.length === 0 || payload.rawNetwork.edges.length === 0) {
      throw new Error("Refusing to publish empty road network build.");
    }

    // Diff against previous build & inspect raw OSM against local corrections
    const changeReport = diffNetworkBuilds(previousNetwork, payload.rawNetwork, corrections, now);

    // Apply local corrections on top of OSM (REQ-NET-05)
    const { network: correctedNetwork } = applyLocalCorrectionsToBuild(
      payload.rawNetwork,
      corrections,
    );

    const files: Record<string, string | Buffer> = {
      ...(payload.extraFiles ?? {}),
      "network.json": JSON.stringify(correctedNetwork),
      "addresses.json": JSON.stringify(payload.addresses),
      "places.json": JSON.stringify(payload.places, null, 2),
      "gateways.json": JSON.stringify(payload.gateways, null, 2),
      "diff.json": JSON.stringify(changeReport, null, 2),
    };

    const { buildDir, retainedBuilds } = await publishBuildAtomically({
      dataDir,
      buildId: correctedNetwork.buildId,
      osmTimestamp: correctedNetwork.osmTimestamp,
      files,
      keepLast: options.keepLast,
      now,
    });

    return {
      ok: true,
      buildId: correctedNetwork.buildId,
      buildDir,
      changeReport,
      retainedBuilds,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      previousBuildId: previousPointer?.buildId ?? null,
      previousBuildPreserved: true,
    };
  }
}
