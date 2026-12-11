import { json, type RequestHandler } from "@sveltejs/kit";
import { deleteCorrection } from "../../../../lib/server/corrections-service.js";
import { errorResponse } from "../../../../lib/server/http.js";
import { getServerRuntime } from "../../../../lib/server/runtime.js";

export const DELETE: RequestHandler = async ({ params, locals }) => {
  try {
    const runtime = getServerRuntime();
    const result = deleteCorrection(runtime.db, locals.user, params.id ?? "", runtime.now());
    return json(result);
  } catch (err) {
    return errorResponse(err);
  }
};
