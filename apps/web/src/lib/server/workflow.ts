import { and, eq } from "drizzle-orm";
import type { AnalysisResult } from "@deviation/engine";
import { formatDateRangeFr, formatShortDateFr } from "../i18n/index.js";
import {
  alertAcks,
  analyses,
  auditLogs,
  closures,
  events,
  eventVersions,
  signEdits,
  users,
  type AppDatabase,
  type EventRow,
  type EventStatus,
  type EventType,
} from "./db/index.js";
import { buildApprovalRequestEmail, buildReturnEmail, type Mailer } from "./email.js";
import {
  assertAuthorized,
  authorize,
  type AuthUser,
  type PermissionAction,
} from "./permissions.js";

export type ManualTargetStatus = "a_valider" | "valide" | "brouillon" | "publie" | "annule";

export class WorkflowError extends Error {
  readonly status: 400 | 403 | 404 | 409;
  readonly code:
    | "EVENT_NOT_FOUND"
    | "INVALID_TRANSITION"
    | "BLOCKING_ALERTS"
    | "COMMENT_REQUIRED"
    | "VERSION_CONFLICT"
    | "EDIT_NOT_ALLOWED";

  constructor(status: 400 | 403 | 404 | 409, code: WorkflowError["code"], message: string) {
    super(message);
    this.name = "WorkflowError";
    this.status = status;
    this.code = code;
  }
}

export interface TransitionContext {
  user?: AuthUser | null;
  comment?: string | null;
  hasBlockingAlerts?: boolean;
}

export interface TransitionCheckResult {
  allowed: boolean;
  reason?: string;
}

const TARGET_TO_PERMISSION: Readonly<Record<ManualTargetStatus, PermissionAction>> = {
  a_valider: "event.transition.a_valider",
  valide: "event.transition.valide",
  brouillon: "event.transition.brouillon",
  publie: "event.transition.publie",
  annule: "event.transition.annule",
};

/**
 * Pure transition rules per `specs/business-architecture.md` §5.3 (REQ-WF-01).
 */
export const ALLOWED_MANUAL_TRANSITIONS: Readonly<
  Record<EventStatus, readonly ManualTargetStatus[]>
> = {
  brouillon: ["a_valider", "annule"],
  a_valider: ["valide", "brouillon", "annule"],
  valide: ["publie", "annule"],
  publie: ["annule"],
  en_cours: ["annule"],
  termine: [],
  annule: [],
};

/**
 * Pure validator for manual event status transitions (REQ-WF-01, REQ-WF-03, REQ-WF-06, REQ-IMP-10).
 */
export function canTransition(
  from: EventStatus,
  to: ManualTargetStatus,
  context: TransitionContext = {},
): TransitionCheckResult {
  const allowedTargets = ALLOWED_MANUAL_TRANSITIONS[from];
  if (!allowedTargets.includes(to)) {
    return {
      allowed: false,
      reason: `Transition impossible de « ${from} » vers « ${to} ».`,
    };
  }

  if (context.user !== undefined) {
    const requiredAction = TARGET_TO_PERMISSION[to];
    if (!authorize(context.user, requiredAction, { kind: "event", status: from })) {
      return {
        allowed: false,
        reason: `Rôle insuffisant pour passer l'événement en « ${to} ».`,
      };
    }
  }

  if (from === "brouillon" && to === "a_valider" && context.hasBlockingAlerts) {
    return {
      allowed: false,
      reason: "Corrigez les alertes bloquantes avant d'envoyer pour validation.",
    };
  }

  if (from === "a_valider" && to === "brouillon") {
    const comment = context.comment?.trim() ?? "";
    if (comment.length === 0) {
      return {
        allowed: false,
        reason: "Un commentaire est obligatoire pour renvoyer l'événement en brouillon.",
      };
    }
  }

  return { allowed: true };
}

/**
 * Pure helper returning all manual target statuses currently permitted for `(status, user)`.
 */
export function getAllowedTransitions(
  status: EventStatus,
  user: AuthUser | null | undefined,
): ManualTargetStatus[] {
  if (!user) return [];
  return ALLOWED_MANUAL_TRANSITIONS[status].filter((target) =>
    authorize(user, TARGET_TO_PERMISSION[target], { kind: "event", status }),
  );
}

export interface TransitionEventInput {
  to: ManualTargetStatus;
  comment?: string | null;
  expectedVersion?: number;
  arreteNumber?: string | null;
  arreteDate?: string | null;
}

export interface TransitionEventOptions {
  now?: Date;
  mailer?: Mailer;
  baseUrl?: string;
}

export interface TransitionEventResult {
  event: EventRow;
  from: EventStatus;
  to: EventStatus;
  emailedRecipients: string[];
}

