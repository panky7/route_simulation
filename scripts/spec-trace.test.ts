import { describe, expect, it } from "vitest";
import {
  buildTraceReport,
  expandReqExpression,
  extractTestRefsFromSource,
  parseRequirements,
  parseTasks,
} from "./spec-trace.js";

describe("spec-trace parser and coverage checker", () => {
  it("parses requirements and priorities from requirements.md tables", () => {
    const sample = [
      "| ID | Pri | Requirement |",
      "|---|---|---|",
      "| REQ-NET-01 | M | Build network for Château-Landon. |",
      "| REQ-NET-10 | S | List unsnapped addresses. |",
      "| REQ-SIG-05 | C | Propose official sign reference. |",
    ].join("\n");

    const reqs = parseRequirements(sample);
    expect(reqs).toHaveLength(3);
    expect(reqs[0]).toEqual({
      id: "REQ-NET-01",
      priority: "M",
      text: "Build network for Château-Landon.",
    });
    expect(reqs[1]?.priority).toBe("S");
    expect(reqs[2]?.priority).toBe("C");
  });

  it("expands shorthand IDs and arrow ranges from tasks.md", () => {
    expect(expandReqExpression("NET-01, NET-09.")).toEqual(["REQ-NET-01", "REQ-NET-09"]);
    expect(expandReqExpression("DEV-04, IMP-01 → IMP-03, IMP-08.")).toEqual([
      "REQ-DEV-04",
      "REQ-IMP-01",
      "REQ-IMP-02",
      "REQ-IMP-03",
      "REQ-IMP-08",
    ]);
  });

  it("extracts REQ IDs from active test names and ignores skipped tests", () => {
    const source = `
      it("REQ-NET-01 validates commune config", () => {});
      test('REQ-NET-02 and REQ-NET-03 parse ways', () => {});
      it.skip("REQ-NET-04 skipped test", () => {});
    `;
    const refs = extractTestRefsFromSource(source, "pipeline/test/sample.test.ts");
    expect(refs.get("REQ-NET-01")).toHaveLength(1);
    expect(refs.get("REQ-NET-02")).toHaveLength(1);
    expect(refs.get("REQ-NET-03")).toHaveLength(1);
    expect(refs.get("REQ-NET-04")).toBeUndefined();
  });

  it("enforces milestone Must test coverage when --milestone is set", () => {
    const reqs = parseRequirements(
      [
        "| REQ-NET-01 | M | Req 1 |",
        "| REQ-NET-02 | M | Req 2 |",
        "| REQ-DEV-01 | M | Future milestone req |",
      ].join("\n"),
    );
    const tasks = parseTasks(
      [
        "## M0 — Data check",
        "- [x] **T-02 Commune configuration** ← T-01",
        "  *REQ:* NET-01.",
        "- [ ] **T-04 Build the network** ← T-03",
        "  *REQ:* NET-02.",
        "## M1 — Prototype",
        "- [ ] **T-10 Detours** ← T-06",
        "  *REQ:* DEV-01.",
      ].join("\n"),
    );

    const partialTests = extractTestRefsFromSource(
      `it("REQ-NET-01 test", () => {});`,
      "config/commune.schema.test.ts",
    );
    const m0Fail = buildTraceReport(reqs, tasks, partialTests, { milestone: "M0" });
    expect(m0Fail.passed).toBe(false);
    expect(m0Fail.missingTestMust).toEqual(["REQ-NET-02"]);

    const fullM0Tests = extractTestRefsFromSource(
      `it("REQ-NET-01 test", () => {}); it("REQ-NET-02 test", () => {});`,
      "pipeline/test/net.test.ts",
    );
    const m0Pass = buildTraceReport(reqs, tasks, fullM0Tests, { milestone: "M0" });
    expect(m0Pass.passed).toBe(true);

    const defaultReport = buildTraceReport(reqs, tasks, partialTests);
    expect(defaultReport.passed).toBe(true);
    expect(defaultReport.missingTestMust).toEqual(["REQ-NET-02", "REQ-DEV-01"]);
  });
});
