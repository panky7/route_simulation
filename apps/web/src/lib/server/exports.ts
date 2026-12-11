import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import QRCode from "qrcode";
import {
  applySignEdits,
  decodePolyline,
  haversineM,
  type AnalysisResult,
  type NetworkBuild,
  type Sign,
  type SignEdit,
} from "@deviation/engine";
import { formatDateFr, formatDateRangeFr, formatTimeFr, t } from "../i18n/index.js";
import { constantTimeEqual } from "./csrf.js";
import type { ClosureRow, EventRow, SignEditRow } from "./db/index.js";

export type ExportType =
  "pdf-a4" | "pdf-a3" | "png" | "geojson" | "signs-pdf" | "signs-csv" | "qr" | "qr-svg" | "qr-png";

export const PRINT_TOKEN_TTL_MS = 5 * 60 * 1000;
const CHATEAU_LANDON_FALLBACK_BBOX: [number, number, number, number] = [
  2.695, 48.144, 2.71, 48.154,
];

/**
 * Creates a short-lived HMAC-SHA256 print token allowing headless Chromium to access `/print/[id]`.
 */
export function createPrintToken(
  eventId: string,
  secret: string,
  ttlMs: number = PRINT_TOKEN_TTL_MS,
  now: Date = new Date(),
): string {
  const exp = String(now.getTime() + ttlMs);
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`print:${eventId}:${exp}`, "utf8")
    .digest("base64url");
  return `${exp}.${sig}`;
}

export function verifyPrintToken(
  eventId: string,
  token: string | null | undefined,
  secret: string,
  now: Date = new Date(),
): boolean {
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const expStr = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expMs = Number.parseInt(expStr, 10);
  if (!Number.isFinite(expMs) || expMs < now.getTime()) {
    return false;
  }
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(`print:${eventId}:${expStr}`, "utf8")
    .digest("base64url");
  return constantTimeEqual(expectedSig, sig);
}

export function formatClosureExceptionsFr(closure: ClosureRow): string[] {
  const list: string[] = [];
  if (closure.excRiverains === 1) list.push(t("closure.exceptions.riverains").toLowerCase());
  if (closure.excSecours === 1) list.push(t("closure.exceptions.secours").toLowerCase());
  if (closure.excBus === 1) list.push(t("closure.exceptions.bus").toLowerCase());
  if (closure.excLivraisons === 1) list.push(t("closure.exceptions.livraisons").toLowerCase());
  return list;
}

export function formatClosureWindowFr(event: EventRow, closure: ClosureRow): string {
  const start = closure.startsAt ?? event.startsAt;
  const end = closure.endsAt ?? event.endsAt;
  return `de ${formatTimeFr(start)} à ${formatTimeFr(end)}`;
}

export function resolveEventSigns(
  analysis: AnalysisResult | null,
  signEditRows: readonly SignEditRow[],
): Sign[] {
  const proposed = analysis?.signs ?? [];
  if (signEditRows.length === 0) return proposed;

  const parsedEdits: SignEdit[] = [];
  for (const row of signEditRows) {
    try {
      const payload = JSON.parse(row.payload) as SignEdit["payload"];
      parsedEdits.push({
        signKey: row.signKey,
        action: row.action,
        payload,
      });
    } catch {
      // skip malformed sign edit
    }
  }

  return applySignEdits(proposed, parsedEdits);
}

export interface GeoJsonFeature {
  type: "Feature";
  geometry: {
    type: "Point" | "LineString";
    coordinates: [number, number] | [number, number][];
  };
  properties: Record<string, string | number | string[] | null>;
}

export interface EventGeoJsonExport {
  type: "FeatureCollection";
  metadata: {
    evenement: string;
    slug: string;
    version: number;
    exporte_le: string;
    attribution: string;
  };
  features: GeoJsonFeature[];
}

function edgeIdsToCoords(
  edgeIds: readonly number[],
  network: NetworkBuild | null,
): [number, number][] {
  if (!network || edgeIds.length === 0) return [];
  const edgeById = new Map(network.edges.map((e) => [e.id, e]));
  const sectionById = new Map(network.sections.map((s) => [s.id, s]));
  const coords: [number, number][] = [];

  for (const edgeId of edgeIds) {
    const edge = edgeById.get(edgeId);
    if (!edge) continue;
    const section = sectionById.get(edge.sectionId);
    if (!section) continue;
    const raw = decodePolyline(section.geometry);
    const ordered = edge.forward ? raw : [...raw].reverse();
    for (const pt of ordered) {
      const prev = coords[coords.length - 1];
      if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) {
        coords.push(pt);
      }
    }
  }
  return coords;
}

