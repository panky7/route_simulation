import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  REQUIRED_CONTRAST_PAIRS,
  checkTokenPairs,
  contrastRatio,
  formatContrastReport,
  parseCssColorTokens,
  relativeLuminance,
} from "./check-contrast.js";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS_PATH = path.join(ROOT_DIR, "apps", "web", "src", "lib", "styles", "tokens.css");

describe("scripts/check-contrast", () => {
  it("REQ-NFR-02 computes WCAG 2.1 relative luminance and contrast ratio accurately", () => {
    expect(relativeLuminance("#000000")).toBeCloseTo(0, 6);
    expect(relativeLuminance("#FFFFFF")).toBeCloseTo(1, 6);
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 5);
    expect(contrastRatio("#FFFFFF", "#FFFFFF")).toBeCloseTo(1, 5);
    // design.md §3.1 reference checks: slate on yellow ≈ 9.1:1, red on paper ≈ 5.1:1, river on paper ≈ 5.6:1
    expect(contrastRatio("#1E2A36", "#FFC400")).toBeGreaterThan(8.5);
    expect(contrastRatio("#D3122B", "#F8F9F7")).toBeGreaterThan(4.5);
    expect(contrastRatio("#2D6A86", "#F8F9F7")).toBeGreaterThan(5.0);
  });

  it("REQ-NFR-02 verifies every design.md §3.1 token pair in tokens.css passes >= 4.5:1", () => {
    const cssSource = fs.readFileSync(TOKENS_CSS_PATH, "utf8");
    const tokens = parseCssColorTokens(cssSource);
    const report = checkTokenPairs(tokens, REQUIRED_CONTRAST_PAIRS);

    expect(report.results).toHaveLength(9);
    for (const item of report.results) {
      expect(item.passed, `${item.spec.id}: ${item.error ?? ""}`).toBe(true);
      expect(item.ratio).not.toBeNull();
      expect(item.ratio!).toBeGreaterThanOrEqual(4.5);
    }
    expect(report.passed).toBe(true);
    expect(formatContrastReport(report)).toContain("PASS");
  });

  it("REQ-NFR-02 fails when a colour token regresses below 4.5:1", () => {
    const cssSource = fs.readFileSync(TOKENS_CSS_PATH, "utf8");
    const tokens = parseCssColorTokens(cssSource);
    const regressed = {
      ...tokens,
      "--c-river": "#8A949E", // slate-3 (~2.9:1 on paper) — must fail
    };

    const report = checkTokenPairs(regressed, REQUIRED_CONTRAST_PAIRS);
    expect(report.passed).toBe(false);
    const riverPair = report.results.find((r) => r.spec.id === "river-on-paper");
    expect(riverPair?.passed).toBe(false);
    expect(formatContrastReport(report)).toContain("FAIL");
  });

  it("REQ-NFR-02 fails when a required token is missing", () => {
    const report = checkTokenPairs({ "--c-slate": "#1E2A36" }, REQUIRED_CONTRAST_PAIRS);
    expect(report.passed).toBe(false);
    expect(report.results.some((r) => r.error?.includes("Missing token"))).toBe(true);
  });
});