function parseAnalysisResult(rawJson: string | undefined): AnalysisResult | null {
  if (!rawJson) return null;
  try {
    return JSON.parse(rawJson) as AnalysisResult;
  } catch {
    return null;
  }
}

function writeSnapshot(
  tx: Parameters<Parameters<AppDatabase["transaction"]>[0]>[0],
  event: EventRow,
  at: string,
): void {
  const eventClosures = tx.select().from(closures).where(eq(closures.eventId, event.id)).all();
  const eventSignEdits = tx.select().from(signEdits).where(eq(signEdits.eventId, event.id)).all();
  const eventAlertAcks = tx.select().from(alertAcks).where(eq(alertAcks.eventId, event.id)).all();

  const snapshot = JSON.stringify({
    event,
    closures: eventClosures,
    signEdits: eventSignEdits,
    alertAcks: eventAlertAcks,
  });

  tx.insert(eventVersions)
    .values({
      eventId: event.id,
      version: event.version,
      snapshot,
      status: event.status,
      at,
    })
    .run();
}

/**
 * Executes a manual workflow transition with server-side RBAC (REQ-WF-06), blocking-alert check
 * (REQ-IMP-10), mandatory return comment (REQ-WF-03), version snapshot and audit log (REQ-WF-05),
 * and approval/return email notifications (REQ-WF-02, REQ-WF-03).
 */
export async function transitionEvent(
  db: AppDatabase,
  actor: AuthUser | null | undefined,
  eventId: string,
  input: TransitionEventInput,
  options: TransitionEventOptions = {},
): Promise<TransitionEventResult> {
  const requiredAction = TARGET_TO_PERMISSION[input.to];
  assertAuthorized(actor, requiredAction);

  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const trimmedComment = input.comment?.trim() || null;

  const txOutcome = db.transaction((tx) => {
    const existing = tx.select().from(events).where(eq(events.id, eventId)).get();
    if (!existing) {
      throw new WorkflowError(404, "EVENT_NOT_FOUND", "Événement introuvable.");
    }

    if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
      throw new WorkflowError(
        409,
        "VERSION_CONFLICT",
        "L'événement a été modifié entre-temps. Rechargez la page avant de réessayer.",
      );
    }

    const analysisRow = tx.select().from(analyses).where(eq(analyses.eventId, existing.id)).get();
    const parsedAnalysis = parseAnalysisResult(analysisRow?.result);
    const hasBlockingAlerts =
      parsedAnalysis?.alerts.some((alert) => alert.severity === "bloquant") ?? false;

    const check = canTransition(existing.status, input.to, {
      user: actor,
      comment: trimmedComment,
      hasBlockingAlerts,
    });

    if (!check.allowed) {
      if (existing.status === "brouillon" && input.to === "a_valider" && hasBlockingAlerts) {
        throw new WorkflowError(400, "BLOCKING_ALERTS", check.reason ?? "Alertes bloquantes.");
      }
      if (existing.status === "a_valider" && input.to === "brouillon" && !trimmedComment) {
        throw new WorkflowError(400, "COMMENT_REQUIRED", check.reason ?? "Commentaire requis.");
      }
      throw new WorkflowError(
        400,
        "INVALID_TRANSITION",
        check.reason ?? "Transition de statut impossible.",
      );
    }

    const nextVersion = existing.version + 1;
    const updated: EventRow = {
      ...existing,
      status: input.to,
      arreteNumber: input.arreteNumber !== undefined ? input.arreteNumber : existing.arreteNumber,
      arreteDate: input.arreteDate !== undefined ? input.arreteDate : existing.arreteDate,
      version: nextVersion,
      updatedAt: nowIso,
    };

    tx.update(events)
      .set({
        status: updated.status,
        arreteNumber: updated.arreteNumber,
        arreteDate: updated.arreteDate,
        version: updated.version,
        updatedAt: updated.updatedAt,
      })
      .where(eq(events.id, existing.id))
      .run();

    writeSnapshot(tx, updated, nowIso);

    const auditAction = input.to === "publie" ? "event.publish" : "event.transition";
    tx.insert(auditLogs)
      .values({
        at: nowIso,
        userId: actor.id,
        action: auditAction,
        target: `event:${existing.id}`,
        detail: JSON.stringify({
          from: existing.status,
          to: input.to,
          version: nextVersion,
          comment: trimmedComment,
        }),
      })
      .run();

    const closureCount = tx
      .select({ id: closures.id })
      .from(closures)
      .where(eq(closures.eventId, existing.id))
      .all().length;

    const ackedAlertCount = tx
      .select({ key: alertAcks.alertKey })
      .from(alertAcks)
      .where(eq(alertAcks.eventId, existing.id))
      .all().length;

    const detourCount = parsedAnalysis ? parsedAnalysis.profiles.car.detours.length : 0;

    const validators =
      input.to === "a_valider"
        ? tx
            .select()
            .from(users)
            .where(and(eq(users.role, "valideur"), eq(users.active, 1)))
            .all()
        : [];

    const creator =
      existing.status === "a_valider" && input.to === "brouillon"
        ? tx.select().from(users).where(eq(users.id, existing.createdBy)).get()
        : undefined;

    return {
      event: updated,
      from: existing.status,
      to: input.to,
      closureCount,
      detourCount,
      ackedAlertCount,
      validators,
      creator,
    };
  });

  const emailedRecipients: string[] = [];
  const baseUrl = (options.baseUrl ?? "https://deviation.chateau-landon.fr").replace(/\/+$/, "");

  if (options.mailer && txOutcome.to === "a_valider") {
    const shortDate = formatShortDateFr(txOutcome.event.startsAt);
    const dateRange = formatDateRangeFr(txOutcome.event.startsAt, txOutcome.event.endsAt);
    const approvalUrl = `${baseUrl}/app/evenements/${txOutcome.event.id}/validation`;

    for (const validator of txOutcome.validators) {
      const msg = buildApprovalRequestEmail({
        to: validator.email,
        authorName: actor.name,
        eventName: txOutcome.event.name,
        shortDate,
        dateRange,
        closureCount: txOutcome.closureCount,
        detourCount: txOutcome.detourCount,
        ackedAlertCount: txOutcome.ackedAlertCount,
        approvalUrl,
      });
      await options.mailer.send(msg);
      emailedRecipients.push(validator.email);
    }
  }

  if (
    options.mailer &&
    txOutcome.from === "a_valider" &&
    txOutcome.to === "brouillon" &&
    txOutcome.creator &&
    txOutcome.creator.active === 1 &&
    trimmedComment
  ) {
    const dateRange = formatDateRangeFr(txOutcome.event.startsAt, txOutcome.event.endsAt);
    const eventUrl = `${baseUrl}/app/evenements/${txOutcome.event.id}`;
    const msg = buildReturnEmail({
      to: txOutcome.creator.email,
      validatorName: actor.name,
      eventName: txOutcome.event.name,
      dateRange,
      comment: trimmedComment,
      eventUrl,
    });
    await options.mailer.send(msg);
    emailedRecipients.push(txOutcome.creator.email);
  }

  return {
    event: txOutcome.event,
    from: txOutcome.from,
    to: txOutcome.to,
    emailedRecipients,
  };
}

