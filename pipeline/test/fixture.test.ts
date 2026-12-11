import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compressNetworkBrotli, NETWORK_BROTLI_BUDGET_BYTES } from "../src/cli.js";
import type { Gateway, NetworkBuild, Place } from "../src/types.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const FIXTURE_DIR = resolve(REPO_ROOT, "packages/engine/test/fixtures");

describe("Committed Château-Landon fixture (T-04)", () => {
  it("REQ-NET-02 REQ-NET-03 REQ-NET-04 chateau-landon.network.json is real Château-Landon data and < 400 KB brotli", async () => {
    const raw = await readFile(resolve(FIXTURE_DIR, "chateau-landon.network.json"), "utf8");
    const brotli = compressNetworkBrotli(raw);
    expect(brotli.byteLength).toBeLessThan(NETWORK_BROTLI_BUDGET_BYTES);

    const network = JSON.parse(raw) as NetworkBuild;
    expect(network.nodes.length).toBeGreaterThan(500);
    expect(network.sections.length).toBeGreaterThan(500);
    expect(network.edges.length).toBeGreaterThan(1000);

    const inCommuneSections = network.sections.filter((s) => s.inCommune);
    expect(inCommuneSections.length).toBeGreaterThan(100);

    // Real Château-Landon geographic coordinates (~2.70°E, ~48.15°N)
    const [minLon, minLat, maxLon, maxLat] = network.bbox;
    expect(minLon).toBeLessThan(2.7);
    expect(maxLon).toBeGreaterThan(2.7);
    expect(minLat).toBeLessThan(48.15);
    expect(maxLat).toBeGreaterThan(48.15);
  }, 20_000);

  it("REQ-NET-11 committed Château-Landon gateways and sensitive places fixtures are valid", async () => {
    const gateways = JSON.parse(
      await readFile(resolve(FIXTURE_DIR, "chateau-landon.gateways.json"), "utf8"),
    ) as Gateway[];
    const places = JSON.parse(
      await readFile(resolve(FIXTURE_DIR, "chateau-landon.places.json"), "utf8"),
    ) as Place[];

    expect(gateways.length).toBeGreaterThan(5);
    expect(gateways.every((g) => g.id.startsWith("gw:") && g.weight >= 1)).toBe(true);
    expect(places.length).toBeGreaterThan(5);
    expect(places.every((p) => typeof p.sectionId === "number")).toBe(true);
  });
});
