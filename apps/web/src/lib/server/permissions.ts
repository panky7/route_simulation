import type { EventStatus, UserRole } from "./db/schema.js";

export const ALL_PERMISSION_ACTIONS = [
  "event.read",
  "event.create",
  "event.edit",
  "event.transition.a_valider",
  "event.transition.valide",
  "event.transition.brouillon",
  "event.transition.publie",
  "event.transition.annule",
  "event.export",
  "correction.manage",
  "settings.manage",
  "users.manage",
  "pipeline.run",
] as const;

export type PermissionAction = (typeof ALL_PERMISSION_ACTIONS)[number];

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  active: number | boolean;
}

export interface AuthResource {
  kind: "event" | "correction" | "settings" | "user" | "pipeline";
  id?: string;
  status?: EventStatus;
  createdBy?: string;
}

/**
 * Authoritative role-to-action permission matrix derived from:
 * - `specs/business-architecture.md` §5.3 & §6.1 & §7 (Governance: only `valideur` approves/returns)
 * - `specs/technical-architecture.md` §7
 */
export const ROLE_PERMISSIONS: Readonly<Record<UserRole, ReadonlySet<PermissionAction>>> = {
  lecteur: new Set<PermissionAction>(["event.read", "event.export"]),
  editeur: new Set<PermissionAction>([
    "event.read",
    "event.create",
    "event.edit",
    "event.transition.a_valider",
    "event.transition.publie",
    "event.transition.annule",
    "event.export",
    "correction.manage",
  ]),
  valideur: new Set<PermissionAction>([
    "event.read",
    "event.create",
    "event.edit",
    "event.transition.a_valider",
    "event.transition.valide",
    "event.transition.brouillon",
    "event.transition.publie",
    "event.transition.annule",
    "event.export",
    "correction.manage",
  ]),
  admin: new Set<PermissionAction>([
    "event.read",
    "event.create",
    "event.edit",
    "event.transition.a_valider",
    "event.transition.publie",
    "event.transition.annule",
    "event.export",
    "correction.manage",
    "settings.manage",
    "users.manage",
    "pipeline.run",
  ]),
};

export class AuthorizationError extends Error {
  readonly status: 401 | 403;
  readonly action: PermissionAction;

  constructor(status: 401 | 403, action: PermissionAction, message: string) {
    super(message);
    this.name = "AuthorizationError";
    this.status = status;
    this.action = action;
  }
}

function isUserActive(user: AuthUser): boolean {
  return user.active === true || user.active === 1;
}

/**
 * Single server-side authorization gate (REQ-WF-06, `technical-architecture.md` §8).
 * Returns `true` iff `user` is authenticated, active, holds a role permitted for `action`,
 * and any resource-level constraints are satisfied.
 */
export function authorize(
  user: AuthUser | null | undefined,
  action: PermissionAction,
  resource?: AuthResource,
): boolean {
  if (!user || !isUserActive(user)) {
    return false;
  }

  const allowed = ROLE_PERMISSIONS[user.role];
  if (!allowed || !allowed.has(action)) {
    return false;
  }

  if (resource?.kind === "event" && resource.status !== undefined) {
    if (action === "event.transition.annule") {
      if (resource.status === "termine" || resource.status === "annule") {
        return false;
      }
    }
    if (action === "event.transition.a_valider" && resource.status !== "brouillon") {
      return false;
    }
    if (
      (action === "event.transition.valide" || action === "event.transition.brouillon") &&
      resource.status !== "a_valider"
    ) {
      return false;
    }
    if (action === "event.transition.publie" && resource.status !== "valide") {
      return false;
    }
  }

  return true;
}

/**
 * Throws `AuthorizationError` (401 when unauthenticated, 403 when forbidden) if `authorize()` fails.
 */
export function assertAuthorized(
  user: AuthUser | null | undefined,
  action: PermissionAction,
  resource?: AuthResource,
): asserts user is AuthUser {
  if (!user) {
    throw new AuthorizationError(401, action, "Authentification requise.");
  }
  if (!authorize(user, action, resource)) {
    throw new AuthorizationError(
      403,
      action,
      `Action non autorisée pour le rôle « ${user.role} » : ${action}.`,
    );
  }
}
