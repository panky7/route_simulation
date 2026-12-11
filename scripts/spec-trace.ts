import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type Priority = "M" | "S" | "C";

export interface Requirement {
  id: string;
  priority: Priority;
  text: string;
}

export interface TaskEntry {
  id: string;
  title: string;
  milestone: string;
  done: boolean;
  reqIds: string[];
}

export interface TestRef {
  file: string;
  testName: string;
}

export interface TraceRow {
  req: Requirement;
  milestones: string[];
  tasks: string[];
  tests: TestRef[];
}

export interface TraceOptions {
  milestone?: string;
  strictTests?: boolean;
}

export interface TraceResult {
  rows: TraceRow[];
  missingTaskMust: string[];
  missingTestMust: string[];
  passed: boolean;
}

const REQ_ROW_RE = /^\|\s*(REQ-[A-Z]+-\d{2})\s*\|\s*([MSC])\s*\|\s*(.+?)\s*\|$/;
const MILESTONE_RE = /^##\s+(M\d+)\b/;
const TASK_RE = /^-\s+\[([ xX])\]\s+\*\*(T-\d{2})\s+([^*]+)\*\*/;
const REQ_LINE_RE = /\*REQ:\*\s*(.+?)(?:\s*\*Done:|\s*$)/;
const RANGE_RE = /(?:REQ-)?([A-Z]+)-(\d{2})\s*(?:→|->|–|-)\s*(?:REQ-)?([A-Z]+)-(\d{2})/g;
const SINGLE_REQ_RE = /(?:REQ-)?([A-Z]{2,5})-(\d{2})\b/g;

// Match active Vitest/Playwright test declarations: it("...", ...) or test("...", ...)
// Explicitly skips it.skip / test.skip so disabled tests do not count toward coverage.
const TEST_DECL_RE =
  /\b(?:it|test)(?:\.(?:only|concurrent|sequential))?\s*\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
const REQ_ID_RE = /\bREQ-[A-Z]+-\d{2}\b/g;

const TEST_SEARCH_ROOTS = ["packages", "apps", "pipeline", "config", "scripts"] as const;
const IGNORED_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  ".svelte-kit",
  "raw",
  "coverage",
  "fixtures",
  "reports",
]);

export function parseRequirements(markdown: string): Requirement[] {
  const results: Requirement[] = [];
  for (const rawLine of markdown.split(/\r?\n/)) {
    const match = REQ_ROW_RE.exec(rawLine.trim());
    if (!match) continue;
    const id = match[1];
    const priority = match[2] as Priority;
    const text = match[3];
    if (id && priority && text) {
      results.push({ id, priority, text });
    }
  }
  return results;
}

export function expandReqExpression(expr: string): string[] {
  const found = new Set<string>();

  // First expand explicit ranges like "IMP-01 → IMP-06" or "NET-05 -> NET-08"
  for (const match of expr.matchAll(RANGE_RE)) {
    const startDomain = match[1];
    const startNum = Number.parseInt(match[2] ?? "", 10);
    const endDomain = match[3];
    const endNum = Number.parseInt(match[4] ?? "", 10);
    if (
      startDomain &&
      startDomain === endDomain &&
      !Number.isNaN(startNum) &&
      !Number.isNaN(endNum)
    ) {
      const lo = Math.min(startNum, endNum);
      const hi = Math.max(startNum, endNum);
      for (let n = lo; n <= hi; n += 1) {
        found.add(`REQ-${startDomain}-${String(n).padStart(2, "0")}`);
      }
    }
  }

  // Then collect individual IDs like "NET-01" or "REQ-NET-01"
  for (const match of expr.matchAll(SINGLE_REQ_RE)) {
    const domain = match[1];
    const num = match[2];
    if (domain && num) {
      found.add(`REQ-${domain}-${num}`);
    }
  }

  return [...found].sort();
}

