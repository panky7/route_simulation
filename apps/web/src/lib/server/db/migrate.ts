import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type { AppDatabase } from "./index.js";

const DEFAULT_MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../drizzle",
);

export function getDefaultMigrationsDir(): string {
  return DEFAULT_MIGRATIONS_DIR;
}

/**
 * Applies all pending Drizzle SQLite migrations to the given database instance.
 */
export function runMigrations(
  db: AppDatabase,
  migrationsFolder: string = DEFAULT_MIGRATIONS_DIR,
): void {
  migrate(db, { migrationsFolder });
}
