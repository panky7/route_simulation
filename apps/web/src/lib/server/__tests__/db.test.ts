import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import {
  alertAcks,
  analyses,
  auditLogs,
  closures,
  createTestDatabase,
  events,
  eventVersions,
  openDatabase,
  signEdits,
  users,
} from "../db/index.js";
import { SEED_EVENT_IDS, SEED_USER_IDS, seedDatabase } from "../db/seed.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deviation-db-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Database schema, migrations, PRAGMAs and seed (T-13)", () => {
  it("creates all 14 tables from specs/data-model.md via Drizzle migrations", () => {
    const handle = createTestDatabase();
    try {
      const rows = handle.sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%' ORDER BY name",
        )
        .all() as Array<{ name: string }>;

      const tableNames = rows.map((r) => r.name);
      expect(tableNames).toEqual([
        "alert_ack",
        "analysis",
        "audit_log",
        "closure",
        "correction",
        "event",
        "event_version",
        "gateway_edit",
        "login_token",
        "place_mairie",
        "session",
        "settings",
        "sign_edit",
        "user",
      ]);
    } finally {
      handle.close();
    }
  });

  it("enables WAL journal mode on file-backed SQLite and foreign_keys ON", () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, "test.sqlite");
    const handle = openDatabase({ dbPath, migrate: true });
    try {
      const journalMode = handle.sqlite.pragma("journal_mode", { simple: true });
      const foreignKeys = handle.sqlite.pragma("foreign_keys", { simple: true });
      expect(String(journalMode).toLowerCase()).toBe("wal");
      expect(foreignKeys).toBe(1);
    } finally {
      handle.close();
    }
  });

  it("enforces CHECK constraints on user role, event type/status, closure direction, sign_edit action, and correction field/status", () => {
    const handle = createTestDatabase();
    try {
      seedDatabase(handle.db);

      expect(() =>
        handle.sqlite
          .prepare(
            "INSERT INTO user (id, email, name, role, active, created_at) VALUES ('u-bad', 'bad@example.fr', 'Bad', 'superadmin', 1, '2027-01-01T00:00:00Z')",
          )
          .run(),
      ).toThrow();

      expect(() =>
        handle.sqlite
          .prepare(
            `INSERT INTO event (id, slug, name, type, starts_at, ends_at, status, network_build_id, created_by, created_at, updated_at)
             VALUES ('e-bad-type', 'bad-type', 'Bad', 'carnaval', '2027-01-01T08:00:00Z', '2027-01-01T18:00:00Z', 'brouillon', 'b1', '${SEED_USER_IDS.editeur}', '2027-01-01T00:00:00Z', '2027-01-01T00:00:00Z')`,
          )
          .run(),
      ).toThrow();

      expect(() =>
        handle.sqlite
          .prepare(
            `INSERT INTO event (id, slug, name, type, starts_at, ends_at, status, network_build_id, created_by, created_at, updated_at)
             VALUES ('e-bad-status', 'bad-status', 'Bad', 'marche', '2027-01-01T08:00:00Z', '2027-01-01T18:00:00Z', 'archive', 'b1', '${SEED_USER_IDS.editeur}', '2027-01-01T00:00:00Z', '2027-01-01T00:00:00Z')`,
          )
          .run(),
      ).toThrow();

      expect(() =>
        handle.sqlite
          .prepare(
            `INSERT INTO closure (id, event_id, section_refs, direction, geometry, label)
             VALUES ('c-bad', '${SEED_EVENT_IDS.brocante}', '[]', 'sideways', '{}', 'Rue X')`,
          )
          .run(),
      ).toThrow();

      expect(() =>
        handle.sqlite
          .prepare(
            `INSERT INTO sign_edit (event_id, sign_key, action, payload)
             VALUES ('${SEED_EVENT_IDS.brocante}', 'k1', 'rotate', '{}')`,
          )
          .run(),
      ).toThrow();

      expect(() =>
        handle.sqlite
          .prepare(
            `INSERT INTO correction (id, section_ref, field, value, reason, status, created_by, created_at)
             VALUES ('cor-bad-field', '{}', 'color', 'red', 'test', 'active', '${SEED_USER_IDS.editeur}', '2027-01-01T00:00:00Z')`,
          )
          .run(),
      ).toThrow();

      expect(() =>
        handle.sqlite
          .prepare(
            `INSERT INTO correction (id, section_ref, field, value, reason, status, created_by, created_at)
             VALUES ('cor-bad-status', '{}', 'width', '2.8', 'test', 'deleted', '${SEED_USER_IDS.editeur}', '2027-01-01T00:00:00Z')`,
          )
          .run(),
      ).toThrow();
    } finally {
      handle.close();
    }
  });

  it("enforces foreign key ON DELETE CASCADE for event child tables", () => {
    const handle = createTestDatabase();
    try {
      seedDatabase(handle.db);
      const eventId = SEED_EVENT_IDS.marche;

      handle.db
        .insert(analyses)
        .values({
          eventId,
          eventVersion: 1,
          buildId: "b1",
          inputHash: "h1",
          result: "{}",
          computedAt: "2027-01-01T10:00:00Z",
        })
        .run();

      handle.db
        .insert(alertAcks)
        .values({
          eventId,
          alertKey: "hgv.unknown:abc",
          comment: "Vérifié sur place",
          userId: SEED_USER_IDS.editeur,
          at: "2027-01-01T10:05:00Z",
        })
        .run();

      handle.db
        .insert(signEdits)
        .values({
          eventId,
          signKey: "manual:1",
          action: "add",
          payload: JSON.stringify({
            lon: 2.7,
            lat: 48.15,
            label: "Route barrée",
            type: "barree",
            facingDeg: 90,
          }),
        })
        .run();

      handle.db
        .insert(eventVersions)
        .values({
          eventId,
          version: 1,
          snapshot: "{}",
          status: "brouillon",
          at: "2027-01-01T10:00:00Z",
        })
        .run();

      handle.db.delete(events).where(eq(events.id, eventId)).run();

      expect(
        handle.db.select().from(closures).where(eq(closures.eventId, eventId)).all(),
      ).toHaveLength(0);
      expect(
        handle.db.select().from(analyses).where(eq(analyses.eventId, eventId)).all(),
      ).toHaveLength(0);
      expect(
        handle.db.select().from(alertAcks).where(eq(alertAcks.eventId, eventId)).all(),
      ).toHaveLength(0);
      expect(
        handle.db.select().from(signEdits).where(eq(signEdits.eventId, eventId)).all(),
      ).toHaveLength(0);
      expect(
        handle.db.select().from(eventVersions).where(eq(eventVersions.eventId, eventId)).all(),
      ).toHaveLength(0);
    } finally {
      handle.close();
    }
  });

  it("seeds demo users for all 4 roles and Château-Landon events idempotently", () => {
    const handle = createTestDatabase();
    try {
      const first = seedDatabase(handle.db);
      expect(first.usersInserted).toBe(5);
      expect(first.eventsInserted).toBe(3);
      expect(first.closuresInserted).toBe(4);
      expect(first.settingsInserted).toBe(3);

      const second = seedDatabase(handle.db);
      expect(second.usersInserted).toBe(0);
      expect(second.eventsInserted).toBe(0);
      expect(second.closuresInserted).toBe(0);
      expect(second.settingsInserted).toBe(0);

      const allUsers = handle.db.select().from(users).all();
      expect(allUsers).toHaveLength(5);
      expect(allUsers.map((u) => `${u.email}:${u.role}`).sort()).toEqual([
        "admin@chateau-landon.fr:admin",
        "agnes@chateau-landon.fr:editeur",
        "maire@chateau-landon.fr:valideur",
        "pankaj.purple@gmail.com:admin",
        "technique@chateau-landon.fr:lecteur",
      ]);

      const allClosures = handle.db.select().from(closures).all();
      expect(allClosures).toHaveLength(4);
      for (const closure of allClosures) {
        const refs = JSON.parse(closure.sectionRefs) as Array<{
          a: number[];
          b: number[];
          name: string | null;
        }>;
        expect(refs.length).toBeGreaterThan(0);
        expect(refs[0]?.a).toHaveLength(2);
        expect(refs[0]?.b).toHaveLength(2);
        const geom = JSON.parse(closure.geometry) as { type: string; coordinates: number[][] };
        expect(geom.type).toBe("LineString");
        expect(geom.coordinates.length).toBeGreaterThanOrEqual(2);
      }

      // audit_log starts empty until actions happen
      expect(handle.db.select().from(auditLogs).all()).toHaveLength(0);
    } finally {
      handle.close();
    }
  });
});
