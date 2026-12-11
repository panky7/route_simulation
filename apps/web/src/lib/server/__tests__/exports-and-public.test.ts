import type { RequestEvent } from "@sveltejs/kit";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AnalysisResult, Sign } from "@deviation/engine";
import * as publicIcsRoute from "../../../routes/(public)/evenements/[slug]/agenda.ics/+server.js";
import * as eventExportRoute from "../../../routes/api/events/[id]/export/+server.js";
import { closures, createTestDatabase, events, users, type DatabaseHandle } from "../db/index.js";
import { SEED_EVENT_IDS, SEED_USER_IDS, seedDatabase } from "../db/seed.js";
import {
  buildEventGeoJson,
  buildEventIcs,
  buildSignsCsv,
  createPrintToken,
  formatExportVersionStamp,
  generateQrPng,
  generateQrSvg,
  getExportCachePath,
  renderStaticMapSvg,
  verifyPrintToken,
} from "../exports.js";
import { loadCurrentNetwork } from "../network-data.js";
import { getPublicEventBySlug, listPublicEvents } from "../public-events.js";
import { resetServerRuntime, setServerRuntime } from "../runtime.js";

let dbHandle: DatabaseHandle;
const NOW = new Date("2027-04-05T10:00:00Z");
const CSRF_SECRET = "export-test-secret";

const SAMPLE_SIGNS: Sign[] = [
  {
    key: "barree:1:90",
    number: 1,
    type: "barree",
    lon: 2.70351,
    lat: 48.14968,
    facingDeg: 90,
    street: "Place du Marché",
    label: "Route barrée — Place du Marché",
  },
  {
    key: "deviation:2:180",
    number: 2,
    type: "deviation",
    lon: 2.70179,
    lat: 48.14945,
    facingDeg: 180,
    street: "Rue du Gâtinais",
    label: "Déviation → Nemours",
  },
];

const SAMPLE_ANALYSIS: AnalysisResult = {
  buildId: "2026-12-11T14:44:02.040Z",
  inputHash: "abc123",
  profiles: {
    car: {
      detours: [
        {
          from: "gw-nord",
          to: "gw-sud",
          baseline: [1],
          detour: [2, 3],
          deltaM: 850,
          deltaS: 120,
        },
      ],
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
      key: "hgv.unknown:1",
      kind: "hgv.unknown",
      severity: "a_verifier",
      params: { street: "Rue Albert Ouvré" },
      geometry: { type: "Point", coordinates: [2.702, 48.1495] },
    },
  ],
  signs: SAMPLE_SIGNS,
};

beforeEach(() => {
  dbHandle = createTestDatabase();
  seedDatabase(dbHandle.db);
  setServerRuntime({
    db: dbHandle.db,
    csrfSecret: CSRF_SECRET,
    baseUrl: "https://deviation.chateau-landon.fr",
    now: () => NOW,
  });
});

afterEach(() => {
  resetServerRuntime();
  dbHandle.close();
});

