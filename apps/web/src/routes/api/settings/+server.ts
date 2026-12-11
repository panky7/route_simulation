import { json, type RequestHandler } from "@sveltejs/kit";
import { errorResponse, parseJsonBody } from "../../../lib/server/http.js";
import { getServerRuntime } from "../../../lib/server/runtime.js";
import {
  getAdminSettings,
  updateAdminSettings,
  type UpdateSettingsInput,
} from "../../../lib/server/settings-service.js";

export const GET: RequestHandler = async ({ locals }) => {
  try {
    const runtime = getServerRuntime();
    return json(getAdminSettings(runtime.db, locals.user));
  } catch (err) {
    return errorResponse(err);
  }
};

export const PUT: RequestHandler = async ({ request, locals }) => {
  try {
    const runtime = getServerRuntime();
    const body = await parseJsonBody<UpdateSettingsInput>(request);
    return json(updateAdminSettings(runtime.db, locals.user, body, runtime.now()));
  } catch (err) {
    return errorResponse(err);
  }
};
