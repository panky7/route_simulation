import { json, type RequestHandler } from "@sveltejs/kit";
import { updateUser, type UpdateUserInput } from "../../../../lib/server/auth.js";
import { errorResponse, parseJsonBody } from "../../../../lib/server/http.js";
import { getServerRuntime } from "../../../../lib/server/runtime.js";

export const PATCH: RequestHandler = async ({ params, request, locals }) => {
  try {
    const runtime = getServerRuntime();
    const body = await parseJsonBody<UpdateUserInput>(request);
    const updated = updateUser(runtime.db, locals.user, params.id ?? "", body, runtime.now());
    return json({ user: updated });
  } catch (err) {
    return errorResponse(err);
  }
};
