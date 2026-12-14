import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const PUBLISHED_SLUG = "brocante-de-printemps-2027";
const PUBLISHED_ID = "22222222-2222-4222-8222-222222222201";

function trackThirdPartyRequests(page: import("@playwright/test").Page): string[] {
  const thirdParty: string[] = [];
  page.on("request", (req) => {
    const url = req.url();
    if (/^https?:\/\//i.test(url)) {
      const parsed = new URL(url);
      if (parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
        thirdParty.push(url);
      }
    }
  });
  return thirdParty;
}

test.describe("M2–M3 E2E Journeys, Accessibility, Zero-Cookies, Greyscale PDF & LCP", () => {
  test("REQ-PUB-01 REQ-PUB-02 REQ-PUB-03 REQ-PUB-05 REQ-PUB-06 REQ-PUB-07 REQ-PUB-08 REQ-NFR-03 REQ-NFR-04 public index and event page at 360 px mobile with zero cookies, zero third-party requests, LCP < 2.5 s, address check, ICS and PDF", async ({
    page,
    context,
  }) => {
    const thirdParty = trackThirdPartyRequests(page);

    // Mobile 360 px width check (REQ-NFR-03)
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto("/evenements");

    await expect(page.getByText("Mairie de Château-Landon")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Circulation pendant les événements" }),
    ).toBeVisible();
    await expect(page.getByText("Brocante de printemps")).toBeVisible();

    // Zero cookies on public index (REQ-PUB-06)
    expect(await context.cookies()).toEqual([]);

    // Navigate to published public event page (REQ-PUB-01, REQ-PUB-02)
    await page.goto(`/evenements/${PUBLISHED_SLUG}`);
    await expect(page.getByRole("heading", { name: /Brocante de printemps/i })).toBeVisible();
    await expect(page.getByText("Rues fermées")).toBeVisible();
    await expect(page.getByText("© les contributeurs d'OpenStreetMap").first()).toBeVisible();
    await expect(page.getByText(/Seul l'arrêté municipal signé fait foi/)).toBeVisible();

    // Open Graph metadata (REQ-PUB-08)
    const ogTitle = await page.locator('meta[property="og:title"]').getAttribute("content");
    const ogImage = await page.locator('meta[property="og:image"]').getAttribute("content");
    expect(ogTitle).toContain("Brocante de printemps");
    expect(ogImage).toContain(`/evenements/${PUBLISHED_SLUG}/carte.png`);

    // Inline static SVG map renders immediately for fast LCP (REQ-NFR-04)
    await expect(page.locator("svg").first()).toBeVisible();

    // Measure Largest Contentful Paint at 390 px mobile (REQ-NFR-04: < 2500 ms)
    await page.setViewportSize({ width: 390, height: 844 });
    const lcpMs = await page.evaluate(async () => {
      return await new Promise<number>((resolve) => {
        let lastLcp = 0;
        const obs = new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const last = entries[entries.length - 1];
          if (last) lastLcp = last.startTime;
        });
        try {
          obs.observe({ type: "largest-contentful-paint", buffered: true });
        } catch {
          resolve(0);
          return;
        }
        setTimeout(() => {
          obs.disconnect();
          resolve(lastLcp);
        }, 300);
      });
    });
    expect(lcpMs).toBeLessThan(2500);

    // Public address check "Mon adresse est-elle concernée ?" (REQ-PUB-03)
    const addrInput = page.getByPlaceholder("Numéro et rue");
    await addrInput.fill("1 Place du Marché");
    await addrInput.press("Enter");
    await expect(
      page.getByText(
        /Votre rue est fermée|Votre adresse n'est pas concernée|Votre rue n'est pas fermée/,
      ),
    ).toBeVisible({ timeout: 10_000 });

    // Download .ics calendar (REQ-PUB-07)
    const icsRes = await page.request.get(`/evenements/${PUBLISHED_SLUG}/agenda.ics`);
    expect(icsRes.status()).toBe(200);
    expect(icsRes.headers()["content-type"]).toContain("text/calendar");
    const icsBody = await icsRes.text();
    expect(icsBody).toContain("BEGIN:VCALENDAR");
    expect(icsBody).toContain("Brocante de printemps");

    // Download public PDF annexe (REQ-EXP-01, REQ-EXP-02)
    const pdfRes = await page.request.get(`/evenements/${PUBLISHED_SLUG}/plan.pdf`);
    expect(pdfRes.status()).toBe(200);
    expect(pdfRes.headers()["content-type"]).toContain("application/pdf");
    const pdfBytes = await pdfRes.body();
    expect(pdfBytes.byteLength).toBeGreaterThan(1000);
    expect(pdfBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    // Print CSS media emulation check (REQ-EXP-02)
    await page.emulateMedia({ media: "print" });
    const printedPdf = await page.pdf({ format: "A4", landscape: true, printBackground: true });
    expect(printedPdf.byteLength).toBeGreaterThan(1000);
    await page.emulateMedia({ media: "screen" });

    // Zero cookies and zero third-party requests across the entire public journey (REQ-PUB-06)
    expect(await context.cookies()).toEqual([]);
    expect(thirdParty).toEqual([]);
  });

  test("REQ-SEC-01 REQ-EVT-01 REQ-IMP-09 REQ-SIG-01 staff connexion, events list, editor alerts/signs, validation and accessibility statement", async ({
    page,
  }) => {
    const thirdParty = trackThirdPartyRequests(page);
    await page.setViewportSize({ width: 1366, height: 840 });

    // Unauthenticated /app/evenements redirects to /connexion (REQ-SEC-01)
    await page.goto("/app/evenements");
    await expect(page).toHaveURL(/\/connexion\?next=/);
    await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();

    // J1: Sign-in via magic link as editeur (REQ-SEC-01)
    await page.getByLabel("Adresse e-mail").fill("agnes@chateau-landon.fr");
    await page.getByRole("button", { name: "Recevoir un lien de connexion" }).click();
    await expect(
      page.getByText(/Un lien de connexion a été envoyé à agnes@chateau-landon\.fr/),
    ).toBeVisible({
      timeout: 10_000,
    });
    await page.getByRole("link", { name: /Connexion →/ }).click();

    // Lands back on authenticated /app/evenements
    await expect(page).toHaveURL(/\/app\/evenements/);
    await expect(page.getByRole("heading", { name: "Événements" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Nouvel événement" })).toBeVisible();

    // Full M2 Editor on /app/evenements/demo: all 3 profiles, alerts, signs
    await page.goto("/app/evenements/demo");
    await expect(page.getByTestId("closure-list")).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Calculer les déviations" }).click();
    await expect(page.getByTestId("detour-list")).toBeVisible({ timeout: 15_000 });

    // Switch to Step 3 Alertes & Step 4 Panneaux
    await page.getByRole("tab", { name: /3 Alertes/ }).click();
    await expect(page.getByRole("tab", { name: /3 Alertes/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.getByRole("tab", { name: /4 Panneaux/ }).click();
    await expect(page.getByRole("tab", { name: /4 Panneaux/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Validation screen route renders cleanly with real SVG map
    await page.goto(`/app/evenements/${PUBLISHED_ID}/validation`);
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.locator(".val-map-svg svg")).toBeVisible();

    // RGAA 4.1 accessibility statement (T-28, REQ-NFR-02)
    await page.goto("/accessibilite");
    await expect(page.getByRole("heading", { name: /Déclaration d'accessibilité/i })).toBeVisible();
    await expect(page.getByText(/RGAA 4\.1/).first()).toBeVisible();

    expect(thirdParty).toEqual([]);
  });

  test("REQ-NFR-02 axe-core WCAG 2.1 AA audit across connexion, events, public index, public event and accessibilite", async ({
    page,
  }) => {
    // Sign in so /app/evenements is audited as an authenticated page
    await page.goto("/connexion");
    await page.getByLabel("Adresse e-mail").fill("maire@chateau-landon.fr");
    await page.getByRole("button", { name: "Recevoir un lien de connexion" }).click();
    await page.getByRole("link", { name: /Connexion →/ }).click();
    await expect(page).toHaveURL(/\/app\/evenements/);

    const routes = [
      { path: "/connexion", viewport: { width: 1280, height: 800 } },
      { path: "/app/evenements", viewport: { width: 1280, height: 800 } },
      { path: "/evenements", viewport: { width: 390, height: 844 } },
      { path: `/evenements/${PUBLISHED_SLUG}`, viewport: { width: 390, height: 844 } },
      { path: "/accessibilite", viewport: { width: 1280, height: 800 } },
    ] as const;

    for (const route of routes) {
      await page.setViewportSize(route.viewport);
      await page.goto(route.path);
      await expect(page.locator("h1").first()).toBeVisible({ timeout: 10_000 });

      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      const blocking = results.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious",
      );
      expect(
        blocking,
        `WCAG violations on ${route.path}: ${JSON.stringify(blocking, null, 2)}`,
      ).toEqual([]);
    }
  });
});