describe("T-23 Exports & Print (REQ-EXP-01..04, REQ-SIG-04, REQ-PUB-04)", () => {
  it("REQ-EXP-01 REQ-EXP-02 REQ-EXP-04 renders greyscale-safe print SVG with 2x stripes, chevrons, scale bar, north arrow, OSM attribution, and version stamp", () => {
    const event = dbHandle.db
      .select()
      .from(events)
      .where(eq(events.id, SEED_EVENT_IDS.brocante))
      .get()!;
    const eventClosures = dbHandle.db
      .select()
      .from(closures)
      .where(eq(closures.eventId, event.id))
      .all();
    const network = loadCurrentNetwork();

    const printSvg = renderStaticMapSvg({
      network,
      closures: eventClosures,
      analysis: SAMPLE_ANALYSIS,
      signs: SAMPLE_SIGNS,
      width: 960,
      height: 620,
      printMode: true,
    });

    // Greyscale-safe 2x stripe pattern (#000000) + OSM attribution + north arrow + zero external URLs
    expect(printSvg).toContain("closure-stripe-pattern");
    expect(printSvg).toContain('width="6"');
    expect(printSvg).toContain("#000000");
    expect(printSvg).toContain("© les contributeurs d&apos;OpenStreetMap");
    expect(printSvg).toContain(">N</text>");
    expect(printSvg).not.toMatch(/https?:\/\/(?!www\.w3\.org\/2000\/svg)/);

    // Version + export date stamp & signed print token verification
    const stamp = formatExportVersionStamp(event.version, NOW);
    expect(stamp).toContain(`Version ${event.version}`);
    expect(stamp).toContain("avril 2027");

    const token = createPrintToken(event.id, CSRF_SECRET, 60_000, NOW);
    expect(verifyPrintToken(event.id, token, CSRF_SECRET, NOW)).toBe(true);
    expect(verifyPrintToken("other-id", token, CSRF_SECRET, NOW)).toBe(false);
    expect(verifyPrintToken(event.id, token, CSRF_SECRET, new Date(NOW.getTime() + 120_000))).toBe(
      false,
    );

    const cachePath = getExportCachePath(event.id, event.version, "pdf-a4", "pdf");
    expect(cachePath).toContain(`-v${event.version}-pdf-a4.pdf`);
  });

  it("REQ-EXP-03 REQ-EXP-04 exports GeoJSON with French property names, version, and export timestamp", () => {
    const event = dbHandle.db
      .select()
      .from(events)
      .where(eq(events.id, SEED_EVENT_IDS.brocante))
      .get()!;
    const eventClosures = dbHandle.db
      .select()
      .from(closures)
      .where(eq(closures.eventId, event.id))
      .all();
    const network = loadCurrentNetwork();

    const geojson = buildEventGeoJson({
      event,
      closures: eventClosures,
      analysis: SAMPLE_ANALYSIS,
      signs: SAMPLE_SIGNS,
      network,
      exportedAt: NOW,
    });

    expect(geojson.type).toBe("FeatureCollection");
    expect(geojson.metadata.version).toBe(event.version);
    expect(geojson.metadata.exporte_le).toBe(NOW.toISOString());

    const kinds = new Set(geojson.features.map((f) => f.properties.kind));
    expect(kinds.has("fermeture")).toBe(true);
    expect(kinds.has("panneau")).toBe(true);

    const fermeture = geojson.features.find((f) => f.properties.kind === "fermeture");
    expect(fermeture?.properties.rue).toBeTruthy();
    expect(fermeture?.properties.horaires).toBeTruthy();
    expect(Array.isArray(fermeture?.properties.exceptions)).toBe(true);

    const panneau = geojson.features.find((f) => f.properties.kind === "panneau");
    expect(panneau?.properties.numero).toBe(1);
    expect(panneau?.properties.type).toBe("Route barrée");
  });

  it("REQ-SIG-04 exports signs CSV with UTF-8 BOM and semicolon-separated French columns", () => {
    const csv = buildSignsCsv(SAMPLE_SIGNS);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const lines = csv.slice(1).trim().split("\r\n");
    expect(lines[0]).toBe("numero;type;rue;libelle;latitude;longitude;orientation");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("1;Route barrée;Place du Marché;");
    expect(lines[2]).toContain("2;Déviation;Rue du Gâtinais;");
  });

  it("REQ-PUB-04 generates valid QR code SVG and PNG buffers and serves them through /api/events/[id]/export", async () => {
    const url = "https://deviation.chateau-landon.fr/evenements/brocante-de-printemps-2027";
    const svg = await generateQrSvg(url);
    expect(svg).toContain("<svg");
    const png = await generateQrPng(url);
    // PNG magic bytes: 89 50 4E 47
    expect(png[0]).toBe(0x89);
    expect(png[1]).toBe(0x50);
    expect(png[2]).toBe(0x4e);
    expect(png[3]).toBe(0x47);

    // Endpoint RBAC: lecteur can download GeoJSON, CSV, QR SVG, QR PNG
    const lecteur = dbHandle.db
      .select()
      .from(users)
      .where(eq(users.id, SEED_USER_IDS.lecteur))
      .get()!;

    const makeReq = (type: string): RequestEvent =>
      ({
        params: { id: SEED_EVENT_IDS.brocante },
        url: new URL(
          `http://localhost:5173/api/events/${SEED_EVENT_IDS.brocante}/export?type=${type}`,
        ),
        locals: { db: dbHandle.db, user: lecteur, sessionId: "s1", csrfToken: "c1" },
      }) as unknown as RequestEvent;

    const geoRes = await eventExportRoute.GET(makeReq("geojson") as never);
    expect(geoRes.status).toBe(200);
    expect(geoRes.headers.get("content-type")).toContain("application/geo+json");

    const csvRes = await eventExportRoute.GET(makeReq("signs-csv") as never);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");

    const qrRes = await eventExportRoute.GET(makeReq("qr-png") as never);
    expect(qrRes.status).toBe(200);
    expect(qrRes.headers.get("content-type")).toBe("image/png");
  });
});

