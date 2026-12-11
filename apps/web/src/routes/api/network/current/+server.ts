import { json, type RequestHandler } from "@sveltejs/kit";
import { errorResponse } from "../../../../lib/server/http.js";
import { getCurrentNetworkMetadata } from "../../../../lib/server/network-data.js";
import { assertAuthorized } from "../../../../lib/server/permissions.js";
import { getServerRuntime } from "../../../../lib/server/runtime.js";

export const GET: RequestHandler = async ({ locals }) => {
  try {
    assertAuthorized(locals.user, "event.read");
    const runtime = getServerRuntime();
    const metadata = getCurrentNetworkMetadata(runtime.now(), runtime.dataDir);
    return json(metadata);
  } catch (err) {
    return errorResponse(err);
  }
};
