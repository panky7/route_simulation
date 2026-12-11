import crypto from "node:crypto";
import { asc, desc, eq, inArray } from "drizzle-orm";
import {
  haversineM,
  type AnalysisResult,
  type NetworkBuild,
  type Section,
  type SectionRef,
} from "@deviation/engine";
import {
  alertAcks,
  analyses,
  auditLogs,
  closures,
  events,
  eventVersions,
  EVENT_TYPES,
  settings as settingsTable,
  signEdits,
  type AlertAckRow,
  type AnalysisRow,
  type AppDatabase,
  type ClosureDirection,
  type ClosureRow,
  type EventRow,
  type EventStatus,
  type EventType,
  type NewClosureRow,
  type SignEditAction,
  type SignEditRow,
} from "./db/index.js";
import { ApiError } from "./http.js";
import { normalizeFrenchText } from "./network-data.js";
import { assertAuthorized, type AuthUser } from "./permissions.js";
import { WorkflowError } from "./workflow.js";

const OVERLAP_DISTANCE_M = 500;

export interface ClosureInputPayload {
  id?: string;
  sectionRefs: SectionRef[];
  startOffset?: number;
  endOffset?: number;
  direction?: ClosureDirection;
  startsAt?: string | null;
  endsAt?: string | null;
  excRiverains?: boolean;
  excSecours?: boolean;
  excBus?: boolean;
  excLivraisons?: boolean;
  geometry: { type: "LineString"; coordinates: [number, number][] };
  label: string;
}

export interface SignEditInputPayload {
  signKey: string;
  action: SignEditAction;
  payload: Record<string, unknown>;
}

export interface AlertAckInputPayload {
  alertKey: string;
  comment?: string | null;
}

export interface CreateEventInput {
  name?: string;
  type?: EventType;
  organiser?: string | null;
  description?: string | null;
  startsAt?: string;
  endsAt?: string;
  isTemplate?: boolean;
  networkBuildId?: string;
  fromEventId?: string;
}

export interface PatchEventInput {
  version: number;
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
  closures?: ClosureInputPayload[];
  signEdits?: SignEditInputPayload[];
  alertAcks?: AlertAckInputPayload[];
}

export interface OverlapWarning {
  eventId: string;
  slug: string;
  name: string;
  startsAt: string;
  endsAt: string;
  minDistanceM: number;
}

export interface RdWarning {
  refRoute: string;
  streetName: string;
  closureId: string;
}

export interface EventDetailResponse {
  event: EventRow;
  closures: ClosureRow[];
  analysis: AnalysisRow | null;
  signEdits: SignEditRow[];
  alertAcks: AlertAckRow[];
  rdWarnings: RdWarning[];
  overlaps: OverlapWarning[];
}

export interface ListEventsFilter {
  filter?: "upcoming" | "past" | "templates" | "all";
  status?: EventStatus;
  now?: Date;
}

