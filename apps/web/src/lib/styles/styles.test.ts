import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseCssColorTokens } from "../../../../../scripts/check-contrast.js";

const STYLES_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_SRC_DIR = path.resolve(STYLES_DIR, "..", "..");
const COMPONENTS_DIR = path.join(WEB_SRC_DIR, "lib", "components");
const DEV_PAGE_PATH = path.join(WEB_SRC_DIR, "routes", "dev", "components", "+page.svelte");

const EXPECTED_COLORS: Record<string, string> = {
  "--c-stone": "#E8EBE8",
  "--c-paper": "#F8F9F7",
  "--c-slate": "#1E2A36",
  "--c-slate-2": "#4A5664",
  "--c-slate-3": "#8A949E",
  "--c-line": "#D2D7D3",
  "--c-yellow": "#FFC400",
  "--c-red": "#D3122B",
  "--c-river": "#2D6A86",
  "--c-green": "#2F7A4F",
};

function readAllFiles(dir: string, exts: readonly string[]): Array<{ file: string; text: string }> {
  if (!fs.existsSync(dir)) return [];
  const results: Array<{ file: string; text: string }> = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...readAllFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push({ file: full, text: fs.readFileSync(full, "utf8") });
    }
  }
  return results;
}

describe("apps/web/src/lib/styles & components invariants", () => {
  it("REQ-NFR-02 defines exact design.md §3.1 tokens, focus-visible ring, and reduced-motion rules", () => {
    const tokensCss = fs.readFileSync(path.join(STYLES_DIR, "tokens.css"), "utf8");
    const globalCss = fs.readFileSync(path.join(STYLES_DIR, "global.css"), "utf8");
    const parsed = parseCssColorTokens(tokensCss);

    for (const [token, hex] of Object.entries(EXPECTED_COLORS)) {
      expect(parsed[token]).toBe(hex);
    }

    expect(tokensCss).toContain("color-scheme: light only");
    expect(globalCss).toContain(":focus-visible");
    expect(globalCss).toContain("var(--focus-ring-width)");
    expect(globalCss).toContain("var(--focus-ring-color)");
    expect(globalCss).toContain("@media (prefers-reduced-motion: reduce)");
  });

  it("REQ-PUB-06 loads zero third-party URLs or external font CDNs across styles and components", () => {
    const files = [
      ...readAllFiles(STYLES_DIR, [".css"]),
      ...readAllFiles(COMPONENTS_DIR, [".svelte", ".ts"]),
      { file: DEV_PAGE_PATH, text: fs.readFileSync(DEV_PAGE_PATH, "utf8") },
    ];

    for (const { file, text } of files) {
      expect(text, `Unexpected external URL in ${file}`).not.toMatch(/https?:\/\//i);
      expect(text, `Unexpected protocol-relative URL in ${file}`).not.toMatch(
        /url\s*\(\s*["']?\/\//i,
      );
      expect(text, `Unexpected Google Fonts reference in ${file}`).not.toMatch(
        /googleapis|gstatic/i,
      );
    }
  });

  it("REQ-NFR-01 enforces single primary yellow button and zero all-caps styling in components & dev showcase", () => {
    const devPage = fs.readFileSync(DEV_PAGE_PATH, "utf8");
    const primaryMatches = devPage.match(/variant="primary"/g) ?? [];
    expect(primaryMatches).toHaveLength(1);

    const styleAndComponentFiles = [
      ...readAllFiles(STYLES_DIR, [".css"]),
      ...readAllFiles(COMPONENTS_DIR, [".svelte"]),
      { file: DEV_PAGE_PATH, text: devPage },
    ];
    for (const { file, text } of styleAndComponentFiles) {
      expect(text, `All-caps text-transform forbidden by design.md in ${file}`).not.toMatch(
        /text-transform\s*:\s*uppercase/i,
      );
    }
  });
});
