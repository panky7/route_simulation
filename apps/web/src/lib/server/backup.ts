import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export const DEFAULT_RETENTION_DAYS = 30;
export const DEFAULT_BACKUP_PREFIX = "deviation-";
export const DEFAULT_BACKUP_EXT = ".sqlite";

const EXPECTED_CORE_TABLES = [
  "user",
  "session",
  "login_token",
  "event",
  "closure",
  "analysis",
  "alert_ack",
  "sign_edit",
  "event_version",
  "correction",
  "settings",
  "place_mairie",
  "gateway_edit",
  "audit_log",
] as const;

export interface BackupOptions {
  /** Path to the source SQLite database file. */
  sourcePath: string;
  /** Directory where timestamped backup files are stored. */
  backupDir: string;
  /** Number of days to keep backup files (REQ-SEC-05 default: 30). */
  retentionDays?: number;
  /** Current timestamp override (useful for deterministic tests). */
  now?: Date;
  /** Backup file prefix (default: "deviation-"). */
  prefix?: string;
  /** Optional off-site directory (e.g. mounted EU object storage / sync folder). */
  offsiteDir?: string;
}

export interface BackupResult {
  backupPath: string;
  offsitePath: string | null;
  bytes: number;
  createdAt: string;
  prunedFiles: string[];
  offsitePrunedFiles: string[];
}

export interface BackupVerificationResult {
  ok: boolean;
  integrityCheck: string;
  foreignKeyErrors: number;
  tables: string[];
  missingCoreTables: string[];
}

export interface RestoreResult {
  targetPath: string;
  verification: BackupVerificationResult;
}

export function formatBackupTimestamp(date: Date): string {
  const yyyy = String(date.getUTCFullYear()).padStart(4, "0");
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const min = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  const ms = String(date.getUTCMilliseconds()).padStart(3, "0");
  return `${yyyy}-${mm}-${dd}T${hh}-${min}-${ss}-${ms}Z`;
}

function parseTimestampFromFilename(filename: string, prefix: string): Date | null {
  if (!filename.startsWith(prefix) || !filename.endsWith(DEFAULT_BACKUP_EXT)) {
    return null;
  }
  const stamp = filename.slice(prefix.length, -DEFAULT_BACKUP_EXT.length);
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-(\d{3}))?Z$/.exec(stamp);
  if (!match) {
    return null;
  }
  const iso = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}.${match[7] ?? "000"}Z`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Deletes backup files in `backupDir` strictly older than `retentionDays` relative to `now`.
 */
export function pruneOldBackups(
  backupDir: string,
  retentionDays: number = DEFAULT_RETENTION_DAYS,
  now: Date = new Date(),
  prefix: string = DEFAULT_BACKUP_PREFIX,
): string[] {
  if (!fs.existsSync(backupDir)) {
    return [];
  }

  const cutoffMs = now.getTime() - retentionDays * 24 * 60 * 60 * 1000;
  const pruned: string[] = [];

  for (const entry of fs.readdirSync(backupDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!entry.name.startsWith(prefix) || !entry.name.endsWith(DEFAULT_BACKUP_EXT)) continue;

    const fullPath = path.join(backupDir, entry.name);
    const parsedDate = parseTimestampFromFilename(entry.name, prefix);
    const fileTimeMs = parsedDate ? parsedDate.getTime() : fs.statSync(fullPath).mtimeMs;

    if (fileTimeMs < cutoffMs) {
      fs.unlinkSync(fullPath);
      pruned.push(fullPath);
    }
  }

  return pruned.sort();
}

/**
 * Performs a safe online SQLite backup using `better-sqlite3`'s native SQLite backup API,
 * rotates backups older than `retentionDays` (default 30 days, REQ-SEC-05),
 * and optionally copies the verified backup to a separate off-site directory.
 */
export async function backupDatabase(options: BackupOptions): Promise<BackupResult> {
  const sourcePath = path.resolve(options.sourcePath);
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Source SQLite database not found: ${sourcePath}`);
  }

  const backupDir = path.resolve(options.backupDir);
  fs.mkdirSync(backupDir, { recursive: true });

  const now = options.now ?? new Date();
  const retentionDays = options.retentionDays ?? DEFAULT_RETENTION_DAYS;
  const prefix = options.prefix ?? DEFAULT_BACKUP_PREFIX;
  const filename = `${prefix}${formatBackupTimestamp(now)}${DEFAULT_BACKUP_EXT}`;
  const backupPath = path.join(backupDir, filename);

  const sourceDb = new Database(sourcePath, { readonly: true, fileMustExist: true });
  try {
    await sourceDb.backup(backupPath);
  } finally {
    sourceDb.close();
  }

  const bytes = fs.statSync(backupPath).size;
  const prunedFiles = pruneOldBackups(backupDir, retentionDays, now, prefix);

  let offsitePath: string | null = null;
  let offsitePrunedFiles: string[] = [];
  if (options.offsiteDir) {
    const resolvedOffsiteDir = path.resolve(options.offsiteDir);
    fs.mkdirSync(resolvedOffsiteDir, { recursive: true });
    offsitePath = path.join(resolvedOffsiteDir, filename);
    fs.copyFileSync(backupPath, offsitePath);
    offsitePrunedFiles = pruneOldBackups(resolvedOffsiteDir, retentionDays, now, prefix);
  }

  return {
    backupPath,
    offsitePath,
    bytes,
    createdAt: now.toISOString(),
    prunedFiles,
    offsitePrunedFiles,
  };
}