function generateUniqueSlug(db: AppDatabase, name: string, startsAt: string): string {
  const year = /^\d{4}/.exec(startsAt)?.[0] ?? "";
  const base = normalizeFrenchText(name).replace(/\s+/g, "-").slice(0, 64) || "evenement";
  const withYear = year && !base.endsWith(year) ? `${base}-${year}` : base;

  let candidate = withYear;
  let suffix = 2;
  while (db.select({ id: events.id }).from(events).where(eq(events.slug, candidate)).get()) {
    candidate = `${withYear}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

/**
 * Deterministic SHA-256 hash of `(closures, settings, buildId)` used to verify client-submitted
 * analysis results server-side (`technical-architecture.md` §7).
 */
export function computeAnalysisInputHash(
  eventClosures: readonly Pick<
    ClosureRow,
    | "sectionRefs"
    | "startOffset"
    | "endOffset"
    | "direction"
    | "startsAt"
    | "endsAt"
    | "excRiverains"
    | "excSecours"
    | "excBus"
    | "excLivraisons"
  >[],
  settingsRows: readonly { key: string; value: string }[],
  buildId: string,
): string {
  const canonicalClosures = [...eventClosures]
    .map((c) => ({
      sectionRefs: c.sectionRefs,
      startOffset: c.startOffset,
      endOffset: c.endOffset,
      direction: c.direction,
      startsAt: c.startsAt ?? null,
      endsAt: c.endsAt ?? null,
      excRiverains: c.excRiverains,
      excSecours: c.excSecours,
      excBus: c.excBus,
      excLivraisons: c.excLivraisons,
    }))
    .sort((a, b) => a.sectionRefs.localeCompare(b.sectionRefs));

  const canonicalSettings = [...settingsRows]
    .map((s) => ({ key: s.key, value: s.value }))
    .sort((a, b) => a.key.localeCompare(b.key));

  return crypto
    .createHash("sha256")
    .update(JSON.stringify({ buildId, closures: canonicalClosures, settings: canonicalSettings }))
    .digest("hex");
}

function sectionRefMatches(ref: SectionRef, section: Section): boolean {
  const tol = 2e-5;
  const fwd =
    Math.abs(ref.a[0] - section.ref.a[0]) <= tol &&
    Math.abs(ref.a[1] - section.ref.a[1]) <= tol &&
    Math.abs(ref.b[0] - section.ref.b[0]) <= tol &&
    Math.abs(ref.b[1] - section.ref.b[1]) <= tol;
  const rev =
    Math.abs(ref.a[0] - section.ref.b[0]) <= tol &&
    Math.abs(ref.a[1] - section.ref.b[1]) <= tol &&
    Math.abs(ref.b[0] - section.ref.a[0]) <= tol &&
    Math.abs(ref.b[1] - section.ref.a[1]) <= tol;
  return fwd || rev;
}

/**
 * Checks whether any closure touches a route départementale (`ref_route` starting with `"D"`, REQ-EVT-10).
 */
export function detectRouteDepartementale(
  eventClosures: readonly ClosureRow[],
  network: NetworkBuild | null,
): RdWarning[] {
  if (!network || eventClosures.length === 0) return [];
  const rdSections = network.sections.filter(
    (s) => s.ref_route !== null && /^D\s*\d+/i.test(s.ref_route.trim()),
  );
  if (rdSections.length === 0) return [];

  const warnings: RdWarning[] = [];
  const seen = new Set<string>();

  for (const closure of eventClosures) {
    let refs: SectionRef[] = [];
    try {
      refs = JSON.parse(closure.sectionRefs) as SectionRef[];
    } catch {
      continue;
    }

    for (const ref of refs) {
      const matched = rdSections.find((sec) => sectionRefMatches(ref, sec));
      if (matched && matched.ref_route) {
        const key = `${closure.id}:${matched.ref_route}`;
        if (!seen.has(key)) {
          seen.add(key);
          warnings.push({
            refRoute: matched.ref_route,
            streetName: matched.name ?? closure.label,
            closureId: closure.id,
          });
        }
      }
    }
  }

  return warnings;
}

function parseClosureCoords(geometryJson: string): [number, number][] {
  try {
    const parsed = JSON.parse(geometryJson) as { coordinates?: [number, number][] };
    return Array.isArray(parsed.coordinates) ? parsed.coordinates : [];
  } catch {
    return [];
  }
}

function minDistanceBetweenClosuresM(
  aClosures: readonly ClosureRow[],
  bClosures: readonly ClosureRow[],
): number {
  let min = Number.POSITIVE_INFINITY;
  for (const ca of aClosures) {
    const coordsA = parseClosureCoords(ca.geometry);
    for (const cb of bClosures) {
      const coordsB = parseClosureCoords(cb.geometry);
      for (const pa of coordsA) {
        for (const pb of coordsB) {
          const d = haversineM(pa[0], pa[1], pb[0], pb[1]);
          if (d < min) min = d;
        }
      }
    }
  }
  return min;
}

function timeWindowsOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  const a0 = Date.parse(aStart);
  const a1 = Date.parse(aEnd);
  const b0 = Date.parse(bStart);
  const b1 = Date.parse(bEnd);
  if (Number.isNaN(a0) || Number.isNaN(a1) || Number.isNaN(b0) || Number.isNaN(b1)) {
    return false;
  }
  return a0 < b1 && b0 < a1;
}

/**
 * Detects published or active (`publie`/`en_cours`) events overlapping in time and with closures
 * within 500 m (REQ-EVT-11).
 */
export function detectOverlappingEvents(
  db: AppDatabase,
  targetEvent: Pick<EventRow, "id" | "startsAt" | "endsAt">,
  targetClosures: readonly ClosureRow[],
): OverlapWarning[] {
  if (targetClosures.length === 0) return [];

  const candidates = db
    .select()
    .from(events)
    .where(inArray(events.status, ["publie", "en_cours"]))
    .all()
    .filter(
      (ev) =>
        ev.id !== targetEvent.id &&
        timeWindowsOverlap(targetEvent.startsAt, targetEvent.endsAt, ev.startsAt, ev.endsAt),
    );

  const overlaps: OverlapWarning[] = [];
  for (const other of candidates) {
    const otherClosures = db.select().from(closures).where(eq(closures.eventId, other.id)).all();
    const minDist = minDistanceBetweenClosuresM(targetClosures, otherClosures);
    if (minDist <= OVERLAP_DISTANCE_M) {
      overlaps.push({
        eventId: other.id,
        slug: other.slug,
        name: other.name,
        startsAt: other.startsAt,
        endsAt: other.endsAt,
        minDistanceM: Math.round(minDist),
      });
    }
  }

  return overlaps;
}

export function listEvents(
  db: AppDatabase,
  actor: AuthUser | null | undefined,
  options: ListEventsFilter = {},
): EventRow[] {
  assertAuthorized(actor, "event.read", { kind: "event" });

  const all = db.select().from(events).orderBy(desc(events.isTemplate), asc(events.startsAt)).all();

  const nowMs = (options.now ?? new Date()).getTime();

  return all.filter((ev) => {
    if (options.status && ev.status !== options.status) return false;
    if (options.filter === "templates") return ev.isTemplate === 1;
    if (options.filter === "past") {
      return ev.status === "termine" || ev.status === "annule" || Date.parse(ev.endsAt) < nowMs;
    }
    if (options.filter === "upcoming") {
      return ev.status !== "termine" && ev.status !== "annule" && Date.parse(ev.endsAt) >= nowMs;
    }
    return true;
  });
}

/**
 * Creates a new draft event or duplicates an existing event (`fromEventId`), copying its closures,
 * sign edits, and post-event notes (REQ-EVT-01, REQ-EVT-08, REQ-EVT-09, REQ-WF-08).
 */
export function createEvent(
  db: AppDatabase,
  actor: AuthUser | null | undefined,
  input: CreateEventInput,
  options: { now?: Date; defaultBuildId?: string } = {},
): EventDetailResponse {
  assertAuthorized(actor, "event.create", { kind: "event" });

  const now = options.now ?? new Date();
  const nowIso = now.toISOString();

  return db.transaction((tx) => {
    const sourceEvent = input.fromEventId
      ? tx.select().from(events).where(eq(events.id, input.fromEventId)).get()
      : undefined;

    if (input.fromEventId && !sourceEvent) {
      throw new ApiError(
        404,
        "SOURCE_EVENT_NOT_FOUND",
        "Événement source introuvable pour la duplication.",
      );
    }

    const name = (input.name ?? sourceEvent?.name ?? "").trim();
    if (name.length === 0) {
      throw new ApiError(400, "NAME_REQUIRED", "Le nom de l'événement est obligatoire.");
    }

    const type: EventType = input.type ?? sourceEvent?.type ?? "autre";
    if (!EVENT_TYPES.includes(type)) {
      throw new ApiError(400, "INVALID_TYPE", `Type d'événement inconnu : ${String(type)}`);
    }

    const startsAt = input.startsAt ?? sourceEvent?.startsAt ?? "";
    const endsAt = input.endsAt ?? sourceEvent?.endsAt ?? "";
    if (
      !startsAt ||
      !endsAt ||
      Number.isNaN(Date.parse(startsAt)) ||
      Number.isNaN(Date.parse(endsAt))
    ) {
      throw new ApiError(400, "INVALID_DATES", "Les dates de début et de fin sont obligatoires.");
    }
    if (Date.parse(endsAt) <= Date.parse(startsAt)) {
      throw new ApiError(
        400,
        "INVALID_DATE_RANGE",
        "La date de fin doit être postérieure à la date de début.",
      );
    }

    const newId = crypto.randomUUID();
    const slug = generateUniqueSlug(tx as unknown as AppDatabase, name, startsAt);

    const created: EventRow = {
      id: newId,
      slug,
      name,
      type,
      organiser: input.organiser !== undefined ? input.organiser : (sourceEvent?.organiser ?? null),
      description:
        input.description !== undefined ? input.description : (sourceEvent?.description ?? null),
      startsAt,
      endsAt,
      status: "brouillon",
      isTemplate: input.isTemplate ? 1 : 0,
      duplicatedFrom: sourceEvent?.id ?? null,
      arreteNumber: null,
      arreteDate: null,
      notes: sourceEvent?.notes ?? null,
      networkBuildId:
        input.networkBuildId ?? sourceEvent?.networkBuildId ?? options.defaultBuildId ?? "unknown",
      version: 1,
      createdBy: actor.id,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    tx.insert(events).values(created).run();

    const copiedClosures: ClosureRow[] = [];
    const copiedSignEdits: SignEditRow[] = [];

    if (sourceEvent) {
      const sourceClosures = tx
        .select()
        .from(closures)
        .where(eq(closures.eventId, sourceEvent.id))
        .all();

      for (const sc of sourceClosures) {
        const cloned: ClosureRow = {
          ...sc,
          id: crypto.randomUUID(),
          eventId: newId,
          // Reset custom time windows to inherit the duplicated event's new dates
          startsAt: null,
          endsAt: null,
        };
        tx.insert(closures).values(cloned).run();
        copiedClosures.push(cloned);
      }

      const sourceSigns = tx
        .select()
        .from(signEdits)
        .where(eq(signEdits.eventId, sourceEvent.id))
        .all();

      for (const ss of sourceSigns) {
        const clonedSign: SignEditRow = {
          ...ss,
          eventId: newId,
        };
        tx.insert(signEdits).values(clonedSign).run();
        copiedSignEdits.push(clonedSign);
      }
    }

    tx.insert(auditLogs)
      .values({
        at: nowIso,
        userId: actor.id,
        action: sourceEvent ? "event.duplicate" : "event.create",
        target: `event:${newId}`,
        detail: JSON.stringify({
          slug: created.slug,
          duplicatedFrom: sourceEvent?.id ?? null,
        }),
      })
      .run();

    return {
      event: created,
      closures: copiedClosures,
      analysis: null,
      signEdits: copiedSignEdits,
      alertAcks: [],
      rdWarnings: [],
      overlaps: [],
    };
  });
}

