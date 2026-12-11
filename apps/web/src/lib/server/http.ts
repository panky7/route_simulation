import { json } from "@sveltejs/kit";
import { UserManagementError } from "./auth.js";
import { AuthorizationError } from "./permissions.js";
import { WorkflowError } from "./workflow.js";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function errorResponse(err: unknown): Response {
  if (err instanceof AuthorizationError) {
    return json(
      { error: err.message, code: err.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN" },
      { status: err.status },
    );
  }
  if (err instanceof WorkflowError) {
    return json({ error: err.message, code: err.code }, { status: err.status });
  }
  if (err instanceof UserManagementError) {
    return json({ error: err.message, code: "USER_ERROR" }, { status: err.status });
  }
  if (err instanceof ApiError) {
    return json({ error: err.message, code: err.code }, { status: err.status });
  }
  const message =
    err instanceof Error ? err.message : "Erreur interne lors du traitement de la requête.";
  return json({ error: message, code: "INTERNAL_ERROR" }, { status: 500 });
}

export async function parseJsonBody<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new ApiError(400, "INVALID_JSON", "Le corps de la requête JSON est invalide.");
  }
}
