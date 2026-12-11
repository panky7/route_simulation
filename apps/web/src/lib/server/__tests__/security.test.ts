import { describe, expect, it } from "vitest";
import {
  deriveCsrfToken,
  generateCsrfToken,
  isStateChangingMethod,
  validateCsrfRequest,
  validateCsrfToken,
  verifySessionCsrfToken,
} from "../csrf.js";
import {
  buildApprovalRequestEmail,
  buildMagicLinkEmail,
  buildReturnEmail,
  createMemoryMailer,
  createSmtpMailer,
} from "../email.js";
import {
  LOGIN_RATE_LIMIT_MAX,
  LOGIN_RATE_LIMIT_WINDOW_MS,
  createLoginRateLimiter,
  createPublicAddressRateLimiter,
} from "../ratelimit.js";

describe("Rate limiting, CSRF protection and emails (REQ-SEC-04)", () => {
  it("REQ-SEC-04 rate-limits magic-link sign-in requests to 5 per email per 15 minutes", () => {
    let clock = 1_700_000_000_000;
    const limiter = createLoginRateLimiter({ now: () => clock });

    for (let i = 1; i <= LOGIN_RATE_LIMIT_MAX; i += 1) {
      const decision = limiter.check("Agnes@chateau-landon.fr");
      expect(decision.allowed).toBe(true);
      expect(decision.remaining).toBe(LOGIN_RATE_LIMIT_MAX - i);
    }

    // 6th attempt within 15 minutes is blocked (case-insensitive email match).
    const blocked = limiter.check("  agnes@chateau-landon.fr ");
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterMs).toBe(LOGIN_RATE_LIMIT_WINDOW_MS);

    // Another email has an independent bucket.
    expect(limiter.check("maire@chateau-landon.fr").allowed).toBe(true);

    // Advancing past the 15-minute window re-allows requests.
    clock += LOGIN_RATE_LIMIT_WINDOW_MS + 1;
    const afterWindow = limiter.check("agnes@chateau-landon.fr");
    expect(afterWindow.allowed).toBe(true);
    expect(afterWindow.remaining).toBe(LOGIN_RATE_LIMIT_MAX - 1);
  });

  it("REQ-SEC-04 rate-limits public address checks using ephemeral hashed keys without storing raw IPs", () => {
    let clock = 1_700_000_000_000;
    const limiter = createPublicAddressRateLimiter({
      maxRequests: 2,
      windowMs: 60_000,
      now: () => clock,
    });

    expect(limiter.check("203.0.113.42").allowed).toBe(true);
    expect(limiter.check("203.0.113.42").allowed).toBe(true);
    expect(limiter.check("203.0.113.42").allowed).toBe(false);
    expect(limiter.check("198.51.100.7").allowed).toBe(true);

    clock += 60_001;
    expect(limiter.prune()).toBe(2);
    expect(limiter.bucketCount).toBe(0);
  });

  it("REQ-SEC-04 enforces constant-time CSRF tokens on POST/PATCH/PUT/DELETE and allows safe methods", () => {
    const token = generateCsrfToken();
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(validateCsrfToken(token, token)).toBe(true);
    expect(validateCsrfToken(token, `${token}x`)).toBe(false);
    expect(validateCsrfToken(token, "wrong-token")).toBe(false);
    expect(validateCsrfToken(token, null)).toBe(false);

    const sessionToken = deriveCsrfToken("session-hash-1", "server-secret-xyz");
    expect(verifySessionCsrfToken("session-hash-1", sessionToken, "server-secret-xyz")).toBe(true);
    expect(verifySessionCsrfToken("session-hash-2", sessionToken, "server-secret-xyz")).toBe(false);
    expect(verifySessionCsrfToken("session-hash-1", sessionToken, "other-secret")).toBe(false);

    // Safe HTTP methods pass without CSRF token.
    for (const safe of ["GET", "HEAD", "OPTIONS"]) {
      expect(isStateChangingMethod(safe)).toBe(false);
      expect(
        validateCsrfRequest({ method: safe, expectedToken: token, providedToken: null }).valid,
      ).toBe(true);
    }

    // State-changing HTTP methods require valid CSRF token and same origin when supplied.
    for (const unsafe of ["POST", "PATCH", "PUT", "DELETE"]) {
      expect(isStateChangingMethod(unsafe)).toBe(true);
      expect(
        validateCsrfRequest({ method: unsafe, expectedToken: token, providedToken: null }),
      ).toEqual({ valid: false, reason: "missing_token" });

      expect(
        validateCsrfRequest({ method: unsafe, expectedToken: token, providedToken: "bad" }),
      ).toEqual({ valid: false, reason: "invalid_token" });

      expect(
        validateCsrfRequest({
          method: unsafe,
          expectedToken: token,
          providedToken: token,
          origin: "https://evil.example",
          allowedOrigin: "https://deviation.chateau-landon.fr",
        }),
      ).toEqual({ valid: false, reason: "origin_mismatch" });

      expect(
        validateCsrfRequest({
          method: unsafe,
          expectedToken: token,
          providedToken: token,
          origin: "https://deviation.chateau-landon.fr",
          allowedOrigin: "https://deviation.chateau-landon.fr",
        }),
      ).toEqual({ valid: true });
    }
  });

  it("formats French magic-link, approval, and return emails per specs/content-fr.md and delivers via mailer", async () => {
    const magic = buildMagicLinkEmail({
      to: "agnes@chateau-landon.fr",
      loginUrl: "https://deviation.chateau-landon.fr/connexion/verifier?token=abc",
    });
    expect(magic.subject).toContain("Connexion");
    expect(magic.text).toContain("15 minutes");
    expect(magic.text).toContain("Mairie de Château-Landon");

    const approval = buildApprovalRequestEmail({
      to: "maire@chateau-landon.fr",
      authorName: "Agnès Moreau",
      eventName: "Brocante de printemps",
      shortDate: "lun. 12 avr.",
      dateRange: "lundi 12 avril 2027, 6\u202Fh – 19\u202Fh",
      closureCount: 3,
      detourCount: 5,
      ackedAlertCount: 2,
      approvalUrl: "https://deviation.chateau-landon.fr/app/evenements/123/validation",
    });
    expect(approval.subject).toBe("À valider : Brocante de printemps, lun. 12 avr.");
    expect(approval.text).toContain("Agnès Moreau a préparé le plan de circulation");
    expect(approval.text).toContain("3 rues fermées, 5 déviations, 2 alertes vérifiées.");
    expect(approval.text).toContain(
      "Consulter et valider : https://deviation.chateau-landon.fr/app/evenements/123/validation",
    );

    const returned = buildReturnEmail({
      to: "agnes@chateau-landon.fr",
      validatorName: "Jean-Luc Vallet",
      eventName: "Brocante de printemps",
      dateRange: "lundi 12 avril 2027, 6\u202Fh – 19\u202Fh",
      comment: "Merci d'ajouter l'exception riverains sur la Rue Albert Ouvré.",
      eventUrl: "https://deviation.chateau-landon.fr/app/evenements/123",
    });
    expect(returned.text).toContain("Jean-Luc Vallet");
    expect(returned.text).toContain("Merci d'ajouter l'exception riverains");

    const memoryMailer = createMemoryMailer();
    await memoryMailer.send(magic);
    expect(memoryMailer.sent).toHaveLength(1);

    // Nodemailer JSON transport works with zero external SMTP connection.
    const jsonMailer = createSmtpMailer({ host: undefined });
    const res = await jsonMailer.send(approval);
    expect(res.accepted).toEqual(["maire@chateau-landon.fr"]);
  });
});