export interface EventEditPatch {
  name?: string;
  type?: EventType;
  organiser?: string | null;
  description?: string | null;
  startsAt?: string;
  endsAt?: string;
  isTemplate?: boolean;
  arreteNumber?: string | null;
  arreteDate?: string | null;
  notes?: string | null;
}

export interface EditEventResult {
  event: EventRow;
  resetToDraft: boolean;
}

/**
 * Applies an edit to an event with optimistic locking and REQ-WF-04 enforcement:
 * editing an approved (`valide`) event automatically returns it to `brouillon`,
 * writes a version snapshot, and logs the reset in `audit_log`.
 * Finished (`termine`) events only accept post-event `notes` updates (REQ-WF-08).
 */
export function editEvent(
  db: AppDatabase,
  actor: AuthUser | null | undefined,
  eventId: string,
  patch: EventEditPatch,
  options: { expectedVersion?: number; now?: Date } = {},
): EditEventResult {
  assertAuthorized(actor, "event.edit", { kind: "event", id: eventId });

  const now = options.now ?? new Date();
  const nowIso = now.toISOString();

  return db.transaction((tx) => {
    const existing = tx.select().from(events).where(eq(events.id, eventId)).get();
    if (!existing) {
      throw new WorkflowError(404, "EVENT_NOT_FOUND", "Événement introuvable.");
    }

    if (options.expectedVersion !== undefined && existing.version !== options.expectedVersion) {
      throw new WorkflowError(
        409,
        "VERSION_CONFLICT",
        "L'événement a été modifié entre-temps. Rechargez la page avant d'enregistrer.",
      );
    }

    if (existing.status === "annule") {
      throw new WorkflowError(
        400,
        "EDIT_NOT_ALLOWED",
        "Un événement annulé ne peut plus être modifié.",
      );
    }

    const nonNotesKeys = (Object.keys(patch) as Array<keyof EventEditPatch>).filter(
      (k) => k !== "notes" && patch[k] !== undefined,
    );

    if (existing.status === "termine" && nonNotesKeys.length > 0) {
      throw new WorkflowError(
        400,
        "EDIT_NOT_ALLOWED",
        "Seul le retour d'expérience peut être modifié sur un événement terminé.",
      );
    }

    const resetToDraft = existing.status === "valide" && nonNotesKeys.length > 0;
    const nextStatus: EventStatus = resetToDraft ? "brouillon" : existing.status;
    const nextVersion = existing.version + 1;

    const updated: EventRow = {
      ...existing,
      name: patch.name !== undefined ? patch.name : existing.name,
      type: patch.type !== undefined ? patch.type : existing.type,
      organiser: patch.organiser !== undefined ? patch.organiser : existing.organiser,
      description: patch.description !== undefined ? patch.description : existing.description,
      startsAt: patch.startsAt !== undefined ? patch.startsAt : existing.startsAt,
      endsAt: patch.endsAt !== undefined ? patch.endsAt : existing.endsAt,
      isTemplate: patch.isTemplate !== undefined ? (patch.isTemplate ? 1 : 0) : existing.isTemplate,
      arreteNumber: patch.arreteNumber !== undefined ? patch.arreteNumber : existing.arreteNumber,
      arreteDate: patch.arreteDate !== undefined ? patch.arreteDate : existing.arreteDate,
      notes: patch.notes !== undefined ? patch.notes : existing.notes,
      status: nextStatus,
      version: nextVersion,
      updatedAt: nowIso,
    };

    tx.update(events)
      .set({
        name: updated.name,
        type: updated.type,
        organiser: updated.organiser,
        description: updated.description,
        startsAt: updated.startsAt,
        endsAt: updated.endsAt,
        isTemplate: updated.isTemplate,
        arreteNumber: updated.arreteNumber,
        arreteDate: updated.arreteDate,
        notes: updated.notes,
        status: updated.status,
        version: updated.version,
        updatedAt: updated.updatedAt,
      })
      .where(eq(events.id, existing.id))
      .run();

    if (resetToDraft) {
      writeSnapshot(tx, updated, nowIso);
      tx.insert(auditLogs)
        .values({
          at: nowIso,
          userId: actor.id,
          action: "event.transition",
          target: `event:${existing.id}`,
          detail: JSON.stringify({
            from: "valide",
            to: "brouillon",
            version: nextVersion,
            reason: "edit_after_approval",
          }),
        })
        .run();
    }

    return {
      event: updated,
      resetToDraft,
    };
  });
}

