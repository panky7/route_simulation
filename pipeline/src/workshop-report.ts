/**
 * T-05: Generate the printable French data check workshop pack (HTML, Markdown, GeoJSON)
 * from the real built Château-Landon network, addresses, places, gateways, and commune config.
 *
 * Styled with specs/design.md §3 tokens, greyscale-safe for A4 office printing, zero external requests.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePolyline } from "./geo.js";
import type {
  Bbox,
  CommuneBoundaryGeoJson,
  CommuneConfig,
  Gateway,
  HighwayClass,
  LimitReportEntry,
  NetworkBuild,
  OneWayReportEntry,
  PipelineReport,
  Place,
  PlaceKind,
} from "./types.js";

const NBSP = "\u202F";

const HIGHWAY_LABELS_FR: Readonly<Record<HighwayClass, string>> = {
  motorway: "Autoroute",
  trunk: "Voie rapide",
  primary: "Route principale",
  secondary: "Route secondaire",
  tertiary: "Route tertiaire",
  unclassified: "Route communale",
  residential: "Rue résidentielle",
  living_street: "Zone de rencontre",
  service: "Voie d'accès",
};

const PLACE_KIND_LABELS_FR: Readonly<Record<PlaceKind, string>> = {
  ecole: "École",
  ehpad: "EHPAD",
  medecin: "Cabinet médical",
  pharmacie: "Pharmacie",
  arret_bus: "Arrêt de bus",
  mairie: "Mairie",
  autre: "Autre",
};

export type ConfigPlaceholderItem = {
  field: string;
  label: string;
  currentValue: string;
  question: string;
};

export type WorkshopPackInput = {
  config: CommuneConfig;
  network: NetworkBuild;
  report: PipelineReport;
  places: Place[];
  gateways: Gateway[];
  communeBoundary?: CommuneBoundaryGeoJson;
};

export type WorkshopPackOutputs = {
  html: string;
  markdown: string;
  geojson: string;
  placeholders: ConfigPlaceholderItem[];
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatFrenchDecimal(value: number, decimals = 1): string {
  return value.toFixed(decimals).replace(".", ",");
}

function formatDistanceFr(metres: number): string {
  if (metres >= 1000) {
    return `${formatFrenchDecimal(metres / 1000, 1)}${NBSP}km`;
  }
  return `${Math.round(metres)}${NBSP}m`;
}

function formatDateFr(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(d);
}

function formatStreetLabel(name: string | null, refRoute: string | null): string {
  if (name && refRoute) return `${name} (${refRoute})`;
  if (name) return name;
  if (refRoute) return refRoute;
  return "Voie sans nom";
}

function formatLimitsSummary(entry: LimitReportEntry): string {
  const parts: string[] = [];
  if (entry.limits.weightT !== undefined) {
    parts.push(`Poids max.${NBSP}${formatFrenchDecimal(entry.limits.weightT, 1)}${NBSP}t`);
  }
  if (entry.limits.widthM !== undefined) {
    parts.push(`Largeur max.${NBSP}${formatFrenchDecimal(entry.limits.widthM, 1)}${NBSP}m`);
  } else if (entry.carriagewayWidthM !== undefined && entry.carriagewayWidthM < 4.5) {
    parts.push(
      `Chaussée étroite${NBSP}(${formatFrenchDecimal(entry.carriagewayWidthM, 1)}${NBSP}m)`,
    );
  }
  if (entry.limits.heightM !== undefined) {
    parts.push(`Hauteur max.${NBSP}${formatFrenchDecimal(entry.limits.heightM, 1)}${NBSP}m`);
  }
  if (entry.limits.lengthM !== undefined) {
    parts.push(`Longueur max.${NBSP}${formatFrenchDecimal(entry.limits.lengthM, 1)}${NBSP}m`);
  }
  if (entry.hgvAccess === "no") {
    parts.push("Interdit aux poids lourds");
  } else if (entry.hgvAccess === "destination") {
    parts.push("Poids lourds sauf desserte locale");
  }
  return parts.join(" · ");
}

/**
 * Inspect `config/commune.json` for `TO_CONFIRM` or unconfirmed placeholder values.
 */
export function collectConfigPlaceholders(config: CommuneConfig): ConfigPlaceholderItem[] {
  const items: ConfigPlaceholderItem[] = [];

  if (config.insee === "TO_CONFIRM" || !config.insee.trim()) {
    items.push({
      field: "insee",
      label: "Code INSEE de la commune",
      currentValue: config.insee || "(vide)",
      question: "Confirmer le code INSEE officiel de la commune.",
    });
  }

  if (config.emergency.stationName === "TO_CONFIRM" || !config.emergency.stationName.trim()) {
    items.push({
      field: "emergency.stationName",
      label: "Centre de secours de référence",
      currentValue: config.emergency.stationName,
      question:
        "Quel centre d'incendie et de secours (CIS) intervient en premier appel sur la commune ?",
    });
  }

  const [lat, lon] = config.emergency.stationLatLon;
  if (lat === 0 && lon === 0) {
    items.push({
      field: "emergency.stationLatLon",
      label: "Localisation du centre de secours",
      currentValue: "[0, 0] (à renseigner)",
      question: "Confirmer l'adresse exacte du centre de secours pour calculer les temps d'accès.",
    });
  }

  if (config.publicContact.phone === "TO_CONFIRM" || !config.publicContact.phone.trim()) {
    items.push({
      field: "publicContact.phone",
      label: "Numéro de téléphone public de la mairie",
      currentValue: config.publicContact.phone,
      question: "Quel numéro afficher sur la page publique pour les questions des habitants ?",
    });
  }

  if (config.builtUpArea === null || config.builtUpArea === undefined) {
    items.push({
      field: "builtUpArea",
      label: "Périmètre d'agglomération (limitation à 50 km/h) et zones 30",
      currentValue: "Automatique (zones résidentielles)",
      question:
        "Confirmer les entrées d'agglomération (panneaux d'entrée de ville) et les rues en zone 30.",
    });
  }

  // Always check any extra string properties marked TO_CONFIRM (e.g. zone30Notes)
  const record = config as unknown as Record<string, unknown>;
  for (const [key, val] of Object.entries(record)) {
    if (typeof val === "string" && val.includes("TO_CONFIRM") && key !== "insee") {
      if (key === "zone30Notes") {
        items.push({
          field: key,
          label: "Zones 30 locales et vitesses par défaut",
          currentValue: val,
          question:
            "Quelles rues ou quels quartiers sont actuellement limités à 30 km/h (hors vitesses déjà présentes dans OpenStreetMap) ?",
        });
      } else {
        items.push({
          field: key,
          label: `Paramètre « ${key} »`,
          currentValue: val,
          question: "Valeur à confirmer avec la mairie lors de l'atelier.",
        });
      }
    }
  }

  return items;
}

