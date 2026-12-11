import { describe, expect, it } from "vitest";
import { USER_ROLES, type UserRole } from "../db/schema.js";
import {
  ALL_PERMISSION_ACTIONS,
  AuthorizationError,
  assertAuthorized,
  authorize,
  type AuthUser,
  type PermissionAction,
} from "../permissions.js";

function makeUser(role: UserRole, active: number | boolean = 1): AuthUser {
  return {
    id: `user-${role}`,
    email: `${role}@chateau-landon.fr`,
    name: `Utilisateur ${role}`,
    role,
    active,
  };
}

/**
 * Exhaustive expected matrix matching `specs/business-architecture.md` §5.3, §6.1, §7
 * and `specs/technical-architecture.md` §7.
 */
const EXPECTED_MATRIX: Record<UserRole, Record<PermissionAction, boolean>> = {
  lecteur: {
    "event.read": true,
    "event.create": false,
    "event.edit": false,
    "event.transition.a_valider": false,
    "event.transition.valide": false,
    "event.transition.brouillon": false,
    "event.transition.publie": false,
    "event.transition.annule": false,
    "event.export": true,
    "correction.manage": false,
    "settings.manage": false,
    "users.manage": false,
    "pipeline.run": false,
  },
  editeur: {
    "event.read": true,
    "event.create": true,
    "event.edit": true,
    "event.transition.a_valider": true,
    "event.transition.valide": false,
    "event.transition.brouillon": false,
    "event.transition.publie": true,
    "event.transition.annule": true,
    "event.export": true,
    "correction.manage": true,
    "settings.manage": false,
    "users.manage": false,
    "pipeline.run": false,
  },
  valideur: {
    "event.read": true,
    "event.create": true,
    "event.edit": true,
    "event.transition.a_valider": true,
    "event.transition.valide": true,
    "event.transition.brouillon": true,
    "event.transition.publie": true,
    "event.transition.annule": true,
    "event.export": true,
    "correction.manage": true,
    "settings.manage": false,
    "users.manage": false,
    "pipeline.run": false,
  },
  admin: {
    "event.read": true,
    "event.create": true,
    "event.edit": true,
    "event.transition.a_valider": true,
    "event.transition.valide": false,
    "event.transition.brouillon": false,
    "event.transition.publie": true,
    "event.transition.annule": true,
    "event.export": true,
    "correction.manage": true,
    "settings.manage": true,
    "users.manage": true,
    "pipeline.run": true,
  },
};

describe("RBAC permissions matrix (REQ-WF-06)", () => {
  it("REQ-WF-06 enforces every role x every action in authorize()", () => {
    for (const role of USER_ROLES) {
      const user = makeUser(role);
      for (const action of ALL_PERMISSION_ACTIONS) {
        expect(authorize(user, action), `authorize(${role}, ${action})`).toBe(
          EXPECTED_MATRIX[role][action],
        );
      }
    }
  });

  it("REQ-WF-06 denies unauthenticated and inactive users for every action", () => {
    for (const action of ALL_PERMISSION_ACTIONS) {
      expect(authorize(null, action)).toBe(false);
      expect(authorize(undefined, action)).toBe(false);

      for (const role of USER_ROLES) {
        expect(authorize(makeUser(role, 0), action)).toBe(false);
        expect(authorize(makeUser(role, false), action)).toBe(false);
      }
    }
  });

  it("REQ-WF-06 enforces event status constraints when resource is supplied", () => {
    const editeur = makeUser("editeur");
    const valideur = makeUser("valideur");

    expect(
      authorize(editeur, "event.transition.a_valider", { kind: "event", status: "brouillon" }),
    ).toBe(true);
    expect(
      authorize(editeur, "event.transition.a_valider", { kind: "event", status: "valide" }),
    ).toBe(false);

    expect(
      authorize(valideur, "event.transition.valide", { kind: "event", status: "a_valider" }),
    ).toBe(true);
    expect(
      authorize(valideur, "event.transition.valide", { kind: "event", status: "brouillon" }),
    ).toBe(false);

    expect(authorize(editeur, "event.transition.publie", { kind: "event", status: "valide" })).toBe(
      true,
    );
    expect(
      authorize(editeur, "event.transition.publie", { kind: "event", status: "brouillon" }),
    ).toBe(false);

    expect(authorize(editeur, "event.transition.annule", { kind: "event", status: "publie" })).toBe(
      true,
    );
    expect(
      authorize(editeur, "event.transition.annule", { kind: "event", status: "termine" }),
    ).toBe(false);
    expect(authorize(editeur, "event.transition.annule", { kind: "event", status: "annule" })).toBe(
      false,
    );
  });

  it("REQ-WF-06 assertAuthorized throws 401 when unauthenticated and 403 when forbidden", () => {
    expect(() => assertAuthorized(null, "event.read")).toThrow(AuthorizationError);
    try {
      assertAuthorized(null, "event.read");
    } catch (err) {
      expect(err).toBeInstanceOf(AuthorizationError);
      expect((err as AuthorizationError).status).toBe(401);
    }

    const lecteur = makeUser("lecteur");
    expect(() => assertAuthorized(lecteur, "event.edit")).toThrow(AuthorizationError);
    try {
      assertAuthorized(lecteur, "event.edit");
    } catch (err) {
      expect(err).toBeInstanceOf(AuthorizationError);
      expect((err as AuthorizationError).status).toBe(403);
    }

    expect(() => assertAuthorized(lecteur, "event.read")).not.toThrow();
  });
});