export function edgeIdsToStreetNames(
  edgeIds: readonly number[],
  network: NetworkBuild | null,
): string[] {
  if (!network) return [];
  const edgeById = new Map(network.edges.map((e) => [e.id, e]));
  const sectionById = new Map(network.sections.map((s) => [s.id, s]));
  const streets: string[] = [];
  for (const edgeId of edgeIds) {
    const edge = edgeById.get(edgeId);
    if (!edge) continue;
    const name = sectionById.get(edge.sectionId)?.name;
    if (name && streets[streets.length - 1] !== name && !streets.includes(name)) {
      streets.push(name);
    }
  }
  return streets;
}

/**
 * Builds the French-property GeoJSON export (`specs/data-model.md` §8, REQ-EXP-03, REQ-EXP-04).
 */
export function buildEventGeoJson(params: {
  event: EventRow;
  closures: readonly ClosureRow[];
  analysis: AnalysisResult | null;
  signs: readonly Sign[];
  network: NetworkBuild | null;
  exportedAt?: Date;
}): EventGeoJsonExport {
  const exportedIso = (params.exportedAt ?? new Date()).toISOString();
  const features: GeoJsonFeature[] = [];

  for (const closure of params.closures) {
    let coords: [number, number][] = [];
    try {
      const parsed = JSON.parse(closure.geometry) as { coordinates?: [number, number][] };
      if (Array.isArray(parsed.coordinates)) {
        coords = parsed.coordinates;
      }
    } catch {
      coords = [];
    }
    if (coords.length < 2) continue;

    features.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: coords },
      properties: {
        kind: "fermeture",
        rue: closure.label,
        horaires: formatClosureWindowFr(params.event, closure),
        exceptions: formatClosureExceptionsFr(closure),
        sens: closure.direction,
        version: params.event.version,
        exporte_le: exportedIso,
      },
    });
  }

  if (params.analysis) {
    for (const detour of params.analysis.profiles.car.detours) {
      const coords = edgeIdsToCoords(detour.detour, params.network);
      if (coords.length < 2) continue;
      const streets = edgeIdsToStreetNames(detour.detour, params.network);
      features.push({
        type: "Feature",
        geometry: { type: "LineString", coordinates: coords },
        properties: {
          kind: "deviation",
          origine: detour.from,
          destination: detour.to,
          rue: streets.join(", "),
          surcout_m: Math.round(detour.deltaM),
          surcout_min: Math.round((detour.deltaS / 60) * 2) / 2,
          version: params.event.version,
          exporte_le: exportedIso,
        },
      });
    }
  }

  for (const sign of params.signs) {
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [sign.lon, sign.lat] },
      properties: {
        kind: "panneau",
        numero: sign.number,
        type: t(`sign.type.${sign.type}`),
        rue: sign.street,
        libelle: sign.label,
        orientation: Math.round(sign.facingDeg),
        version: params.event.version,
        exporte_le: exportedIso,
      },
    });
  }

  return {
    type: "FeatureCollection",
    metadata: {
      evenement: params.event.name,
      slug: params.event.slug,
      version: params.event.version,
      exporte_le: exportedIso,
      attribution: t("map.attribution"),
    },
    features,
  };
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (/[;"\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Builds the Excel-friendly French signs CSV (`specs/data-model.md` §8, REQ-SIG-04):
 * UTF-8 with BOM (`\uFEFF`), semicolon-separated, columns:
 * `numero;type;rue;libelle;latitude;longitude;orientation`
 */
export function buildSignsCsv(signs: readonly Sign[]): string {
  const header = "numero;type;rue;libelle;latitude;longitude;orientation";
  const rows = signs.map((sign) =>
    [
      escapeCsvCell(sign.number),
      escapeCsvCell(t(`sign.type.${sign.type}`)),
      escapeCsvCell(sign.street),
      escapeCsvCell(sign.label),
      escapeCsvCell(sign.lat.toFixed(6)),
      escapeCsvCell(sign.lon.toFixed(6)),
      escapeCsvCell(Math.round(sign.facingDeg)),
    ].join(";"),
  );
  return `\uFEFF${[header, ...rows].join("\r\n")}\r\n`;
}

function formatIcsUtc(input: Date | string): string {
  const d = input instanceof Date ? input : new Date(input);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

function escapeIcsText(input: string): string {
  return input
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

/**
 * Builds an RFC 5545 `.ics` calendar file for residents (`REQ-PUB-07`).
 */
export function buildEventIcs(event: EventRow, publicUrl: string, now: Date = new Date()): string {
  const descriptionParts = [
    event.description?.trim() ?? "",
    formatDateRangeFr(event.startsAt, event.endsAt),
    `Plus d'informations : ${publicUrl}`,
    t("pub.disclaimer"),
  ].filter((part) => part.length > 0);

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Mairie de Chateau-Landon//Deviation//FR",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-TIMEZONE:Europe/Paris",
    "BEGIN:VEVENT",
    `UID:${event.id}@deviation.chateau-landon.fr`,
    `DTSTAMP:${formatIcsUtc(now)}`,
    `DTSTART:${formatIcsUtc(event.startsAt)}`,
    `DTEND:${formatIcsUtc(event.endsAt)}`,
    `SUMMARY:${escapeIcsText(`${event.name} — ${t("pub.org")}`)}`,
    `DESCRIPTION:${escapeIcsText(descriptionParts.join("\n\n"))}`,
    "LOCATION:Château-Landon\\, 77570\\, France",
    `URL:${publicUrl}`,
    `STATUS:${event.status === "annule" ? "CANCELLED" : "CONFIRMED"}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return `${lines.join("\r\n")}\r\n`;
}

/**
 * Generates an SVG QR code for a public event URL (`REQ-PUB-04`).
 */
export async function generateQrSvg(url: string): Promise<string> {
  return QRCode.toString(url, {
    type: "svg",
    margin: 2,
    width: 320,
    color: {
      dark: "#1E2A36",
      light: "#FFFFFF",
    },
  });
}

/**
 * Generates a PNG QR code buffer for a public event URL (`REQ-PUB-04`).
 */
export async function generateQrPng(url: string): Promise<Buffer> {
  return QRCode.toBuffer(url, {
    type: "png",
    margin: 2,
    width: 512,
    color: {
      dark: "#1E2A36",
      light: "#FFFFFF",
    },
  });
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export interface StaticMapSvgOptions {
  network: NetworkBuild | null;
  closures: readonly ClosureRow[];
  analysis: AnalysisResult | null;
  signs: readonly Sign[];
  width?: number;
  height?: number;
  /** Enables high-contrast greyscale-safe print palette (pure black slate, 2x stripes, 40px chevrons). */
  printMode?: boolean;
  /** Optional center point + span (m) for per-sign mini-map extracts (`REQ-SIG-04`). */
  focusPoint?: [number, number];
  focusSpanM?: number;
}

function computeNiceScaleBar(
  metersPerPx: number,
  targetPx: number,
): { meters: number; px: number; label: string } {
  const rawMeters = metersPerPx * targetPx;
  const steps = [20, 50, 100, 200, 250, 500, 1000, 2000];
  let chosen = steps[0]!;
  for (const step of steps) {
    if (step <= rawMeters * 1.25) {
      chosen = step;
    }
  }
  const px = Math.max(30, Math.round(chosen / metersPerPx));
  const label = chosen >= 1000 ? `${chosen / 1000}\u202Fkm` : `${chosen}\u202Fm`;
  return { meters: chosen, px, label };
}

/**
 * Renders a crisp, deterministic, zero-external-request SVG map of Château-Landon with closures,
 * detours, directional chevrons, numbered sign markers, north arrow, scale bar, and OSM attribution
 * (`REQ-EXP-01`, `REQ-EXP-02`, `REQ-NFR-04`, `REQ-NFR-06`, `REQ-PUB-06`).
 */
export function renderStaticMapSvg(options: StaticMapSvgOptions): string {
  const width = options.width ?? 960;
  const height = options.height ?? 600;
  const printMode = Boolean(options.printMode);

  const closurePolylines: Array<{ coords: [number, number][]; oneway: boolean }> = [];
  for (const c of options.closures) {
    try {
      const parsed = JSON.parse(c.geometry) as { coordinates?: [number, number][] };
      if (Array.isArray(parsed.coordinates) && parsed.coordinates.length >= 2) {
        closurePolylines.push({
          coords: parsed.coordinates,
          oneway: c.direction !== "both",
        });
      }
    } catch {
      // skip invalid geometry
    }
  }

  const detourPolylines: [number, number][][] = [];
  if (options.analysis && options.network) {
    const seen = new Set<string>();
    for (const detour of options.analysis.profiles.car.detours.slice(0, 24)) {
      const key = detour.detour.join(",");
      if (seen.has(key)) continue;
      seen.add(key);
      const coords = edgeIdsToCoords(detour.detour, options.network);
      if (coords.length >= 2) {
        detourPolylines.push(coords);
      }
    }
  }

  // Compute bounding box
  let minLon = Number.POSITIVE_INFINITY;
  let minLat = Number.POSITIVE_INFINITY;
  let maxLon = Number.NEGATIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;

  const extend = (pt: [number, number]): void => {
    if (pt[0] < minLon) minLon = pt[0];
    if (pt[0] > maxLon) maxLon = pt[0];
    if (pt[1] < minLat) minLat = pt[1];
    if (pt[1] > maxLat) maxLat = pt[1];
  };

  if (options.focusPoint) {
    const spanM = options.focusSpanM ?? 180;
    const dLat = spanM / 111_320;
    const dLon = spanM / (111_320 * Math.cos((options.focusPoint[1] * Math.PI) / 180));
    minLon = options.focusPoint[0] - dLon;
    maxLon = options.focusPoint[0] + dLon;
    minLat = options.focusPoint[1] - dLat;
    maxLat = options.focusPoint[1] + dLat;
  } else {
    for (const c of closurePolylines) c.coords.forEach(extend);
    for (const d of detourPolylines) d.forEach(extend);
    for (const s of options.signs) extend([s.lon, s.lat]);

    if (!Number.isFinite(minLon)) {
      [minLon, minLat, maxLon, maxLat] = CHATEAU_LANDON_FALLBACK_BBOX;
    } else {
      // Ensure minimum visible context (~600 m) plus 22% padding
      const padLon = Math.max((maxLon - minLon) * 0.22, 0.004);
      const padLat = Math.max((maxLat - minLat) * 0.22, 0.0025);
      minLon -= padLon;
      maxLon += padLon;
      minLat -= padLat;
      maxLat += padLat;
    }
  }

  const midLat = (minLat + maxLat) / 2;
  const cosLat = Math.cos((midLat * Math.PI) / 180);
  const geoW = Math.max((maxLon - minLon) * cosLat, 1e-5);
  const geoH = Math.max(maxLat - minLat, 1e-5);
  const targetRatio = width / height;
  const currentRatio = geoW / geoH;

  if (currentRatio > targetRatio) {
    const newGeoH = geoW / targetRatio;
    const diff = (newGeoH - geoH) / 2;
    minLat -= diff;
    maxLat += diff;
  } else {
    const newGeoW = geoH * targetRatio;
    const diffLon = (newGeoW - geoW) / (2 * cosLat);
    minLon -= diffLon;
    maxLon += diffLon;
  }

  const project = (pt: [number, number]): [number, number] => {
    const x = ((pt[0] - minLon) / (maxLon - minLon)) * width;
    const y = ((maxLat - pt[1]) / (maxLat - minLat)) * height;
    return [x, y];
  };

  const toPathD = (coords: readonly [number, number][]): string => {
    if (coords.length < 2) return "";
    return coords
      .map((pt, idx) => {
        const [x, y] = project(pt);
        return `${idx === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  };

  // Palette per design.md §3.1 & §5.7 (greyscale-safe print mode)
  const bgColor = printMode ? "#FFFFFF" : "#E8EBE8";
  const slateColor = printMode ? "#000000" : "#1E2A36";
  const localRoadColor = printMode ? "#E6E6E6" : "#F3F5F2";
  const mainRoadCasing = printMode ? "#999999" : "#C9CFCB";
  const mainRoadFill = "#FFFFFF";
  const detourFill = printMode ? "#D9D9D9" : "#FFC400";
  const closureBase = printMode ? "#000000" : "#D3122B";
  const stripeSpacing = printMode ? 6 : 12;
  const chevronStepPx = printMode ? 40 : 60;

  const roadPaths: string[] = [];
  const mainRoadPaths: string[] = [];
  const streetLabels: string[] = [];
  const labeledNames = new Set<string>();

  if (options.network) {
    for (const sec of options.network.sections) {
      const [ax, ay] = sec.ref.a;
      const [bx, by] = sec.ref.b;
      if (
        Math.max(ax, bx) < minLon ||
        Math.min(ax, bx) > maxLon ||
        Math.max(ay, by) < minLat ||
        Math.min(ay, by) > maxLat
      ) {
        continue;
      }
      const coords = decodePolyline(sec.geometry);
      const d = toPathD(coords);
      if (!d) continue;
      const isMajor =
        sec.highway === "primary" ||
        sec.highway === "secondary" ||
        sec.highway === "tertiary" ||
        sec.highway === "trunk";
      if (isMajor) {
        mainRoadPaths.push(d);
      } else {
        roadPaths.push(d);
      }

      if (sec.name && !labeledNames.has(sec.name) && labeledNames.size < 14 && coords.length >= 2) {
        const mid = coords[Math.floor(coords.length / 2)]!;
        const [lx, ly] = project(mid);
        if (lx > 40 && lx < width - 80 && ly > 30 && ly < height - 45) {
          labeledNames.add(sec.name);
          streetLabels.push(
            `<text x="${lx.toFixed(1)}" y="${(ly - 5).toFixed(1)}" font-family="Archivo Variable, Arial, sans-serif" font-size="11" font-weight="600" fill="${printMode ? "#222222" : "#3E4C58"}" stroke="#FFFFFF" stroke-width="2.5" paint-order="stroke">${escapeXml(sec.name)}</text>`,
          );
        }
      }
    }
  }

  // Chevrons along detour polylines (40 px in print mode, 60 px on screen)
  const chevronElements: string[] = [];
  for (const poly of detourPolylines) {
    let accum = chevronStepPx * 0.5;
    for (let i = 0; i < poly.length - 1; i += 1) {
      const [x1, y1] = project(poly[i]!);
      const [x2, y2] = project(poly[i + 1]!);
      const segLen = Math.hypot(x2 - x1, y2 - y1);
      if (segLen < 1) continue;
      const angleDeg = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
      while (accum <= segLen) {
        const tFrac = accum / segLen;
        const cx = x1 + (x2 - x1) * tFrac;
        const cy = y1 + (y2 - y1) * tFrac;
        chevronElements.push(
          `<path d="M-4,-3.5 L2,0 L-4,3.5" fill="none" stroke="${slateColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" transform="translate(${cx.toFixed(1)},${cy.toFixed(1)}) rotate(${angleDeg.toFixed(1)})" />`,
        );
        accum += chevronStepPx;
      }
      accum -= segLen;
    }
  }

  const signElements: string[] = [];
  for (const sign of options.signs) {
    if (sign.lon < minLon || sign.lon > maxLon || sign.lat < minLat || sign.lat > maxLat) {
      continue;
    }
    const [sx, sy] = project([sign.lon, sign.lat]);
    const isBarree = sign.type === "barree";
    const fill = isBarree ? "#FFFFFF" : printMode ? "#E6E6E6" : "#FFC400";
    const stroke = isBarree ? closureBase : slateColor;
    signElements.push(
      `<g transform="translate(${sx.toFixed(1)},${sy.toFixed(1)})">` +
        `<rect x="-11" y="-11" width="22" height="22" rx="4" fill="${fill}" stroke="${stroke}" stroke-width="2.5" />` +
        `<text x="0" y="4" text-anchor="middle" font-family="Archivo Variable, Arial, sans-serif" font-size="11" font-weight="700" fill="${slateColor}">${sign.number}</text>` +
        `</g>`,
    );
  }

  const widthMeters = haversineM(minLon, midLat, maxLon, midLat);
  const scale = computeNiceScaleBar(widthMeters / width, Math.min(120, width * 0.16));

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(t("export.legend"))} — ${escapeXml(t("app.commune"))}">`,
    `<defs>`,
    `<pattern id="closure-stripe-pattern" width="${stripeSpacing}" height="${stripeSpacing}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">`,
    `<rect width="${stripeSpacing}" height="${stripeSpacing}" fill="${closureBase}" />`,
    `<rect width="${stripeSpacing / 2}" height="${stripeSpacing}" fill="#FFFFFF" />`,
    `</pattern>`,
    `</defs>`,
    `<rect width="${width}" height="${height}" fill="${bgColor}" />`,
    // Local streets
    roadPaths.length > 0
      ? `<g fill="none" stroke="${localRoadColor}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">${roadPaths.map((d) => `<path d="${d}" />`).join("")}</g>`
      : "",
    // Major roads casing + fill
    mainRoadPaths.length > 0
      ? `<g fill="none" stroke="${mainRoadCasing}" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round">${mainRoadPaths.map((d) => `<path d="${d}" />`).join("")}</g>` +
        `<g fill="none" stroke="${mainRoadFill}" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round">${mainRoadPaths.map((d) => `<path d="${d}" />`).join("")}</g>`
      : "",
    // Detours (slate casing + yellow/grey fill + directional chevrons)
    detourPolylines.length > 0
      ? `<g class="map-detours" fill="none" stroke-linecap="round" stroke-linejoin="round">` +
        detourPolylines
          .map((poly) => {
            const d = toPathD(poly);
            return (
              `<path d="${d}" stroke="${slateColor}" stroke-width="11" />` +
              `<path d="${d}" stroke="${detourFill}" stroke-width="7" />`
            );
          })
          .join("") +
        chevronElements.join("") +
        `</g>`
      : "",
    // Closures (outer border + 45° striped fill, pattern-distinct in greyscale!)
    closurePolylines.length > 0
      ? `<g class="map-closures" fill="none" stroke-linecap="round" stroke-linejoin="round">` +
        closurePolylines
          .map((c) => {
            const d = toPathD(c.coords);
            const dash = c.oneway ? ' stroke-dasharray="10 6"' : "";
            return (
              `<path d="${d}" stroke="${closureBase}" stroke-width="12"${dash} />` +
              `<path d="${d}" stroke="url(#closure-stripe-pattern)" stroke-width="8"${dash} />`
            );
          })
          .join("") +
        `</g>`
      : "",
    // Street labels & sign markers
    streetLabels.join(""),
    signElements.join(""),
    // Scale bar (bottom-left)
    `<g transform="translate(18,${height - 26})">` +
      `<rect x="-6" y="-14" width="${scale.px + 62}" height="24" rx="4" fill="#FFFFFF" fill-opacity="0.92" stroke="${slateColor}" stroke-width="1" />` +
      `<line x1="0" y1="2" x2="${scale.px}" y2="2" stroke="${slateColor}" stroke-width="2.5" />` +
      `<line x1="0" y1="-3" x2="0" y2="5" stroke="${slateColor}" stroke-width="2" />` +
      `<line x1="${scale.px}" y1="-3" x2="${scale.px}" y2="5" stroke="${slateColor}" stroke-width="2" />` +
      `<text x="${scale.px + 8}" y="5" font-family="Atkinson Hyperlegible Next, Arial, sans-serif" font-size="11" font-weight="600" fill="${slateColor}">${escapeXml(scale.label)}</text>` +
      `</g>`,
    // North arrow (top-right)
    `<g transform="translate(${width - 34},34)">` +
      `<circle cx="0" cy="0" r="18" fill="#FFFFFF" fill-opacity="0.92" stroke="${slateColor}" stroke-width="1.5" />` +
      `<path d="M0,-12 L5,6 L0,2 L-5,6 Z" fill="${slateColor}" />` +
      `<text x="0" y="-14" text-anchor="middle" font-family="Archivo Variable, Arial, sans-serif" font-size="10" font-weight="700" fill="${slateColor}">N</text>` +
      `</g>`,
    // OSM attribution (bottom-right, REQ-NFR-06)
    `<g transform="translate(${width - 14},${height - 14})">` +
      `<rect x="-208" y="-14" width="204" height="18" rx="3" fill="#FFFFFF" fill-opacity="0.92" />` +
      `<text x="-6" y="-1" text-anchor="end" font-family="Atkinson Hyperlegible Next, Arial, sans-serif" font-size="10" fill="${slateColor}">${escapeXml(t("map.attribution"))}</text>` +
      `</g>`,
    `</svg>`,
  ]
    .filter((line) => line.length > 0)
    .join("\n");
}

// Single-concurrency Playwright render queue + version-keyed disk cache
let renderQueueTail: Promise<void> = Promise.resolve();

function enqueueRender<T>(task: () => Promise<T>): Promise<T> {
  const result = renderQueueTail.then(task, task);
  renderQueueTail = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export function getExportCacheDir(): string {
  return path.resolve(process.env.EXPORT_CACHE_DIR ?? "./data/exports");
}

export function getExportCachePath(
  eventId: string,
  version: number,
  exportType: string,
  ext: "pdf" | "png",
  cacheDir: string = getExportCacheDir(),
): string {
  const safeId = eventId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(cacheDir, `${safeId}-v${version}-${exportType}.${ext}`);
}

/**
 * Renders a print page URL or HTML document to PDF using headless Chromium via Playwright
 * (`REQ-EXP-01`, `REQ-EXP-02`, `REQ-SIG-04`), caching output per `(eventId, version, format)`.
 */
export async function renderPdfWithPlaywright(options: {
  url?: string;
  html?: string;
  format: "a4" | "a3" | "signs";
  cachePath?: string;
}): Promise<Buffer> {
  if (options.cachePath && fs.existsSync(options.cachePath)) {
    return fs.readFileSync(options.cachePath);
  }

  return enqueueRender(async () => {
    if (options.cachePath && fs.existsSync(options.cachePath)) {
      return fs.readFileSync(options.cachePath);
    }

    const { chromium } = await import("@playwright/test");
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.emulateMedia({ media: "print" });

      if (options.url) {
        await page.goto(options.url, { waitUntil: "networkidle" });
      } else if (options.html) {
        await page.setContent(options.html, { waitUntil: "load" });
      } else {
        throw new Error("Either url or html is required to render PDF.");
      }

      const pdfBuffer = await page.pdf({
        format: options.format === "a3" ? "A3" : "A4",
        landscape: options.format !== "signs",
        printBackground: true,
        margin: { top: "10mm", right: "10mm", bottom: "10mm", left: "10mm" },
      });

      if (options.cachePath) {
        fs.mkdirSync(path.dirname(options.cachePath), { recursive: true });
        fs.writeFileSync(options.cachePath, pdfBuffer);
      }

      return Buffer.from(pdfBuffer);
    } finally {
      await browser.close();
    }
  });
}

/**
 * Renders an SVG map into a high-resolution PNG (`>= 2400 px` wide per `REQ-EXP-03`, or 1200×630 for OG)
 * using headless Chromium, cached per `(eventId, version, type)`.
 */
export async function renderMapPngWithPlaywright(options: {
  svg: string;
  width?: number;
  height?: number;
  cachePath?: string;
  title?: string;
  subtitle?: string;
}): Promise<Buffer> {
  if (options.cachePath && fs.existsSync(options.cachePath)) {
    return fs.readFileSync(options.cachePath);
  }

  const width = options.width ?? 2400;
  const height = options.height ?? 1600;

  return enqueueRender(async () => {
    if (options.cachePath && fs.existsSync(options.cachePath)) {
      return fs.readFileSync(options.cachePath);
    }

    const { chromium } = await import("@playwright/test");
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width, height } });
      const banner = options.title
        ? `<div style="position:absolute;top:24px;left:24px;background:#FFC400;color:#1E2A36;border-radius:6px;padding:16px 22px;border:3px solid #1E2A36;font-family:Arial,sans-serif;">` +
          `<div style="font-size:28px;font-weight:800;">${escapeXml(options.title)}</div>` +
          (options.subtitle
            ? `<div style="font-size:18px;font-weight:600;margin-top:4px;">${escapeXml(options.subtitle)}</div>`
            : "") +
          `</div>`
        : "";
      const html =
        `<!doctype html><html lang="fr"><body style="margin:0;padding:0;overflow:hidden;background:#E8EBE8;position:relative;width:${width}px;height:${height}px;">` +
        `<div style="width:${width}px;height:${height}px;">${options.svg}</div>${banner}</body></html>`;

      await page.setContent(html, { waitUntil: "load" });
      const pngBuffer = await page.screenshot({ type: "png", fullPage: false });

      if (options.cachePath) {
        fs.mkdirSync(path.dirname(options.cachePath), { recursive: true });
        fs.writeFileSync(options.cachePath, pngBuffer);
      }

      return Buffer.from(pngBuffer);
    } finally {
      await browser.close();
    }
  });
}

/**
 * Formats an event's version + export date stamp (`REQ-EXP-04`).
 */
export function formatExportVersionStamp(version: number, exportedAt: Date = new Date()): string {
  return t("export.version", { v: version, date: formatDateFr(exportedAt) });
}