export function parseTasks(markdown: string): TaskEntry[] {
  const tasks: TaskEntry[] = [];
  let currentMilestone = "";
  let currentTask: TaskEntry | null = null;

  for (const rawLine of markdown.split(/\r?\n/)) {
    const trimmed = rawLine.trim();

    const milestoneMatch = MILESTONE_RE.exec(trimmed);
    if (milestoneMatch && milestoneMatch[1]) {
      currentMilestone = milestoneMatch[1];
      currentTask = null;
      continue;
    }

    const taskMatch = TASK_RE.exec(trimmed);
    if (taskMatch && taskMatch[2] && taskMatch[3]) {
      currentTask = {
        id: taskMatch[2],
        title: taskMatch[3].trim(),
        milestone: currentMilestone,
        done: taskMatch[1]?.toLowerCase() === "x",
        reqIds: [],
      };
      tasks.push(currentTask);
      continue;
    }

    if (currentTask) {
      const reqLineMatch = REQ_LINE_RE.exec(trimmed);
      if (reqLineMatch && reqLineMatch[1]) {
        const expanded = expandReqExpression(reqLineMatch[1]);
        const merged = new Set([...currentTask.reqIds, ...expanded]);
        currentTask.reqIds = [...merged].sort();
      }
    }
  }

  return tasks;
}

function walkTestFiles(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      walkTestFiles(path.join(dir, entry.name), out);
    } else if (entry.isFile() && /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry.name)) {
      out.push(path.join(dir, entry.name));
    }
  }
}

export function extractTestRefsFromSource(
  source: string,
  relativeFile: string,
): Map<string, TestRef[]> {
  const map = new Map<string, TestRef[]>();
  for (const match of source.matchAll(TEST_DECL_RE)) {
    const testName = match[2];
    if (!testName) continue;
    const reqMatches = testName.match(REQ_ID_RE);
    if (!reqMatches) continue;
    for (const reqId of new Set(reqMatches)) {
      const list = map.get(reqId) ?? [];
      list.push({ file: relativeFile, testName });
      map.set(reqId, list);
    }
  }
  return map;
}

export function scanTestFiles(rootDir: string): Map<string, TestRef[]> {
  const files: string[] = [];
  for (const sub of TEST_SEARCH_ROOTS) {
    walkTestFiles(path.join(rootDir, sub), files);
  }

  const allRefs = new Map<string, TestRef[]>();
  for (const filePath of files.sort()) {
    const rel = path.relative(rootDir, filePath).split(path.sep).join("/");
    const content = fs.readFileSync(filePath, "utf8");
    const refs = extractTestRefsFromSource(content, rel);
    for (const [reqId, list] of refs) {
      const existing = allRefs.get(reqId) ?? [];
      existing.push(...list);
      allRefs.set(reqId, existing);
    }
  }
  return allRefs;
}

export function buildTraceReport(
  requirements: Requirement[],
  tasks: TaskEntry[],
  testsByReq: Map<string, TestRef[]>,
  options: TraceOptions = {},
): TraceResult {
  const tasksByReq = new Map<string, TaskEntry[]>();
  for (const task of tasks) {
    for (const reqId of task.reqIds) {
      const list = tasksByReq.get(reqId) ?? [];
      list.push(task);
      tasksByReq.set(reqId, list);
    }
  }

  const normalizedMilestone = options.milestone?.toUpperCase();
  const allRows: TraceRow[] = requirements.map((req) => {
    const linkedTasks = tasksByReq.get(req.id) ?? [];
    const milestones = [...new Set(linkedTasks.map((t) => t.milestone).filter(Boolean))].sort();
    const taskIds = linkedTasks.map((t) => t.id);
    const tests = testsByReq.get(req.id) ?? [];
    return { req, milestones, tasks: taskIds, tests };
  });

  const rows = normalizedMilestone
    ? allRows.filter((row) => row.milestones.includes(normalizedMilestone))
    : allRows;

  const missingTaskMust: string[] = [];
  const missingTestMust: string[] = [];

  for (const row of rows) {
    if (row.req.priority !== "M") continue;
    if (row.tasks.length === 0) {
      missingTaskMust.push(row.req.id);
    }
    if (row.tests.length === 0) {
      missingTestMust.push(row.req.id);
    }
  }

  const enforceTests = Boolean(options.strictTests || normalizedMilestone);
  const passed = missingTaskMust.length === 0 && (!enforceTests || missingTestMust.length === 0);

  return { rows, missingTaskMust, missingTestMust, passed };
}

function pad(value: string, width: number): string {
  return value.length >= width ? value : `${value}${" ".repeat(width - value.length)}`;
}

