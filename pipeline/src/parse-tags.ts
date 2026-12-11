/**
 * OpenStreetMap tag parsing rules implementing specs/data-model.md §3.1, §3.2, and §3.3
 * and specs/requirements.md REQ-NET-02, REQ-NET-03, REQ-NET-04.
 *
 * Every rule explicitly cites its corresponding row in specs/data-model.md §3.
 */

import type { Access, CommuneConfig, EdgeAllow, EdgeLimits, HighwayClass } from "./types.js";

/**
 * Allowed OSM highway values per REQ-NET-02 (base classes and their _link variants).
 */
const HIGHWAY_CLASS_MAP: Readonly<Record<string, HighwayClass>> = {
  motorway: "motorway",
  motorway_link: "motorway",
  trunk: "trunk",
  trunk_link: "trunk",
  primary: "primary",
  primary_link: "primary",
  secondary: "secondary",
  secondary_link: "secondary",
  tertiary: "tertiary",
  tertiary_link: "tertiary",
  unclassified: "unclassified",
  residential: "residential",
  living_street: "living_street",
  service: "service",
};

export function parseHighwayClass(highway: string | undefined): HighwayClass | null {
  if (!highway) return null;
  return HIGHWAY_CLASS_MAP[highway.trim().toLowerCase()] ?? null;
}

export type DirectionParseResult = {
  /** Create a forward edge (way node order) with normal access */
  forward: boolean;
  /** Create a backward edge (reverse way node order) with normal access */
  backward: boolean;
  /** Create a backward edge allowed ONLY for bus (oneway:bus=no / oneway:psv=no on forward oneway) */
  backwardBusOnly: boolean;
  /** Create a forward edge allowed ONLY for bus (oneway:bus=no / oneway:psv=no on reverse oneway) */
  forwardBusOnly: boolean;
  /** True when oneway=reversible or oneway=alternating (none for routing, report as "à vérifier") */
  reversible: boolean;
  /** Human-readable French description for data check report */
  directionNote: string;
};

/**
 * Parse OSM direction tags according to specs/data-model.md §3.1 (Direction).
 */
export function parseDirection(tags: Readonly<Record<string, string>>): DirectionParseResult {
  const oneway = tags["oneway"]?.trim().toLowerCase();
  const junction = tags["junction"]?.trim().toLowerCase();
  const highway = tags["highway"]?.trim().toLowerCase();
  const onewayBus = tags["oneway:bus"]?.trim().toLowerCase();
  const onewayPsv = tags["oneway:psv"]?.trim().toLowerCase();

  // data-model.md §3.1 Row 8: `oneway:bicycle=no` -> ignored (motor vehicles only).
  // Intentionally not inspected for motor vehicle directionality.

  // data-model.md §3.1 Row 5: `oneway=reversible` / `alternating` -> none for routing; listed in data report as "à vérifier".
  if (oneway === "reversible" || oneway === "alternating") {
    return {
      forward: false,
      backward: false,
      backwardBusOnly: false,
      forwardBusOnly: false,
      reversible: true,
      directionNote: `Sens réversible (${oneway}) — à vérifier`,
    };
  }

  let forward = true;
  let backward = true;
  let directionNote = "Double sens";

  if (oneway === "yes" || oneway === "true" || oneway === "1") {
    // data-model.md §3.1 Row 2: `oneway=yes` / `true` / `1` -> forward only.
    forward = true;
    backward = false;
    directionNote = "Sens unique (sens de la voie)";
  } else if (oneway === "-1" || oneway === "reverse") {
    // data-model.md §3.1 Row 3: `oneway=-1` / `reverse` -> backward only.
    forward = false;
    backward = true;
    directionNote = "Sens unique (sens inverse de la voie)";
  } else if (oneway === "no") {
    // data-model.md §3.1 Row 1: no `oneway`, or `oneway=no` -> forward + backward.
    forward = true;
    backward = true;
    directionNote = "Double sens";
  } else if (junction === "roundabout" || junction === "circular") {
    // data-model.md §3.1 Row 4: `junction=roundabout` or `junction=circular` (no `oneway` tag) -> forward only.
    forward = true;
    backward = false;
    directionNote =
      junction === "roundabout"
        ? "Sens unique (giratoire)"
        : "Sens unique (carrefour circulaire)";
  } else if (highway === "motorway" || highway === "motorway_link") {
    // data-model.md §3.1 Row 6: `highway=motorway` / `motorway_link` (no `oneway` tag) -> forward only.
    forward = true;
    backward = false;
    directionNote = "Sens unique (autoroute / bretelle)";
  } else {
    // data-model.md §3.1 Row 1: no `oneway`, or `oneway=no` -> forward + backward.
    forward = true;
    backward = true;
    directionNote = "Double sens";
  }

  // data-model.md §3.1 Row 7: `oneway:bus=no`, `oneway:psv=no` -> adds a backward edge allowed ONLY for `bus`.
  const busContraflow = onewayBus === "no" || onewayPsv === "no";
  const backwardBusOnly = busContraflow && forward && !backward;
  const forwardBusOnly = busContraflow && backward && !forward;

  if (backwardBusOnly || forwardBusOnly) {
    directionNote += " (contresens bus autorisé)";
  }

  return {
    forward,
    backward,
    backwardBusOnly,
    forwardBusOnly,
    reversible: false,
    directionNote,
  };
}

