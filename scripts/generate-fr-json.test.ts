import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { applyFrenchTypography, parseContentFr, serializeFrJson } from "./generate-fr-json.js";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONTENT_FR_PATH = path.join(ROOT_DIR, "specs", "content-fr.md");
const FR_JSON_PATH = path.join(ROOT_DIR, "apps", "web", "src", "lib", "i18n", "fr.json");

describe("scripts/generate-fr-json", () => {
  it("REQ-NFR-01 parses every key from specs/content-fr.md and matches apps/web/src/lib/i18n/fr.json", () => {
    const markdown = fs.readFileSync(CONTENT_FR_PATH, "utf8");
    const parsed = parseContentFr(markdown);

    // Every backticked table key in content-fr.md must appear in parsed output
    const tableKeyMatches = [...markdown.matchAll(/^\|\s*`([a-zA-Z0-9_.]+)`\s*\|/gm)];
    expect(tableKeyMatches.length).toBeGreaterThan(100);
    for (const match of tableKeyMatches) {
      const key = match[1];
      expect(key).toBeTruthy();
      expect(parsed[key!]).toBeTruthy();
    }

    // Event types from §5
    for (const slug of [
      "marche",
      "brocante",
      "fete",
      "course_defile",
      "ceremonie",
      "travaux",
      "autre",
    ]) {
      expect(parsed[`event.type.${slug}`]).toBeTruthy();
    }

    // All 7 statuses from §5
    for (const status of [
      "brouillon",
      "a_valider",
      "valide",
      "publie",
      "en_cours",
      "termine",
      "annule",
    ]) {
      expect(parsed[`status.${status}`]).toBeTruthy();
    }

    // Approval email & disclaimer
    expect(parsed["email.approval.subject"]).toContain("{event}");
    expect(parsed["email.approval.body"]).toContain("{link}");
    expect(parsed["pub.disclaimer"]).toContain("arrêté municipal signé");

    // Generated fr.json on disk must match deterministically (normalizing CRLF on Windows)
    expect(fs.existsSync(FR_JSON_PATH)).toBe(true);
    const onDisk = fs.readFileSync(FR_JSON_PATH, "utf8").replace(/\r\n/g, "\n");
    expect(onDisk).toBe(serializeFrJson(parsed));
  });

  it("REQ-NFR-01 applies French narrow no-break spaces (U+202F) to punctuation, guillemets, and units", () => {
    expect(applyFrenchTypography("Par exemple : Brocante")).toBe("Par exemple\u202F: Brocante");
    expect(applyFrenchTypography("Mon adresse est-elle concernée ?")).toBe(
      "Mon adresse est-elle concernée\u202F?",
    );
    expect(applyFrenchTypography("Ajoutez l'exception « Secours » ici ; merci !")).toBe(
      "Ajoutez l'exception «\u202FSecours\u202F» ici\u202F; merci\u202F!",
    );
    expect(applyFrenchTypography("+ {km} km, + {min} min")).toBe(
      "+ {km}\u202Fkm, + {min}\u202Fmin",
    );
    expect(applyFrenchTypography("Largeur maximale (m)")).toBe("Largeur maximale (m)");
  });

  it("REQ-NFR-01 throws on duplicate keys in content-fr.md", () => {
    const dup = `
| Key | Text |
|---|---|
| \`dup.key\` | Un |
| \`dup.key\` | Deux |
`;
    expect(() => parseContentFr(dup)).toThrow(/Duplicate i18n key/);
  });
});