export function formatTraceTable(result: TraceResult, options: TraceOptions = {}): string {
  const header = [
    pad("REQ ID", 12),
    pad("Pri", 3),
    pad("Milestone", 10),
    pad("Tasks", 14),
    pad("Tests", 7),
    "Status",
  ].join(" | ");
  const separator = "-".repeat(header.length);

  const lines: string[] = [];
  const scopeLabel = options.milestone
    ? `Milestone ${options.milestone.toUpperCase()} (strict tasks + tests for Must)`
    : options.strictTests
      ? "All requirements (strict tasks + tests for Must)"
      : "All requirements (strict tasks for Must; full test coverage report)";

  lines.push(`Spec Traceability Report — ${scopeLabel}`);
  lines.push(separator);
  lines.push(header);
  lines.push(separator);

  for (const row of result.rows) {
    const milestoneText = row.milestones.length > 0 ? row.milestones.join(",") : "-";
    const taskText = row.tasks.length > 0 ? row.tasks.join(",") : "-";
    const testCount = String(row.tests.length);

    let status: string;
    if (row.tasks.length === 0 && row.req.priority === "M") {
      status = "MISSING TASK (Must)";
    } else if (row.tests.length > 0) {
      status = "COVERED";
    } else if (row.req.priority === "M") {
      status =
        options.milestone || options.strictTests ? "MISSING TEST (Must)" : "UNCOVERED (Must)";
    } else {
      status = row.tasks.length > 0 ? "PENDING (S/C)" : "BACKLOG (S/C)";
    }

    lines.push(
      [
        pad(row.req.id, 12),
        pad(row.req.priority, 3),
        pad(milestoneText, 10),
        pad(taskText, 14),
        pad(testCount, 7),
        status,
      ].join(" | "),
    );
  }

  const mustRows = result.rows.filter((r) => r.req.priority === "M");
  const mustWithTasks = mustRows.filter((r) => r.tasks.length > 0).length;
  const mustWithTests = mustRows.filter((r) => r.tests.length > 0).length;
  const totalWithTests = result.rows.filter((r) => r.tests.length > 0).length;

  lines.push(separator);
  lines.push(
    `Summary: ${result.rows.length} requirements shown | Must with tasks: ${mustWithTasks}/${mustRows.length} | Must with tests: ${mustWithTests}/${mustRows.length} | Total with tests: ${totalWithTests}/${result.rows.length}`,
  );

  if (result.missingTaskMust.length > 0) {
    lines.push(
      `FAIL — Must requirements without task reference: ${result.missingTaskMust.join(", ")}`,
    );
  }

  if ((options.milestone || options.strictTests) && result.missingTestMust.length > 0) {
    lines.push(
      `FAIL — Must requirements without automated test: ${result.missingTestMust.join(", ")}`,
    );
  } else if (result.missingTestMust.length > 0) {
    lines.push(
      `Note: ${result.missingTestMust.length} Must requirement(s) do not yet have automated tests (run --milestone M0 or --strict-tests to enforce test coverage).`,
    );
  }

  if (result.passed) {
    lines.push("PASS — Traceability check succeeded.");
  }

  return lines.join("\n");
}

function parseCliArgs(argv: string[]): { options: TraceOptions; help: boolean } {
  const options: TraceOptions = {};
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--strict-tests") {
      options.strictTests = true;
    } else if (arg === "--milestone") {
      const next = argv[i + 1];
      if (!next || !/^M\d+$/i.test(next)) {
        throw new Error("--milestone requires a value such as M0, M1, M2, M3, or M4");
      }
      options.milestone = next.toUpperCase();
      i += 1;
    } else if (arg?.startsWith("--milestone=")) {
      const value = arg.slice("--milestone=".length);
      if (!/^M\d+$/i.test(value)) {
        throw new Error("--milestone requires a value such as M0, M1, M2, M3, or M4");
      }
      options.milestone = value.toUpperCase();
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { options, help };
}

function main(): void {
  const { options, help } = parseCliArgs(process.argv.slice(2));
  if (help) {
    console.log(
      [
        "Usage: pnpm spec:trace [options]",
        "",
        "Options:",
        "  --milestone M0..M4   Check task + test coverage for Must requirements in a milestone",
        "  --strict-tests       Require automated tests for ALL Must requirements",
        "  -h, --help           Show this help",
      ].join("\n"),
    );
    return;
  }

  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const requirementsMd = fs.readFileSync(path.join(rootDir, "specs", "requirements.md"), "utf8");
  const tasksMd = fs.readFileSync(path.join(rootDir, "specs", "tasks.md"), "utf8");

  const requirements = parseRequirements(requirementsMd);
  const tasks = parseTasks(tasksMd);
  const testsByReq = scanTestFiles(rootDir);

  const result = buildTraceReport(requirements, tasks, testsByReq, options);
  console.log(formatTraceTable(result, options));

  if (!result.passed) {
    process.exitCode = 1;
  }
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  main();
}
