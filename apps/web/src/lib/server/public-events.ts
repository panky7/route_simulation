import { asc, desc, eq, inArray } from "drizzle-orm";
import type { AnalysisResult, GeoJsonPosition, Sign } from "@deviation/engine";
import { formatDateFr, formatDateRangeFr, formatShortDateFr } from "../i18n/index.js";
import {
  analyses,
  closures,
  events,
  settings as settingsTable,
  signEdits,
  type AppDatabase,
  type ClosureRow,
  type EventRow,
} from "./db/index.js";
import {
  edgeIdsToStreetNames,
  formatClosureExceptionsFr,
  formatClosureWindowFr,
  renderStaticMapSvg,
  resolveEventSigns,
} from "./exports.js";
import {
  getCurrentNetworkMetadata,
  loadCurrentGateways,
  loadCurrentNetwork,
} from "./network-data.js";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const PUBLIC_DB_STATUSES = ["publie", "en_cours", "termine", "annule"] as const;

export type PublicEventStatus = "a_venir" | "en_cours" | "termine" | "annule";

export interface PublicEventClosure {
  label: string;
  window: string;
  exceptions: string[];
  geometry: { type: "LineString"; coordinates: GeoJsonPosition[] };
}

export interface PublicEventHowTo {
  from: string;
  to: string;
  via: string[];
}

/**
 * Sanitized resident-facing event payload matching `specs/data-model.md` §7.
 * Never includes staff names, internal comments, notes, or staff alerts.
 */
export interface PublicEvent {
  slug: string;
  name: string;
  type: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
  dateRange: string;
  shortDate: string;
  status: PublicEventStatus;
  arrete: { number: string; date: string } | null;
  closures: PublicEventClosure[];
  howto: PublicEventHowTo[];
  detourGeometry: { type: "MultiLineString"; coordinates: GeoJsonPosition[][] };
  pdfUrl: string;
  icsUrl: string;
  mapImageUrl: string;
  dataDate: string;
}

export interface PublicEventListItem {
  slug: string;
  name: string;
  type: string;
  startsAt: string;
  endsAt: string;
  shortDate: string;
  dateRange: string;
  status: PublicEventStatus;
  closedStreetsSummary: string;
}

export interface PublicEventGroups {
  current: PublicEventListItem[];
  upcoming: PublicEventListItem[];
  past: PublicEventListItem[];
}

export function mapDbStatusToPublicStatus(
  status: EventRow["status"],
  startsAt: string,
  endsAt: string,
  now: Date = new Date(),
): PublicEventStatus | null {
  if (status === "brouillon" || status === "a_valider" || status === "valide") {
    return null;
  }
  if (status === "annule") return "annule";
  if (status === "termine") return "termine";
  if (status === "en_cours") return "en_cours";

  // `publie`: compute effective resident status even before background sync ticks
  const nowMs = now.getTime();
  const startMs = Date.parse(startsAt);
  const endMs = Date.parse(endsAt);
  if (!Number.isNaN(endMs) && nowMs >= endMs) return "termine";
  if (!Number.isNaN(startMs) && nowMs >= startMs) return "en_cours";
  return "a_venir";
}

/**
 * Lists public events grouped into `current` (En ce moment), `upcoming` (À venir), and `past`
 * (Terminés récemment, strictly within the last 30 days per REQ-PUB-05).
 */
export function listPublicEvents(db: AppDatabase, now: Date = new Date()): PublicEventGroups {
  const rows = db
    .select()
    .from(events)
    .where(inArray(events.status, [...PUBLIC_DB_STATUSES]))
    .orderBy(asc(events.startsAt), desc(events.updatedAt))
    .all();

  const current: PublicEventListItem[] = [];
  const upcoming: PublicEventListItem[] = [];
  const past: PublicEventListItem[] = [];
  const cutoffMs = now.getTime() - THIRTY_DAYS_MS;

  for (const row of rows) {
    const pubStatus = mapDbStatusToPublicStatus(row.status, row.startsAt, row.endsAt, now);
    if (!pubStatus) continue;

    const endMs = Date.parse(row.endsAt);
    if (pubStatus === "termine" && !Number.isNaN(endMs) && endMs < cutoffMs) {
      continue;
    }
    if (pubStatus === "annule" && !Number.isNaN(endMs) && endMs < cutoffMs) {
      continue;
    }

    const eventClosures = db
      .select({ label: closures.label })
      .from(closures)
      .where(eq(closures.eventId, row.id))
      .all();

    const item: PublicEventListItem = {
      slug: row.slug,
      name: row.name,
      type: row.type,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      shortDate: formatShortDateFr(row.startsAt),
      dateRange: formatDateRangeFr(row.startsAt, row.endsAt),
      status: pubStatus,
      closedStreetsSummary: eventClosures.map((c) => c.label).join(", "),
    };

    if (pubStatus === "en_cours") {
      current.push(item);
    } else if (pubStatus === "a_venir" || (pubStatus === "annule" && endMs >= now.getTime())) {
      upcoming.push(item);
    } else {
      past.push(item);
    }
  }

  past.sort((a, b) => Date.parse(b.endsAt) - Date.parse(a.endsAt));

  return { current, upcoming, past };
}

