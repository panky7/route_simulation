import { json, type RequestHandler } from "@sveltejs/kit";
import {
  createCorrection,
  deleteCorrection,
  listCorrections,
  type CreateCorrectionInput,
} from "../../../lib/server/corrections-service.js";
import { CORRECTION_STATUSES, type CorrectionStatus } from "../../../lib/server/db/index.js";
import { ApiError, errorResponse, parseJsonBody } from "../../../lib/server/http.js";
import { getServerRuntime } from "../../../lib/server/runtime.js";

export const GET: RequestHandler = async ({ url, locals }) => {
  try {
    const runtime = getServerRuntime();
    const rawStatus = url.searchParams.get("status");
    const status =
      rawStatus && (CORRECTION_STATUSES as readonly string[]).includes(rawStatus)
        ? (rawStatus as CorrectionStatus)
        : undefined;
    const items = listCorrections(runtime.db, locals.user, status);
    return json({ corrections: items });
  } catch (err) {
    return errorResponse(err);
  }
};

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    const runtime = getServerRuntime();
    const body = await parseJsonBody<CreateCorrectionInput>(request);
    const created = createCorrection(runtime.db, locals.user, body, runtime.now());
    return json({ correction: created }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
};

export const DELETE: RequestHandler = async ({ url, request, locals }) => {
  try {
    const runtime = getServerRuntime();
    let id = url.searchParams.get("id") ?? "";
    if (!id) {
      try {
        const body = (await request.json()) as { id?: string };
        id = body.id ?? "";
      } catch {
        // body optional when query param is provided
      }
    }
    if (!id) {
      throw new ApiError(400, "ID_REQUIRED", "L'identifiant de la correction est obligatoire.");
    }
    const result = deleteCorrection(runtime.db, locals.user, id, runtime.now());
    return json(result);
  } catch (err) {
    return errorResponse(err);
  }
};
