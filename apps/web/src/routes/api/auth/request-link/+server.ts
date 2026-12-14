import { json, type RequestHandler } from "@sveltejs/kit";
import { t } from "../../../../lib/i18n/index.js";
import { normalizeEmail, requestMagicLink } from "../../../../lib/server/auth.js";
import { buildMagicLinkEmail } from "../../../../lib/server/email.js";
import { ApiError, errorResponse, parseJsonBody } from "../../../../lib/server/http.js";
import { getServerRuntime } from "../../../../lib/server/runtime.js";

interface RequestLinkBody {
  email?: string;
  next?: string;
}

function sanitizeNextPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  return trimmed;
}

export const POST: RequestHandler = async ({ request, url }) => {
  try {
    const runtime = getServerRuntime();
    const body = await parseJsonBody<RequestLinkBody>(request);
    const rawEmail = typeof body.email === "string" ? body.email.trim() : "";

    if (!rawEmail || !rawEmail.includes("@")) {
      throw new ApiError(400, "INVALID_EMAIL", "Veuillez saisir une adresse e-mail valide.");
    }

    const email = normalizeEmail(rawEmail);
    const rateDecision = runtime.loginRateLimiter.check(email);
    if (!rateDecision.allowed) {
      return json(
        {
          ok: false,
          code: "RATE_LIMITED",
          message: t("auth.ratelimit"),
          retryAfterMs: rateDecision.retryAfterMs,
        },
        { status: 429 },
      );
    }

    const result = requestMagicLink(runtime.db, email, { now: runtime.now() });
    if (!result.ok) {
      return json(
        {
          ok: false,
          code: result.reason === "inactive_user" ? "INACTIVE_USER" : "UNKNOWN_EMAIL",
          message: t("auth.unknown"),
        },
        { status: 404 },
      );
    }

    const baseUrl = (process.env.APP_BASE_URL || url.origin).replace(/\/+$/, "");
    const safeNext = sanitizeNextPath(body.next);
    const nextParam = safeNext ? `&next=${encodeURIComponent(safeNext)}` : "";
    const loginUrl = `${baseUrl}/api/auth/verify?token=${encodeURIComponent(result.token)}${nextParam}`;
    await runtime.mailer.send(
      buildMagicLinkEmail({
        to: result.user.email,
        loginUrl,
        expiresMinutes: 15,
      }),
    );

    const hasRealSmtp = Boolean(process.env.SMTP_HOST);
    return json({
      ok: true,
      message: t("auth.sent", { email: result.user.email }),
      expiresAt: result.expiresAt,
      ...(hasRealSmtp ? {} : { previewLoginUrl: loginUrl }),
    });
  } catch (err) {
    return errorResponse(err);
  }
};
