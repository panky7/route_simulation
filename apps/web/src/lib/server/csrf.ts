import crypto from "node:crypto";

export const CSRF_HEADER_NAME = "x-csrf-token";
export const CSRF_FORM_FIELD = "_csrf";

const STATE_CHANGING_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

/**
 * Constant-time string comparison using `crypto.timingSafeEqual` (REQ-SEC-04).
 */
export function constantTimeEqual(expected: string, provided: string): boolean {
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length || expectedBuf.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Generates a cryptographically random URL-safe CSRF token.
 */
export function generateCsrfToken(bytes: number = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

/**
 * Derives a session-bound CSRF token via HMAC-SHA256 so each authenticated session has its own
 * deterministic, unforgeable token without extra DB columns.
 */
export function deriveCsrfToken(sessionId: string, secret: string): string {
  if (!sessionId || !secret) {
    throw new Error("Both sessionId and secret are required to derive a CSRF token.");
  }
  return crypto
    .createHmac("sha256", secret)
    .update(`csrf:${sessionId}`, "utf8")
    .digest("base64url");
}

/**
 * Constant-time verification of a provided CSRF token against an expected token.
 */
export function validateCsrfToken(
  expected: string | null | undefined,
  provided: string | null | undefined,
): boolean {
  if (!expected || !provided) {
    return false;
  }
  return constantTimeEqual(expected, provided);
}

/**
 * Constant-time verification of a session-bound CSRF token.
 */
export function verifySessionCsrfToken(
  sessionId: string,
  provided: string | null | undefined,
  secret: string,
): boolean {
  if (!sessionId || !provided || !secret) {
    return false;
  }
  const expected = deriveCsrfToken(sessionId, secret);
  return constantTimeEqual(expected, provided);
}

export function isStateChangingMethod(method: string): boolean {
  return STATE_CHANGING_METHODS.has(method.trim().toUpperCase());
}

export interface CsrfRequestCheckInput {
  method: string;
  expectedToken: string | null | undefined;
  providedToken: string | null | undefined;
  origin?: string | null;
  allowedOrigin?: string | null;
}

export interface CsrfRequestCheckResult {
  valid: boolean;
  reason?: "missing_token" | "invalid_token" | "origin_mismatch";
}

/**
 * Validates CSRF protection for an HTTP request (REQ-SEC-04).
 * Safe methods (`GET`, `HEAD`, `OPTIONS`) pass; state-changing methods (`POST`, `PATCH`, `PUT`, `DELETE`)
 * require a valid constant-time CSRF token and matching Origin header when supplied.
 */
export function validateCsrfRequest(input: CsrfRequestCheckInput): CsrfRequestCheckResult {
  if (!isStateChangingMethod(input.method)) {
    return { valid: true };
  }

  if (input.origin && input.allowedOrigin && input.origin !== input.allowedOrigin) {
    return { valid: false, reason: "origin_mismatch" };
  }

  if (!input.providedToken || !input.expectedToken) {
    return { valid: false, reason: "missing_token" };
  }

  if (!constantTimeEqual(input.expectedToken, input.providedToken)) {
    return { valid: false, reason: "invalid_token" };
  }

  return { valid: true };
}