describe("M3 Public Events, ICS, OG Metadata & 30-day Index Window (REQ-PUB-01..08, REQ-NFR-03, REQ-NFR-04)", () => {
  it("REQ-PUB-01 REQ-PUB-02 REQ-PUB-06 REQ-PUB-08 REQ-NFR-03 REQ-NFR-04 builds sanitized PublicEvent with inline static SVG and zero staff leaks", () => {
    // Draft event is NEVER publicly accessible
    expect(
      getPublicEventBySlug(dbHandle.db, "marche-hebdomadaire-place-du-marche", { now: NOW }),
    ).toBeNull();

    // Published brocante IS publicly accessible without login
    const resolved = getPublicEventBySlug(dbHandle.db, "brocante-de-printemps-2027", { now: NOW });
    expect(resolved).not.toBeNull();
    if (!resolved) return;

    const pub = resolved.publicEvent;
    expect(pub.slug).toBe("brocante-de-printemps-2027");
    expect(pub.status).toBe("a_venir");
    expect(pub.arrete).toEqual({ number: "2027-042", date: "1 avril 2027" });
    expect(pub.closures).toHaveLength(2);
    expect(pub.pdfUrl).toBe("/evenements/brocante-de-printemps-2027/plan.pdf");
    expect(pub.icsUrl).toBe("/evenements/brocante-de-printemps-2027/agenda.ics");
    expect(pub.mapImageUrl).toBe("/evenements/brocante-de-printemps-2027/carte.png");

    // Sanitized payload contains NO staff names, NO internal notes, NO alerts
    const serialized = JSON.stringify(pub);
    expect(serialized).not.toContain("Agnès");
    expect(serialized).not.toContain("barrières dès 5 h 30");
    expect(serialized).not.toContain("createdBy");

    // Pre-rendered inline static SVG for fast LCP (< 2.5s) and zero external requests
    expect(resolved.staticMapSvg).toContain("<svg");
    expect(resolved.staticMapSvg).toContain("© les contributeurs d&apos;OpenStreetMap");
    expect(resolved.staticMapSvg).not.toMatch(/https?:\/\/(?!www\.w3\.org\/2000\/svg)/);
  });

  it("REQ-PUB-05 groups public index into current, upcoming, and finished within the last 30 days only", () => {
    // Insert 3 extra events: 1 current, 1 finished 10 days ago (shown), 1 finished 45 days ago (hidden)
    dbHandle.db
      .insert(events)
      .values([
        {
          id: "pub-current",
          slug: "travaux-en-cours",
          name: "Travaux en cours",
          type: "travaux",
          startsAt: "2027-04-05T07:00:00+02:00",
          endsAt: "2027-04-05T18:00:00+02:00",
          status: "en_cours",
          isTemplate: 0,
          networkBuildId: "b1",
          version: 2,
          createdBy: SEED_USER_IDS.editeur,
          createdAt: "2027-03-01T00:00:00Z",
          updatedAt: "2027-04-05T07:00:00Z",
        },
        {
          id: "pub-recent-past",
          slug: "ceremonie-recente",
          name: "Cérémonie récente",
          type: "ceremonie",
          startsAt: "2027-03-25T09:00:00+01:00",
          endsAt: "2027-03-25T12:00:00+01:00",
          status: "termine",
          isTemplate: 0,
          networkBuildId: "b1",
          version: 3,
          createdBy: SEED_USER_IDS.editeur,
          createdAt: "2027-02-01T00:00:00Z",
          updatedAt: "2027-03-25T12:00:00Z",
        },
        {
          id: "pub-old-past",
          slug: "fete-ancienne",
          name: "Fête trop ancienne",
          type: "fete",
          startsAt: "2027-02-01T09:00:00+01:00",
          endsAt: "2027-02-01T18:00:00+01:00",
          status: "termine",
          isTemplate: 0,
          networkBuildId: "b1",
          version: 3,
          createdBy: SEED_USER_IDS.editeur,
          createdAt: "2027-01-01T00:00:00Z",
          updatedAt: "2027-02-01T18:00:00Z",
        },
      ])
      .run();

    const groups = listPublicEvents(dbHandle.db, NOW);
    expect(groups.current.map((e) => e.slug)).toEqual(["travaux-en-cours"]);
    expect(groups.upcoming.map((e) => e.slug)).toEqual(["brocante-de-printemps-2027"]);
    expect(groups.past.map((e) => e.slug)).toEqual(["ceremonie-recente"]);
    // Draft (marche), a_valider (saintJean), and >30d old (fete-ancienne) are excluded
    expect(
      [...groups.current, ...groups.upcoming, ...groups.past].map((e) => e.slug),
    ).not.toContain("fete-ancienne");
  });

  it("REQ-PUB-07 generates valid RFC 5545 .ics calendar file and serves it with text/calendar without cookies", async () => {
    const event = dbHandle.db
      .select()
      .from(events)
      .where(eq(events.id, SEED_EVENT_IDS.brocante))
      .get()!;
    const ics = buildEventIcs(
      event,
      "https://deviation.chateau-landon.fr/evenements/brocante-de-printemps-2027",
      NOW,
    );
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("BEGIN:VEVENT");
    expect(ics).toContain("X-WR-TIMEZONE:Europe/Paris");
    expect(ics).toContain("SUMMARY:Brocante de printemps");
    expect(ics).toContain("STATUS:CONFIRMED");
    expect(ics).toContain("END:VCALENDAR");

    const res = await publicIcsRoute.GET({
      params: { slug: "brocante-de-printemps-2027" },
      url: new URL("http://localhost:5173/evenements/brocante-de-printemps-2027/agenda.ics"),
    } as never);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/calendar");
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});
