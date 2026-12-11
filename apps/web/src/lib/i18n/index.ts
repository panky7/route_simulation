import frJson from "./fr.json";

export const NNBSP = "\u202F";
export const TIME_ZONE = "Europe/Paris";

export type TranslationKey = keyof typeof frJson;
export type TranslationParams = Record<string, string | number>;

export const EVENT_STATUSES = [
  "brouillon",
  "a_valider",
  "valide",
  "publie",
  "en_cours",
  "termine",
  "annule",
] as const;

export type EventStatus = (typeof EVENT_STATUSES)[number];

export const EVENT_TYPES = [
  "marche",
  "brocante",
  "fete",
  "course_defile",
  "ceremonie",
  "travaux",
  "autre",
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

const PLACEHOLDER_RE = /\{([a-zA-Z0-9_]+)\}/g;

const PARIS_LONG_FORMATTER = new Intl.DateTimeFormat("fr-FR", {
  timeZone: TIME_ZONE,
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hourCycle: "h23",
});

const PARIS_MONTH_NUM_FORMATTER = new Intl.DateTimeFormat("fr-FR", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

const PARIS_SHORT_FORMATTER = new Intl.DateTimeFormat("fr-FR", {
  timeZone: TIME_ZONE,
  weekday: "short",
  day: "numeric",
  month: "short",
});

interface ParisDateParts {
  weekday: string;
  day: number;
  month: string;
  monthNum: number;
  year: number;
  hour: number;
  minute: number;
}

function toDate(input: Date | string | number): Date {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) {
    throw new RangeError(`Date invalide : ${String(input)}`);
  }
  return d;
}

function getParisParts(date: Date): ParisDateParts {
  const longParts = PARIS_LONG_FORMATTER.formatToParts(date);
  const numParts = PARIS_MONTH_NUM_FORMATTER.formatToParts(date);

  const pick = (parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string => {
    const found = parts.find((p) => p.type === type);
    return found ? found.value : "";
  };

  return {
    weekday: pick(longParts, "weekday").toLocaleLowerCase("fr-FR"),
    day: Number.parseInt(pick(longParts, "day"), 10),
    month: pick(longParts, "month").toLocaleLowerCase("fr-FR"),
    monthNum: Number.parseInt(pick(numParts, "month"), 10),
    year: Number.parseInt(pick(longParts, "year"), 10),
    hour: Number.parseInt(pick(longParts, "hour"), 10) % 24,
    minute: Number.parseInt(pick(longParts, "minute"), 10),
  };
}

/**
 * Looks up a French UI string from `fr.json` and interpolates `{param}` tokens.
 * All user-facing strings MUST go through `t()` (REQ-NFR-01).
 */
export function t(key: TranslationKey, params?: TranslationParams): string {
  const template: string = frJson[key];
  if (!params) return template;

  return template.replace(PLACEHOLDER_RE, (fullMatch, name: string) => {
    if (Object.prototype.hasOwnProperty.call(params, name)) {
      const value = params[name];
      if (value !== undefined) {
        return String(value);
      }
    }
    return fullMatch;
  });
}

/**
 * Returns the full French dictionary (read-only).
 */
export const fr: Readonly<Record<TranslationKey, string>> = frJson;

/**
 * Formats a time in Europe/Paris using French typography (REQ-NFR-08, content-fr.md §11):
 * - On the hour: `"7\u202Fh"`
 * - With minutes: `"7\u202Fh\u202F30"`
 */
export function formatTimeFr(input: Date | string | number): string {
  const parts = getParisParts(toDate(input));
  if (parts.minute === 0) {
    return `${parts.hour}${NNBSP}h`;
  }
  const mm = String(parts.minute).padStart(2, "0");
  return `${parts.hour}${NNBSP}h${NNBSP}${mm}`;
}

/**
 * Formats a full French calendar date in Europe/Paris: `"12 avril 2027"`.
 */
export function formatDateFr(input: Date | string | number): string {
  const parts = getParisParts(toDate(input));
  return `${parts.day} ${parts.month} ${parts.year}`;
}

/**
 * Formats a single-day event window in Europe/Paris (content-fr.md §11):
 * `"samedi 12 avril 2027, 6\u202Fh – 19\u202Fh"`
 */
export function formatSingleDayFr(
  start: Date | string | number,
  end: Date | string | number,
): string {
  const startDate = toDate(start);
  const endDate = toDate(end);
  const s = getParisParts(startDate);
  return `${s.weekday} ${s.day} ${s.month} ${s.year}, ${formatTimeFr(startDate)} – ${formatTimeFr(endDate)}`;
}

/**
 * Formats a date range in Europe/Paris (content-fr.md §11):
 * - Same day: `"samedi 12 avril 2027, 6\u202Fh – 19\u202Fh"`
 * - Multiple days (same month): `"du vendredi 13 au dimanche 15 juin 2027"`
 * - Multiple days (different months): `"du vendredi 30 mai au dimanche 1 juin 2027"`
 * - Multiple days (different years): `"du jeudi 31 décembre 2026 au vendredi 1 janvier 2027"`
 */
export function formatDateRangeFr(
  start: Date | string | number,
  end: Date | string | number,
): string {
  const startDate = toDate(start);
  const endDate = toDate(end);
  const s = getParisParts(startDate);
  const e = getParisParts(endDate);

  if (s.year === e.year && s.monthNum === e.monthNum && s.day === e.day) {
    return formatSingleDayFr(startDate, endDate);
  }

  if (s.year === e.year && s.monthNum === e.monthNum) {
    return `du ${s.weekday} ${s.day} au ${e.weekday} ${e.day} ${e.month} ${e.year}`;
  }

  if (s.year === e.year) {
    return `du ${s.weekday} ${s.day} ${s.month} au ${e.weekday} ${e.day} ${e.month} ${e.year}`;
  }

  return `du ${s.weekday} ${s.day} ${s.month} ${s.year} au ${e.weekday} ${e.day} ${e.month} ${e.year}`;
}

/**
 * Formats a short French date for list rows and date chips (content-fr.md §11):
 * `"sam. 12 avr."`
 */
export function formatShortDateFr(input: Date | string | number): string {
  const parts = PARIS_SHORT_FORMATTER.formatToParts(toDate(input));
  const pick = (type: Intl.DateTimeFormatPartTypes): string => {
    const found = parts.find((p) => p.type === type);
    return found ? found.value.trim().toLocaleLowerCase("fr-FR") : "";
  };
  return `${pick("weekday")} ${pick("day")} ${pick("month")}`;
}

/**
 * Formats a distance in metres using French conventions (content-fr.md §11):
 * - < 1 km: `"650\u202Fm"`
 * - >= 1 km: `"1,4\u202Fkm"` (comma decimal, 1 decimal place, narrow NBSP before unit)
 */
export function formatDistanceFr(meters: number): string {
  if (!Number.isFinite(meters)) {
    throw new RangeError(`Distance invalide : ${String(meters)}`);
  }
  const roundedMeters = Math.round(meters);
  if (Math.abs(roundedMeters) < 1000) {
    return `${roundedMeters}${NNBSP}m`;
  }
  const km = meters / 1000;
  const formatted = km.toFixed(1).replace(".", ",");
  return `${formatted}${NNBSP}km`;
}

/**
 * Formats an added travel time in seconds, rounded to the nearest 0.5 min (content-fr.md §11):
 * - 180 s -> `"+ 3\u202Fmin"`
 * - 90 s -> `"+ 1,5\u202Fmin"`
 */
export function formatAddedTimeFr(seconds: number): string {
  if (!Number.isFinite(seconds)) {
    throw new RangeError(`Durée invalide : ${String(seconds)}`);
  }
  const halfMinutes = Math.round((seconds / 60) * 2) / 2;
  const normalized = Object.is(halfMinutes, -0) ? 0 : halfMinutes;
  const sign = normalized < 0 ? "−" : "+";
  const abs = Math.abs(normalized);
  const formatted = Number.isInteger(abs) ? String(abs) : abs.toFixed(1).replace(".", ",");
  return `${sign} ${formatted}${NNBSP}min`;
}
