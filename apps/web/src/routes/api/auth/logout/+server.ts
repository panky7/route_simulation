import { json, type RequestHandler } from "@sveltejs/kit";
import {
  getClearSessionCookieOptions,
  getSessionCookieName,
  invalidateSession,
} from "../../../../lib/server/auth.js";
import { getServerRuntime } from "../../../../lib/server/runtime.js";

export const POST: RequestHandler = async ({ cookies, url }) => {
  const runtime = getServerRuntime();
  const isHttpsOrProd = runtime.isProduction || url.protocol === "https:";
  const cookieName = getSessionCookieName(isHttpsOrProd);
  const rawToken = cookies.get(cookieName);

  if (rawToken) {
    invalidateSession(runtime.db, rawToken);
  }
  cookies.delete(cookieName, getClearSessionCookieOptions(isHttpsOrProd));

  return json({ ok: true });
};