/**
 * Verifies a SQLite backup file using `PRAGMA integrity_check`, `PRAGMA foreign_key_check`,
 * and schema table presence checks.
 */
export function verifyBackup(
  backupPath: string,
  expectedTables: readonly string[] = EXPECTED_CORE_TABLES,
): BackupVerificationResult {
  const resolved = path.resolve(backupPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Backup file not found: ${resolved}`);
  }

  const db = new Database(resolved, { readonly: true, fileMustExist: true });
  try {
    const integrityRows = db.pragma("integrity_check") as Array<{ integrity_check: string }>;
    const integrityCheck = integrityRows.map((r) => r.integrity_check).join("; ");

    const fkRows = db.pragma("foreign_key_check") as Array<Record<string, unknown>>;
    const tableRows = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as Array<{ name: string }>;

    const tables = tableRows.map((r) => r.name);
    const tableSet = new Set(tables);
    const missingCoreTables = expectedTables.filter((t) => !tableSet.has(t));

    const ok = integrityCheck === "ok" && fkRows.length === 0 && missingCoreTables.length === 0;

    return {
      ok,
      integrityCheck,
      foreignKeyErrors: fkRows.length,
      tables,
      missingCoreTables,
    };
  } finally {
    db.close();
  }
}

/**
 * Restores a verified SQLite backup cleanly to `targetPath`, replacing any stale WAL/SHM files.
 */
export async function restoreDatabase(
  backupPath: string,
  targetPath: string,
): Promise<RestoreResult> {
  const resolvedBackup = path.resolve(backupPath);
  const resolvedTarget = path.resolve(targetPath);

  const preCheck = verifyBackup(resolvedBackup);
  if (!preCheck.ok) {
    throw new Error(
      `Backup verification failed for ${resolvedBackup}: integrity=${preCheck.integrityCheck}, fkErrors=${preCheck.foreignKeyErrors}, missingTables=${preCheck.missingCoreTables.join(",")}`,
    );
  }

  fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true });
  const tempPath = `${resolvedTarget}.restore-${process.pid}-${Date.now()}.tmp`;

  const sourceDb = new Database(resolvedBackup, { readonly: true, fileMustExist: true });
  try {
    await sourceDb.backup(tempPath);
  } finally {
    sourceDb.close();
  }

  // Remove stale WAL/SHM sidecars if restoring over an existing closed database.
  for (const suffix of ["-wal", "-shm"]) {
    const sidecar = `${resolvedTarget}${suffix}`;
    if (fs.existsSync(sidecar)) {
      fs.unlinkSync(sidecar);
    }
  }

  fs.renameSync(tempPath, resolvedTarget);

  const postCheck = verifyBackup(resolvedTarget);
  if (!postCheck.ok) {
    throw new Error(`Restored database failed verification: ${postCheck.integrityCheck}`);
  }

  return {
    targetPath: resolvedTarget,
    verification: postCheck,
  };
}
