import { inArray } from "drizzle-orm";
import { closures } from "$lib/server/db/index.js";
import { listEvents } from "$lib/server/events-service.js";
import { getServerRuntime } from "$lib/server/runtime.js";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals }) => {
  if (!locals.user) {
    return { initialEvents: [] };
  }

  const runtime = getServerRuntime();
  const rows = listEvents(runtime.db, locals.user, { filter: "all", now: runtime.now() });
  const eventIds = rows.map((r) => r.id);

  const streetsByEvent = new Map<string, string[]>();
  if (eventIds.length > 0) {
    const closureRows = runtime.db
      .select({ eventId: closures.eventId, label: closures.label })
      .from(closures)
      .where(inArray(closures.eventId, eventIds))
      .all();

    for (const row of closureRows) {
      const list = streetsByEvent.get(row.eventId) ?? [];
      if (!list.includes(row.label)) {
        list.push(row.label);
      }
      streetsByEvent.set(row.eventId, list);
    }
  }

  return {
    initialEvents: rows.map((ev) => ({
      id: ev.id,
      slug: ev.slug,
      name: ev.name,
      type: ev.type,
      organiser: ev.organiser,
      startsAt: ev.startsAt,
      endsAt: ev.endsAt,
      status: ev.status,
      isTemplate: ev.isTemplate,
      closedStreets: streetsByEvent.get(ev.id) ?? [],
    })),
  };
};