export function getEventDetail(
  db: AppDatabase,
  actor: AuthUser | null | undefined,
  eventId: string,
  network: NetworkBuild | null = null,
): EventDetailResponse {
  assertAuthorized(actor, "event.read", { kind: "event", id: eventId });

  const event = db.select().from(events).where(eq(events.id, eventId)).get();
  if (!event) {
    throw new WorkflowError(404, "EVENT_NOT_FOUND", "Événement introuvable.");
  }

  const eventClosures = db.select().from(closures).where(eq(closures.eventId, event.id)).all();
  const analysis = db.select().from(analyses).where(eq(analyses.eventId, event.id)).get() ?? null;
  const eventSignEdits = db.select().from(signEdits).where(eq(signEdits.eventId, event.id)).all();
  const eventAlertAcks = db.select().from(alertAcks).where(eq(alertAcks.eventId, event.id)).all();
  const rdWarnings = detectRouteDepartementale(eventClosures, network);
  const overlaps = detectOverlappingEvents(db, event, eventClosures);

  return {
    event,
    closures: eventClosures,
    analysis,
    signEdits: eventSignEdits,
    alertAcks: eventAlertAcks,
    rdWarnings,
    overlaps,
  };
}

/**
 * Updates event fields, closures, sign edits, and alert acknowledgements with optimistic locking
 * (`version` -> 409 Conflict), blocking-alert ack prevention (REQ-IMP-09), and edit-after-approval
 * reset to `brouillon` (REQ-WF-04).
 */
