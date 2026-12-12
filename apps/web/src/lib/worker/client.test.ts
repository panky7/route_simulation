import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { Gateway, NetworkBuild, Place } from "@deviation/engine";
import { createDebouncer } from "../editor/debounce.js";
import {
  buildDetourDisplayRows,
  buildDetoursGeoJson,
  buildLoadStreetRows,
  buildNetworkIndex,
  clipPolylineByFraction,
} from "../editor/geojson.js";
import { createDemoClosures, toClosureInputs } from "../editor/state.js";
import { createInlineEngineClient } from "./client.js";

const FIXTURES_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "static",
  "data",
);

const network = JSON.parse(
  fs.readFileSync(path.join(FIXTURES_DIR, "chateau-landon.network.json"), "utf8"),
) as NetworkBuild;
const gateways = JSON.parse(
  fs.readFileSync(path.join(FIXTURES_DIR, "chateau-landon.gateways.json"), "utf8"),
) as Gateway[];
const places = JSON.parse(
  fs.readFileSync(path.join(FIXTURES_DIR, "chateau-landon.places.json"), "utf8"),
) as Place[];

describe("apps/web/src/lib/worker/client & detour display", () => {
  it("REQ-DEV-01 REQ-DEV-03 REQ-DEV-05 REQ-DEV-06 computes Château-Landon demo car detours and styled GeoJSON under 1.5 s", async () => {
    const client = createInlineEngineClient();
    const loaded = await client.loadNetwork(network, gateways, places);
    expect(loaded.buildId).toBe(network.buildId);
    expect(loaded.sectionCount).toBe(network.sections.length);

    const demoClosures = createDemoClosures(network);
    const { result, durationMs } = await client.computeCarDetours(toClosureInputs(demoClosures));

    expect(durationMs).toBeLessThan(1500);
    expect(result.detours.length).toBeGreaterThan(0);

    const index = buildNetworkIndex(network);
    const rows = buildDetourDisplayRows(index, result, gateways, places);
    expect(rows.length).toBe(result.detours.length);
    expect(rows[0]?.coords.length).toBeGreaterThanOrEqual(2);

    // Selecting row 0 keeps it at opacity 1 and dims other detours to 0.3 (design.md §5.2)
    const fc = buildDetoursGeoJson(rows, 0);
    expect(fc.features.length).toBe(rows.length);
    expect(fc.features[0]?.properties["opacity"]).toBe(1);
    if (fc.features.length > 1) {
      expect(fc.features[1]?.properties["opacity"]).toBe(0.3);
    }

    // Progressive polyline clipping for 700 ms draw-in animation
    const clipped = clipPolylineByFraction(rows[0]!.coords, 0.5);
    expect(clipped.length).toBeGreaterThanOrEqual(2);
    expect(clipped[0]).toEqual(rows[0]!.coords[0]);

    const loadRows = buildLoadStreetRows(index, result);
    expect(loadRows.length).toBeGreaterThan(0);

    // Full M2 3-profile analysis & signage proposal via worker contract (strict REQ-DEV-06 < 1500 ms benchmark is enforced in golden.test.ts)
    const { analysis, durationMs: fullMs } = await client.analyzeFullEvent({
      closures: toClosureInputs(demoClosures),
    });
    expect(fullMs).toBeLessThan(10_000);
    expect(analysis.profiles.car.detours.length).toBeGreaterThan(0);
    expect(analysis.signs.length).toBeGreaterThan(0);

    client.terminate();
  }, 15_000);

  it("REQ-DEV-09 debounces automatic recomputation by 600 ms and cancels cleanly", () => {
    vi.useFakeTimers();
    try {
      const fn = vi.fn();
      const debouncer = createDebouncer(600, fn);

      debouncer.schedule();
      vi.advanceTimersByTime(300);
      expect(fn).not.toHaveBeenCalled();

      // Second edit resets the 600 ms timer
      debouncer.schedule();
      vi.advanceTimersByTime(599);
      expect(fn).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(fn).toHaveBeenCalledTimes(1);

      // Cancel prevents pending invocation
      debouncer.schedule();
      debouncer.cancel();
      vi.advanceTimersByTime(1000);
      expect(fn).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("REQ-NET-07 exposes valid OSM network timestamp in static Château-Landon fixture", () => {
    expect(network.osmTimestamp).toBeTruthy();
    expect(Number.isNaN(new Date(network.osmTimestamp).getTime())).toBe(false);
  });
});
