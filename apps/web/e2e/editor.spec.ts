import { expect, test } from "@playwright/test";

test("REQ-EVT-02 REQ-EVT-07 REQ-DEV-01 REQ-DEV-05 REQ-DEV-09 REQ-PUB-06 REQ-NFR-02 keyboard editor journey, detours, debounce, reduced-motion, and zero third-party requests", async ({
  page,
}) => {
  const thirdPartyUrls: string[] = [];

  page.on("request", (req) => {
    const url = req.url();
    if (/^https?:\/\//i.test(url)) {
      const parsed = new URL(url);
      if (parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
        thirdPartyUrls.push(url);
      }
    }
  });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1366, height: 840 });
  await page.goto("/app/evenements/demo");

  // Wait for Château-Landon fixture & demo closures to load
  const closureList = page.getByTestId("closure-list");
  await expect(closureList).toBeVisible({ timeout: 15_000 });
  const removeButtons = closureList.getByRole("button", { name: "Rouvrir cette rue" });
  const initialCount = await removeButtons.count();
  expect(initialCount).toBeGreaterThanOrEqual(1);

  // REQ-NET-07: network data date displayed in editor
  await expect(page.getByText(/Données cartographiques du/)).toBeVisible();

  // Keyboard-only street search to add a closure (REQ-EVT-02, REQ-NFR-02)
  const searchInput = page.locator("#street-search-input");
  await searchInput.focus();
  await searchInput.fill("Rue Grande");
  const listbox = page.locator("#street-search-listbox");
  await expect(listbox).toBeVisible();
  await searchInput.press("Enter");

  await expect(removeButtons).toHaveCount(initialCount + 1);

  // Undo & Redo (REQ-EVT-07)
  await page.getByRole("button", { name: /Annuler/ }).click();
  await expect(removeButtons).toHaveCount(initialCount);

  await page.getByRole("button", { name: /Rétablir/ }).click();
  await expect(removeButtons).toHaveCount(initialCount + 1);

  // Calculate car detours in Web Worker (REQ-DEV-01, REQ-DEV-05)
  await page.getByRole("button", { name: "Calculer les déviations" }).click();

  const detourList = page.getByTestId("detour-list");
  await expect(detourList).toBeVisible({ timeout: 15_000 });
  expect(await detourList.locator("button.detour-row").count()).toBeGreaterThan(0);

  // Polite live region announcement (REQ-NFR-02)
  const liveRegion = page.getByTestId("calc-live-region");
  await expect(liveRegion).toContainText(/Calcul terminé/);

  // Qualitative diverted-traffic section
  await expect(page.getByText("Rues qui reçoivent la déviation")).toBeVisible();

  // Switch back to closures and remove a street -> triggers 600 ms auto-recompute (REQ-DEV-09)
  await page.getByRole("tab", { name: /1 Fermetures/ }).click();
  await removeButtons.last().click();
  await expect(removeButtons).toHaveCount(initialCount);
  await expect(page.getByText("Rue rouverte.")).toBeVisible();

  // Wait past the 600 ms debounce so automatic recompute finishes cleanly
  await page.waitForTimeout(1200);
  await expect(liveRegion).toContainText(/Calcul terminé/);

  // REQ-NFR-06: OpenStreetMap attribution visible
  await expect(page.getByText("© les contributeurs d'OpenStreetMap")).toBeVisible();

  // REQ-PUB-06: ZERO third-party requests
  expect(thirdPartyUrls).toEqual([]);
});