/**
 * Map a single OSM access value for a given profile according to specs/data-model.md §3.2.
 */
function mapAccessValue(rawValue: string, isEmergency: boolean): Access | null {
  const value = rawValue.trim().toLowerCase();

  // data-model.md §3.2 Row 1: `yes`, `permissive`, `designated` -> `yes`.
  if (value === "yes" || value === "permissive" || value === "designated") {
    return "yes";
  }

  // data-model.md §3.2 Row 2: `destination`, `delivery`, `customers` -> `destination` (allowed only as first or last part of a trip).
  if (value === "destination" || value === "delivery" || value === "customers") {
    return "destination";
  }

  // data-model.md §3.2 Row 3: `no`, `private`, `agricultural`, `forestry` -> `no` (for `emergency`, `private` -> `yes`, all others as listed).
  if (value === "private") {
    return isEmergency ? "yes" : "no";
  }
  if (value === "no" || value === "agricultural" || value === "forestry") {
    return "no";
  }

  return null;
}

function resolveProfileAccess(
  tags: Readonly<Record<string, string>>,
  hierarchy: readonly string[],
  isEmergency: boolean,
): Access {
  let resolved: Access = "yes";
  for (const key of hierarchy) {
    const raw = tags[key];
    if (raw === undefined) continue;
    const mapped = mapAccessValue(raw, isEmergency);
    if (mapped !== null) {
      resolved = mapped;
    }
  }
  return resolved;
}

/**
 * Resolve access per profile according to specs/data-model.md §3.2 (Access per profile).
 * Evaluation order, most specific wins: `access` -> `vehicle` -> `motor_vehicle` -> profile-specific tag (`hgv`, `bus`/`psv`, `emergency`).
 */
export function parseAccess(tags: Readonly<Record<string, string>>): EdgeAllow {
  // data-model.md §3.2: evaluation order `access` -> `vehicle` -> `motor_vehicle` -> profile-specific tag
  return {
    car: resolveProfileAccess(tags, ["access", "vehicle", "motor_vehicle", "motorcar"], false),
    hgv: resolveProfileAccess(tags, ["access", "vehicle", "motor_vehicle", "hgv"], false),
    bus: resolveProfileAccess(tags, ["access", "vehicle", "motor_vehicle", "psv", "bus"], false),
    emergency: resolveProfileAccess(
      tags,
      ["access", "vehicle", "motor_vehicle", "emergency"],
      true,
    ),
  };
}

/**
 * Returns true if at least one motor vehicle profile is allowed ("yes" or "destination").
 * Used to filter out completely non-drivable ways per REQ-NET-02.
 */
export function isAnyMotorVehicleAllowed(allow: EdgeAllow): boolean {
  return (
    allow.car !== "no" ||
    allow.hgv !== "no" ||
    allow.bus !== "no" ||
    allow.emergency !== "no"
  );
}

/**
 * Parse a metric length value from OSM tags (metres, decimal comma/dot, "m" suffix, or imperial feet/inches).
 * Handles examples from specs/data-model.md §3.3 Row 1: `"3"`, `"3.5"`, `"3,5"`, `"2.5 m"`, `7'6"`.
 */
