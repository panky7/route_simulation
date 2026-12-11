import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface TokenPairSpec {
  id: string;
  fgToken: string;
  bgToken: string;
  usage: string;
  minRatio: number;
}

export interface TokenPairResult {
  spec: TokenPairSpec;
  fgHex: string | null;
  bgHex: string | null;
  ratio: number | null;
  passed: boolean;
  error?: string;
}

export interface ContrastReport {
  results: TokenPairResult[];
  passed: boolean;
}

/**
 * Mandatory foreground/background colour token pairs from specs/design.md §3.1.
 * Every readable text pair must meet WCAG 2.1 AA (>= 4.5:1).
 */
export const REQUIRED_CONTRAST_PAIRS: readonly TokenPairSpec[] = [
  {
    id: "slate-on-paper",
    fgToken: "--c-slate",
    bgToken: "--c-paper",
    usage: "Primary text on panels, sheets, inputs",
    minRatio: 4.5,
  },
  {
    id: "slate-on-stone",
    fgToken: "--c-slate",
    bgToken: "--c-stone",
    usage: "Primary text on app limestone background",
    minRatio: 4.5,
  },
  {
    id: "slate-on-yellow",
    fgToken: "--c-slate",
    bgToken: "--c-yellow",
    usage: "Text on primary button and sign panels",
    minRatio: 4.5,
  },
  {
    id: "slate-2-on-paper",
    fgToken: "--c-slate-2",
    bgToken: "--c-paper",
    usage: "Secondary text on panels",
    minRatio: 4.5,
  },
  {
    id: "slate-2-on-stone",
    fgToken: "--c-slate-2",
    bgToken: "--c-stone",
    usage: "Secondary text on app limestone background",
    minRatio: 4.5,
  },
  {
    id: "red-on-paper",
    fgToken: "--c-red",
    bgToken: "--c-paper",
    usage: "Blocking warnings and danger button text",
    minRatio: 4.5,
  },
  {
    id: "river-on-paper",
    fgToken: "--c-river",
    bgToken: "--c-paper",
    usage: "Links and quiet button text",
    minRatio: 4.5,
  },
  {
    id: "green-on-paper",
    fgToken: "--c-green",
    bgToken: "--c-paper",
    usage: "Validated status and no-alert text",
    minRatio: 4.5,
  },
  {
    id: "paper-on-slate",
    fgToken: "--c-paper",
    bgToken: "--c-slate",
    usage: "Selected segmented control and toast text",
    minRatio: 4.5,
  },
] as const;

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const CSS_COLOR_TOKEN_RE = /(--c-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\s*;/g;

export function parseHexColor(hex: string): RgbColor {
  const trimmed = hex.trim();
  const match = HEX_COLOR_RE.exec(trimmed);
  if (!match || !match[1]) {
    throw new Error(`Invalid hex colour: "${hex}"`);
  }
  const raw = match[1];
  const full = raw.length === 3 ? `${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}` : raw;

  return {
    r: Number.parseInt(full.slice(0, 2), 16),
    g: Number.parseInt(full.slice(2, 4), 16),
    b: Number.parseInt(full.slice(4, 6), 16),
  };
}

function linearizeChannel(channel255: number): number {
  const srgb = channel255 / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

/**
 * WCAG 2.1 relative luminance (0 = black, 1 = white).
 */
export function relativeLuminance(hex: string): number {
  const { r, g, b } = parseHexColor(hex);
  return 0.2126 * linearizeChannel(r) + 0.7152 * linearizeChannel(g) + 0.0722 * linearizeChannel(b);
}

/**
 * WCAG 2.1 contrast ratio between two hex colours (range 1..21).
 */
export function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Extracts `--c-*` custom properties with hex values from CSS source.
 */
export function parseCssColorTokens(cssSource: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const match of cssSource.matchAll(CSS_COLOR_TOKEN_RE)) {
    const name = match[1];
    const value = match[2];
    if (name && value) {
      tokens[name] = value.toUpperCase();
    }
  }
  return tokens;
}

export function checkTokenPairs(
  tokens: Record<string, string>,
  pairs: readonly TokenPairSpec[] = REQUIRED_CONTRAST_PAIRS,
): ContrastReport {
  const results: TokenPairResult[] = pairs.map((spec) => {
    const fgHex = tokens[spec.fgToken] ?? null;
    const bgHex = tokens[spec.bgToken] ?? null;

    if (!fgHex || !bgHex) {
      const missing = [!fgHex ? spec.fgToken : null, !bgHex ? spec.bgToken : null]
        .filter(Boolean)
        .join(", ");
      return {
        spec,
        fgHex,
        bgHex,
        ratio: null,
        passed: false,
        error: `Missing token(s): ${missing}`,
      };
    }

    const ratio = contrastRatio(fgHex, bgHex);
    const passed = ratio >= spec.minRatio;
    return {
      spec,
      fgHex,
      bgHex,
      ratio,
      passed,
      error: passed
        ? undefined
        : `Contrast ${ratio.toFixed(2)}:1 is below ${spec.minRatio.toFixed(1)}:1`,
    };
  });

  return {
    results,
    passed: results.every((r) => r.passed),
  };
}

export function formatContrastReport(report: ContrastReport): string {
  const lines: string[] = [
    "WCAG 2.1 AA Contrast Check (design.md §3.1)",
    "--------------------------------------------------------------------------------",
  ];

  for (const item of report.results) {
    const status = item.passed ? "PASS" : "FAIL";
    const ratioStr = item.ratio !== null ? `${item.ratio.toFixed(2)}:1` : "N/A";
    const pairLabel = `${item.spec.fgToken} (${item.fgHex ?? "?"}) on ${item.spec.bgToken} (${item.bgHex ?? "?"})`;
    lines.push(
      `[${status}] ${pairLabel.padEnd(48)} ${ratioStr.padStart(8)} (min ${item.spec.minRatio.toFixed(1)}:1)`,
    );
    if (item.error) {
      lines.push(`       -> ${item.error}`);
    }
  }

  lines.push("--------------------------------------------------------------------------------");
  lines.push(
    report.passed
      ? `PASS — All ${report.results.length} token pairs meet WCAG 2.1 AA (>= 4.5:1).`
      : "FAIL — Contrast regression detected.",
  );

  return lines.join("\n");
}

function main(): void {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const tokensPath = path.join(rootDir, "apps", "web", "src", "lib", "styles", "tokens.css");
  const cssSource = fs.readFileSync(tokensPath, "utf8");
  const tokens = parseCssColorTokens(cssSource);
  const report = checkTokenPairs(tokens);

  console.log(formatContrastReport(report));
  if (!report.passed) {
    process.exitCode = 1;
  }
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  main();
}
