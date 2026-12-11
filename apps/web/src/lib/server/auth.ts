import crypto from "node:crypto";
import { and, asc, eq, isNotNull, lt, or } from "drizzle-orm";
import {
  auditLogs,
  loginTokens,
  sessions,
  users,
  USER_ROLES,
  type AppDatabase,
  type SessionRow,
  type UserRole,
  type UserRow,
} from "./db/index.js";
import { assertAuthorized, type AuthUser } from "./permissions.js";

/** Magic links expire after 15 minutes (REQ-SEC-01). */
export const MAGIC_LINK_TTL_MS = 15 * 60 * 1000;

/** Sessions expire after 12 hours of inactivity (REQ-SEC-02). */
export const SESSION_IDLE_TTL_MS = 12 * 60 * 60 * 1000;

export const SESSION_COOKIE_NAME_PROD = "__Host-session";
export const SESSION_COOKIE_NAME_DEV = "deviation_session";

export interface SessionCookieOptions {
  path: "/";
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  maxAge: number;
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function generateOpaqueToken(bytes: number = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function getSessionCookieName(isProduction: boolean): string {
  return isProduction ? SESSION_COOKIE_NAME_PROD : SESSION_COOKIE_NAME_DEV;
}

/**
 * Returns cookie flags matching `technical-architecture.md` §8:
 * `__Host-session` in production with `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, no `Domain`.
 */
export function getSessionCookieOptions(
  isProduction: boolean,
  maxAgeSeconds: number = Math.floor(SESSION_IDLE_TTL_MS / 1000),
): SessionCookieOptions {
  return {
    path: "/",
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    maxAge: maxAgeSeconds,
  };
}

export function getClearSessionCookieOptions(isProduction: boolean): SessionCookieOptions {
  return getSessionCookieOptions(isProduction, 0);
}

export type MagicLinkRequestResult =
  | {
      ok: true;
      token: string;
      tokenHash: string;
      expiresAt: string;
      user: UserRow;
    }
  | {
      ok: false;
      reason: "unknown_user" | "inactive_user";
    };

export interface RequestMagicLinkOptions {
  now?: Date;
  ttlMs?: number;
}

/**
 * Creates a single-use magic-link login token (valid 15 min) for an existing active user.
 * Never creates a new account (no self-registration, REQ-SEC-01).
 */
export function requestMagicLink(
  db: AppDatabase,
  email: string,
  options: RequestMagicLinkOptions = {},
): MagicLinkRequestResult {
  const normalized = normalizeEmail(email);
  const user = db.select().from(users).where(eq(users.email, normalized)).get();

  if (!user) {
    return { ok: false, reason: "unknown_user" };
  }
  if (user.active !== 1) {
    return { ok: false, reason: "inactive_user" };
  }

  const now = options.now ?? new Date();
  const ttlMs = options.ttlMs ?? MAGIC_LINK_TTL_MS;
  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(now.getTime() + ttlMs).toISOString();

  db.insert(loginTokens)
    .values({
      tokenHash,
      email: normalized,
      expiresAt,
      usedAt: null,
    })
    .run();

  return {
    ok: true,
    token: rawToken,
    tokenHash,
    expiresAt,
    user,
  };
}

export interface CreatedSession {
  token: string;
  session: SessionRow;
}

/**
 * Creates a new session with a SHA-256 hashed ID and 12-hour inactivity expiry (REQ-SEC-02).
 */
export function createSession(
  db: AppDatabase,
  userId: string,
  now: Date = new Date(),
): CreatedSession {
  const rawToken = generateOpaqueToken(32);
  const sessionId = sha256Hex(rawToken);
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + SESSION_IDLE_TTL_MS).toISOString();

  const row: SessionRow = {
    id: sessionId,
    userId,
    expiresAt,
    lastSeenAt: nowIso,
  };

  db.insert(sessions).values(row).run();

  return { token: rawToken, session: row };
}

export type VerifyMagicLinkResult =
  | {
      ok: true;
      token: string;
      session: SessionRow;
      user: UserRow;
    }
  | {
      ok: false;
      reason: "invalid" | "expired" | "already_used" | "inactive_user";
    };

/**
 * Consumes a single-use magic-link token atomically and creates a new session (REQ-SEC-01).
 */
export function verifyMagicLink(
  db: AppDatabase,
  rawToken: string,
  now: Date = new Date(),
): VerifyMagicLinkResult {
  if (!rawToken || rawToken.trim().length === 0) {
    return { ok: false, reason: "invalid" };
  }

  const tokenHash = sha256Hex(rawToken);
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  return db.transaction((tx) => {
    const record = tx.select().from(loginTokens).where(eq(loginTokens.tokenHash, tokenHash)).get();

    if (!record) {
      return { ok: false, reason: "invalid" } as const;
    }
    if (record.usedAt !== null) {
      return { ok: false, reason: "already_used" } as const;
    }
    if (Date.parse(record.expiresAt) <= nowMs) {
      return { ok: false, reason: "expired" } as const;
    }

    const user = tx.select().from(users).where(eq(users.email, record.email)).get();
    if (!user || user.active !== 1) {
      return { ok: false, reason: "inactive_user" } as const;
    }

    tx.update(loginTokens)
      .set({ usedAt: nowIso })
      .where(eq(loginTokens.tokenHash, tokenHash))
      .run();

    const sessionToken = generateOpaqueToken(32);
    const sessionId = sha256Hex(sessionToken);
    const expiresAt = new Date(nowMs + SESSION_IDLE_TTL_MS).toISOString();
    const sessionRow: SessionRow = {
      id: sessionId,
      userId: user.id,
      expiresAt,
      lastSeenAt: nowIso,
    };

    tx.insert(sessions).values(sessionRow).run();

    return {
      ok: true,
      token: sessionToken,
      session: sessionRow,
      user,
    } as const;
  });
}

export interface ValidatedSession {
  session: SessionRow;
  user: UserRow;
}

/**
 * Validates a session cookie token, enforcing 12-hour inactivity expiration and sliding
 * `last_seen_at` / `expires_at` forward on activity (REQ-SEC-02).
 */
export function validateSession(
  db: AppDatabase,
  rawToken: string | null | undefined,
  now: Date = new Date(),
): ValidatedSession | null {
  if (!rawToken || rawToken.trim().length === 0) {
    return null;
  }

  const sessionId = sha256Hex(rawToken);
  const joined = db
    .select({
      session: sessions,
      user: users,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(eq(sessions.id, sessionId))
    .get();

  if (!joined) {
    return null;
  }

  const nowMs = now.getTime();
  const expiresAtMs = Date.parse(joined.session.expiresAt);
  const lastSeenMs = Date.parse(joined.session.lastSeenAt);

  const expired =
    Number.isNaN(expiresAtMs) ||
    Number.isNaN(lastSeenMs) ||
    nowMs > expiresAtMs ||
    nowMs - lastSeenMs > SESSION_IDLE_TTL_MS;

  if (expired || joined.user.active !== 1) {
    db.delete(sessions).where(eq(sessions.id, sessionId)).run();
    return null;
  }

  const newLastSeenAt = now.toISOString();
  const newExpiresAt = new Date(nowMs + SESSION_IDLE_TTL_MS).toISOString();

  db.update(sessions)
    .set({
      lastSeenAt: newLastSeenAt,
      expiresAt: newExpiresAt,
    })
    .where(eq(sessions.id, sessionId))
    .run();

  return {
    session: {
      ...joined.session,
      lastSeenAt: newLastSeenAt,
      expiresAt: newExpiresAt,
    },
    user: joined.user,
  };
}

export function invalidateSession(db: AppDatabase, rawToken: string): void {
  if (!rawToken) return;
  const sessionId = sha256Hex(rawToken);
  db.delete(sessions).where(eq(sessions.id, sessionId)).run();
}

export function invalidateUserSessions(db: AppDatabase, userId: string): void {
  db.delete(sessions).where(eq(sessions.userId, userId)).run();
}

export function purgeExpiredAuthRecords(
  db: AppDatabase,
  now: Date = new Date(),
): { deletedSessions: number; deletedTokens: number } {
  const nowIso = now.toISOString();
  const expiredSessions = db
    .delete(sessions)
    .where(lt(sessions.expiresAt, nowIso))
    .returning({ id: sessions.id })
    .all();

  const expiredTokens = db
    .delete(loginTokens)
    .where(or(lt(loginTokens.expiresAt, nowIso), isNotNull(loginTokens.usedAt)))
    .returning({ tokenHash: loginTokens.tokenHash })
    .all();

  return {
    deletedSessions: expiredSessions.length,
    deletedTokens: expiredTokens.length,
  };
}

export interface CreateUserInput {
  email: string;
  name: string;
  role: UserRole;
  active?: boolean;
}

export interface UpdateUserInput {
  name?: string;
  role?: UserRole;
  active?: boolean;
}

export class UserManagementError extends Error {
  readonly status: 400 | 404 | 409;

  constructor(status: 400 | 404 | 409, message: string) {
    super(message);
    this.name = "UserManagementError";
    this.status = status;
  }
}

const EMAIL_BASIC_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Lists all staff accounts. Requires `users.manage` (`admin` role).
 */
export function listUsers(db: AppDatabase, actor: AuthUser | null | undefined): UserRow[] {
  assertAuthorized(actor, "users.manage", { kind: "user" });
  return db.select().from(users).orderBy(asc(users.name)).all();
}

/**
 * Creates a staff account. Only admins can create accounts (REQ-SEC-01).
 */
export function createUser(
  db: AppDatabase,
  actor: AuthUser | null | undefined,
  input: CreateUserInput,
  now: Date = new Date(),
): UserRow {
  assertAuthorized(actor, "users.manage", { kind: "user" });

  const normalizedEmail = normalizeEmail(input.email);
  const trimmedName = input.name.trim();

  if (!EMAIL_BASIC_RE.test(normalizedEmail)) {
    throw new UserManagementError(400, "Adresse e-mail invalide.");
  }
  if (trimmedName.length === 0) {
    throw new UserManagementError(400, "Le nom est obligatoire.");
  }
  if (!USER_ROLES.includes(input.role)) {
    throw new UserManagementError(400, `Rôle inconnu : ${String(input.role)}`);
  }

  const existing = db.select().from(users).where(eq(users.email, normalizedEmail)).get();
  if (existing) {
    throw new UserManagementError(409, "Un compte existe déjà pour cette adresse e-mail.");
  }

  const nowIso = now.toISOString();
  const created: UserRow = {
    id: crypto.randomUUID(),
    email: normalizedEmail,
    name: trimmedName,
    role: input.role,
    active: input.active === false ? 0 : 1,
    createdAt: nowIso,
  };

  db.transaction((tx) => {
    tx.insert(users).values(created).run();
    tx.insert(auditLogs)
      .values({
        at: nowIso,
        userId: actor.id,
        action: "user.create",
        target: `user:${created.id}`,
        detail: JSON.stringify({
          email: created.email,
          role: created.role,
          active: created.active,
        }),
      })
      .run();
  });

  return created;
}

/**
 * Updates a staff account's name, role or active state. Requires `users.manage` (`admin` role).
 * Prevents removing or deactivating the last active admin and revokes sessions when deactivated.
 */
export function updateUser(
  db: AppDatabase,
  actor: AuthUser | null | undefined,
  userId: string,
  patch: UpdateUserInput,
  now: Date = new Date(),
): UserRow {
  assertAuthorized(actor, "users.manage", { kind: "user", id: userId });

  const existing = db.select().from(users).where(eq(users.id, userId)).get();
  if (!existing) {
    throw new UserManagementError(404, "Compte introuvable.");
  }

  const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
  if (nextName.length === 0) {
    throw new UserManagementError(400, "Le nom est obligatoire.");
  }

  const nextRole = patch.role ?? existing.role;
  if (!USER_ROLES.includes(nextRole)) {
    throw new UserManagementError(400, `Rôle inconnu : ${String(nextRole)}`);
  }

  const nextActive = patch.active !== undefined ? (patch.active ? 1 : 0) : existing.active;

  if (
    existing.role === "admin" &&
    existing.active === 1 &&
    (nextRole !== "admin" || nextActive === 0)
  ) {
    const activeAdmins = db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, "admin"), eq(users.active, 1)))
      .all();

    if (activeAdmins.length <= 1) {
      throw new UserManagementError(
        400,
        "Impossible de désactiver ou rétrograder le dernier administrateur actif.",
      );
    }
  }

  const nowIso = now.toISOString();
  const updated: UserRow = {
    ...existing,
    name: nextName,
    role: nextRole,
    active: nextActive,
  };

  db.transaction((tx) => {
    tx.update(users)
      .set({
        name: updated.name,
        role: updated.role,
        active: updated.active,
      })
      .where(eq(users.id, userId))
      .run();

    if (updated.active === 0) {
      tx.delete(sessions).where(eq(sessions.userId, userId)).run();
    }

    tx.insert(auditLogs)
      .values({
        at: nowIso,
        userId: actor.id,
        action: "user.update",
        target: `user:${userId}`,
        detail: JSON.stringify({
          from: { name: existing.name, role: existing.role, active: existing.active },
          to: { name: updated.name, role: updated.role, active: updated.active },
        }),
      })
      .run();
  });

  return updated;
}
