import { json, type RequestHandler } from "@sveltejs/kit";
import {
  getEventDetail,
  patchEventDetail,
  type PatchEventInput,
} from "../../../../lib/server/events-service.js";
import { errorResponse, parseJsonBody } from "../../../../lib/server/http.js";
import { loadCurrentNetwork } from "../../../../lib/server/network-data.js";
import { getServerRuntime } from "../../../../lib/server/runtime.js";

export const GET: RequestHandler = async ({ params, locals }) => {
  try {
    const runtime = getServerRuntime();
    const network = loadCurrentNetwork(runtime.dataDir);
    const detail = getEventDetail(runtime.db, locals.user, params.id ?? "", network);
    return json(detail);
  } catch (err) {
    return errorResponse(err);
  }
};

export const PATCH: RequestHandler = async ({ params, request, locals }) => {
  try {
    const runtime = getServerRuntime();
    const body = await parseJsonBody<PatchEventInput>(request);
    const network = loadCurrentNetwork(runtime.dataDir);
    const updated = patchEventDetail(runtime.db, locals.user, params.id ?? "", body, {
      now: runtime.now(),
      network,
    });
    return json(updated);
  } catch (err) {
    return errorResponse(err);
  }
};
