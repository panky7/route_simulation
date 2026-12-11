import { json, type RequestHandler } from "@sveltejs/kit";
import { eq, inArray } from "drizzle-orm";
import type { AnalysisResult } from "@deviation/engine";
import { analyses, closures, events } from "../../../../lib/server/db/index.js";
import { errorResponse } from "../../../../lib/server/http.js";
import {
  evaluatePublicAddress,
  loadCurrentAddresses,
  loadCurrentNetwork,
} from "../../../../lib/server/network-data.js";
import { getServerRuntime } from "../../../../lib/server/runtime.js";

const PUBLIC_EVENT_STATUSES = ["publie", "en_cours", "termine", "annule"] as const;

export const GET: RequestHandler = async ({ url, request, getClientAddress }) => {
  try {
    const runtime = getServerRuntime();

    // Rate-limit without logging or persisting the client IP or address query (REQ-PUB-06, technical-architecture.md §8)
    let clientKey = "public-anonymous";
    try {
      clientKey =
        request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || getClientAddress();
    } catch {
      clientKey = "public-anonymous";
    }

    const limitDecision = runtime.publicAddressRateLimiter.check(clientKey);
    if (!limitDecision.allowed) {
      return json(
        {
          error: "Trop de recherches effectuées. Réessayez dans une minute.",
          code: "RATE_LIMITED",
          retryAfterMs: limitDecision.retryAfterMs,
        },
        { status: 429 },
      );
    }

    const query = (url.searchParams.get("q") ?? "").trim();
    const slug = (url.searchParams.get("slug") ?? "").trim();

    if (query.length < 2) {
      return json({
        status: "notFound",
        address: null,
        closure: null,
        suggestions: [],
      });
    }

    const addresses = loadCurrentAddresses(runtime.dataDir);
    const network = loadCurrentNetwork(runtime.dataDir);

    let eventClosures: Array<typeof closures.$inferSelect> = [];
    let parsedAnalysis: AnalysisResult | null = null;

    if (slug) {
      const event = runtime.db.select().from(events).where(eq(events.slug, slug)).get();

      if (!event || !(PUBLIC_EVENT_STATUSES as readonly string[]).includes(event.status)) {
        return json(
          { error: "Événement public introuvable.", code: "EVENT_NOT_FOUND" },
          { status: 404 },
        );
      }

      if (event.status !== "annule") {
        eventClosures = runtime.db
          .select()
          .from(closures)
          .where(eq(closures.eventId, event.id))
          .all();

        const analysisRow = runtime.db
          .select()
          .from(analyses)
          .where(eq(analyses.eventId, event.id))
          .get();
        if (analysisRow) {
          try {
            parsedAnalysis = JSON.parse(analysisRow.result) as AnalysisResult;
          } catch {
            parsedAnalysis = null;
          }
        }
      }
    } else {
      // Aggregate closures from currently active/upcoming published events when no slug is specified
      const activeEvents = runtime.db
        .select({ id: events.id })
        .from(events)
        .where(inArray(events.status, ["publie", "en_cours"]))
        .all();

      const ids = activeEvents.map((e) => e.id);
      if (ids.length > 0) {
        eventClosures = runtime.db
          .select()
          .from(closures)
          .where(inArray(closures.eventId, ids))
          .all();
      }
    }

    const evaluation = evaluatePublicAddress({
      query,
      addresses,
      network,
      closures: eventClosures,
      analysis: parsedAnalysis,
    });

    return json(evaluation, {
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
};
