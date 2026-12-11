import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { AnalysisResult } from "@deviation/engine";
import {
  analyses,
  auditLogs,
  createTestDatabase,
  events,
  eventVersions,
  users,
  type UserRow,
} from "../db/index.js";
import { SEED_EVENT_IDS, SEED_USER_IDS, seedDatabase } from "../db/seed.js";
import { createMemoryMailer } from "../email.js";
import { AuthorizationError } from "../permissions.js";
import {
  WorkflowError,
  canTransition,
  editEvent,
  getAllowedTransitions,
  syncAutomaticEventStatuses,
  transitionEvent,
} from "../workflow.js";

function loadUsers(db: ReturnType<typeof createTestDatabase>["db"]): {
  editeur: UserRow;
  valideur: UserRow;
  lecteur: UserRow;
  admin: UserRow;
} {
  const get = (id: string): UserRow => {
    const row = db.select().from(users).where(eq(users.id, id)).get();
    if (!row) throw new Error(`Missing seeded user ${id}`);
    return row;
  };
  return {
    editeur: get(SEED_USER_IDS.editeur),
    valideur: get(SEED_USER_IDS.valideur),
    lecteur: get(SEED_USER_IDS.lecteur),
    admin: get(SEED_USER_IDS.admin),
  };
}

function makeAnalysis(blocking: boolean): AnalysisResult {
  return {
    buildId: "b1",
    inputHash: "h1",
    profiles: {
      car: {
        detours: [{ from: "g1", to: "g2", baseline: [1], detour: [2], deltaM: 300, deltaS: 45 }],
        noRoute: [],
        load: [],
      },
      hgv: { detours: [], noRoute: [], load: [] },
      emergency: { detours: [], noRoute: [], load: [] },
    },
    unreachable: [],
    places: [],
    emergency: { delayed: [], unreachable: [] },
    alerts: [
      {
        key: blocking ? "noRoute:g1:g2" : "hgv.unknown:sec1",
        kind: blocking ? "noRoute" : "hgv.unknown",
        severity: blocking ? "bloquant" : "a_verifier",
        params: { street: "Rue Albert Ouvré" },
        geometry: { type: "Point", coordinates: [2.702, 48.149] },
      },
    ],
    signs: [],
  };
}

