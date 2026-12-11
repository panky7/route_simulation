import { expect, test } from "@playwright/test";

test("REQ-PUB-06 REQ-NFR-06 basemap loads self-hosted PMTiles with zero third-party requests and OSM attribution", async ({
  page,
}) => {
  const allUrls: string[] = [];
  const thirdPartyUrls: string[] = [];
  const consoleErrors: string[] = [];
  const failedResponses: string[] = [];

  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") {
      consoleErrors.push(`[${msg.type()}] ${msg.text()}`);
    }
  });
  page.on("pageerror", (err) => {
    consoleErrors.push(`[pageerror] ${err.message}`);
  });
  page.on("response", (res) => {
    if (res.status() >= 400) {
      failedResponses.push(`${res.status()} ${res.url()}`);
    }
  });

  page.on("request", (req) => {
    const url = req.url();
    allUrls.push(url);
    if (/^https?:\/\//i.test(url)) {
      const parsed = new URL(url);
      if (parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
        thirdPartyUrls.push(url);
      }
    }
  });

  await page.goto("/dev/map");

  // Wait for MapLibre GL JS to load the self-hosted PMTiles style and register patterns/overlays
  try {
    await expect(page.getByTestId("basemap-container")).toHaveAttribute("data-ready", "true", {
      timeout: 15_000,
    });
  } catch (err) {
    throw new Error(
      `Map did not become ready.\nConsole: ${consoleErrors.join(" | ")}\nFailed HTTP: ${failedResponses.join(" | ")}\nRequests: ${allUrls.join(", ")}\nOriginal: ${String(err)}`,
    );
  }

  // Allow idle tile/glyph requests to settle
  await page.waitForTimeout(500);

  // REQ-NFR-06: OpenStreetMap attribution visible on the map
  await expect(page.getByTestId("osm-attribution")).toContainText(
    "© les contributeurs d'OpenStreetMap",
  );

  // Confirm self-hosted PMTiles archive was actually requested locally
  expect(allUrls.some((u) => u.includes("/tiles/chateau-landon.pmtiles"))).toBe(true);

  // Zero failed HTTP responses (no missing glyphs, workers, or tiles)
  expect(failedResponses).toEqual([]);

  // REQ-PUB-06: ZERO third-party requests
  expect(thirdPartyUrls).toEqual([]);
});
