import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  MAGIC_LINK_TTL_MS,
  SESSION_COOKIE_NAME_DEV,
  SESSION_COOKIE_NAME_PROD,
  SESSION_IDLE_TTL_MS,
  UserManagementError,
  createSession,
  createUser,
  getClearSessionCookieOptions,
  getSessionCookieName,
  getSessionCookieOptions,
  invalidateSession,
  listUsers,
  purgeExpiredAuthRecords,
  requestMagicLink,
  sha256Hex,
  updateUser,
  validateSession,
  verifyMagicLink,
} from "../auth.js";
import { auditLogs, createTestDatabase, loginTokens, sessions, users } from "../db/index.js";
import { SEED_USER_IDS, seedDatabase } from "../db/seed.js";
import { AuthorizationError } from "../permissions.js";

describe("Authentication, magic links, sessions and user management (REQ-SEC-01, REQ-SEC-02)", () => {
  it("REQ-SEC-01 issues SHA-256 hashed 15-minute single-use magic links and forbids self-registration", () => {
    const handle = createTestDatabase();
    try {
      seedDatabase(handle.db);
      const t0 = new Date("2027-05-01T10:00:00Z");

      // Unknown email: no self-registration, no account or token created.
      const unknown = requestMagicLink(handle.db, "inconnu@example.fr", { now: t0 });
      expect(unknown).toEqual({ ok: false, reason: "unknown_user" });
      expect(handle.db.select().from(loginTokens).all()).toHaveLength(0);
      expect(handle.db.select().from(users).all()).toHaveLength(4);

      // Known user (case-insensitive email normalization)
      const issued = requestMagicLink(handle.db, "  AGNES@Chateau-Landon.FR ", { now: t0 });
      expect(issued.ok).toBe(true);
      if (!issued.ok) return;

      // Token is stored hashed (SHA-256), never plaintext.
      const storedRow = handle.db
        .select()
        .from(loginTokens)
        .where(eq(loginTokens.tokenHash, issued.tokenHash))
        .get();
      expect(storedRow).toBeDefined();
      expect(storedRow?.tokenHash).toBe(sha256Hex(issued.token));
      expect(storedRow?.tokenHash).not.toBe(issued.token);
      expect(storedRow?.expiresAt).toBe(new Date(t0.getTime() + MAGIC_LINK_TTL_MS).toISOString());

      // Redeeming within 15 minutes succeeds and creates a session.
      const tWithin = new Date(t0.getTime() + 14 * 60 * 1000);
      const verified = verifyMagicLink(handle.db, issued.token, tWithin);
      expect(verified.ok).toBe(true);
      if (!verified.ok) return;
      expect(verified.user.email).toBe("agnes@chateau-landon.fr");

      // Single-use: second redemption is rejected.
      const reused = verifyMagicLink(handle.db, issued.token, tWithin);
      expect(reused).toEqual({ ok: false, reason: "already_used" });

      // Expired link (after 15 minutes) is rejected.
      const second = requestMagicLink(handle.db, "agnes@chateau-landon.fr", { now: t0 });
      expect(second.ok).toBe(true);
      if (!second.ok) return;

      const tExpired = new Date(t0.getTime() + MAGIC_LINK_TTL_MS + 1000);
      expect(verifyMagicLink(handle.db, second.token, tExpired)).toEqual({
        ok: false,
        reason: "expired",
      });
    } finally {
      handle.close();
    }
  });

  it("REQ-SEC-01 allows only admins to create, list, and update staff accounts", () => {
    const handle = createTestDatabase();
    try {
      seedDatabase(handle.db);
      const admin = handle.db.select().from(users).where(eq(users.id, SEED_USER_IDS.admin)).get()!;
      const editeur = handle.db
        .select()
        .from(users)
        .where(eq(users.id, SEED_USER_IDS.editeur))
        .get()!;

      expect(() => listUsers(handle.db, editeur)).toThrow(AuthorizationError);
      expect(() =>
        createUser(handle.db, editeur, {
          email: "nouveau@chateau-landon.fr",
          name: "Nouvel Agent",
          role: "lecteur",
        }),
      ).toThrow(AuthorizationError);

      const created = createUser(handle.db, admin, {
        email: "  Adjoint@Chateau-Landon.fr ",
        name: "Sophie Laurent",
        role: "valideur",
      });
      expect(created.email).toBe("adjoint@chateau-landon.fr");
      expect(created.role).toBe("valideur");

      // Cannot deactivate the last active admin
      expect(() => updateUser(handle.db, admin, admin.id, { active: false })).toThrow(
        UserManagementError,
      );

      // Deactivating a user revokes their active sessions and blocks magic links
      const session = createSession(handle.db, created.id);
      updateUser(handle.db, admin, created.id, { active: false });
      expect(validateSession(handle.db, session.token)).toBeNull();
      expect(requestMagicLink(handle.db, created.email)).toEqual({
        ok: false,
        reason: "inactive_user",
      });

      const logs = handle.db.select().from(auditLogs).all();
      expect(logs.map((l) => l.action)).toEqual(["user.create", "user.update"]);
    } finally {
      handle.close();
    }
  });

  it("REQ-SEC-02 stores SHA-256 session IDs, slides last_seen_at on activity, and expires after 12h of inactivity", () => {
    const handle = createTestDatabase();
    try {
      seedDatabase(handle.db);
      const t0 = new Date("2027-05-01T08:00:00Z");

      const created = createSession(handle.db, SEED_USER_IDS.editeur, t0);
      expect(created.session.id).toBe(sha256Hex(created.token));
      expect(created.session.id).not.toBe(created.token);

      // Active 10 hours later -> valid, slides last_seen_at and extends expiry by another 12h.
      const t10h = new Date(t0.getTime() + 10 * 60 * 60 * 1000);
      const active = validateSession(handle.db, created.token, t10h);
      expect(active).not.toBeNull();
      expect(active?.session.lastSeenAt).toBe(t10h.toISOString());
      expect(active?.session.expiresAt).toBe(
        new Date(t10h.getTime() + SESSION_IDLE_TTL_MS).toISOString(),
      );

      // Active 11h59m after t10h -> still valid (proves sliding window works!).
      const t21h59 = new Date(t10h.getTime() + SESSION_IDLE_TTL_MS - 60_000);
      expect(validateSession(handle.db, created.token, t21h59)).not.toBeNull();

      // Inactive 12h + 1s after t21h59 -> expired and deleted from DB.
      const tExpired = new Date(t21h59.getTime() + SESSION_IDLE_TTL_MS + 1000);
      expect(validateSession(handle.db, created.token, tExpired)).toBeNull();
      expect(handle.db.select().from(sessions).all()).toHaveLength(0);

      // Explicit sign-out invalidation
      const s2 = createSession(handle.db, SEED_USER_IDS.valideur, t0);
      invalidateSession(handle.db, s2.token);
      expect(validateSession(handle.db, s2.token, t0)).toBeNull();

      // Cookie security flags match technical-architecture.md §8
      expect(getSessionCookieName(true)).toBe(SESSION_COOKIE_NAME_PROD);
      expect(getSessionCookieName(false)).toBe(SESSION_COOKIE_NAME_DEV);

      const prodOpts = getSessionCookieOptions(true);
      expect(prodOpts).toEqual({
        path: "/",
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        maxAge: 12 * 60 * 60,
      });

      const devOpts = getSessionCookieOptions(false);
      expect(devOpts.secure).toBe(false);
      expect(devOpts.httpOnly).toBe(true);
      expect(devOpts.sameSite).toBe("lax");

      expect(getClearSessionCookieOptions(true).maxAge).toBe(0);

      // Purge helper cleans expired records
      const s3 = createSession(handle.db, SEED_USER_IDS.lecteur, t0);
      expect(s3.session.id).toBeTruthy();
      const purged = purgeExpiredAuthRecords(
        handle.db,
        new Date(t0.getTime() + SESSION_IDLE_TTL_MS + 5000),
      );
      expect(purged.deletedSessions).toBe(1);
    } finally {
      handle.close();
    }
  });
});
