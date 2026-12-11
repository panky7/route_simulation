import type { RequestHandler } from "@sveltejs/kit";
import { eq } from "drizzle-orm";
import type { AnalysisResult } from "@deviation/engine";
import { analyses, closures, events, signEdits } from "../../../../../lib/server/db/index.js";
import {
  buildEventGeoJson,
  buildSignsCsv,
  createPrintToken,
  generateQrPng,
  generateQrSvg,
  getExportCachePath,
  renderMapPngWithPlaywright,
  renderPdfWithPlaywright,
  renderStaticMapSvg,
  resolveEventSigns,
  type ExportType,
} from "../../../../../lib/server/exports.js";
import { ApiError, errorResponse } from "../../../../../lib/server/http.js";
import { loadCurrentNetwork } from "../../../../../lib/server/network-data.js";
import { assertAuthorized } from "../../../../../lib/server/permissions.js";
import { getServerRuntime } from "../../../../../lib/server/runtime.js";

const VALID_TYPES = new Set<ExportType>([
  "pdf-a4",
  "pdf-a3",
  "png",
  "geojson",
  "signs-pdf",
  "signs-csv",
  "qr",
  "qr-svg",
  "qr-png",
]);

export const GET: RequestHandler = async ({ params, url, locals }) => {
  try {
    const eventId = params.id ?? "";
    assertAuthorized(locals.user, "event.export", { kind: "event", id: eventId });

    const rawType = (url.searchParams.get("type") ?? "geojson") as ExportType;
    if (!VALID_TYPES.has(rawType)) {
      throw new ApiError(
        400,
        "INVALID_EXPORT_TYPE",
        `Format d'export inconnu : ${String(rawType)}`,
      );
    }

    const runtime = getServerRuntime();
    const event = runtime.db.select().from(events).where(eq(events.id, eventId)).get();
    if (!event) {
      throw new ApiError(404, "EVENT_NOT_FOUND", "Événement introuvable.");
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
    const signs = resolveEventSigns(parsedAnalysis, eventSignEdits);
    const baseUrl = (runtime.baseUrl || url.origin).replace(/\/+$/, "");
    const publicUrl = `${baseUrl}/evenements/${event.slug}`;
    const filenameBase = `${event.slug}-v${event.version}`;

    if (rawType === "geojson") {
      const geojson = buildEventGeoJson({
        event,
        closures: eventClosures,
        analysis: parsedAnalysis,
        signs,
        network,
        exportedAt: runtime.now(),
      });
      return new Response(JSON.stringify(geojson, null, 2), {
        status: 200,
        headers: {
          "Content-Type": "application/geo+json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filenameBase}.geojson"`,
        },
      });
    }

    if (rawType === "signs-csv") {
      const csv = buildSignsCsv(signs);
      return new Response(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filenameBase}-panneaux.csv"`,
        },
      });
    }

    if (rawType === "qr" || rawType === "qr-svg") {
      const svg = await generateQrSvg(publicUrl);
      return new Response(svg, {
        status: 200,
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Content-Disposition": `inline; filename="${filenameBase}-qr.svg"`,
        },
      });
    }

    if (rawType === "qr-png") {
      const png = await generateQrPng(publicUrl);
      return new Response(new Uint8Array(png), {
        status: 200,
        headers: {
          "Content-Type": "image/png",
          "Content-Disposition": `attachment; filename="${filenameBase}-qr.png"`,
        },
      });
    }

    if (rawType === "png") {
      const svg = renderStaticMapSvg({
        network,
        closures: eventClosures,
        analysis: parsedAnalysis,
        signs,
        width: 2400,
        height: 1600,
        printMode: false,
      });
      const cachePath = getExportCachePath(event.id, event.version, "png", "png");
      const png = await renderMapPngWithPlaywright({ svg, width: 2400, height: 1600, cachePath });
      return new Response(new Uint8Array(png), {
        status: 200,
        headers: {
          "Content-Type": "image/png",
          "Content-Disposition": `attachment; filename="${filenameBase}-carte.png"`,
        },
      });
    }

    // PDF exports (`pdf-a4`, `pdf-a3`, `signs-pdf`)
    const format: "a4" | "a3" | "signs" =
      rawType === "pdf-a3" ? "a3" : rawType === "signs-pdf" ? "signs" : "a4";
    const printToken = createPrintToken(event.id, runtime.csrfSecret, undefined, runtime.now());
    const printUrl = `${url.origin}/print/${event.id}?format=${format}&token=${encodeURIComponent(printToken)}`;
    const cachePath = getExportCachePath(event.id, event.version, rawType, "pdf");
    const pdf = await renderPdfWithPlaywright({ url: printUrl, format, cachePath });

    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filenameBase}-${rawType}.pdf"`,
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
};
