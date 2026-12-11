import type { RequestHandler } from "@sveltejs/kit";
import { buildEventIcs } from "../../../../../lib/server/exports.js";
import { getPublicEventBySlug } from "../../../../../lib/server/public-events.js";
import { getServerRuntime } from "../../../../../lib/server/runtime.js";

export const GET: RequestHandler = async ({ params, url }) => {
  const runtime = getServerRuntime();
  const resolved = getPublicEventBySlug(runtime.db, params.slug ?? "", {
    now: runtime.now(),
    dataDir: runtime.dataDir,
  });

  if (!resolved) {
    return new Response("Événement public introuvable.", { status: 404 });
  }

  const baseUrl = (runtime.baseUrl || url.origin).replace(/\/+$/, "");
  const publicUrl = `${baseUrl}/evenements/${resolved.eventRow.slug}`;
  const ics = buildEventIcs(resolved.eventRow, publicUrl, runtime.now());

  return new Response(ics, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${resolved.eventRow.slug}.ics"`,
      "Cache-Control": "public, max-age=300",
    },
  });
};