/**
 * Render an inline greyscale-safe SVG overview map of Château-Landon showing:
 * - Commune boundary polygon
 * - Road network inside the commune
 * - One-way streets (highlighted slate/blue with direction arrows)
 * - Streets with weight/width/height/HGV limits (dashed red/dark)
 * - Unsnapped BAN addresses (red hollow circles)
 */
export function renderOverviewSvgMap(input: WorkshopPackInput): string {
  const { network, report, communeBoundary } = input;
  const width = 760;
  const height = 460;
  const pad = 26;

  // Determine map extent: use commune bbox if available, else network bbox
  const bbox: Bbox = communeBoundary?.properties.bbox ?? network.bbox;
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const cosLat = Math.max(0.2, Math.cos(midLatRad));

  const spanX = Math.max(1e-5, (maxLon - minLon) * cosLat);
  const spanY = Math.max(1e-5, maxLat - minLat);
  const scale = Math.min((width - 2 * pad) / spanX, (height - 2 * pad) / spanY);

  const offsetX = (width - spanX * scale) / 2;
  const offsetY = (height - spanY * scale) / 2;

  const project = (lon: number, lat: number): [number, number] => {
    const x = offsetX + (lon - minLon) * cosLat * scale;
    const y = height - (offsetY + (lat - minLat) * scale);
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  };

  const ringToPath = (ring: readonly [number, number][]): string => {
    if (ring.length === 0) return "";
    return (
      ring
        .map(([lon, lat], idx) => {
          const [x, y] = project(lon, lat);
          return `${idx === 0 ? "M" : "L"}${x} ${y}`;
        })
        .join(" ") + " Z"
    );
  };

  const lineToPath = (coords: readonly [number, number][]): string => {
    if (coords.length < 2) return "";
    return coords
      .map(([lon, lat], idx) => {
        const [x, y] = project(lon, lat);
        return `${idx === 0 ? "M" : "L"}${x} ${y}`;
      })
      .join(" ");
  };

  // Commune boundary paths
  const boundaryPaths: string[] = [];
  if (communeBoundary) {
    if (communeBoundary.geometry.type === "Polygon") {
      for (const ring of communeBoundary.geometry.coordinates) {
        boundaryPaths.push(ringToPath(ring));
      }
    } else {
      for (const poly of communeBoundary.geometry.coordinates) {
        for (const ring of poly) {
          boundaryPaths.push(ringToPath(ring));
        }
      }
    }
  }

  // Base roads inside commune (and immediately adjacent)
  const baseRoadPaths: string[] = [];
  for (const sec of network.sections) {
    if (!sec.inCommune) continue;
    const coords = decodePolyline(sec.geometry, 6);
    const d = lineToPath(coords);
    if (d) baseRoadPaths.push(d);
  }

  // Highlighted one-way streets in commune
  const oneWayPaths: string[] = [];
  for (const ow of report.oneWayStreets) {
    if (!ow.inCommune) continue;
    const coords = decodePolyline(ow.geometry, 6);
    const d = lineToPath(coords);
    if (d) oneWayPaths.push(d);
  }

  // Highlighted limited streets in commune
  const limitPaths: string[] = [];
  for (const lim of report.limitedStreets) {
    if (!lim.inCommune) continue;
    const coords = decodePolyline(lim.geometry, 6);
    const d = lineToPath(coords);
    if (d) limitPaths.push(d);
  }

  // Unsnapped address markers
  const unsnappedCircles = report.unsnappedAddresses
    .map((addr) => {
      const [cx, cy] = project(addr.lon, addr.lat);
      return `<circle cx="${cx}" cy="${cy}" r="4.5" fill="#F8F9F7" stroke="#D3122B" stroke-width="2" />`;
    })
    .join("");

  // Scale bar (~1 km or 500 m depending on extent)
  const metresPerPx = 111_320 / scale;
  const targetBarM = metresPerPx * 110 >= 1000 ? 1000 : metresPerPx * 110 >= 500 ? 500 : 200;
  const barPx = Math.round(targetBarM / metresPerPx);
  const barLabel = targetBarM >= 1000 ? "1 km" : `${targetBarM} m`;

  return `<svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Carte récapitulative des sens uniques, restrictions et adresses non rattachées à ${escapeHtml(input.config.name)}" class="overview-map">
  <defs>
    <marker id="ow-arrow" viewBox="0 0 8 8" refX="5" refY="4" markerWidth="5" markerHeight="5" orient="auto">
      <path d="M 0 1 L 7 4 L 0 7 z" fill="#2D6A86" />
    </marker>
  </defs>
  <rect x="0" y="0" width="${width}" height="${height}" fill="#E8EBE8" />
  <g class="layer-boundary">
    ${boundaryPaths
      .map(
        (d) =>
          `<path d="${d}" fill="#F8F9F7" fill-opacity="0.72" stroke="#4A5664" stroke-width="1.5" stroke-dasharray="6 4" />`,
      )
      .join("\n    ")}
  </g>
  <g class="layer-roads" fill="none" stroke="#AEB6B0" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round">
    ${baseRoadPaths.map((d) => `<path d="${d}" />`).join("\n    ")}
  </g>
  <g class="layer-limits" fill="none" stroke="#D3122B" stroke-width="3" stroke-dasharray="6 3" stroke-linecap="round">
    ${limitPaths.map((d) => `<path d="${d}" />`).join("\n    ")}
  </g>
  <g class="layer-oneway" fill="none" stroke="#2D6A86" stroke-width="2.4" stroke-linecap="round" marker-mid="url(#ow-arrow)" marker-end="url(#ow-arrow)">
    ${oneWayPaths.map((d) => `<path d="${d}" />`).join("\n    ")}
  </g>
  <g class="layer-unsnapped">
    ${unsnappedCircles}
  </g>
  <g transform="translate(18, ${height - 30})" class="map-scale">
    <rect x="-6" y="-14" width="${Math.max(84, barPx + 18)}" height="24" fill="#F8F9F7" fill-opacity="0.9" stroke="#D2D7D3" stroke-width="1" />
    <line x1="0" y1="2" x2="${barPx}" y2="2" stroke="#1E2A36" stroke-width="2" />
    <line x1="0" y1="-2" x2="0" y2="6" stroke="#1E2A36" stroke-width="2" />
    <line x1="${barPx}" y1="-2" x2="${barPx}" y2="6" stroke="#1E2A36" stroke-width="2" />
    <text x="${barPx / 2}" y="-3" text-anchor="middle" font-size="11" font-weight="700" fill="#1E2A36">${barLabel}</text>
  </g>
  <g transform="translate(${width - 36}, 36)" class="map-north">
    <circle cx="0" cy="0" r="16" fill="#F8F9F7" fill-opacity="0.92" stroke="#D2D7D3" stroke-width="1" />
    <path d="M 0 -10 L 5 6 L 0 2 L -5 6 Z" fill="#1E2A36" />
    <text x="0" y="13" text-anchor="middle" font-size="9" font-weight="700" fill="#1E2A36">N</text>
  </g>
</svg>`;
}

