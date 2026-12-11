import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";

export const USER_ROLES = ["lecteur", "editeur", "valideur", "admin"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const EVENT_TYPES = [
  "marche",
  "brocante",
  "fete",
  "course_defile",
  "ceremonie",
  "travaux",
  "autre",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const EVENT_STATUSES = [
  "brouillon",
  "a_valider",
  "valide",
  "publie",
  "en_cours",
  "termine",
  "annule",
] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

export const CLOSURE_DIRECTIONS = ["both", "forward", "backward"] as const;
export type ClosureDirection = (typeof CLOSURE_DIRECTIONS)[number];

export const SIGN_EDIT_ACTIONS = ["move", "relabel", "delete", "add"] as const;
export type SignEditAction = (typeof SIGN_EDIT_ACTIONS)[number];

export const CORRECTION_FIELDS = [
  "oneway",
  "hgv",
  "width",
  "weight",
  "height",
  "deadend",
  "speed",
  "note",
] as const;
export type CorrectionField = (typeof CORRECTION_FIELDS)[number];

export const CORRECTION_STATUSES = ["active", "orphaned", "obsolete"] as const;
export type CorrectionStatus = (typeof CORRECTION_STATUSES)[number];

export const users = sqliteTable(
  "user",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull().unique(),
    name: text("name").notNull(),
    role: text("role", { enum: USER_ROLES }).notNull(),
    active: integer("active").notNull().default(1),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    check("user_role_check", sql`${table.role} IN ('lecteur','editeur','valideur','admin')`),
  ],
);

export const sessions = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    expiresAt: text("expires_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
  },
  (table) => [index("session_user_id_idx").on(table.userId)],
);

export const loginTokens = sqliteTable(
  "login_token",
  {
    tokenHash: text("token_hash").primaryKey(),
    email: text("email").notNull(),
    expiresAt: text("expires_at").notNull(),
    usedAt: text("used_at"),
  },
  (table) => [index("login_token_email_idx").on(table.email)],
);

export const events = sqliteTable(
  "event",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    type: text("type", { enum: EVENT_TYPES }).notNull(),
    organiser: text("organiser"),
    description: text("description"),
    startsAt: text("starts_at").notNull(),
    endsAt: text("ends_at").notNull(),
    status: text("status", { enum: EVENT_STATUSES }).notNull(),
    isTemplate: integer("is_template").notNull().default(0),
    duplicatedFrom: text("duplicated_from").references((): AnySQLiteColumn => events.id),
    arreteNumber: text("arrete_number"),
    arreteDate: text("arrete_date"),
    notes: text("notes"),
    networkBuildId: text("network_build_id").notNull(),
    version: integer("version").notNull().default(1),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check(
      "event_type_check",
      sql`${table.type} IN ('marche','brocante','fete','course_defile','ceremonie','travaux','autre')`,
    ),
    check(
      "event_status_check",
      sql`${table.status} IN ('brouillon','a_valider','valide','publie','en_cours','termine','annule')`,
    ),
    index("event_status_idx").on(table.status),
    index("event_starts_at_idx").on(table.startsAt),
    index("event_created_by_idx").on(table.createdBy),
  ],
);

export const closures = sqliteTable(
  "closure",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    sectionRefs: text("section_refs").notNull(),
    startOffset: real("start_offset").notNull().default(0),
    endOffset: real("end_offset").notNull().default(1),
    direction: text("direction", { enum: CLOSURE_DIRECTIONS }).notNull().default("both"),
    startsAt: text("starts_at"),
    endsAt: text("ends_at"),
    excRiverains: integer("exc_riverains").notNull().default(0),
    excSecours: integer("exc_secours").notNull().default(1),
    excBus: integer("exc_bus").notNull().default(0),
    excLivraisons: integer("exc_livraisons").notNull().default(0),
    geometry: text("geometry").notNull(),
    label: text("label").notNull(),
  },
  (table) => [
    check("closure_direction_check", sql`${table.direction} IN ('both','forward','backward')`),
    index("closure_event_id_idx").on(table.eventId),
  ],
);

export const analyses = sqliteTable("analysis", {
  eventId: text("event_id")
    .primaryKey()
    .references(() => events.id, { onDelete: "cascade" }),
  eventVersion: integer("event_version").notNull(),
  buildId: text("build_id").notNull(),
  inputHash: text("input_hash").notNull(),
  result: text("result").notNull(),
  computedAt: text("computed_at").notNull(),
});