export interface AutoTransitionRecord {
  eventId: string;
  from: "publie" | "en_cours";
  to: "en_cours" | "termine";
  version: number;
}

/**
 * Automatically advances published events to `en_cours` when `starts_at` is reached,
 * and to `termine` when `ends_at` is reached (REQ-WF-07), recording snapshots and audit entries.
 */
export function syncAutomaticEventStatuses(
  db: AppDatabase,
  now: Date = new Date(),
): AutoTransitionRecord[] {
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  return db.transaction((tx) => {
    const candidates = tx
      .select()
      .from(events)
      .where(eq(events.status, "publie"))
      .all()
      .concat(tx.select().from(events).where(eq(events.status, "en_cours")).all());

    const transitioned: AutoTransitionRecord[] = [];

    for (const ev of candidates) {
      const startMs = Date.parse(ev.startsAt);
      const endMs = Date.parse(ev.endsAt);
      if (Number.isNaN(startMs) || Number.isNaN(endMs)) continue;

      let target: "en_cours" | "termine" | null = null;
      if (ev.status === "publie") {
        if (nowMs >= endMs) {
          target = "termine";
        } else if (nowMs >= startMs) {
          target = "en_cours";
        }
      } else if (ev.status === "en_cours" && nowMs >= endMs) {
        target = "termine";
      }

      if (!target) continue;

      const fromStatus = ev.status as "publie" | "en_cours";
      const nextVersion = ev.version + 1;
      const updated: EventRow = {
        ...ev,
        status: target,
        version: nextVersion,
        updatedAt: nowIso,
      };

      tx.update(events)
        .set({
          status: target,
          version: nextVersion,
          updatedAt: nowIso,
        })
        .where(eq(events.id, ev.id))
        .run();

      writeSnapshot(tx, updated, nowIso);
      tx.insert(auditLogs)
        .values({
          at: nowIso,
          userId: null,
          action: "event.auto_transition",
          target: `event:${ev.id}`,
          detail: JSON.stringify({
            from: fromStatus,
            to: target,
            version: nextVersion,
          }),
        })
        .run();

      transitioned.push({
        eventId: ev.id,
        from: fromStatus,
        to: target,
        version: nextVersion,
      });
    }

    return transitioned;
  });
}
