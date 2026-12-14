import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type { AppDatabase } from "./index.js";

const DEFAULT_MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../drizzle",
);

const INITIAL_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS \`user\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`email\` text NOT NULL,
    \`name\` text NOT NULL,
    \`role\` text NOT NULL,
    \`active\` integer DEFAULT 1 NOT NULL,
    \`created_at\` text NOT NULL,
    CONSTRAINT "user_role_check" CHECK("user"."role" IN ('lecteur','editeur','valideur','admin'))
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS \`user_email_unique\` ON \`user\` (\`email\`)`,
  `CREATE TABLE IF NOT EXISTS \`session\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`user_id\` text NOT NULL,
    \`expires_at\` text NOT NULL,
    \`last_seen_at\` text NOT NULL,
    FOREIGN KEY (\`user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE no action
  )`,
  `CREATE INDEX IF NOT EXISTS \`session_user_id_idx\` ON \`session\` (\`user_id\`)`,
  `CREATE TABLE IF NOT EXISTS \`login_token\` (
    \`token_hash\` text PRIMARY KEY NOT NULL,
    \`email\` text NOT NULL,
    \`expires_at\` text NOT NULL,
    \`used_at\` text
  )`,
  `CREATE INDEX IF NOT EXISTS \`login_token_email_idx\` ON \`login_token\` (\`email\`)`,
  `CREATE TABLE IF NOT EXISTS \`event\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`slug\` text NOT NULL,
    \`name\` text NOT NULL,
    \`type\` text NOT NULL,
    \`organiser\` text,
    \`description\` text,
    \`starts_at\` text NOT NULL,
    \`ends_at\` text NOT NULL,
    \`status\` text NOT NULL,
    \`is_template\` integer DEFAULT 0 NOT NULL,
    \`duplicated_from\` text,
    \`arrete_number\` text,
    \`arrete_date\` text,
    \`notes\` text,
    \`network_build_id\` text NOT NULL,
    \`version\` integer DEFAULT 1 NOT NULL,
    \`created_by\` text NOT NULL,
    \`created_at\` text NOT NULL,
    \`updated_at\` text NOT NULL,
    FOREIGN KEY (\`duplicated_from\`) REFERENCES \`event\`(\`id\`) ON UPDATE no action ON DELETE no action,
    FOREIGN KEY (\`created_by\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE no action,
    CONSTRAINT "event_type_check" CHECK("event"."type" IN ('marche','brocante','fete','course_defile','ceremonie','travaux','autre')),
    CONSTRAINT "event_status_check" CHECK("event"."status" IN ('brouillon','a_valider','valide','publie','en_cours','termine','annule'))
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS \`event_slug_unique\` ON \`event\` (\`slug\`)`,
  `CREATE INDEX IF NOT EXISTS \`event_status_idx\` ON \`event\` (\`status\`)`,
  `CREATE INDEX IF NOT EXISTS \`event_starts_at_idx\` ON \`event\` (\`starts_at\`)`,
  `CREATE INDEX IF NOT EXISTS \`event_created_by_idx\` ON \`event\` (\`created_by\`)`,
  `CREATE TABLE IF NOT EXISTS \`closure\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`event_id\` text NOT NULL,
    \`section_refs\` text NOT NULL,
    \`start_offset\` real DEFAULT 0 NOT NULL,
    \`end_offset\` real DEFAULT 1 NOT NULL,
    \`direction\` text DEFAULT 'both' NOT NULL,
    \`starts_at\` text,
    \`ends_at\` text,
    \`exc_riverains\` integer DEFAULT 0 NOT NULL,
    \`exc_secours\` integer DEFAULT 1 NOT NULL,
    \`exc_bus\` integer DEFAULT 0 NOT NULL,
    \`exc_livraisons\` integer DEFAULT 0 NOT NULL,
    \`geometry\` text NOT NULL,
    \`label\` text NOT NULL,
    FOREIGN KEY (\`event_id\`) REFERENCES \`event\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    CONSTRAINT "closure_direction_check" CHECK("closure"."direction" IN ('both','forward','backward'))
  )`,
  `CREATE INDEX IF NOT EXISTS \`closure_event_id_idx\` ON \`closure\` (\`event_id\`)`,
  `CREATE TABLE IF NOT EXISTS \`analysis\` (
    \`event_id\` text PRIMARY KEY NOT NULL,
    \`event_version\` integer NOT NULL,
    \`build_id\` text NOT NULL,
    \`input_hash\` text NOT NULL,
    \`result\` text NOT NULL,
    \`computed_at\` text NOT NULL,
    FOREIGN KEY (\`event_id\`) REFERENCES \`event\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS \`alert_ack\` (
    \`event_id\` text NOT NULL,
    \`alert_key\` text NOT NULL,
    \`comment\` text,
    \`user_id\` text NOT NULL,
    \`at\` text NOT NULL,
    PRIMARY KEY(\`event_id\`, \`alert_key\`),
    FOREIGN KEY (\`event_id\`) REFERENCES \`event\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE no action
  )`,
  `CREATE TABLE IF NOT EXISTS \`sign_edit\` (
    \`event_id\` text NOT NULL,
    \`sign_key\` text NOT NULL,
    \`action\` text NOT NULL,
    \`payload\` text NOT NULL,
    PRIMARY KEY(\`event_id\`, \`sign_key\`),
    FOREIGN KEY (\`event_id\`) REFERENCES \`event\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    CONSTRAINT "sign_edit_action_check" CHECK("sign_edit"."action" IN ('move','relabel','delete','add'))
  )`,
  `CREATE TABLE IF NOT EXISTS \`event_version\` (
    \`event_id\` text NOT NULL,
    \`version\` integer NOT NULL,
    \`snapshot\` text NOT NULL,
    \`status\` text NOT NULL,
    \`at\` text NOT NULL,
    PRIMARY KEY(\`event_id\`, \`version\`),
    FOREIGN KEY (\`event_id\`) REFERENCES \`event\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS \`correction\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`section_ref\` text NOT NULL,
    \`field\` text NOT NULL,
    \`value\` text NOT NULL,
    \`reason\` text NOT NULL,
    \`status\` text DEFAULT 'active' NOT NULL,
    \`created_by\` text NOT NULL,
    \`created_at\` text NOT NULL,
    FOREIGN KEY (\`created_by\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE no action,
    CONSTRAINT "correction_field_check" CHECK("correction"."field" IN ('oneway','hgv','width','weight','height','deadend','speed','note')),
    CONSTRAINT "correction_status_check" CHECK("correction"."status" IN ('active','orphaned','obsolete'))
  )`,
  `CREATE INDEX IF NOT EXISTS \`correction_status_idx\` ON \`correction\` (\`status\`)`,
  `CREATE TABLE IF NOT EXISTS \`settings\` (
    \`key\` text PRIMARY KEY NOT NULL,
    \`value\` text NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS \`place_mairie\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`kind\` text NOT NULL,
    \`name\` text NOT NULL,
    \`lon\` real NOT NULL,
    \`lat\` real NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS \`gateway_edit\` (
    \`gateway_id\` text PRIMARY KEY NOT NULL,
    \`name\` text,
    \`weight\` real,
    \`enabled\` integer
  )`,
  `CREATE TABLE IF NOT EXISTS \`audit_log\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`at\` text NOT NULL,
    \`user_id\` text,
    \`action\` text NOT NULL,
    \`target\` text NOT NULL,
    \`detail\` text,
    FOREIGN KEY (\`user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE no action
  )`,
  `CREATE INDEX IF NOT EXISTS \`audit_log_target_idx\` ON \`audit_log\` (\`target\`)`,
  `CREATE INDEX IF NOT EXISTS \`audit_log_at_idx\` ON \`audit_log\` (\`at\`)`,
];

export function getDefaultMigrationsDir(): string {
  return DEFAULT_MIGRATIONS_DIR;
}

function findMigrationsDir(preferred: string): string | null {
  const candidates = [
    preferred,
    path.resolve(process.cwd(), "drizzle"),
    path.resolve(process.cwd(), "apps/web/drizzle"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "meta", "_journal.json"))) {
      return dir;
    }
  }
  return null;
}

/**
 * Applies all pending Drizzle SQLite migrations to the given database instance.
 * Falls back to idempotent embedded DDL when bundled in a serverless environment without `drizzle/`.
 */
export function runMigrations(
  db: AppDatabase,
  migrationsFolder: string = DEFAULT_MIGRATIONS_DIR,
): void {
  const resolvedDir = findMigrationsDir(migrationsFolder);
  if (resolvedDir) {
    migrate(db, { migrationsFolder: resolvedDir });
    return;
  }
  for (const statement of INITIAL_SCHEMA_STATEMENTS) {
    db.run(sql.raw(statement));
  }
}
