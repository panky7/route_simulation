import { error } from "@sveltejs/kit";
import { eq } from "drizzle-orm";
import type { AnalysisResult } from "@deviation/engine";
import { formatDateFr, formatDateRangeFr } from "../../../lib/i18n/index.js";
import { analyses, closures, events, signEdits } from "../../../lib/server/db/index.js";
import {
  edgeIdsToStreetNames,
  formatClosureExceptionsFr,
  formatClosureWindowFr,
  formatExportVersionStamp,
  renderStaticMapSvg,
  resolveEventSigns,
  verifyPrintToken,
} from "../../../lib/server/exports.js";
import {
  getCurrentNetworkMetadata,
  loadCurrentGateways,
  loadCurrentNetwork,
} from "../../../lib/server/network-data.js";
import { authorize } from "../../../lib/server/permissions.js";
import { getServerRuntime } from "../../../lib/server/runtime.js";
import type { PageServerLoad } from "./$types.js";

export const load: PageServerLoad = async ({ params, url, locals }) => {
  const runtime = getServerRuntime();
  const eventId = params.id;
  const token = url.searchParams.get("token");
  const rawFormat = url.searchParams.get("format") ?? "a4";
  const format: "a4" | "a3" | "signs" =
    rawFormat === "a3" || rawFormat === "signs" ? rawFormat : "a4";

  const hasValidToken = verifyPrintToken(eventId, token, runtime.csrfSecret, runtime.now());
  const hasStaffExportPermission = authorize(locals.user, "event.export", {
    kind: "event",
    id: eventId,
  });

  if (!hasValidToken && !hasStaffExportPermission) {
    throw error(403, "Accès au document d'impression non autorisé.");
  }

  const event = runtime.db.select().from(events).where(eq(events.id, eventId)).get();
  if (!event) {
    throw error(404, "Événement introuvable.");
  }

  const eventClosures = runtime.db
    .select()
    .from(closures)
    .where(eq(closures.eventId, event.id))
    .all();

  const analysisRow = runtime.db
    .select()
    .from(analyses)
    .where(eq(analyses.eventId, event.id))
    .get();
  let parsedAnalysis: AnalysisResult | null = null;
  if (analysisRow) {
    try {
      parsedAnalysis = JSON.parse(analysisRow.result) as AnalysisResult;
    } catch {
      parsedAnalysis = null;
    }
  }

  const eventSignEdits = runtime.db
    .select()
    .from(signEdits)
    .where(eq(signEdits.eventId, event.id))
    .all();

  const network = loadCurrentNetwork(runtime.dataDir);
  const gateways = loadCurrentGateways(runtime.dataDir);
  const gatewayNames = new Map(gateways.map((g) => [g.id, g.name]));
  const signs = resolveEventSigns(parsedAnalysis, eventSignEdits);
  const meta = getCurrentNetworkMetadata(runtime.now(), runtime.dataDir);

  const mainMapSvg = renderStaticMapSvg({
    network,
    closures: eventClosures,
    analysis: parsedAnalysis,
    signs,
    width: format === "a3" ? 1320 : 960,
    height: format === "a3" ? 840 : 620,
    printMode: true,
  });

  const signCards =
    format === "signs"
      ? signs.map((sign) => ({
          sign,
          miniMapSvg: renderStaticMapSvg({
            network,
            closures: eventClosures,
            analysis: parsedAnalysis,
            signs: [sign],
            width: 240,
            height: 150,
            printMode: true,
            focusPoint: [sign.lon, sign.lat],
            focusSpanM: 160,
          }),
        }))
      : [];

  const formattedClosures = eventClosures.map((c) => ({
    id: c.id,
    label: c.label,
    window: formatClosureWindowFr(event, c),
    exceptions: formatClosureExceptionsFr(c),
    oneway: c.direction !== "both",
  }));

  const formattedDetours = (parsedAnalysis?.profiles.car.detours ?? []).slice(0, 12).map((d) => ({
    from: gatewayNames.get(d.from) ?? d.from,
    to: gatewayNames.get(d.to) ?? d.to,
    streets: edgeIdsToStreetNames(d.detour, network),
    deltaM: Math.round(d.deltaM),
    deltaMin: Math.round((d.deltaS / 60) * 2) / 2,
  }));

  return {
    format,
    event: {
      id: event.id,
      name: event.name,
      arreteNumber: event.arreteNumber,
      version: event.version,
      dateRange: formatDateRangeFr(event.startsAt, event.endsAt),
    },
    versionStamp: formatExportVersionStamp(event.version, runtime.now()),
    dataDate: formatDateFr(
      Number.isNaN(Date.parse(meta.osmTimestamp)) ? runtime.now() : meta.osmTimestamp,
    ),
    mainMapSvg,
    closures: formattedClosures,
    detours: formattedDetours,
    signCards,
  };
};
