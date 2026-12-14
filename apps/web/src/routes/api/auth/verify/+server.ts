import { json, redirect, type RequestHandler } from "@sveltejs/kit";
import { t } from "../../../../lib/i18n/index.js";
import {
  getSessionCookieName,
  getSessionCookieOptions,
  verifyMagicLink,
} from "../../../../lib/server/auth.js";
import { getServerRuntime } from "../../../../lib/server/runtime.js";

export const GET: RequestHandler = async ({ url, cookies }) => {
  const runtime = getServerRuntime();
  const token = url.searchParams.get("token") ?? "";
  const isHttpsOrProd = runtime.isProduction || url.protocol === "https:";

  const result = verifyMagicLink(runtime.db, token, runtime.now());
  if (!result.ok) {
    return json(
      {
        ok: false,
        code: result.reason.toUpperCase(),
        message: t("auth.expired"),
      },
      { status: 400 },
    );
  }

  const cookieName = getSessionCookieName(isHttpsOrProd);
  cookies.set(cookieName, result.token, getSessionCookieOptions(isHttpsOrProd));

  const rawNext = url.searchParams.get("next") ?? "";
  const safeNext =
    rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/app/evenements";
  throw redirect(303, safeNext);
};
