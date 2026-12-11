import type { RequestHandler } from "@sveltejs/kit";
import {
  getExportCachePath,
  renderMapPngWithPlaywright,
  renderStaticMapSvg,
} from "../../../../../lib/server/exports.js";
import { loadCurrentNetwork } from "../../../../../lib/server/network-data.js";
import { getPublicEventBySlug } from "../../../../../lib/server/public-events.js";
import { getServerRuntime } from "../../../../../lib/server/runtime.js";

export const GET: RequestHandler = async ({ params }) => {
  const runtime = getServerRuntime();
  const resolved = getPublicEventBySlug(runtime.db, params.slug ?? "", {
    now: runtime.now(),
    dataDir: runtime.dataDir,
  });

  if (!resolved) {
    return new Response("Événement public introuvable.", { status: 404 });
  }

  const event = resolved.eventRow;
  const svg = renderStaticMapSvg({
    network: loadCurrentNetwork(runtime.dataDir),
    closures: resolved.publicEvent.status === "annule" ? [] : resolved.closures,
    analysis: resolved.publicEvent.status === "annule" ? null : resolved.analysis,
    signs: resolved.publicEvent.status === "annule" ? [] : resolved.signs,
    width: 1200,
    height: 630,
    printMode: false,
  });

  const cachePath = getExportCachePath(event.id, event.version, "og-map", "png");
  const png = await renderMapPngWithPlaywright({
    svg,
    width: 1200,
    height: 630,
    cachePath,
    title: resolved.publicEvent.name,
    subtitle: resolved.publicEvent.dateRange,
  });

  return new Response(new Uint8Array(png), {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=600",
    },
  });
};
