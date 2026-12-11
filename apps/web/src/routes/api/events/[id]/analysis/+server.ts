import { json, type RequestHandler } from "@sveltejs/kit";
import {
  saveEventAnalysis,
  type SaveAnalysisInput,
} from "../../../../../lib/server/events-service.js";
import { errorResponse, parseJsonBody } from "../../../../../lib/server/http.js";
import { getServerRuntime } from "../../../../../lib/server/runtime.js";

export const POST: RequestHandler = async ({ params, request, locals }) => {
  try {
    const runtime = getServerRuntime();
    const body = await parseJsonBody<SaveAnalysisInput>(request);
    const saved = saveEventAnalysis(runtime.db, locals.user, params.id ?? "", body, runtime.now());
    return json({ analysis: saved });
  } catch (err) {
    return errorResponse(err);
  }
};
