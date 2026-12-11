import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PMTiles, type Source } from "pmtiles";
import { describe, expect, it } from "vitest";
import { alphaToSdf, encodeFontstackPbf } from "../src/build-glyphs.js";
import {
  buildBasemapFeatureCollections,
  buildBasemapPmtilesBuffer,
  PMTILES_BUDGET_BYTES,
} from "../src/build-tiles.js";
import type { OsmRawData } from "../src/types.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function bufferToPmtilesSource(buf: Buffer): Source {
  return {
    getKey: () => "memory.pmtiles",
    getBytes: async (offset: number, length: number) => {
      const slice = buf.subarray(offset, offset + length);
      const ab = new ArrayBuffer(slice.byteLength);
      new Uint8Array(ab).set(slice);
      return { data: ab };
    },
  };
}

describe("T-07 PMTiles v3 basemap and glyph builder (REQ-PUB-06, REQ-NFR-06)", () => {
  it("REQ-PUB-06 REQ-NFR-06 builds a valid PMTiles v3 archive readable by official pmtiles library", async () => {
    const sampleOsm: OsmRawData = {
      elements: [
        { type: "node", id: 1, lon: 2.7, lat: 48.15 },
        { type: "node", id: 2, lon: 2.705, lat: 48.15 },
        { type: "node", id: 3, lon: 2.705, lat: 48.153 },
        { type: "node", id: 4, lon: 2.7, lat: 48.153 },
        {
          type: "node",
          id: 5,
          lon: 2.702,
          lat: 48.151,
          tags: { place: "town", name: "Château-Landon" },
        },
        {
          type: "way",
          id: 10,
          nodes: [1, 2],
          tags: { highway: "secondary", name: "Rue de la Libération", ref: "D 43" },
        },
        {
          type: "way",
          id: 11,
          nodes: [1, 2, 3, 4, 1],
          tags: { building: "yes" },
        },
        {
          type: "way",
          id: 12,
          nodes: [1, 3],
          tags: { waterway: "river", name: "Le Loing" },
        },
      ],
    };

    const collections = buildBasemapFeatureCollections(sampleOsm);
    expect(collections.roads.features).toHaveLength(1);
    expect(collections.buildings.features).toHaveLength(1);
    expect(collections.water.features).toHaveLength(1);
    expect(collections.places.features).toHaveLength(1);

    const { buffer, tileCount } = buildBasemapPmtilesBuffer(collections, {
      bounds: [2.69, 48.14, 2.71, 48.16],
      center: [2.7, 48.15],
      minZoom: 12,
      maxZoom: 14,
      centerZoom: 14,
      communeName: "Château-Landon",
    });

    expect(tileCount).toBeGreaterThan(0);
    expect(buffer.byteLength).toBeLessThan(PMTILES_BUDGET_BYTES);

    const reader = new PMTiles(bufferToPmtilesSource(buffer));
    const header = await reader.getHeader();
    expect(header.specVersion).toBe(3);
    expect(header.minZoom).toBe(12);
    expect(header.maxZoom).toBe(14);
    expect(header.numAddressedTiles).toBe(tileCount);

    const metadata = (await reader.getMetadata()) as { attribution?: string };
    expect(metadata.attribution).toBe("© les contributeurs d'OpenStreetMap");

    // Verify Château-Landon center tile at z14 resolves to non-empty MVT payload
    const x14 = Math.floor(((2.7 + 180) / 360) * Math.pow(2, 14));
    const rad = (48.15 * Math.PI) / 180;
    const y14 = Math.floor(
      ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, 14),
    );
    const tile = await reader.getZxy(14, x14, y14);
    expect(tile).toBeDefined();
    expect(tile!.data.byteLength).toBeGreaterThan(0);
  });

  it("REQ-PUB-06 encodes valid self-hosted SDF glyph PBFs", () => {
    const alpha = new Uint8Array(10 * 10);
    for (let y = 3; y < 7; y++) {
      for (let x = 3; x < 7; x++) {
        alpha[y * 10 + x] = 255;
      }
    }
    const sdf = alphaToSdf(alpha, 10, 10, 8, 0.25);
    expect(sdf.length).toBe(100);
    // Inside glyph > 191 (cutoff 0.25), far outside < 191
    expect(sdf[5 * 10 + 5]).toBeGreaterThan(190);
    expect(sdf[0]).toBeLessThan(190);

    const pbf = encodeFontstackPbf("Archivo Condensed", "0-255", [
      { id: 65, bitmap: sdf, width: 4, height: 4, left: 0, top: -4, advance: 8 },
    ]);
    expect(pbf.byteLength).toBeGreaterThan(100);
  });

  it("REQ-PUB-06 REQ-NFR-06 built chateau-landon.pmtiles archive is valid PMTiles v3 and < 15 MB", async () => {
    const pmtilesPath = resolve(REPO_ROOT, "apps/web/static/tiles/chateau-landon.pmtiles");
    const buf = await readFile(pmtilesPath);
    expect(buf.byteLength).toBeGreaterThan(10_000);
    expect(buf.byteLength).toBeLessThan(PMTILES_BUDGET_BYTES);

    const reader = new PMTiles(bufferToPmtilesSource(buf));
    const header = await reader.getHeader();
    expect(header.specVersion).toBe(3);
    expect(header.numAddressedTiles).toBeGreaterThan(50);

    const metadata = (await reader.getMetadata()) as {
      attribution?: string;
      vector_layers?: { id: string }[];
    };
    expect(metadata.attribution).toBe("© les contributeurs d'OpenStreetMap");
    const layerIds = new Set((metadata.vector_layers ?? []).map((l) => l.id));
    expect(layerIds.has("roads")).toBe(true);
    expect(layerIds.has("water")).toBe(true);
    expect(layerIds.has("buildings")).toBe(true);
    expect(layerIds.has("landuse")).toBe(true);
  });
});