/**
 * Group one-way sections by street name + direction note so the printed checklist is concise
 * while still listing every OSM way reference for edits.
 */
type GroupedOneWayRow = {
  label: string;
  highway: HighwayClass;
  directionNote: string;
  sectionCount: number;
  totalLengthM: number;
  osmWayIds: number[];
};

function groupOneWayStreets(entries: readonly OneWayReportEntry[]): GroupedOneWayRow[] {
  const map = new Map<string, GroupedOneWayRow>();
  for (const e of entries) {
    const label = formatStreetLabel(e.name, e.refRoute);
    const key = `${label}__${e.highway}__${e.directionNote}`;
    const existing = map.get(key);
    if (existing) {
      existing.sectionCount++;
      existing.totalLengthM += e.lengthM;
      for (const wid of e.osmWayIds) {
        if (!existing.osmWayIds.includes(wid)) existing.osmWayIds.push(wid);
      }
    } else {
      map.set(key, {
        label,
        highway: e.highway,
        directionNote: e.directionNote,
        sectionCount: 1,
        totalLengthM: e.lengthM,
        osmWayIds: [...e.osmWayIds],
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label, "fr"));
}

type GroupedLimitRow = {
  label: string;
  highway: HighwayClass;
  summary: string;
  sectionCount: number;
  osmWayIds: number[];
};

function groupLimitedStreets(entries: readonly LimitReportEntry[]): GroupedLimitRow[] {
  const map = new Map<string, GroupedLimitRow>();
  for (const e of entries) {
    const label = formatStreetLabel(e.name, e.refRoute);
    const summary = formatLimitsSummary(e);
    const key = `${label}__${e.highway}__${summary}`;
    const existing = map.get(key);
    if (existing) {
      existing.sectionCount++;
      for (const wid of e.osmWayIds) {
        if (!existing.osmWayIds.includes(wid)) existing.osmWayIds.push(wid);
      }
    } else {
      map.set(key, {
        label,
        highway: e.highway,
        summary,
        sectionCount: 1,
        osmWayIds: [...e.osmWayIds],
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label, "fr"));
}

/**
 * Generate the GeoJSON FeatureCollection for QGIS / uMap inspection.
 */
function buildWorkshopGeoJson(input: WorkshopPackInput): string {
  const { network, report, places, gateways, communeBoundary } = input;
  const nodeById = new Map(network.nodes.map((n) => [n.id, n]));

  const features: Record<string, unknown>[] = [];

  if (communeBoundary) {
    features.push({
      type: "Feature",
      properties: {
        kind: "limite_commune",
        nom: communeBoundary.properties.name,
        code_insee: communeBoundary.properties.insee,
      },
      geometry: communeBoundary.geometry,
    });
  }

  for (const ow of report.oneWayStreets.filter((s) => s.inCommune)) {
    features.push({
      type: "Feature",
      properties: {
        kind: "sens_unique",
        rue: formatStreetLabel(ow.name, ow.refRoute),
        classe: HIGHWAY_LABELS_FR[ow.highway],
        direction: ow.directionNote,
        contresens_bus: ow.busContraflow,
        longueur_m: Math.round(ow.lengthM),
        references_voies: ow.osmWayIds.join(","),
      },
      geometry: {
        type: "LineString",
        coordinates: decodePolyline(ow.geometry, 6),
      },
    });
  }

  for (const lim of report.limitedStreets.filter((s) => s.inCommune)) {
    features.push({
      type: "Feature",
      properties: {
        kind: "restriction",
        rue: formatStreetLabel(lim.name, lim.refRoute),
        classe: HIGHWAY_LABELS_FR[lim.highway],
        restrictions: formatLimitsSummary(lim),
        references_voies: lim.osmWayIds.join(","),
      },
      geometry: {
        type: "LineString",
        coordinates: decodePolyline(lim.geometry, 6),
      },
    });
  }

  for (const w of report.warnings) {
    if (w.lon === undefined || w.lat === undefined) continue;
    features.push({
      type: "Feature",
      properties: {
        kind: "a_verifier",
        categorie: w.kind,
        rue: formatStreetLabel(w.name, w.refRoute),
        dans_commune: w.inCommune,
        detail: w.detail,
        cle: w.tagKey,
        valeur: w.tagValue,
      },
      geometry: {
        type: "Point",
        coordinates: [w.lon, w.lat],
      },
    });
  }

  for (const addr of report.unsnappedAddresses) {
    features.push({
      type: "Feature",
      properties: {
        kind: "adresse_non_rattachee",
        identifiant_ban: addr.banId,
        adresse: `${addr.number} ${addr.street}`.trim(),
        distance_route_m: addr.nearestDistanceM,
      },
      geometry: {
        type: "Point",
        coordinates: [addr.lon, addr.lat],
      },
    });
  }

  for (const gw of gateways) {
    const node = nodeById.get(gw.nodeId);
    if (!node) continue;
    features.push({
      type: "Feature",
      properties: {
        kind: "entree_commune",
        identifiant: gw.id,
        nom: gw.name,
        classe: HIGHWAY_LABELS_FR[gw.roadClass],
        poids: gw.weight,
      },
      geometry: {
        type: "Point",
        coordinates: [node.lon, node.lat],
      },
    });
  }

  for (const place of places) {
    features.push({
      type: "Feature",
      properties: {
        kind: "lieu_sensible",
        categorie: PLACE_KIND_LABELS_FR[place.kind],
        nom: place.name,
        source: place.source,
      },
      geometry: {
        type: "Point",
        coordinates: [place.lon, place.lat],
      },
    });
  }

  return JSON.stringify(
    {
      type: "FeatureCollection",
      features,
    },
    null,
    2,
  );
}

/**
 * Generate the complete printable workshop pack (HTML, Markdown, GeoJSON).
 */
export function generateWorkshopPack(input: WorkshopPackInput): WorkshopPackOutputs {
  const { config, report, places, gateways } = input;
  const placeholders = collectConfigPlaceholders(config);
  const dateLabel = formatDateFr(report.osmTimestamp);

  const communeOneWay = groupOneWayStreets(report.oneWayStreets.filter((s) => s.inCommune));
  const communeLimited = groupLimitedStreets(report.limitedStreets.filter((s) => s.inCommune));
  const studyAreaLimitedCount = report.limitedStreets.filter((s) => !s.inCommune).length;

  const reversibleWarnings = report.warnings.filter((w) => w.kind === "oneway_reversible");
  const conditionalWarnings = report.warnings.filter((w) => w.kind === "conditional_tag");
  const maxheightWarnings = report.warnings.filter((w) => w.kind === "maxheight_special");

  const brotliKb = formatFrenchDecimal(report.stats.networkBrotliBytes / 1024, 1);
  const svgMap = renderOverviewSvgMap(input);

  // --- HTML generation (self-contained, A4 print-ready, zero external requests) ---
  const html = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Atelier de vérification des données — ${escapeHtml(config.name)}</title>
  <style>
    :root {
      --c-stone: #E8EBE8;
      --c-paper: #F8F9F7;
      --c-slate: #1E2A36;
      --c-slate-2: #4A5664;
      --c-line: #D2D7D3;
      --c-yellow: #FFC400;
      --c-red: #D3122B;
      --c-river: #2D6A86;
      --c-green: #2F7A4F;
    }
    @page {
      size: A4 portrait;
      margin: 14mm 12mm;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px;
      background: var(--c-stone);
      color: var(--c-slate);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Liberation Sans", sans-serif;
      font-size: 14px;
      line-height: 1.45;
    }
    .sheet {
      max-width: 960px;
      margin: 0 auto;
      background: var(--c-paper);
      border: 1px solid var(--c-line);
      padding: 28px 32px;
    }
    header.doc-header {
      border-bottom: 2px solid var(--c-slate);
      padding-bottom: 16px;
      margin-bottom: 20px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      flex-wrap: wrap;
    }
    .sign-banner {
      background: var(--c-yellow);
      color: var(--c-slate);
      border-radius: 6px;
      padding: 10px 16px;
      border: 2px solid var(--c-slate);
      box-shadow: inset 0 0 0 2px var(--c-yellow), inset 0 0 0 4px var(--c-slate);
    }
    .sign-banner h1 {
      margin: 0;
      font-size: 22px;
      line-height: 1.2;
      font-weight: 800;
    }
    .sign-banner p {
      margin: 4px 0 0;
      font-size: 13px;
      font-weight: 600;
    }
    .meta-list {
      list-style: none;
      margin: 0;
      padding: 0;
      font-size: 13px;
      color: var(--c-slate-2);
    }
    .meta-list li { margin-bottom: 3px; }
    .meta-list strong { color: var(--c-slate); }
    h2 {
      font-size: 18px;
      font-weight: 700;
      margin: 26px 0 10px;
      padding-bottom: 6px;
      border-bottom: 1px solid var(--c-line);
      page-break-after: avoid;
    }
    h3 {
      font-size: 15px;
      font-weight: 700;
      margin: 18px 0 8px;
      page-break-after: avoid;
    }
    p.intro {
      margin: 0 0 12px;
      color: var(--c-slate-2);
      max-width: 72ch;
    }
    .summary-list {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 8px 20px;
      list-style: none;
      padding: 12px 16px;
      margin: 0 0 16px;
      background: var(--c-stone);
      border-left: 4px solid var(--c-slate);
      font-variant-numeric: tabular-nums;
    }
    .map-frame {
      border: 1px solid var(--c-line);
      background: var(--c-stone);
      padding: 8px;
      margin: 12px 0 8px;
      page-break-inside: avoid;
    }
    .legend {
      display: flex;
      flex-wrap: wrap;
      gap: 14px 22px;
      font-size: 12.5px;
      margin: 8px 0 0;
      padding: 8px 10px;
      background: var(--c-paper);
      border-top: 1px solid var(--c-line);
    }
    .legend-item {
      display: inline-flex;
      align-items: center;
      gap: 7px;
    }
    .swatch-ow {
      display: inline-block;
      width: 22px;
      height: 0;
      border-top: 3px solid var(--c-river);
    }
    .swatch-lim {
      display: inline-block;
      width: 22px;
      height: 0;
      border-top: 3px dashed var(--c-red);
    }
    .swatch-addr {
      display: inline-block;
      width: 11px;
      height: 11px;
      border-radius: 50%;
      border: 2px solid var(--c-red);
      background: var(--c-paper);
    }
    .swatch-bound {
      display: inline-block;
      width: 22px;
      height: 0;
      border-top: 2px dashed var(--c-slate-2);
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 8px 0 18px;
      font-size: 13px;
      font-variant-numeric: tabular-nums;
    }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
    th, td {
      text-align: left;
      padding: 6px 8px;
      border-bottom: 1px solid var(--c-line);
      vertical-align: top;
    }
    th {
      font-weight: 700;
      border-bottom: 2px solid var(--c-slate);
      background: var(--c-stone);
    }
    td.check-col, th.check-col {
      width: 44px;
      text-align: center;
    }
    .checkbox {
      display: inline-block;
      width: 15px;
      height: 15px;
      border: 1.5px solid var(--c-slate);
      background: #FFFFFF;
      vertical-align: middle;
    }
    td.notes-col {
      min-width: 150px;
      color: var(--c-slate-2);
    }
    .callout {
      border-left: 4px solid var(--c-yellow);
      background: var(--c-stone);
      padding: 10px 14px;
      margin: 10px 0 16px;
    }
    .callout-ok {
      border-left: 4px solid var(--c-green);
      background: var(--c-stone);
      padding: 10px 14px;
      margin: 10px 0 16px;
    }
    .callout-red {
      border-left: 4px solid var(--c-red);
      background: var(--c-stone);
      padding: 10px 14px;
      margin: 10px 0 16px;
    }
    .empty-note {
      margin: 6px 0 14px;
      color: var(--c-slate-2);
      font-style: italic;
    }
    footer.doc-footer {
      margin-top: 28px;
      padding-top: 12px;
      border-top: 1px solid var(--c-line);
      font-size: 12px;
      color: var(--c-slate-2);
    }
    .page-break { page-break-before: always; }
    @media print {
      body {
        background: #FFFFFF;
        padding: 0;
        color: #000000;
      }
      .sheet {
        border: none;
        padding: 0;
        max-width: none;
        background: #FFFFFF;
      }
      .sign-banner {
        background: #F0F0F0 !important;
        color: #000000 !important;
        border-color: #000000 !important;
        box-shadow: inset 0 0 0 2px #FFFFFF, inset 0 0 0 4px #000000 !important;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      th { background: #EDEDED !important; color: #000000; }
      .summary-list, .callout, .callout-ok, .callout-red {
        background: #F5F5F5 !important;
      }
    }
  </style>
</head>
<body>
  <main class="sheet">
    <header class="doc-header">
      <div class="sign-banner">
        <h1>Atelier de vérification des données</h1>
        <p>Déviation — Mairie de ${escapeHtml(config.name)} (${escapeHtml(config.postcode)}, INSEE${NBSP}${escapeHtml(config.insee)})</p>
      </div>
      <ul class="meta-list">
        <li><strong>Données cartographiques${NBSP}:</strong> ${escapeHtml(dateLabel)}</li>
        <li><strong>Zone d'étude${NBSP}:</strong> commune + marge de ${config.bufferKm}${NBSP}km</li>
        <li><strong>Durée prévue de l'atelier${NBSP}:</strong> environ 2 heures</li>
        <li><strong>Participants${NBSP}:</strong> secrétariat / services techniques</li>
      </ul>
    </header>

    <p class="intro">
      Ce dossier sert de support imprimable pour vérifier avec les agents qui connaissent le terrain
      les sens uniques, les limitations (poids, largeur, hauteur, poids lourds), les adresses non
      rattachées et les paramètres locaux de la commune. Cochez chaque ligne vérifiée et notez les
      écarts à corriger dans OpenStreetMap ou en correction locale.
    </p>

    <ul class="summary-list">
      <li><strong>${report.stats.sectionsInCommune}</strong> tronçons dans la commune (${report.stats.sections} dans la zone d'étude)</li>
      <li><strong>${communeOneWay.length}</strong> rues ou giratoires en sens unique dans la commune</li>
      <li><strong>${communeLimited.length}</strong> rues avec limitation ou restriction poids lourds dans la commune</li>
      <li><strong>${report.stats.addressesSnapped}</strong> adresses BAN rattachées (<strong>${report.stats.addressesUnsnapped}</strong> hors seuil 80${NBSP}m)</li>
      <li><strong>${gateways.length}</strong> entrées de commune détectées</li>
      <li><strong>${places.length}</strong> lieux sensibles recensés</li>
      <li><strong>${brotliKb}${NBSP}Ko</strong> taille compressée du réseau (budget${NBSP}: &lt; 400${NBSP}Ko)</li>
    </ul>

    <h2>1. Carte récapitulative de ${escapeHtml(config.name)}</h2>
    <div class="map-frame">
      ${svgMap}
      <div class="legend">
        <span class="legend-item"><span class="swatch-bound"></span> Limite communale</span>
        <span class="legend-item"><span class="swatch-ow"></span> Sens unique (flèche = sens autorisé)</span>
        <span class="legend-item"><span class="swatch-lim"></span> Limitation (poids, largeur, hauteur ou poids lourds)</span>
        <span class="legend-item"><span class="swatch-addr"></span> Adresse BAN non rattachée (&gt; 80${NBSP}m)</span>
      </div>
    </div>

    <h2>2. Paramètres communaux à confirmer (valeurs en attente)</h2>
    <p class="intro">
      Les éléments ci-dessous sont marqués «${NBSP}À confirmer${NBSP}» dans la configuration de la commune
      (<code>config/commune.json</code>) et doivent être complétés avec la mairie avant le déploiement.
    </p>
    ${
      placeholders.length === 0
        ? `<div class="callout-ok">Tous les paramètres communaux sont confirmés.</div>`
        : `<table>
      <thead>
        <tr>
          <th class="check-col">Fait</th>
          <th>Paramètre</th>
          <th>Valeur actuelle</th>
          <th>Question pour la mairie</th>
          <th>Valeur confirmée</th>
        </tr>
      </thead>
      <tbody>
        ${placeholders
          .map(
            (p) => `<tr>
          <td class="check-col"><span class="checkbox" aria-label="Case à cocher"></span></td>
          <td><strong>${escapeHtml(p.label)}</strong><br /><code>${escapeHtml(p.field)}</code></td>
          <td>${escapeHtml(p.currentValue)}</td>
          <td>${escapeHtml(p.question)}</td>
          <td class="notes-col"></td>
        </tr>`,
          )
          .join("\n        ")}
      </tbody>
    </table>`
    }

    <h2 class="page-break">3. Rues en sens unique dans ${escapeHtml(config.name)} (${communeOneWay.length})</h2>
    <p class="intro">
      Vérifiez que chaque sens unique ci-dessous existe bien sur le terrain et que son sens est correct.
      Notez en bas de tableau toute rue en sens unique qui manquerait dans cette liste.
    </p>
    ${
      communeOneWay.length === 0
        ? `<p class="empty-note">Aucun sens unique recensé dans les données actuelles de la commune.</p>`
        : `<table>
      <thead>
        <tr>
          <th class="check-col">OK</th>
          <th>Rue / voie</th>
          <th>Catégorie</th>
          <th>Sens enregistré</th>
          <th>Longueur</th>
          <th>Remarques / écarts terrain</th>
        </tr>
      </thead>
      <tbody>
        ${communeOneWay
          .map(
            (row) => `<tr>
          <td class="check-col"><span class="checkbox" aria-label="Case à cocher"></span></td>
          <td><strong>${escapeHtml(row.label)}</strong></td>
          <td>${escapeHtml(HIGHWAY_LABELS_FR[row.highway])}</td>
          <td>${escapeHtml(row.directionNote)}</td>
          <td>${escapeHtml(formatDistanceFr(row.totalLengthM))}</td>
          <td class="notes-col"></td>
        </tr>`,
          )
          .join("\n        ")}
      </tbody>
    </table>`
    }

    <h2>4. Rues avec limitations (poids, largeur, hauteur, poids lourds) (${communeLimited.length})</h2>
    <p class="intro">
      Vérifiez les panneaux existants (tonnage, gabarit, interdiction poids lourds) dans la commune.
      ${
        studyAreaLimitedCount > 0
          ? `Par ailleurs, ${studyAreaLimitedCount} tronçons situés dans la marge de ${config.bufferKm}${NBSP}km autour de la commune portent également une limitation.`
          : ""
      }
    </p>
    ${
      communeLimited.length === 0
        ? `<p class="empty-note">Aucune limitation de poids, largeur, hauteur ou accès poids lourds recensée dans la commune.</p>`
        : `<table>
      <thead>
        <tr>
          <th class="check-col">OK</th>
          <th>Rue / voie</th>
          <th>Catégorie</th>
          <th>Limitations enregistrées</th>
          <th>Remarques / écarts terrain</th>
        </tr>
      </thead>
      <tbody>
        ${communeLimited
          .map(
            (row) => `<tr>
          <td class="check-col"><span class="checkbox" aria-label="Case à cocher"></span></td>
          <td><strong>${escapeHtml(row.label)}</strong></td>
          <td>${escapeHtml(HIGHWAY_LABELS_FR[row.highway])}</td>
          <td>${escapeHtml(row.summary)}</td>
          <td class="notes-col"></td>
        </tr>`,
          )
          .join("\n        ")}
      </tbody>
    </table>`
    }

    <h2>5. Voies à circulation réversible ou alternée (${reversibleWarnings.length})</h2>
    <p class="intro">
      Ces voies sont exclues du calcul automatique d'itinéraires tant que leur fonctionnement n'est pas
      précisé avec la mairie.
    </p>
    ${
      reversibleWarnings.length === 0
        ? `<div class="callout-ok">Aucune voie à sens réversible ou alterné détectée dans la zone d'étude.</div>`
        : `<table>
      <thead>
        <tr>
          <th class="check-col">OK</th>
          <th>Rue / voie</th>
          <th>Zone</th>
          <th>Détail</th>
          <th>Décision mairie</th>
        </tr>
      </thead>
      <tbody>
        ${reversibleWarnings
          .map(
            (w) => `<tr>
          <td class="check-col"><span class="checkbox" aria-label="Case à cocher"></span></td>
          <td><strong>${escapeHtml(formatStreetLabel(w.name, w.refRoute))}</strong></td>
          <td>${w.inCommune ? escapeHtml(config.name) : "Marge 3 km"}</td>
          <td>${escapeHtml(w.detail)}</td>
          <td class="notes-col"></td>
        </tr>`,
          )
          .join("\n        ")}
      </tbody>
    </table>`
    }

    <h2>6. Restrictions conditionnelles (horaires, jours de marché…) (${conditionalWarnings.length})</h2>
    <p class="intro">
      Les restrictions conditionnelles (par exemple les fermetures hebdomadaires de marché) ne sont pas
      évaluées automatiquement en version 1. Vérifiez s'il faut les modéliser en événement modèle ou en
      correction locale.
    </p>
    ${
      conditionalWarnings.length === 0
        ? `<div class="callout-ok">Aucune restriction conditionnelle détectée dans la zone d'étude.</div>`
        : `<table>
      <thead>
        <tr>
          <th class="check-col">OK</th>
          <th>Rue / voie</th>
          <th>Zone</th>
          <th>Condition enregistrée</th>
          <th>Action prévue</th>
        </tr>
      </thead>
      <tbody>
        ${conditionalWarnings
          .map(
            (w) => `<tr>
          <td class="check-col"><span class="checkbox" aria-label="Case à cocher"></span></td>
          <td><strong>${escapeHtml(formatStreetLabel(w.name, w.refRoute))}</strong></td>
          <td>${w.inCommune ? escapeHtml(config.name) : "Marge 3 km"}</td>
          <td><code>${escapeHtml(w.tagKey)} = ${escapeHtml(w.tagValue)}</code></td>
          <td class="notes-col"></td>
        </tr>`,
          )
          .join("\n        ")}
      </tbody>
    </table>`
    }

    ${
      maxheightWarnings.length > 0
        ? `<h3>Hauteurs maximales à vérifier (${maxheightWarnings.length})</h3>
    <table>
      <thead>
        <tr>
          <th class="check-col">OK</th>
          <th>Rue / voie</th>
          <th>Détail</th>
          <th>Hauteur réelle</th>
        </tr>
      </thead>
      <tbody>
        ${maxheightWarnings
          .map(
            (w) => `<tr>
          <td class="check-col"><span class="checkbox" aria-label="Case à cocher"></span></td>
          <td><strong>${escapeHtml(formatStreetLabel(w.name, w.refRoute))}</strong></td>
          <td>${escapeHtml(w.detail)}</td>
          <td class="notes-col"></td>
        </tr>`,
          )
          .join("\n        ")}
      </tbody>
    </table>`
        : ""
    }

    <h2 class="page-break">7. Adresses BAN non rattachées (&gt; 80${NBSP}m d'une voie carrossable) (${report.unsnappedAddresses.length})</h2>
    <p class="intro">
      Sur ${report.stats.addressesTotal} adresses de la Base Adresse Nationale, ${report.stats.addressesSnapped} ont été
      rattachées à une rue carrossable dans un rayon de 80${NBSP}m. Les adresses ci-dessous sont exclues des
      vérifications d'accessibilité tant que leur voie d'accès n'est pas cartographiée.
    </p>
    ${
      report.unsnappedAddresses.length === 0
        ? `<div class="callout-ok">Toutes les adresses BAN de la commune ont été rattachées à moins de 80${NBSP}m d'une voie carrossable.</div>`
        : `<table>
      <thead>
        <tr>
          <th class="check-col">OK</th>
          <th>Adresse</th>
          <th>Distance à la voie la plus proche</th>
          <th>Remarques (chemin privé, hameau…)</th>
        </tr>
      </thead>
      <tbody>
        ${report.unsnappedAddresses
          .map(
            (a) => `<tr>
          <td class="check-col"><span class="checkbox" aria-label="Case à cocher"></span></td>
          <td><strong>${escapeHtml(`${a.number} ${a.street}`.trim())}</strong></td>
          <td>${a.nearestDistanceM !== null ? escapeHtml(formatDistanceFr(a.nearestDistanceM)) : "Inconnue"}</td>
          <td class="notes-col"></td>
        </tr>`,
          )
          .join("\n        ")}
      </tbody>
    </table>`
    }

    <h2>8. Entrées de commune détectées (${gateways.length})</h2>
    <p class="intro">
      Routes traversant la limite de la zone d'étude (commune + ${config.bufferKm}${NBSP}km). Leurs noms et
      leur activation restent modifiables dans l'écran Réglages.
    </p>
    ${
      gateways.length === 0
        ? `<p class="empty-note">Aucune entrée de commune détectée.</p>`
        : `<table>
      <thead>
        <tr>
          <th class="check-col">OK</th>
          <th>Nom proposé</th>
          <th>Catégorie</th>
          <th>Poids</th>
          <th>Nom souhaité par la mairie</th>
        </tr>
      </thead>
      <tbody>
        ${gateways
          .map(
            (gw) => `<tr>
          <td class="check-col"><span class="checkbox" aria-label="Case à cocher"></span></td>
          <td><strong>${escapeHtml(gw.name)}</strong></td>
          <td>${escapeHtml(HIGHWAY_LABELS_FR[gw.roadClass])}</td>
          <td>${escapeHtml(formatFrenchDecimal(gw.weight, 1))}</td>
          <td class="notes-col"></td>
        </tr>`,
          )
          .join("\n        ")}
      </tbody>
    </table>`
    }

    <h2>9. Lieux sensibles recensés (${places.length})</h2>
    <p class="intro">
      Écoles, EHPAD, cabinets médicaux, pharmacies, arrêts de bus et mairie détectés dans la commune.
      Signalez tout établissement manquant ou fermé.
    </p>
    ${
      places.length === 0
        ? `<p class="empty-note">Aucun lieu sensible détecté dans les données actuelles.</p>`
        : `<table>
      <thead>
        <tr>
          <th class="check-col">OK</th>
          <th>Catégorie</th>
          <th>Nom</th>
          <th>Remarques</th>
        </tr>
      </thead>
      <tbody>
        ${places
          .map(
            (pl) => `<tr>
          <td class="check-col"><span class="checkbox" aria-label="Case à cocher"></span></td>
          <td>${escapeHtml(PLACE_KIND_LABELS_FR[pl.kind])}</td>
          <td><strong>${escapeHtml(pl.name)}</strong></td>
          <td class="notes-col"></td>
        </tr>`,
          )
          .join("\n        ")}
      </tbody>
    </table>`
    }

    <footer class="doc-footer">
      Données © les contributeurs d'OpenStreetMap, Base Adresse Nationale (IGN / DINUM).
      Document de préparation pour l'atelier de vérification des données — Mairie de ${escapeHtml(config.name)}.
    </footer>
  </main>
</body>
</html>
`;

  // --- Markdown summary ---
  const mdLines: string[] = [
    `# Atelier de vérification des données — ${config.name}`,
    "",
    `- **Commune${NBSP}:** ${config.name} (${config.postcode}, INSEE ${config.insee})`,
    `- **Données cartographiques${NBSP}:** ${dateLabel}`,
    `- **Zone d'étude${NBSP}:** commune + marge de ${config.bufferKm}${NBSP}km`,
    `- **Réseau construit${NBSP}:** ${report.stats.nodes} carrefours, ${report.stats.sections} tronçons (${report.stats.sectionsInCommune} dans la commune), ${report.stats.edges} arcs dirigés, ${report.stats.turnRestrictions} interdictions de tourner`,
    `- **Taille du fichier réseau (brotli)${NBSP}:** ${brotliKb}${NBSP}Ko (budget < 400${NBSP}Ko)`,
    `- **Adresses BAN${NBSP}:** ${report.stats.addressesSnapped} rattachées / ${report.stats.addressesTotal} au total (${report.stats.addressesUnsnapped} hors seuil 80${NBSP}m)`,
    `- **Entrées de commune${NBSP}:** ${gateways.length} · **Lieux sensibles${NBSP}:** ${places.length}`,
    "",
    "## Paramètres communaux à confirmer (`config/commune.json`)",
    "",
  ];

  if (placeholders.length === 0) {
    mdLines.push("Tous les paramètres communaux sont confirmés.");
  } else {
    for (const p of placeholders) {
      mdLines.push(
        `- [ ] **${p.label}** (\`${p.field}\` = \`${p.currentValue}\`)${NBSP}: ${p.question}`,
      );
    }
  }

  mdLines.push("", `## Rues en sens unique dans ${config.name} (${communeOneWay.length})`, "");
  if (communeOneWay.length === 0) {
    mdLines.push("Aucun sens unique recensé dans la commune.");
  } else {
    for (const row of communeOneWay) {
      mdLines.push(
        `- [ ] **${row.label}** (${HIGHWAY_LABELS_FR[row.highway]}) — ${row.directionNote}, ${formatDistanceFr(row.totalLengthM)}`,
      );
    }
  }

  mdLines.push(
    "",
    `## Rues avec limitations (poids, largeur, hauteur, poids lourds) (${communeLimited.length})`,
    "",
  );
  if (communeLimited.length === 0) {
    mdLines.push("Aucune limitation recensée dans la commune.");
  } else {
    for (const row of communeLimited) {
      mdLines.push(`- [ ] **${row.label}** (${HIGHWAY_LABELS_FR[row.highway]}) — ${row.summary}`);
    }
  }

  mdLines.push("", `## Voies à sens réversible ou alterné (${reversibleWarnings.length})`, "");
  if (reversibleWarnings.length === 0) {
    mdLines.push("Aucune voie à sens réversible ou alterné détectée.");
  } else {
    for (const w of reversibleWarnings) {
      mdLines.push(`- [ ] **${formatStreetLabel(w.name, w.refRoute)}** — ${w.detail}`);
    }
  }

  mdLines.push("", `## Restrictions conditionnelles (${conditionalWarnings.length})`, "");
  if (conditionalWarnings.length === 0) {
    mdLines.push("Aucune restriction conditionnelle détectée.");
  } else {
    for (const w of conditionalWarnings) {
      mdLines.push(
        `- [ ] **${formatStreetLabel(w.name, w.refRoute)}** (${w.inCommune ? config.name : "marge 3 km"})${NBSP}: \`${w.tagKey}=${w.tagValue}\``,
      );
    }
  }

  mdLines.push(
    "",
    `## Adresses BAN non rattachées (> 80 m) (${report.unsnappedAddresses.length})`,
    "",
  );
  if (report.unsnappedAddresses.length === 0) {
    mdLines.push("Toutes les adresses BAN sont rattachées à moins de 80 m.");
  } else {
    for (const a of report.unsnappedAddresses) {
      const dist = a.nearestDistanceM !== null ? formatDistanceFr(a.nearestDistanceM) : "inconnue";
      mdLines.push(
        `- [ ] **${`${a.number} ${a.street}`.trim()}** (voie la plus proche${NBSP}: ${dist})`,
      );
    }
  }

  mdLines.push("", `## Entrées de commune détectées (${gateways.length})`, "");
  for (const gw of gateways) {
    mdLines.push(
      `- [ ] **${gw.name}** — ${HIGHWAY_LABELS_FR[gw.roadClass]} (poids ${formatFrenchDecimal(gw.weight, 1)})`,
    );
  }

  mdLines.push("", `## Lieux sensibles recensés (${places.length})`, "");
  if (places.length === 0) {
    mdLines.push("Aucun lieu sensible recensé.");
  } else {
    for (const pl of places) {
      mdLines.push(`- [ ] **${pl.name}** (${PLACE_KIND_LABELS_FR[pl.kind]})`);
    }
  }

  mdLines.push(
    "",
    "---",
    "",
    "*Données © les contributeurs d'OpenStreetMap, Base Adresse Nationale.*",
    "",
  );

  const geojson = buildWorkshopGeoJson(input);

  return {
    html,
    markdown: mdLines.join("\n"),
    geojson,
    placeholders,
  };
}

/**
 * Write the workshop pack files (`atelier-verification-donnees.html`, `.md`, `.geojson`) to disk.
 */
export async function writeWorkshopPack(
  input: WorkshopPackInput,
  reportsDir: string,
): Promise<{
  htmlPath: string;
  mdPath: string;
  geojsonPath: string;
  outputs: WorkshopPackOutputs;
}> {
  const outputs = generateWorkshopPack(input);
  const htmlPath = `${reportsDir}/atelier-verification-donnees.html`;
  const mdPath = `${reportsDir}/atelier-verification-donnees.md`;
  const geojsonPath = `${reportsDir}/atelier-verification-donnees.geojson`;

  await mkdir(dirname(htmlPath), { recursive: true });
  await Promise.all([
    writeFile(htmlPath, outputs.html, "utf8"),
    writeFile(mdPath, outputs.markdown, "utf8"),
    writeFile(geojsonPath, outputs.geojson, "utf8"),
  ]);

  return { htmlPath, mdPath, geojsonPath, outputs };
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isEntrypoint) {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const buildDir = resolve(repoRoot, "pipeline/build");
  const reportsDir = resolve(repoRoot, "pipeline/reports");

  Promise.all([
    readFile(resolve(repoRoot, "config/commune.json"), "utf8"),
    readFile(resolve(buildDir, "network.json"), "utf8"),
    readFile(resolve(buildDir, "report.json"), "utf8"),
    readFile(resolve(buildDir, "places.json"), "utf8"),
    readFile(resolve(buildDir, "gateways.json"), "utf8"),
    readFile(resolve(repoRoot, "pipeline/raw/commune-boundary.geojson"), "utf8"),
  ])
    .then(([configText, networkText, reportText, placesText, gatewaysText, boundaryText]) =>
      writeWorkshopPack(
        {
          config: JSON.parse(configText) as CommuneConfig,
          network: JSON.parse(networkText) as NetworkBuild,
          report: JSON.parse(reportText) as PipelineReport,
          places: JSON.parse(placesText) as Place[],
          gateways: JSON.parse(gatewaysText) as Gateway[],
          communeBoundary: JSON.parse(boundaryText) as CommuneBoundaryGeoJson,
        },
        reportsDir,
      ),
    )
    .then((ws) => {
      console.log(
        `[workshop] Generated:\n  - ${ws.htmlPath}\n  - ${ws.mdPath}\n  - ${ws.geojsonPath}`,
      );
    })
    .catch((err: unknown) => {
      console.error(err);
      process.exitCode = 1;
    });
}
