import type { RequestHandler } from "@sveltejs/kit";
import { ApiError, errorResponse } from "../../../../../lib/server/http.js";
import {
  isAllowedNetworkFile,
  readNetworkFileRaw,
} from "../../../../../lib/server/network-data.js";
import { assertAuthorized } from "../../../../../lib/server/permissions.js";
import { getServerRuntime } from "../../../../../lib/server/runtime.js";

export const GET: RequestHandler = async ({ params, locals }) => {
  try {
    assertAuthorized(locals.user, "event.read");
    const file = params.file ?? "";
    if (!isAllowedNetworkFile(file)) {
      throw new ApiError(404, "FILE_NOT_FOUND", "Fichier réseau inconnu.");
    }

    const runtime = getServerRuntime();
    const content = readNetworkFileRaw(file, runtime.dataDir);
    if (content === null) {
      throw new ApiError(404, "FILE_NOT_FOUND", `Fichier réseau introuvable : ${file}.`);
    }

    return new Response(content, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
};