export function parseMetres(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Imperial feet and optional inches: e.g. 7'6", 7' 6", 12'0", 7'
  const imperialMatch = /^(\d+(?:[.,]\d+)?)\s*['′]\s*(?:(\d+(?:[.,]\d+)?)\s*(?:["″]|'')?)?$/.exec(
    trimmed,
  );
  if (imperialMatch && imperialMatch[1] !== undefined) {
    const feet = Number.parseFloat(imperialMatch[1].replace(",", "."));
    const inches = imperialMatch[2] ? Number.parseFloat(imperialMatch[2].replace(",", ".")) : 0;
    if (Number.isFinite(feet) && Number.isFinite(inches) && feet >= 0 && inches >= 0) {
      const metres = feet * 0.3048 + inches * 0.0254;
      return Math.round(metres * 1000) / 1000;
    }
  }

  // Metric with optional "m" or "cm" unit: "3", "3.5", "3,5", "2.5 m", "2.5m"
  const metricMatch = /^(\d+(?:[.,]\d+)?)\s*(m|metres|meters|cm)?$/i.exec(trimmed);
  if (metricMatch && metricMatch[1] !== undefined) {
    const val = Number.parseFloat(metricMatch[1].replace(",", "."));
    if (!Number.isFinite(val) || val <= 0) return null;
    const unit = metricMatch[2]?.toLowerCase();
    if (unit === "cm") {
      return Math.round((val / 100) * 1000) / 1000;
    }
    return Math.round(val * 1000) / 1000;
  }

  return null;
}

/**
 * Parse a weight value in tonnes from OSM tags (`maxweight`, `maxweightrating:hgv`).
 * Handles examples from specs/data-model.md §3.3 Row 2: `"19"`, `"7.5 t"`, `"3.5"`, plus `"3,5 t"`, `"3500 kg"`.
 */
export function parseTonnes(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const match = /^(\d+(?:[.,]\d+)?)\s*(t|tonnes|tons|kg)?$/i.exec(trimmed);
  if (!match || match[1] === undefined) return null;
  const val = Number.parseFloat(match[1].replace(",", "."));
  if (!Number.isFinite(val) || val <= 0) return null;

  const unit = match[2]?.toLowerCase();
  if (unit === "kg") {
    return Math.round((val / 1000) * 1000) / 1000;
  }
  return Math.round(val * 1000) / 1000;
}

/**
 * Parse `maxspeed` in km/h according to specs/data-model.md §3.3 Row 6.
 * Handles `"30"`, `"FR:urban"` -> 50, `"FR:rural"` -> 80, `"FR:zone30"` -> 30, `"FR:walk"` -> 20.
 */
export function parseMaxspeed(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // data-model.md §3.3 Row 6: French implicit maxspeed codes
  const normalized = trimmed.toUpperCase();
  if (normalized === "FR:URBAN") return 50;
  if (normalized === "FR:RURAL") return 80;
  if (normalized === "FR:ZONE30" || normalized === "FR:ZONE:30") return 30;
  if (normalized === "FR:WALK" || normalized === "WALK") return 20;
  if (normalized === "FR:MOTORWAY") return 130;
  if (normalized === "FR:TRUNK") return 110;

  // Numeric speed with optional km/h or mph suffix
  const match = /^(\d+(?:[.,]\d+)?)\s*(km\/h|kph|kmh|mph)?$/i.exec(trimmed);
  if (!match || match[1] === undefined) return null;
  const val = Number.parseFloat(match[1].replace(",", "."));
  if (!Number.isFinite(val) || val <= 0) return null;

  const unit = match[2]?.toLowerCase();
  if (unit === "mph") {
    return Math.round(val * 1.60934);
  }
  return Math.round(val);
}

/**
 * Resolve speed and speedSource using `maxspeed` or commune defaults
 * (technical-architecture.md §5.1 and §12).
 */
export function resolveSpeed(
  tags: Readonly<Record<string, string>>,
  highway: HighwayClass,
  inBuiltUpArea: boolean,
  defaultSpeeds: CommuneConfig["defaultSpeeds"],
): { speedKmh: number; speedSource: "maxspeed" | "default" } {
  const parsed = parseMaxspeed(tags["maxspeed"]);
  if (parsed !== null) {
    return { speedKmh: parsed, speedSource: "maxspeed" };
  }

  switch (highway) {
    case "living_street":
      return { speedKmh: defaultSpeeds.living_street, speedSource: "default" };
    case "service":
      return { speedKmh: defaultSpeeds.service, speedSource: "default" };
    case "residential":
      return { speedKmh: defaultSpeeds.residential, speedSource: "default" };
    case "motorway":
    case "trunk":
    case "primary":
    case "secondary":
    case "tertiary":
    case "unclassified":
      return {
        speedKmh: inBuiltUpArea ? defaultSpeeds.urban : defaultSpeeds.rural,
        speedSource: "default",
      };
  }
}

export type LimitsParseResult = {
  limits: EdgeLimits;
  /** Parsed `width` tag (carriageway width hint in metres) when present */
  carriagewayWidthM?: number;
  /** True per data-model.md §3.3 Row 5 when maxwidth is absent and width < 4.5 m */
  hgvWidthHintWarning: boolean;
  /** True per data-model.md §3.3 if any of maxwidth, maxwidth:physical, width, or a width correction is present */
  widthKnown: boolean;
  /** Flagged special maxheight values (default / none / below_default) per data-model.md §3.3 Row 3 */
  flaggedMaxheightValues: { key: string; value: string }[];
};

