import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { backupDatabase, pruneOldBackups, restoreDatabase, verifyBackup } from "../backup.js";
import { events, openDatabase, users } from "../db/index.js";
import { SEED_EVENT_IDS, seedDatabase } from "../db/seed.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deviation-backup-test-"));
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

describe("Database backup, retention and restore (REQ-SEC-05)", () => {
  it("REQ-SEC-05 creates a verified online backup and restores data in a full round-trip", async () => {
    const root = makeTempDir();
    const liveDbPath = path.join(root, "live", "deviation.sqlite");
    const backupDir = path.join(root, "backups");
    const offsiteDir = path.join(root, "offsite");
    const restoredDbPath = path.join(root, "restored", "deviation.sqlite");

    const liveHandle = openDatabase({ dbPath: liveDbPath, migrate: true });
    try {
      seedDatabase(liveHandle.db);

      // Perform online backup while the WAL-mode database connection is still open!
      const result = await backupDatabase({
        sourcePath: liveDbPath,
        backupDir,
        offsiteDir,
        retentionDays: 30,
        now: new Date("2027-05-01T03:00:00Z"),
      });

      expect(fs.existsSync(result.backupPath)).toBe(true);
      expect(result.offsitePath).not.toBeNull();
      expect(result.offsitePath && fs.existsSync(result.offsitePath)).toBe(true);
      expect(result.bytes).toBeGreaterThan(0);

      const check = verifyBackup(result.backupPath);
      expect(check.ok).toBe(true);
      expect(check.integrityCheck).toBe("ok");
      expect(check.foreignKeyErrors).toBe(0);
      expect(check.missingCoreTables).toEqual([]);

      // Mutate the live DB after the backup to prove restore recovers the pre-mutation state.
      liveHandle.db
        .update(events)
        .set({ name: "CORRUPTED_NAME" })
        .where(eq(events.id, SEED_EVENT_IDS.brocante))
        .run();

      // Restore from backup to a fresh location.
      const restore = await restoreDatabase(result.backupPath, restoredDbPath);
      expect(restore.verification.ok).toBe(true);

      const restoredHandle = openDatabase({ dbPath: restoredDbPath });
      try {
        const restoredUsers = restoredHandle.db.select().from(users).all();
        expect(restoredUsers).toHaveLength(4);

        const brocante = restoredHandle.db
          .select()
          .from(events)
          .where(eq(events.id, SEED_EVENT_IDS.brocante))
          .get();
        expect(brocante?.name).toBe("Brocante de printemps");
      } finally {
        restoredHandle.close();
      }
    } finally {
      liveHandle.close();
    }
  });

  it("REQ-SEC-05 rotates backups older than 30 days while retaining recent backups", async () => {
    const root = makeTempDir();
    const liveDbPath = path.join(root, "deviation.sqlite");
    const backupDir = path.join(root, "backups");
    const offsiteDir = path.join(root, "offsite");

    const liveHandle = openDatabase({ dbPath: liveDbPath, migrate: true });
    try {
      seedDatabase(liveHandle.db);
    } finally {
      liveHandle.close();
    }

    // Create 3 historical backups: 45 days old, 31 days old, 15 days old, plus today.
    await backupDatabase({
      sourcePath: liveDbPath,
      backupDir,
      offsiteDir,
      retentionDays: 365,
      now: new Date("2027-03-17T03:00:00Z"), // 45 days before May 1
    });
    await backupDatabase({
      sourcePath: liveDbPath,
      backupDir,
      offsiteDir,
      retentionDays: 365,
      now: new Date("2027-03-31T03:00:00Z"), // 31 days before May 1
    });
    await backupDatabase({
      sourcePath: liveDbPath,
      backupDir,
      offsiteDir,
      retentionDays: 365,
      now: new Date("2027-04-16T03:00:00Z"), // 15 days before May 1
    });

    const latest = await backupDatabase({
      sourcePath: liveDbPath,
      backupDir,
      offsiteDir,
      retentionDays: 30,
      now: new Date("2027-05-01T03:00:00Z"),
    });

    expect(latest.prunedFiles).toHaveLength(2);
    expect(latest.offsitePrunedFiles).toHaveLength(2);

    const remainingLocal = fs.readdirSync(backupDir).sort();
    const remainingOffsite = fs.readdirSync(offsiteDir).sort();
    expect(remainingLocal).toHaveLength(2);
    expect(remainingOffsite).toHaveLength(2);
    expect(remainingLocal[0]).toContain("2027-04-16");
    expect(remainingLocal[1]).toContain("2027-05-01");

    // Calling pruneOldBackups again at the same timestamp removes nothing further.
    expect(pruneOldBackups(backupDir, 30, new Date("2027-05-01T03:00:00Z"))).toEqual([]);
  });
});
