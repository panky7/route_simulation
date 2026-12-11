import { json, type RequestHandler } from "@sveltejs/kit";
import {
  createUser,
  listUsers,
  updateUser,
  type CreateUserInput,
  type UpdateUserInput,
} from "../../../lib/server/auth.js";
import { ApiError, errorResponse, parseJsonBody } from "../../../lib/server/http.js";
import { getServerRuntime } from "../../../lib/server/runtime.js";

export const GET: RequestHandler = async ({ locals }) => {
  try {
    const runtime = getServerRuntime();
    return json({ users: listUsers(runtime.db, locals.user) });
  } catch (err) {
    return errorResponse(err);
  }
};

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    const runtime = getServerRuntime();
    const body = await parseJsonBody<CreateUserInput>(request);
    const created = createUser(runtime.db, locals.user, body, runtime.now());
    return json({ user: created }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
};

export const PATCH: RequestHandler = async ({ request, locals }) => {
  try {
    const runtime = getServerRuntime();
    const body = await parseJsonBody<UpdateUserInput & { id?: string }>(request);
    if (!body.id) {
      throw new ApiError(400, "USER_ID_REQUIRED", "L'identifiant du compte est obligatoire.");
    }
    const updated = updateUser(runtime.db, locals.user, body.id, body, runtime.now());
    return json({ user: updated });
  } catch (err) {
    return errorResponse(err);
  }
};
