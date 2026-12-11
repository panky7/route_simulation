import { stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createOverlayLayerSpecs, OVERLAY_LAYER_IDS } from "./layers.js";
import {
  createClosureStripesImage,
  createDetourChevronImage,
  PATTERN_NAMES,
  registerMapPatterns,
  type RgbaImage,
} from "./patterns.js";
import {
  BASEMAP_SOURCE_ID,
  collectStyleExternalUrls,
  createBasemapStyle,
  MAP_COLORS,
  OSM_ATTRIBUTION,
} from "./style.js";

const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const PMTILES_BUDGET_BYTES = 15 * 1024 * 1024;

describe("T-07 self-hosted MapLibre style, patterns, and PMTiles (REQ-PUB-06, REQ-NFR-06)", () => {
  it("REQ-PUB-06 basemap style uses strictly self-hosted PMTiles and local glyphs with zero external URLs", () => {
    const relativeStyle = createBasemapStyle("");
    expect(collectStyleExternalUrls(relativeStyle)).toEqual([]);
    expect(relativeStyle.glyphs).toBe("/fonts/glyphs/{fontstack}/{range}.pbf");

    const localStyle = createBasemapStyle("http://localhost:5173");
    expect(collectStyleExternalUrls(localStyle, ["http://localhost:5173"])).toEqual([]);
    expect(localStyle.glyphs).toBe("http://localhost:5173/fonts/glyphs/{fontstack}/{range}.pbf");

    const source = localStyle.sources[BASEMAP_SOURCE_ID];
    expect(source).toBeDefined();
    expect(source && "url" in source ? source.url : "").toBe(
      "pmtiles://http://localhost:5173/tiles/chateau-landon.pmtiles",
    );

    // Ensure collectStyleExternalUrls actually flags third-party URLs if injected
    const tampered = {
      ...relativeStyle,
      glyphs: "https://fonts.example.com/{fontstack}/{range}.pbf",
    };
    expect(collectStyleExternalUrls(tampered)).toHaveLength(1);
  });

  it("REQ-NFR-06 basemap style includes OpenStreetMap attribution and exact design.md §3.1 stone palette", () => {
    const style = createBasemapStyle("");
    const source = style.sources[BASEMAP_SOURCE_ID];
    expect(source && "attribution" in source ? source.attribution : "").toBe(OSM_ATTRIBUTION);
    expect(OSM_ATTRIBUTION).toBe("© les contributeurs d'OpenStreetMap");

    const bg = style.layers.find((l) => l.id === "background");
    expect(bg?.type).toBe("background");
    expect(MAP_COLORS.land).toBe("#E8EBE8");
    expect(MAP_COLORS.water).toBe("#BCD3DD");
    expect(MAP_COLORS.woods).toBe("#DCE3D8");
    expect(MAP_COLORS.buildings).toBe("#DADFDB");
    expect(MAP_COLORS.yellow).toBe("#FFC400");
    expect(MAP_COLORS.red).toBe("#D3122B");
  });

  it("REQ-PUB-06 self-hosted chateau-landon.pmtiles exists and is under the 15 MB budget", async () => {
    const pmtilesPath = resolve(WEB_ROOT, "static/tiles/chateau-landon.pmtiles");
    const info = await stat(pmtilesPath);
    expect(info.size).toBeGreaterThan(1024);
    expect(info.size).toBeLessThan(PMTILES_BUDGET_BYTES);
  });

  it("registers all greyscale-safe patterns and creates overlay layers in design.md §4.1 order", () => {
    const added = new Map<string, RgbaImage>();
    registerMapPatterns({
      hasImage: (name) => added.has(name),
      addImage: (name, img) => {
        added.set(name, img);
      },
    });

    for (const name of Object.values(PATTERN_NAMES)) {
      const img = added.get(name);
      expect(img).toBeDefined();
      expect(img!.data.length).toBe(img!.width * img!.height * 4);
    }

    // Verify 45° red/white closure stripes contain both #D3122B red and #FFFFFF white pixels
    const stripes = createClosureStripesImage({ size: 32, period: 16 });
    let redCount = 0;
    let whiteCount = 0;
    for (let i = 0; i < stripes.data.length; i += 4) {
      const r = stripes.data[i];
      const g = stripes.data[i + 1];
      const b = stripes.data[i + 2];
      if (r === 0xd3 && g === 0x12 && b === 0x2b) redCount++;
      if (r === 255 && g === 255 && b === 255) whiteCount++;
    }
    expect(redCount).toBe(whiteCount);
    expect(redCount).toBeGreaterThan(0);

    // Verify chevron has opaque slate pixels and transparent background
    const chevron = createDetourChevronImage(24);
    let opaquePixels = 0;
    for (let i = 3; i < chevron.data.length; i += 4) {
      if (chevron.data[i] === 255) opaquePixels++;
    }
    expect(opaquePixels).toBeGreaterThan(20);
    expect(opaquePixels).toBeLessThan(24 * 24);

    // Overlay layer specs
    const screenLayers = createOverlayLayerSpecs({ printMode: false });
    const ids = screenLayers.map((l) => l.id);
    expect(ids.indexOf(OVERLAY_LAYER_IDS.detoursLine)).toBeLessThan(
      ids.indexOf(OVERLAY_LAYER_IDS.closuresLine),
    );
    expect(ids.indexOf(OVERLAY_LAYER_IDS.closuresLine)).toBeLessThan(
      ids.indexOf(OVERLAY_LAYER_IDS.signsMarker),
    );

    const printLayers = createOverlayLayerSpecs({ printMode: true });
    const printChevrons = printLayers.find((l) => l.id === OVERLAY_LAYER_IDS.detoursChevrons);
    expect(
      printChevrons && printChevrons.type === "symbol"
        ? printChevrons.layout?.["symbol-spacing"]
        : 0,
    ).toBe(40);
  });
});
