import { json, type RequestHandler } from "@sveltejs/kit";
import { ApiError, errorResponse, parseJsonBody } from "../../../../../lib/server/http.js";
import { getServerRuntime } from "../../../../../lib/server/runtime.js";
import {
  transitionEvent,
  type ManualTargetStatus,
  type TransitionEventInput,
} from "../../../../../lib/server/workflow.js";

const VALID_TARGETS = new Set<ManualTargetStatus>([
  "a_valider",
  "valide",
  "brouillon",
  "publie",
  "annule",
]);

export const POST: RequestHandler = async ({ params, request, locals, url }) => {
  try {
    const runtime = getServerRuntime();
    const body = await parseJsonBody<Partial<TransitionEventInput>>(request);
    if (!body.to || !VALID_TARGETS.has(body.to)) {
      throw new ApiError(
        400,
        "INVALID_TARGET_STATUS",
        `Statut cible invalide : ${String(body.to)}`,
      );
    }

    const result = await transitionEvent(
      runtime.db,
      locals.user,
      params.id ?? "",
      {
        to: body.to,
        comment: body.comment,
        expectedVersion: body.expectedVersion,
        arreteNumber: body.arreteNumber,
        arreteDate: body.arreteDate,
      },
      {
        now: runtime.now(),
        mailer: runtime.mailer,
        baseUrl: runtime.baseUrl || url.origin,
      },
    );

    return json(result);
  } catch (err) {
    return errorResponse(err);
  }
};