const SPECIAL_MAXHEIGHT_VALUES = new Set(["default", "none", "below_default"]);

function minDefined(a: number | null, b: number | null): number | undefined {
  if (a !== null && b !== null) return Math.min(a, b);
  if (a !== null) return a;
  if (b !== null) return b;
  return undefined;
}

/**
 * Parse physical and regulatory limits according to specs/data-model.md §3.3 (Limits).
 */
export function parseLimits(
  tags: Readonly<Record<string, string>>,
  hasWidthCorrection = false,
): LimitsParseResult {
  const limits: EdgeLimits = {};
  const flaggedMaxheightValues: { key: string; value: string }[] = [];

  // data-model.md §3.3 Row 1: `maxwidth`, `maxwidth:physical` -> metres ("3", "3.5", "3,5", "2.5 m", 7'6").
  const maxWidth = parseMetres(tags["maxwidth"]);
  const maxWidthPhysical = parseMetres(tags["maxwidth:physical"]);
  const resolvedWidthM = minDefined(maxWidth, maxWidthPhysical);
  if (resolvedWidthM !== undefined) {
    limits.widthM = resolvedWidthM;
  }

  // data-model.md §3.3 Row 2: `maxweight`, `maxweightrating:hgv` -> tonnes ("19", "7.5 t", "3.5").
  const maxWeight = parseTonnes(tags["maxweight"]);
  const maxWeightHgv = parseTonnes(tags["maxweightrating:hgv"]);
  const resolvedWeightT = minDefined(maxWeight, maxWeightHgv);
  if (resolvedWeightT !== undefined) {
    limits.weightT = resolvedWeightT;
  }

  // data-model.md §3.3 Row 3: `maxheight`, `maxheight:physical` -> metres; `default`/`none`/`below_default` -> ignored, flagged.
  const heightKeys = ["maxheight", "maxheight:physical"] as const;
  let parsedHeightA: number | null = null;
  let parsedHeightB: number | null = null;
  for (const key of heightKeys) {
    const raw = tags[key];
    if (raw === undefined) continue;
    const lowered = raw.trim().toLowerCase();
    if (SPECIAL_MAXHEIGHT_VALUES.has(lowered)) {
      flaggedMaxheightValues.push({ key, value: raw.trim() });
      continue;
    }
    const parsed = parseMetres(raw);
    if (key === "maxheight") {
      parsedHeightA = parsed;
    } else {
      parsedHeightB = parsed;
    }
  }
  const resolvedHeightM = minDefined(parsedHeightA, parsedHeightB);
  if (resolvedHeightM !== undefined) {
    limits.heightM = resolvedHeightM;
  }

  // data-model.md §3.3 Row 4: `maxlength` -> metres.
  const maxLength = parseMetres(tags["maxlength"]);
  if (maxLength !== null) {
    limits.lengthM = maxLength;
  }

  // data-model.md §3.3 Row 5: `width` -> metres. Used as a carriageway width hint when `maxwidth` is absent: HGV warning if `width < 4.5`.
  const parsedCarriagewayWidth = parseMetres(tags["width"]);
  const carriagewayWidthM = parsedCarriagewayWidth ?? undefined;
  const hgvWidthHintWarning =
    limits.widthM === undefined && carriagewayWidthM !== undefined && carriagewayWidthM < 4.5;

  // data-model.md §3.3 footer: `widthKnown = true` if any of `maxwidth`, `maxwidth:physical`, `width`, or a width correction is present.
  const widthKnown =
    limits.widthM !== undefined || carriagewayWidthM !== undefined || hasWidthCorrection;

  return {
    limits,
    carriagewayWidthM,
    hgvWidthHintWarning,
    widthKnown,
    flaggedMaxheightValues,
  };
}

/**
 * Extract all `*:conditional` tags for the data report per specs/data-model.md §3.2 note:
 * "Conditional tags (`*:conditional`, e.g. market-day restrictions) are not evaluated in v1.
 * They are listed in the data report so the mairie can decide whether to model them as a correction."
 */
export function extractConditionalTags(
  tags: Readonly<Record<string, string>>,
): { key: string; value: string }[] {
  const result: { key: string; value: string }[] = [];
  for (const [key, value] of Object.entries(tags)) {
    if (key.endsWith(":conditional")) {
      result.push({ key, value });
    }
  }
  return result;
}
