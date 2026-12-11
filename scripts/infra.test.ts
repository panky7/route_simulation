import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readRootFile(relPath: string): string {
  return fs.readFileSync(path.join(rootDir, relPath), "utf8");
}

describe("M4 deployment, security and guide verification", () => {
  it("REQ-SEC-03 Caddyfile enforces HTTPS with HSTS and reverse proxy to app", () => {
    const caddyfile = readRootFile("Caddyfile");
    expect(caddyfile).toContain("Strict-Transport-Security");
    expect(caddyfile).toContain("max-age=31536000");
    expect(caddyfile).toContain("reverse_proxy app:3000");
  });

  it("REQ-SEC-05 REQ-NFR-05 docker-compose and Dockerfile configure EU VPS hosting, nightly 30-day SQLite backups and Playwright", () => {
    const compose = readRootFile("docker-compose.yml");
    const dockerfile = readRootFile("Dockerfile");

    expect(compose).toContain("app:");
    expect(compose).toContain("caddy:");
    expect(compose).toContain("cron:");
    expect(compose).toContain("backup-db.ts");
    expect(compose).toContain("--retention 30");
    expect(compose).toMatch(/France|Union européenne/i);
    expect(compose).toContain("Europe/Paris");

    expect(dockerfile).toContain("node:22");
    expect(dockerfile).toContain("playwright install --with-deps chromium");
    expect(dockerfile).toContain("apps/web/build/index.js");
  });

  it("REQ-PUB-06 French mairie guide HTML is self-contained with zero external URLs and printable A4 styles", () => {
    const guideHtml = readRootFile("docs/guide-mairie.html");
    const guideMd = readRootFile("docs/guide-mairie.md");
    const pilotMd = readRootFile("docs/pilote-bilan.md");

    expect(guideHtml).toContain('lang="fr"');
    expect(guideHtml).toContain("@page");
    expect(guideHtml).toContain("Seul l'arrêté municipal signé fait foi");
    expect(guideHtml).not.toMatch(/https?:\/\//i);

    expect(guideMd).toContain("Château-Landon");
    expect(pilotMd).toContain("specs/prd.md");
  });
});
