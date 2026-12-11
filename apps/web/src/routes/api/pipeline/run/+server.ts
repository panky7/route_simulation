import { json, type RequestHandler } from "@sveltejs/kit";
import { auditLogs } from "../../../../lib/server/db/index.js";
import { errorResponse } from "../../../../lib/server/http.js";
import { clearNetworkDataCache } from "../../../../lib/server/network-data.js";
import { assertAuthorized } from "../../../../lib/server/permissions.js";
import { getServerRuntime } from "../../../../lib/server/runtime.js";

export const POST: RequestHandler = async ({ locals }) => {
  try {
    assertAuthorized(locals.user, "pipeline.run", { kind: "pipeline" });
    const runtime = getServerRuntime();
    const result = await runtime.pipelineRunner();
    clearNetworkDataCache();

    runtime.db
      .insert(auditLogs)
      .values({
        at: runtime.now().toISOString(),
        userId: locals.user.id,
        action: "pipeline.run",
        target: "pipeline:network",
        detail: JSON.stringify({ buildId: result.buildId, started: result.started }),
      })
      .run();

    return json(result, { status: 202 });
  } catch (err) {
    return errorResponse(err);
  }
};