export function patchEventDetail(
  db: AppDatabase,
  actor: AuthUser | null | undefined,
  eventId: string,
  input: PatchEventInput,
  options: { now?: Date; network?: NetworkBuild | null } = {},
): EventDetailResponse & { resetToDraft: boolean } {
  assertAuthorized(actor, "event.edit", { kind: "event", id: eventId });

  if (typeof input.version !== "number" || !Number.isInteger(input.version)) {
    throw new ApiError(
      400,
      "VERSION_REQUIRED",
      "Le numéro de version est obligatoire pour enregistrer.",
    );
  }

  const now = options.now ?? new Date();
  const nowIso = now.toISOString();

  const txResult = db.transaction((tx) => {
    const existing = tx.select().from(events).where(eq(events.id, eventId)).get();
    if (!existing) {
      throw new WorkflowError(404, "EVENT_NOT_FOUND", "Événement introuvable.");
    }

    if (existing.version !== input.version) {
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

    const substantiveChange =
      input.name !== undefined ||
      input.type !== undefined ||
      input.organiser !== undefined ||
      input.description !== undefined ||
      input.startsAt !== undefined ||
      input.endsAt !== undefined ||
      input.isTemplate !== undefined ||
      input.arreteNumber !== undefined ||
      input.arreteDate !== undefined ||
      input.closures !== undefined ||
      input.signEdits !== undefined ||
      input.alertAcks !== undefined;

    if (existing.status === "termine" && substantiveChange) {
      throw new WorkflowError(
        400,
        "EDIT_NOT_ALLOWED",
        "Seul le retour d'expérience peut être modifié sur un événement terminé.",
      );
    }

    // REQ-IMP-09: blocking alerts cannot be acknowledged
    const existingAnalysis = tx
      .select()
      .from(analyses)
      .where(eq(analyses.eventId, existing.id))
      .get();

    if (input.alertAcks && input.alertAcks.length > 0 && existingAnalysis) {
      let parsedAnalysis: AnalysisResult | null = null;
      try {
        parsedAnalysis = JSON.parse(existingAnalysis.result) as AnalysisResult;
      } catch {
        parsedAnalysis = null;
      }
      if (parsedAnalysis) {
        const blockingKeys = new Set(
          parsedAnalysis.alerts.filter((a) => a.severity === "bloquant").map((a) => a.key),
        );
        for (const ack of input.alertAcks) {
          if (blockingKeys.has(ack.alertKey)) {
            throw new ApiError(
              400,
              "BLOCKING_ALERT_ACK_FORBIDDEN",
              "Une alerte bloquante ne peut pas être marquée comme vérifiée ; elle doit être corrigée.",
            );
          }
        }
      }
    }

    const resetToDraft = existing.status === "valide" && substantiveChange;
    const nextStatus: EventStatus = resetToDraft ? "brouillon" : existing.status;
    const nextVersion = existing.version + 1;

    const updated: EventRow = {
      ...existing,
      name: input.name !== undefined ? input.name.trim() : existing.name,
      type: input.type !== undefined ? input.type : existing.type,
      organiser: input.organiser !== undefined ? input.organiser : existing.organiser,
      description: input.description !== undefined ? input.description : existing.description,
      startsAt: input.startsAt !== undefined ? input.startsAt : existing.startsAt,
      endsAt: input.endsAt !== undefined ? input.endsAt : existing.endsAt,
      isTemplate: input.isTemplate !== undefined ? (input.isTemplate ? 1 : 0) : existing.isTemplate,
      arreteNumber: input.arreteNumber !== undefined ? input.arreteNumber : existing.arreteNumber,
      arreteDate: input.arreteDate !== undefined ? input.arreteDate : existing.arreteDate,
      notes: input.notes !== undefined ? input.notes : existing.notes,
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

    if (input.closures !== undefined) {
      tx.delete(closures).where(eq(closures.eventId, existing.id)).run();
      for (const c of input.closures) {
        const row: NewClosureRow = {
          id: c.id || crypto.randomUUID(),
          eventId: existing.id,
          sectionRefs: JSON.stringify(c.sectionRefs),
          startOffset: c.startOffset ?? 0,
          endOffset: c.endOffset ?? 1,
          direction: c.direction ?? "both",
          startsAt: c.startsAt ?? null,
          endsAt: c.endsAt ?? null,
          excRiverains: c.excRiverains ? 1 : 0,
          excSecours: c.excSecours === false ? 0 : 1,
          excBus: c.excBus ? 1 : 0,
          excLivraisons: c.excLivraisons ? 1 : 0,
          geometry: JSON.stringify(c.geometry),
          label: c.label,
        };
        tx.insert(closures).values(row).run();
      }
    }

    if (input.signEdits !== undefined) {
      tx.delete(signEdits).where(eq(signEdits.eventId, existing.id)).run();
      for (const se of input.signEdits) {
        tx.insert(signEdits)
          .values({
            eventId: existing.id,
            signKey: se.signKey,
            action: se.action,
            payload: JSON.stringify(se.payload),
          })
          .run();
      }
    }

    if (input.alertAcks !== undefined) {
      tx.delete(alertAcks).where(eq(alertAcks.eventId, existing.id)).run();
      for (const ack of input.alertAcks) {
        tx.insert(alertAcks)
          .values({
            eventId: existing.id,
            alertKey: ack.alertKey,
            comment: ack.comment ?? null,
            userId: actor.id,
            at: nowIso,
          })
          .run();
      }
    }

    const currentClosures = tx
      .select()
      .from(closures)
      .where(eq(closures.eventId, existing.id))
      .all();
    const currentSignEdits = tx
      .select()
      .from(signEdits)
      .where(eq(signEdits.eventId, existing.id))
      .all();
    const currentAlertAcks = tx
      .select()
      .from(alertAcks)
      .where(eq(alertAcks.eventId, existing.id))
      .all();

    if (resetToDraft) {
      tx.insert(eventVersions)
        .values({
          eventId: existing.id,
          version: nextVersion,
          snapshot: JSON.stringify({
            event: updated,
            closures: currentClosures,
            signEdits: currentSignEdits,
            alertAcks: currentAlertAcks,
          }),
          status: "brouillon",
          at: nowIso,
        })
        .run();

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
      closures: currentClosures,
      analysis: existingAnalysis ?? null,
      signEdits: currentSignEdits,
      alertAcks: currentAlertAcks,
      resetToDraft,
    };
  });

  const rdWarnings = detectRouteDepartementale(txResult.closures, options.network ?? null);
  const overlaps = detectOverlappingEvents(db, txResult.event, txResult.closures);

  return {
    ...txResult,
    rdWarnings,
    overlaps,
  };
}

export interface SaveAnalysisInput {
  buildId: string;
  inputHash?: string;
  result: AnalysisResult;
}

/**
 * Stores a browser-computed `AnalysisResult` after verifying its `inputHash` server-side
 * against the event's persisted closures, settings, and buildId (`technical-architecture.md` §7).
 */
export function saveEventAnalysis(
  db: AppDatabase,
  actor: AuthUser | null | undefined,
  eventId: string,
  input: SaveAnalysisInput,
  now: Date = new Date(),
): AnalysisRow {
  assertAuthorized(actor, "event.edit", { kind: "event", id: eventId });

  const event = db.select().from(events).where(eq(events.id, eventId)).get();
  if (!event) {
    throw new WorkflowError(404, "EVENT_NOT_FOUND", "Événement introuvable.");
  }

  const eventClosures = db.select().from(closures).where(eq(closures.eventId, event.id)).all();
  const currentSettings = db.select().from(settingsTable).all();
  const expectedHash = computeAnalysisInputHash(eventClosures, currentSettings, input.buildId);
  const providedHash = input.inputHash ?? input.result.inputHash;

  if (providedHash && providedHash !== expectedHash) {
    throw new ApiError(
      409,
      "ANALYSIS_HASH_MISMATCH",
      "Les données de l'événement ont changé depuis ce calcul. Relancez le calcul des déviations.",
    );
  }

  const nowIso = now.toISOString();
  const row: AnalysisRow = {
    eventId: event.id,
    eventVersion: event.version,
    buildId: input.buildId,
    inputHash: expectedHash,
    result: JSON.stringify({ ...input.result, buildId: input.buildId, inputHash: expectedHash }),
    computedAt: nowIso,
  };

  db.insert(analyses)
    .values(row)
    .onConflictDoUpdate({
      target: analyses.eventId,
      set: {
        eventVersion: row.eventVersion,
        buildId: row.buildId,
        inputHash: row.inputHash,
        result: row.result,
        computedAt: row.computedAt,
      },
    })
    .run();

  db.update(events).set({ networkBuildId: input.buildId }).where(eq(events.id, event.id)).run();

  return row;
}
