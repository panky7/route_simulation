import crypto from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { SectionRef } from "@deviation/engine";
import {
  auditLogs,
  corrections,
  CORRECTION_FIELDS,
  type AppDatabase,
  type CorrectionField,
  type CorrectionRow,
  type CorrectionStatus,
} from "./db/index.js";
import { ApiError } from "./http.js";
import { assertAuthorized, type AuthUser } from "./permissions.js";

export interface CreateCorrectionInput {
  sectionRef: SectionRef;
  field: CorrectionField;
  value: string;
  reason: string;
}

export function listCorrections(
  db: AppDatabase,
  actor: AuthUser | null | undefined,
  status?: CorrectionStatus,
): CorrectionRow[] {
  assertAuthorized(actor, "event.read", { kind: "correction" });
  const rows = db.select().from(corrections).orderBy(desc(corrections.createdAt)).all();
  return status ? rows.filter((r) => r.status === status) : rows;
}

/**
 * Creates a local road-network correction recording author, timestamp and reason (REQ-COR-01, REQ-COR-02).
 */
export function createCorrection(
  db: AppDatabase,
  actor: AuthUser | null | undefined,
  input: CreateCorrectionInput,
  now: Date = new Date(),
): CorrectionRow {
  assertAuthorized(actor, "correction.manage", { kind: "correction" });

  if (!CORRECTION_FIELDS.includes(input.field)) {
    throw new ApiError(
      400,
      "INVALID_FIELD",
      `Champ de correction inconnu : ${String(input.field)}`,
    );
  }
  const value = input.value.trim();
  const reason = input.reason.trim();
  if (value.length === 0) {
    throw new ApiError(400, "VALUE_REQUIRED", "La valeur de la correction est obligatoire.");
  }
  if (reason.length === 0) {
    throw new ApiError(400, "REASON_REQUIRED", "Le motif de la correction est obligatoire.");
  }

  const nowIso = now.toISOString();
  const row: CorrectionRow = {
    id: crypto.randomUUID(),
    sectionRef: JSON.stringify(input.sectionRef),
    field: input.field,
    value,
    reason,
    status: "active",
    createdBy: actor.id,
    createdAt: nowIso,
  };

  db.transaction((tx) => {
    tx.insert(corrections).values(row).run();
    tx.insert(auditLogs)
      .values({
        at: nowIso,
        userId: actor.id,
        action: "correction.create",
        target: `correction:${row.id}`,
        detail: JSON.stringify({ field: row.field, value: row.value, reason: row.reason }),
      })
      .run();
  });

  return row;
}

export function deleteCorrection(
  db: AppDatabase,
  actor: AuthUser | null | undefined,
  correctionId: string,
  now: Date = new Date(),
): { deletedId: string } {
  assertAuthorized(actor, "correction.manage", { kind: "correction", id: correctionId });

  const existing = db.select().from(corrections).where(eq(corrections.id, correctionId)).get();
  if (!existing) {
    throw new ApiError(404, "CORRECTION_NOT_FOUND", "Correction introuvable.");
  }

  const nowIso = now.toISOString();
  db.transaction((tx) => {
    tx.delete(corrections).where(eq(corrections.id, correctionId)).run();
    tx.insert(auditLogs)
      .values({
        at: nowIso,
        userId: actor.id,
        action: "correction.delete",
        target: `correction:${correctionId}`,
        detail: JSON.stringify({ field: existing.field, value: existing.value }),
      })
      .run();
  });

  return { deletedId: correctionId };
}
