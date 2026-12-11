import { json, type RequestHandler } from "@sveltejs/kit";
import { EVENT_STATUSES, type EventStatus } from "../../../lib/server/db/index.js";
import {
  createEvent,
  listEvents,
  type CreateEventInput,
} from "../../../lib/server/events-service.js";
import { errorResponse, parseJsonBody } from "../../../lib/server/http.js";
import { getCurrentNetworkMetadata } from "../../../lib/server/network-data.js";
import { getServerRuntime } from "../../../lib/server/runtime.js";

function parseFilter(raw: string | null): "upcoming" | "past" | "templates" | "all" {
  if (raw === "upcoming" || raw === "past" || raw === "templates") {
    return raw;
  }
  return "all";
}

function parseStatus(raw: string | null): EventStatus | undefined {
  if (raw && (EVENT_STATUSES as readonly string[]).includes(raw)) {
    return raw as EventStatus;
  }
  return undefined;
}

export const GET: RequestHandler = async ({ url, locals }) => {
  try {
    const runtime = getServerRuntime();
    const filter = parseFilter(url.searchParams.get("filter"));
    const status = parseStatus(url.searchParams.get("status"));
    const items = listEvents(runtime.db, locals.user, {
      filter,
      status,
      now: runtime.now(),
    });
    return json({ events: items });
  } catch (err) {
    return errorResponse(err);
  }
};

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    const runtime = getServerRuntime();
    const body = await parseJsonBody<CreateEventInput>(request);
    const meta = getCurrentNetworkMetadata(runtime.now(), runtime.dataDir);
    const detail = createEvent(runtime.db, locals.user, body, {
      now: runtime.now(),
      defaultBuildId: meta.buildId,
    });
    return json(detail, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
};
