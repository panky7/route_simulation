import { asc } from "drizzle-orm";
import {
  auditLogs,
  gatewayEdits,
  placesMairie,
  settings,
  type AppDatabase,
  type GatewayEditRow,
  type PlaceMairieRow,
} from "./db/index.js";
import { assertAuthorized, type AuthUser } from "./permissions.js";

export interface SettingsPayload {
  settings: Record<string, unknown>;
  placesMairie: PlaceMairieRow[];
  gatewayEdits: GatewayEditRow[];
}

export interface UpdateSettingsInput {
  settings?: Record<string, unknown>;
  placesMairie?: PlaceMairieRow[];
  gatewayEdits?: GatewayEditRow[];
}

export function getAdminSettings(
  db: AppDatabase,
  actor: AuthUser | null | undefined,
): SettingsPayload {
  assertAuthorized(actor, "settings.manage", { kind: "settings" });

  const rows = db.select().from(settings).orderBy(asc(settings.key)).all();
  const parsed: Record<string, unknown> = {};
  for (const row of rows) {
    try {
      parsed[row.key] = JSON.parse(row.value) as unknown;
    } catch {
      parsed[row.key] = row.value;
    }
  }

  const places = db.select().from(placesMairie).orderBy(asc(placesMairie.name)).all();
  const gateways = db.select().from(gatewayEdits).orderBy(asc(gatewayEdits.gatewayId)).all();

  return {
    settings: parsed,
    placesMairie: places,
    gatewayEdits: gateways,
  };
}

/**
 * Updates commune settings, mairie-managed sensitive places, and gateway overrides (REQ-NET-11).
 * Restricted to `admin` role.
 */
export function updateAdminSettings(
  db: AppDatabase,
  actor: AuthUser | null | undefined,
  input: UpdateSettingsInput,
  now: Date = new Date(),
): SettingsPayload {
  assertAuthorized(actor, "settings.manage", { kind: "settings" });

  const nowIso = now.toISOString();
  db.transaction((tx) => {
    if (input.settings) {
      for (const [key, value] of Object.entries(input.settings)) {
        const serialized = JSON.stringify(value);
        tx.insert(settings)
          .values({ key, value: serialized })
          .onConflictDoUpdate({
            target: settings.key,
            set: { value: serialized },
          })
          .run();
      }
    }

    if (input.placesMairie !== undefined) {
      tx.delete(placesMairie).run();
      for (const place of input.placesMairie) {
        tx.insert(placesMairie)
          .values({
            id: place.id,
            kind: place.kind,
            name: place.name.trim(),
            lon: place.lon,
            lat: place.lat,
          })
          .run();
      }
    }

    if (input.gatewayEdits !== undefined) {
      tx.delete(gatewayEdits).run();
      for (const gw of input.gatewayEdits) {
        tx.insert(gatewayEdits)
          .values({
            gatewayId: gw.gatewayId,
            name: gw.name ?? null,
            weight: gw.weight ?? null,
            enabled: gw.enabled ?? null,
          })
          .run();
      }
    }

    tx.insert(auditLogs)
      .values({
        at: nowIso,
        userId: actor.id,
        action: "settings.update",
        target: "settings:commune",
        detail: JSON.stringify({
          keys: input.settings ? Object.keys(input.settings) : [],
          placesCount: input.placesMairie?.length,
          gatewayEditsCount: input.gatewayEdits?.length,
        }),
      })
      .run();
  });

  return getAdminSettings(db, actor);
}
