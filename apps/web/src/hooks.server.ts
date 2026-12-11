import crypto from "node:crypto";
import { json, type Handle } from "@sveltejs/kit";
import {
  getClearSessionCookieOptions,
  getSessionCookieName,
  validateSession,
} from "./lib/server/auth.js";
import {
  CSRF_HEADER_NAME,
  deriveCsrfToken,
  isStateChangingMethod,
  validateCsrfRequest,
} from "./lib/server/csrf.js";
import { getServerRuntime } from "./lib/server/runtime.js";
import { syncAutomaticEventStatuses } from "./lib/server/workflow.js";

export const CONTENT_SECURITY_POLICY =
  "default-src 'self'; img-src 'self' data: blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'";

const AUTO_SYNC_INTERVAL_MS = 15_000;

function isPublicPath(pathname: string): boolean {
  return (
    pathname.startsWith("/api/public/") ||
    pathname === "/evenements" ||
    pathname.startsWith("/evenements/") ||
    pathname === "/accessibilite"
  );
}

function isCsrfExemptPath(pathname: string): boolean {
  return pathname === "/api/auth/request-link";
}

const SCRIPT_TAG_WITHOUT_NONCE_RE = /<script\b(?![^>]*\bnonce=)/gi;

function applySecurityHeaders(
  response: Response,
  isHttpsOrProd: boolean,
  scriptNonce?: string,
): Response {
  const headers = new Headers(response.headers);
  const contentType = headers.get("content-type") ?? "";
  const csp =
    scriptNonce && contentType.includes("text/html")
      ? `${CONTENT_SECURITY_POLICY}; script-src 'self' 'nonce-${scriptNonce}'`
      : CONTENT_SECURITY_POLICY;
  headers.set("Content-Security-Policy", csp);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  if (isHttpsOrProd) {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const handle: Handle = async ({ event, resolve }) => {
  const runtime = getServerRuntime();
  const now = runtime.now();
  const pathname = event.url.pathname;
  const isHttpsOrProd = runtime.isProduction || event.url.protocol === "https:";

  event.locals.db = runtime.db;
  event.locals.user = null;
  event.locals.sessionId = null;
  event.locals.csrfToken = null;

  // Lightweight throttled automatic status transition (publie -> en_cours -> termine, REQ-WF-07)
  const nowMs = now.getTime();
  if (runtime.lastAutoSyncMs === 0 || nowMs - runtime.lastAutoSyncMs >= AUTO_SYNC_INTERVAL_MS) {
    runtime.lastAutoSyncMs = nowMs;
    try {
      syncAutomaticEventStatuses(runtime.db, now);
    } catch {
      // Never block request handling if automatic sync fails on an unmigrated/read-only path
    }
  }

  // Load authenticated staff session from cookie (skip mutating cookies on public paths per REQ-PUB-06)
  if (!isPublicPath(pathname)) {
    const cookieName = getSessionCookieName(isHttpsOrProd);
    const rawSessionToken = event.cookies.get(cookieName);

    if (rawSessionToken) {
      const validated = validateSession(runtime.db, rawSessionToken, now);
      if (validated) {
        event.locals.user = validated.user;
        event.locals.sessionId = validated.session.id;
        event.locals.csrfToken = deriveCsrfToken(validated.session.id, runtime.csrfSecret);
      } else {
        event.cookies.delete(cookieName, getClearSessionCookieOptions(isHttpsOrProd));
      }
    }
  }

  // Enforce CSRF protection on all state-changing /api/** endpoints (REQ-SEC-04)
  if (
    pathname.startsWith("/api/") &&
    isStateChangingMethod(event.request.method) &&
    !isCsrfExemptPath(pathname)
  ) {
    if (!event.locals.user || !event.locals.csrfToken) {
      return applySecurityHeaders(
        json({ error: "Authentification requise.", code: "UNAUTHORIZED" }, { status: 401 }),
        isHttpsOrProd,
      );
    }

    const providedToken = event.request.headers.get(CSRF_HEADER_NAME);
    const origin = event.request.headers.get("origin");
    const csrfResult = validateCsrfRequest({
      method: event.request.method,
      expectedToken: event.locals.csrfToken,
      providedToken,
      origin,
      allowedOrigin: origin ? event.url.origin : null,
    });

    if (!csrfResult.valid) {
      return applySecurityHeaders(
        json(
          {
            error: "Jeton de sécurité CSRF manquant ou invalide. Rechargez la page et réessayez.",
            code: "CSRF_INVALID",
            reason: csrfResult.reason,
          },
          { status: 403 },
        ),
        isHttpsOrProd,
      );
    }
  }

  const scriptNonce = crypto.randomBytes(16).toString("base64");
  const response = await resolve(event, {
    transformPageChunk: ({ html }) =>
      html.replace(SCRIPT_TAG_WITHOUT_NONCE_RE, `<script nonce="${scriptNonce}"`),
  });
  return applySecurityHeaders(response, isHttpsOrProd, scriptNonce);
};
