import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { runMigrations } from "./migrate.js";
import { schema, type Schema } from "./schema.js";

export type AppDatabase = BetterSQLite3Database<Schema>;

export interface DatabaseHandle {
  db: AppDatabase;
  sqlite: Database.Database;
  path: string;
  close: () => void;
}

export interface OpenDatabaseOptions {
  /** Path to SQLite database file or `:memory:`. Defaults to `DATABASE_URL` or `./data/deviation.db`. */
  dbPath?: string;
  /** Run Drizzle migrations immediately on open (default: false for `openDatabase`, true for `createTestDatabase` / `getDatabase`). */
  migrate?: boolean;
  /** Override path to Drizzle migrations directory. */
  migrationsFolder?: string;
  /** SQLite busy timeout in milliseconds (default: 5000). */
  busyTimeoutMs?: number;
}

function resolveDbPath(explicitPath?: string): string {
  const defaultPath = process.env.VERCEL ? "/tmp/deviation.db" : "./data/deviation.db";
  const candidate = explicitPath ?? process.env.DATABASE_URL ?? defaultPath;
  if (candidate === ":memory:") {
    return candidate;
  }
  return path.resolve(candidate);
}

/**
 * Opens a SQLite database via `better-sqlite3` with WAL mode and foreign key enforcement enabled.
 * Supports `:memory:` for fast isolated unit tests.
 */
export function openDatabase(options: OpenDatabaseOptions = {}): DatabaseHandle {
  const resolvedPath = resolveDbPath(options.dbPath);

  if (resolvedPath !== ":memory:") {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const sqlite = new Database(resolvedPath);
  const busyTimeoutMs = options.busyTimeoutMs ?? 5000;

  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma(`busy_timeout = ${Math.max(0, Math.trunc(busyTimeoutMs))}`);

  const db = drizzle(sqlite, { schema });

  if (options.migrate) {
    runMigrations(db, options.migrationsFolder);
  }

  let closed = false;
  return {
    db,
    sqlite,
    path: resolvedPath,
    close: () => {
      if (!closed) {
        closed = true;
        sqlite.close();
      }
    },
  };
}

/**
 * Creates a fresh migrated in-memory SQLite database for fast isolated tests.
 */
export function createTestDatabase(migrationsFolder?: string): DatabaseHandle {
  return openDatabase({
    dbPath: ":memory:",
    migrate: true,
    migrationsFolder,
  });
}

let sharedHandle: DatabaseHandle | null = null;

/**
 * Returns the process-wide SQLite database handle, opening and migrating on first access.
 */
export function getDatabase(): DatabaseHandle {
  if (!sharedHandle) {
    sharedHandle = openDatabase({ migrate: true });
  }
  return sharedHandle;
}

/**
 * Closes and resets the process-wide database handle (useful for graceful shutdown or tests).
 */
export function closeSharedDatabase(): void {
  if (sharedHandle) {
    sharedHandle.close();
    sharedHandle = null;
  }
}

export * from "./schema.js";
export { runMigrations, getDefaultMigrationsDir } from "./migrate.js";
