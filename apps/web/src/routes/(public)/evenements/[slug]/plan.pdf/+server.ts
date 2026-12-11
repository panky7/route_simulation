import type { RequestHandler } from "@sveltejs/kit";
import {
  createPrintToken,
  getExportCachePath,
  renderPdfWithPlaywright,
} from "../../../../../lib/server/exports.js";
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

  const event = resolved.eventRow;
  const printToken = createPrintToken(event.id, runtime.csrfSecret, undefined, runtime.now());
  const printUrl = `${url.origin}/print/${event.id}?format=a4&token=${encodeURIComponent(printToken)}`;
  const cachePath = getExportCachePath(event.id, event.version, "public-pdf-a4", "pdf");
  const pdf = await renderPdfWithPlaywright({ url: printUrl, format: "a4", cachePath });

  return new Response(new Uint8Array(pdf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${event.slug}-plan.pdf"`,
      "Cache-Control": "public, max-age=300",
    },
  });
};
