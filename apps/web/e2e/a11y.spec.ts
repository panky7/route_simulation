import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

test.describe("T-11 RGAA 4.1 / WCAG 2.1 AA accessibility checks (REQ-NFR-02)", () => {
  test("REQ-NFR-02 /dev/components has zero critical or serious WCAG 2.1 AA violations", async ({
    page,
  }) => {
    await page.goto("/dev/components");
    await expect(page.locator("h1").first()).toBeVisible();

    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    const blocking = results.violations.filter(
      (v) => v.impact === "critical" || v.impact === "serious",
    );
    expect(blocking, JSON.stringify(blocking, null, 2)).toEqual([]);
  });

  test("REQ-NFR-02 /dev/map has zero critical or serious WCAG 2.1 AA violations", async ({
    page,
  }) => {
    await page.goto("/dev/map");
    await expect(page.getByTestId("basemap-container")).toHaveAttribute("data-ready", "true", {
      timeout: 15_000,
    });

    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    const blocking = results.violations.filter(
      (v) => v.impact === "critical" || v.impact === "serious",
    );
    expect(blocking, JSON.stringify(blocking, null, 2)).toEqual([]);
  });

  test("REQ-NFR-02 /app/evenements/demo has zero critical or serious WCAG 2.1 AA violations before and after calculation", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 840 });
    await page.goto("/app/evenements/demo");
    await expect(page.getByTestId("closure-list")).toBeVisible({ timeout: 15_000 });

    const beforeCalc = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    const blockingBefore = beforeCalc.violations.filter(
      (v) => v.impact === "critical" || v.impact === "serious",
    );
    expect(blockingBefore, JSON.stringify(blockingBefore, null, 2)).toEqual([]);

    // Calculate detours and check the detours panel too
    await page.getByRole("button", { name: "Calculer les déviations" }).click();
    await expect(page.getByTestId("detour-list")).toBeVisible({ timeout: 15_000 });

    const afterCalc = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    const blockingAfter = afterCalc.violations.filter(
      (v) => v.impact === "critical" || v.impact === "serious",
    );
    expect(blockingAfter, JSON.stringify(blockingAfter, null, 2)).toEqual([]);
  });
});
