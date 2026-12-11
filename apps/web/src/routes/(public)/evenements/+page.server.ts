import { listPublicEvents } from "../../../lib/server/public-events.js";
import { getServerRuntime } from "../../../lib/server/runtime.js";
import type { PageServerLoad } from "./$types.js";

export const load: PageServerLoad = async () => {
  const runtime = getServerRuntime();
  const groups = listPublicEvents(runtime.db, runtime.now());
  return { groups };
};