describe("Event workflow state machine, emails, snapshots and audit (REQ-WF-01..07)", () => {
  it("REQ-WF-01 enforces the complete event status lifecycle and blocks invalid transitions", async () => {
    const handle = createTestDatabase();
    try {
      seedDatabase(handle.db);
      const { editeur, valideur, lecteur } = loadUsers(handle.db);
      const eventId = SEED_EVENT_IDS.marche; // starts in brouillon

      expect(getAllowedTransitions("brouillon", editeur)).toEqual(["a_valider", "annule"]);
      expect(getAllowedTransitions("a_valider", valideur)).toEqual([
        "valide",
        "brouillon",
        "annule",
      ]);
      expect(getAllowedTransitions("brouillon", lecteur)).toEqual([]);

      // Cannot jump directly from brouillon to publie
      expect(canTransition("brouillon", "publie", { user: editeur }).allowed).toBe(false);

      // Full lifecycle: brouillon -> a_valider -> valide -> publie -> en_cours -> termine
      const s1 = await transitionEvent(handle.db, editeur, eventId, { to: "a_valider" });
      expect(s1.event.status).toBe("a_valider");

      const s2 = await transitionEvent(handle.db, valideur, eventId, { to: "valide" });
      expect(s2.event.status).toBe("valide");

      const s3 = await transitionEvent(handle.db, editeur, eventId, {
        to: "publie",
        arreteNumber: "2027-099",
        arreteDate: "2027-05-01",
      });
      expect(s3.event.status).toBe("publie");
      expect(s3.event.arreteNumber).toBe("2027-099");

      // Cancellation allowed from pre-termine statuses, forbidden from termine
      const cancelTarget = SEED_EVENT_IDS.saintJean;
      const cancelled = await transitionEvent(handle.db, editeur, cancelTarget, {
        to: "annule",
        comment: "Météo défavorable",
      });
      expect(cancelled.event.status).toBe("annule");
      expect(canTransition("termine", "annule", { user: valideur }).allowed).toBe(false);
    } finally {
      handle.close();
    }
  });

  it("REQ-WF-02 emails every active valideur when an event is sent for approval", async () => {
    const handle = createTestDatabase();
    try {
      seedDatabase(handle.db);
      const { editeur } = loadUsers(handle.db);

      // Add a second active valideur and one inactive valideur.
      handle.db
        .insert(users)
        .values([
          {
            id: "valideur-2",
            email: "adjoint@chateau-landon.fr",
            name: "Adjoint Voirie",
            role: "valideur",
            active: 1,
            createdAt: "2027-01-01T00:00:00Z",
          },
          {
            id: "valideur-inactive",
            email: "ancien@chateau-landon.fr",
            name: "Ancien Élu",
            role: "valideur",
            active: 0,
            createdAt: "2027-01-01T00:00:00Z",
          },
        ])
        .run();

      const mailer = createMemoryMailer();
      const result = await transitionEvent(
        handle.db,
        editeur,
        SEED_EVENT_IDS.marche,
        { to: "a_valider" },
        { mailer, baseUrl: "https://deviation.chateau-landon.fr" },
      );

      expect(result.emailedRecipients.sort()).toEqual([
        "adjoint@chateau-landon.fr",
        "maire@chateau-landon.fr",
      ]);
      expect(mailer.sent).toHaveLength(2);
      expect(mailer.sent[0]?.subject).toContain("À valider : Marché hebdomadaire");
      expect(mailer.sent[0]?.text).toContain(
        `https://deviation.chateau-landon.fr/app/evenements/${SEED_EVENT_IDS.marche}/validation`,
      );
    } finally {
      handle.close();
    }
  });

  it("REQ-WF-03 requires a non-empty comment when a valideur returns an event to brouillon and emails the author", async () => {
    const handle = createTestDatabase();
    try {
      seedDatabase(handle.db);
      const { valideur } = loadUsers(handle.db);
      const mailer = createMemoryMailer();

      // Seeded saintJean event is already in `a_valider`.
      await expect(
        transitionEvent(handle.db, valideur, SEED_EVENT_IDS.saintJean, {
          to: "brouillon",
          comment: "   ",
        }),
      ).rejects.toMatchObject({ code: "COMMENT_REQUIRED" });

      const returned = await transitionEvent(
        handle.db,
        valideur,
        SEED_EVENT_IDS.saintJean,
        {
          to: "brouillon",
          comment: "Ouvrir l'accès secours sur la Rue Charles de Gaulle.",
        },
        { mailer },
      );

      expect(returned.event.status).toBe("brouillon");
      expect(returned.emailedRecipients).toEqual(["agnes@chateau-landon.fr"]);
      expect(mailer.sent).toHaveLength(1);
      expect(mailer.sent[0]?.text).toContain("Ouvrir l'accès secours");
    } finally {
      handle.close();
    }
  });

  it("REQ-WF-04 resets an approved (valide) event back to brouillon when edited", async () => {
    const handle = createTestDatabase();
    try {
      seedDatabase(handle.db);
      const { editeur, valideur } = loadUsers(handle.db);
      const eventId = SEED_EVENT_IDS.saintJean; // starts in a_valider

      const approved = await transitionEvent(handle.db, valideur, eventId, { to: "valide" });
      expect(approved.event.status).toBe("valide");

      // Optimistic locking check
      expect(() =>
        editEvent(
          handle.db,
          editeur,
          eventId,
          { description: "Nouveau texte" },
          { expectedVersion: approved.event.version - 1 },
        ),
      ).toThrow(WorkflowError);

      // Editing after approval resets to brouillon, snapshots, and logs audit entry.
      const edited = editEvent(
        handle.db,
        editeur,
        eventId,
        { description: "Horaires élargis" },
        { expectedVersion: approved.event.version },
      );
      expect(edited.resetToDraft).toBe(true);
      expect(edited.event.status).toBe("brouillon");
      expect(edited.event.version).toBe(approved.event.version + 1);

      // Cannot publish now without going through validation again!
      await expect(
        transitionEvent(handle.db, editeur, eventId, { to: "publie" }),
      ).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    } finally {
      handle.close();
    }
  });

  it("REQ-WF-05 writes event_version snapshots and audit_log entries on every transition and publication", async () => {
    const handle = createTestDatabase();
    try {
      seedDatabase(handle.db);
      const { editeur, valideur } = loadUsers(handle.db);
      const eventId = SEED_EVENT_IDS.marche;

      await transitionEvent(handle.db, editeur, eventId, { to: "a_valider" });
      await transitionEvent(handle.db, valideur, eventId, { to: "valide" });
      await transitionEvent(handle.db, editeur, eventId, { to: "publie" });

      const snapshots = handle.db
        .select()
        .from(eventVersions)
        .where(eq(eventVersions.eventId, eventId))
        .all();
      expect(snapshots.map((s) => s.status)).toEqual(["a_valider", "valide", "publie"]);
      const parsedSnapshot = JSON.parse(snapshots[2]!.snapshot) as {
        event: { status: string };
        closures: unknown[];
      };
      expect(parsedSnapshot.event.status).toBe("publie");
      expect(parsedSnapshot.closures).toHaveLength(1);

      const logs = handle.db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.target, `event:${eventId}`))
        .all();
      expect(logs).toHaveLength(3);
      expect(logs.map((l) => `${l.userId}:${l.action}`)).toEqual([
        `${SEED_USER_IDS.editeur}:event.transition`,
        `${SEED_USER_IDS.valideur}:event.transition`,
        `${SEED_USER_IDS.editeur}:event.publish`,
      ]);
    } finally {
      handle.close();
    }
  });

  it("REQ-WF-06 enforces server-side role permissions on workflow transitions and edits", async () => {
    const handle = createTestDatabase();
    try {
      seedDatabase(handle.db);
      const { editeur, lecteur, admin } = loadUsers(handle.db);

      // Lecteur cannot send for approval or edit
      await expect(
        transitionEvent(handle.db, lecteur, SEED_EVENT_IDS.marche, { to: "a_valider" }),
      ).rejects.toThrow(AuthorizationError);
      expect(() =>
        editEvent(handle.db, lecteur, SEED_EVENT_IDS.marche, { name: "Modifié" }),
      ).toThrow(AuthorizationError);

      // Editeur and admin cannot approve (valideur only per business-architecture.md §7)
      await expect(
        transitionEvent(handle.db, editeur, SEED_EVENT_IDS.saintJean, { to: "valide" }),
      ).rejects.toThrow(AuthorizationError);
      await expect(
        transitionEvent(handle.db, admin, SEED_EVENT_IDS.saintJean, { to: "valide" }),
      ).rejects.toThrow(AuthorizationError);
    } finally {
      handle.close();
    }
  });

  it("REQ-WF-07 automatically advances published events to en_cours at starts_at and termine at ends_at", () => {
    const handle = createTestDatabase();
    try {
      seedDatabase(handle.db);
      const brocanteId = SEED_EVENT_IDS.brocante;
      // brocante: startsAt = 2027-04-12T06:00:00+02:00, endsAt = 2027-04-12T19:00:00+02:00

      // Before start: no change
      expect(syncAutomaticEventStatuses(handle.db, new Date("2027-04-12T03:59:59Z"))).toEqual([]);

      // At start (06:00 CEST = 04:00 UTC): publie -> en_cours
      const started = syncAutomaticEventStatuses(handle.db, new Date("2027-04-12T04:00:00Z"));
      expect(started).toHaveLength(1);
      expect(started[0]).toMatchObject({ eventId: brocanteId, from: "publie", to: "en_cours" });

      const midRow = handle.db.select().from(events).where(eq(events.id, brocanteId)).get();
      expect(midRow?.status).toBe("en_cours");

      // At end (19:00 CEST = 17:00 UTC): en_cours -> termine
      const ended = syncAutomaticEventStatuses(handle.db, new Date("2027-04-12T17:00:00Z"));
      expect(ended).toHaveLength(1);
      expect(ended[0]).toMatchObject({ eventId: brocanteId, from: "en_cours", to: "termine" });

      const finalRow = handle.db.select().from(events).where(eq(events.id, brocanteId)).get();
      expect(finalRow?.status).toBe("termine");

      // REQ-WF-08: post-event notes can still be edited on termine events, structural edits rejected.
      const { editeur } = loadUsers(handle.db);
      const noted = editEvent(handle.db, editeur, brocanteId, {
        notes: "Très bonne organisation, aucun incident.",
      });
      expect(noted.event.notes).toBe("Très bonne organisation, aucun incident.");
      expect(() => editEvent(handle.db, editeur, brocanteId, { name: "Autre nom" })).toThrow(
        WorkflowError,
      );
    } finally {
      handle.close();
    }
  });

  it("REQ-IMP-10 blocks sending for approval when blocking alerts remain unresolved", async () => {
    const handle = createTestDatabase();
    try {
      seedDatabase(handle.db);
      const { editeur } = loadUsers(handle.db);
      const eventId = SEED_EVENT_IDS.marche;

      handle.db
        .insert(analyses)
        .values({
          eventId,
          eventVersion: 1,
          buildId: "b1",
          inputHash: "h1",
          result: JSON.stringify(makeAnalysis(true)),
          computedAt: "2027-04-01T10:00:00Z",
        })
        .run();

      await expect(
        transitionEvent(handle.db, editeur, eventId, { to: "a_valider" }),
      ).rejects.toMatchObject({ code: "BLOCKING_ALERTS" });

      // Replacing with non-blocking (a_verifier) analysis allows sending for approval.
      handle.db
        .update(analyses)
        .set({ result: JSON.stringify(makeAnalysis(false)) })
        .where(eq(analyses.eventId, eventId))
        .run();

      const ok = await transitionEvent(handle.db, editeur, eventId, { to: "a_valider" });
      expect(ok.event.status).toBe("a_valider");
    } finally {
      handle.close();
    }
  });
});