export interface ResolvedPublicEvent {
  eventRow: EventRow;
  publicEvent: PublicEvent;
  staticMapSvg: string;
  publicPhone: string | null;
  closures: ClosureRow[];
  analysis: AnalysisResult | null;
  signs: Sign[];
}

function readPublicPhone(db: AppDatabase): string | null {
  const row = db.select().from(settingsTable).where(eq(settingsTable.key, "publicContact")).get();
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value) as { phone?: string };
    const phone = parsed.phone?.trim();
    if (!phone || phone === "TO_CONFIRM") return null;
    return phone;
  } catch {
    return null;
  }
}

/**
 * Loads a single published/active/finished/cancelled event by slug as a sanitized `PublicEvent`
 * (`specs/data-model.md` §7, REQ-PUB-01, REQ-PUB-02). Returns `null` for unpublished drafts.
 */
export function getPublicEventBySlug(
  db: AppDatabase,
  slug: string,
  options: { now?: Date; dataDir?: string } = {},
): ResolvedPublicEvent | null {
  const now = options.now ?? new Date();
  const row = db.select().from(events).where(eq(events.slug, slug)).get();
  if (!row) return null;

  const pubStatus = mapDbStatusToPublicStatus(row.status, row.startsAt, row.endsAt, now);
  if (!pubStatus) return null;

  const eventClosures = db.select().from(closures).where(eq(closures.eventId, row.id)).all();
  const analysisRow = db.select().from(analyses).where(eq(analyses.eventId, row.id)).get();
  let parsedAnalysis: AnalysisResult | null = null;
  if (analysisRow) {
    try {
      parsedAnalysis = JSON.parse(analysisRow.result) as AnalysisResult;
    } catch {
      parsedAnalysis = null;
    }
  }

  const eventSignEdits = db.select().from(signEdits).where(eq(signEdits.eventId, row.id)).all();
  const network = loadCurrentNetwork(options.dataDir);
  const gateways = loadCurrentGateways(options.dataDir);
  const gatewayNames = new Map(gateways.map((g) => [g.id, g.name]));
  const meta = getCurrentNetworkMetadata(now, options.dataDir);
  const signs = resolveEventSigns(parsedAnalysis, eventSignEdits);

  const publicClosures: PublicEventClosure[] = eventClosures.map((c) => {
    let coordinates: GeoJsonPosition[] = [];
    try {
      const parsed = JSON.parse(c.geometry) as { coordinates?: GeoJsonPosition[] };
      if (Array.isArray(parsed.coordinates)) {
        coordinates = parsed.coordinates;
      }
    } catch {
      coordinates = [];
    }
    return {
      label: c.label,
      window: formatClosureWindowFr(row, c),
      exceptions: formatClosureExceptionsFr(c),
      geometry: { type: "LineString", coordinates },
    };
  });

  // Plain-language car detours only (`data-model.md` §7)
  const howto: PublicEventHowTo[] = [];
  const detourCoords: GeoJsonPosition[][] = [];
  const seenHowto = new Set<string>();

  if (parsedAnalysis && pubStatus !== "annule") {
    for (const detour of parsedAnalysis.profiles.car.detours.slice(0, 10)) {
      const via = edgeIdsToStreetNames(detour.detour, network).slice(0, 5);
      const from = gatewayNames.get(detour.from) ?? detour.from;
      const to = gatewayNames.get(detour.to) ?? detour.to;
      const key = `${from}->${to}:${via.join("|")}`;
      if (!seenHowto.has(key) && via.length > 0) {
        seenHowto.add(key);
        howto.push({ from, to, via });
      }
    }
  }

  const staticMapSvg = renderStaticMapSvg({
    network,
    closures: pubStatus === "annule" ? [] : eventClosures,
    analysis: pubStatus === "annule" ? null : parsedAnalysis,
    signs: pubStatus === "annule" ? [] : signs,
    width: 900,
    height: 560,
    printMode: false,
  });

  const publicEvent: PublicEvent = {
    slug: row.slug,
    name: row.name,
    type: row.type,
    description: row.description,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    dateRange: formatDateRangeFr(row.startsAt, row.endsAt),
    shortDate: formatShortDateFr(row.startsAt),
    status: pubStatus,
    arrete:
      row.arreteNumber && row.arreteDate
        ? { number: row.arreteNumber, date: formatDateFr(row.arreteDate) }
        : null,
    closures: publicClosures,
    howto,
    detourGeometry: { type: "MultiLineString", coordinates: detourCoords },
    pdfUrl: `/evenements/${row.slug}/plan.pdf`,
    icsUrl: `/evenements/${row.slug}/agenda.ics`,
    mapImageUrl: `/evenements/${row.slug}/carte.png`,
    dataDate: formatDateFr(Number.isNaN(Date.parse(meta.osmTimestamp)) ? now : meta.osmTimestamp),
  };

  return {
    eventRow: row,
    publicEvent,
    staticMapSvg,
    publicPhone: readPublicPhone(db),
    closures: eventClosures,
    analysis: parsedAnalysis,
    signs,
  };
}