export const alertAcks = sqliteTable(
  "alert_ack",
  {
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    alertKey: text("alert_key").notNull(),
    comment: text("comment"),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    at: text("at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.eventId, table.alertKey] })],
);

export const signEdits = sqliteTable(
  "sign_edit",
  {
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    signKey: text("sign_key").notNull(),
    action: text("action", { enum: SIGN_EDIT_ACTIONS }).notNull(),
    payload: text("payload").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.signKey] }),
    check("sign_edit_action_check", sql`${table.action} IN ('move','relabel','delete','add')`),
  ],
);

export const eventVersions = sqliteTable(
  "event_version",
  {
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    snapshot: text("snapshot").notNull(),
    status: text("status").notNull(),
    at: text("at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.eventId, table.version] })],
);

export const corrections = sqliteTable(
  "correction",
  {
    id: text("id").primaryKey(),
    sectionRef: text("section_ref").notNull(),
    field: text("field", { enum: CORRECTION_FIELDS }).notNull(),
    value: text("value").notNull(),
    reason: text("reason").notNull(),
    status: text("status", { enum: CORRECTION_STATUSES }).notNull().default("active"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    check(
      "correction_field_check",
      sql`${table.field} IN ('oneway','hgv','width','weight','height','deadend','speed','note')`,
    ),
    check("correction_status_check", sql`${table.status} IN ('active','orphaned','obsolete')`),
    index("correction_status_idx").on(table.status),
  ],
);

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const placesMairie = sqliteTable("place_mairie", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  lon: real("lon").notNull(),
  lat: real("lat").notNull(),
});

export const gatewayEdits = sqliteTable("gateway_edit", {
  gatewayId: text("gateway_id").primaryKey(),
  name: text("name"),
  weight: real("weight"),
  enabled: integer("enabled"),
});

export const auditLogs = sqliteTable(
  "audit_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    at: text("at").notNull(),
    userId: text("user_id").references(() => users.id),
    action: text("action").notNull(),
    target: text("target").notNull(),
    detail: text("detail"),
  },
  (table) => [
    index("audit_log_target_idx").on(table.target),
    index("audit_log_at_idx").on(table.at),
  ],
);

export const schema = {
  users,
  sessions,
  loginTokens,
  events,
  closures,
  analyses,
  alertAcks,
  signEdits,
  eventVersions,
  corrections,
  settings,
  placesMairie,
  gatewayEdits,
  auditLogs,
};

export type Schema = typeof schema;

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;

export type SessionRow = typeof sessions.$inferSelect;
export type NewSessionRow = typeof sessions.$inferInsert;

export type LoginTokenRow = typeof loginTokens.$inferSelect;
export type NewLoginTokenRow = typeof loginTokens.$inferInsert;

export type EventRow = typeof events.$inferSelect;
export type NewEventRow = typeof events.$inferInsert;

export type ClosureRow = typeof closures.$inferSelect;
export type NewClosureRow = typeof closures.$inferInsert;

export type AnalysisRow = typeof analyses.$inferSelect;
export type NewAnalysisRow = typeof analyses.$inferInsert;

export type AlertAckRow = typeof alertAcks.$inferSelect;
export type NewAlertAckRow = typeof alertAcks.$inferInsert;

export type SignEditRow = typeof signEdits.$inferSelect;
export type NewSignEditRow = typeof signEdits.$inferInsert;

export type EventVersionRow = typeof eventVersions.$inferSelect;
export type NewEventVersionRow = typeof eventVersions.$inferInsert;

export type CorrectionRow = typeof corrections.$inferSelect;
export type NewCorrectionRow = typeof corrections.$inferInsert;

export type SettingsRow = typeof settings.$inferSelect;
export type NewSettingsRow = typeof settings.$inferInsert;

export type PlaceMairieRow = typeof placesMairie.$inferSelect;
export type NewPlaceMairieRow = typeof placesMairie.$inferInsert;

export type GatewayEditRow = typeof gatewayEdits.$inferSelect;
export type NewGatewayEditRow = typeof gatewayEdits.$inferInsert;

export type AuditLogRow = typeof auditLogs.$inferSelect;
export type NewAuditLogRow = typeof auditLogs.$inferInsert;
