import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TABLE_ROW_RE = /^\|\s*`([a-zA-Z0-9_.]+)`\s*\|\s*(.+?)\s*\|$/;
const HEADING_RE = /^###\s+(.+?)\s*$/;
const APPROVAL_SUBJECT_RE = /^\*\*Subject:\*\*\s*`(.+?)`\s*$/;

const EVENT_TYPE_KEY_OVERRIDES: Record<string, string> = {
  "course ou defile": "course_defile",
};

/**
 * Applies French typographic spacing rules from specs/content-fr.md §1:
 * - Narrow no-break space (U+202F) before `:`, `;`, `!`, `?`
 * - Narrow no-break space (U+202F) inside French guillemets `« … »`
 * - Narrow no-break space (U+202F) before units (`km`, `m`, `t`, `min`, `h`) after a digit or placeholder
 */
export function applyFrenchTypography(text: string): string {
  return text
    .replace(/ ([;:!?])/g, "\u202F$1")
    .replace(/« /g, "«\u202F")
    .replace(/ »/g, "\u202F»")
    .replace(/([\d}]) (km|m|t|min|h)\b/g, "$1\u202F$2");
}

function normalizeEventTypeKey(label: string): string {
  const ascii = label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  const override = EVENT_TYPE_KEY_OVERRIDES[ascii];
  if (override) return override;
  return ascii.replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

function toSentenceCase(label: string): string {
  const trimmed = label.trim();
  if (trimmed.length === 0) return trimmed;
  return trimmed.charAt(0).toLocaleUpperCase("fr-FR") + trimmed.slice(1);
}

/**
 * Parses all user-facing strings from `specs/content-fr.md`:
 * - All Markdown `| `key` | text |` tables (§3–§10)
 * - Event types list (§5 `### Event types`) as `event.type.<slug>`
 * - Approval email subject & body (§7 `### Approval email`) as `email.approval.subject` / `email.approval.body`
 * - Disclaimer blockquote (§9 `### Disclaimer (PDF and public page)`) as `pub.disclaimer`
 */
export function parseContentFr(markdown: string): Record<string, string> {
  const entries = new Map<string, string>();
  const lines = markdown.split(/\r?\n/);

  const addEntry = (key: string, rawValue: string): void => {
    if (entries.has(key)) {
      throw new Error(`Duplicate i18n key in content-fr.md: "${key}"`);
    }
    entries.set(key, applyFrenchTypography(rawValue.trim()));
  };

  let currentSubheading = "";
  let inApprovalBody = false;
  const approvalBodyLines: string[] = [];
  const disclaimerLines: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (trimmed.startsWith("## ") && !trimmed.startsWith("### ")) {
      currentSubheading = "";
      inApprovalBody = false;
      continue;
    }

    const headingMatch = HEADING_RE.exec(trimmed);
    if (headingMatch && headingMatch[1]) {
      currentSubheading = headingMatch[1].trim();
      inApprovalBody = false;
      continue;
    }

    // Standard `| `key` | text |` table row
    const rowMatch = TABLE_ROW_RE.exec(trimmed);
    if (rowMatch && rowMatch[1] && rowMatch[2]) {
      addEntry(rowMatch[1], rowMatch[2]);
      continue;
    }

    // §5 Event types: middle-dot separated list
    if (currentSubheading === "Event types" && trimmed.includes("·")) {
      const items = trimmed
        .split("·")
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
      for (const item of items) {
        const slug = normalizeEventTypeKey(item);
        addEntry(`event.type.${slug}`, toSentenceCase(item));
      }
      continue;
    }

    // §7 Approval email
    if (currentSubheading === "Approval email") {
      const subjectMatch = APPROVAL_SUBJECT_RE.exec(trimmed);
      if (subjectMatch && subjectMatch[1]) {
        addEntry("email.approval.subject", subjectMatch[1]);
        continue;
      }
      if (trimmed === "**Body:**") {
        inApprovalBody = true;
        continue;
      }
      if (inApprovalBody && trimmed.startsWith(">")) {
        approvalBodyLines.push(trimmed.replace(/^>\s?/, ""));
        continue;
      }
    }

    // §9 Disclaimer blockquote
    if (currentSubheading.startsWith("Disclaimer") && trimmed.startsWith(">")) {
      disclaimerLines.push(trimmed.replace(/^>\s?/, ""));
    }
  }

  if (approvalBodyLines.length > 0) {
    addEntry("email.approval.body", approvalBodyLines.join("\n"));
  }

  if (disclaimerLines.length > 0) {
    addEntry("pub.disclaimer", disclaimerLines.join(" "));
  }

  // Deterministic alphabetical key order
  const sortedKeys = [...entries.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const result: Record<string, string> = {};
  for (const key of sortedKeys) {
    const value = entries.get(key);
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}

export function serializeFrJson(dict: Record<string, string>): string {
  return `${JSON.stringify(dict, null, 2)}\n`;
}

export function generateFrJsonFile(
  rootDir: string,
  options: { check?: boolean } = {},
): {
  keyCount: number;
  changed: boolean;
  outputPath: string;
} {
  const sourcePath = path.join(rootDir, "specs", "content-fr.md");
  const outputPath = path.join(rootDir, "apps", "web", "src", "lib", "i18n", "fr.json");

  const markdown = fs.readFileSync(sourcePath, "utf8");
  const dict = parseContentFr(markdown);
  const serialized = serializeFrJson(dict);

  const existing = fs.existsSync(outputPath)
    ? fs.readFileSync(outputPath, "utf8").replace(/\r\n/g, "\n")
    : null;
  const changed = existing !== serialized;

  if (!options.check) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, serialized, "utf8");
  }

  return {
    keyCount: Object.keys(dict).length,
    changed,
    outputPath,
  };
}

function main(): void {
  const check = process.argv.includes("--check");
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const { keyCount, changed, outputPath } = generateFrJsonFile(rootDir, { check });

  if (check) {
    if (changed) {
      console.error(
        `FAIL — ${path.relative(rootDir, outputPath)} is out of sync with specs/content-fr.md. Run "pnpm i18n:generate".`,
      );
      process.exitCode = 1;
    } else {
      console.log(
        `PASS — ${path.relative(rootDir, outputPath)} matches specs/content-fr.md (${keyCount} keys).`,
      );
    }
    return;
  }

  console.log(`Generated ${path.relative(rootDir, outputPath)} (${keyCount} keys).`);
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  main();
}
