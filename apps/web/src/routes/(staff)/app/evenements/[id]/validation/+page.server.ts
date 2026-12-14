import { eq } from "drizzle-orm";
import type { AnalysisResult } from "@deviation/engine";
import { users } from "$lib/server/db/index.js";
import { getEventDetail } from "$lib/server/events-service.js";
import { renderStaticMapSvg } from "$lib/server/exports.js";
import { loadCurrentNetwork } from "$lib/server/network-data.js";
import { getServerRuntime } from "$lib/server/runtime.js";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, params }) => {
  const eventId = params.id;
  if (!locals.user || eventId === "demo") {
    return { detail: null };
  }

  const runtime = getServerRuntime();
  const network = loadCurrentNetwork(runtime.dataDir);
  const full = getEventDetail(runtime.db, locals.user, eventId, network);

  const author = runtime.db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, full.event.createdBy))
    .get();

  let parsedAnalysis: AnalysisResult | null = null;
  if (full.analysis?.result) {
    try {
      parsedAnalysis = JSON.parse(full.analysis.result) as AnalysisResult;
    } catch {
      parsedAnalysis = null;
    }
  }

  const staticMapSvg = renderStaticMapSvg({
    network,
    closures: full.closures,
    analysis: parsedAnalysis,
    signs: parsedAnalysis?.signs ?? [],
    width: 640,
    height: 420,
  });

  return {
    detail: {
      id: full.event.id,
      slug: full.event.slug,
      name: full.event.name,
      startsAt: full.event.startsAt,
      endsAt: full.event.endsAt,
      status: full.event.status,
      version: full.event.version,
      authorName: author?.name ?? "",
      closedStreets: full.closures.map((c) => c.label),
      closuresCount: full.closures.length,
      detoursCount: parsedAnalysis?.profiles.car.detours.length ?? 0,
      maxDeltaS:
        parsedAnalysis?.profiles.car.detours.reduce((acc, d) => Math.max(acc, d.deltaS), 0) ?? 0,
      blockingAlertsCount:
        parsedAnalysis?.alerts.filter((a) => a.severity === "bloquant").length ?? 0,
      verifiedAlertsCount: full.alertAcks.length,
      signsCount: parsedAnalysis?.signs.length ?? 0,
      staticMapSvg,
    },
  };
};
