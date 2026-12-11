import type { Cookies, RequestEvent } from "@sveltejs/kit";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AnalysisResult } from "@deviation/engine";
import { CONTENT_SECURITY_POLICY, handle } from "../../../hooks.server.js";
import * as authLogoutRoute from "../../../routes/api/auth/logout/+server.js";
import * as authRequestLinkRoute from "../../../routes/api/auth/request-link/+server.js";
import * as authVerifyRoute from "../../../routes/api/auth/verify/+server.js";
import * as correctionsRoute from "../../../routes/api/corrections/+server.js";
import * as correctionByIdRoute from "../../../routes/api/corrections/[id]/+server.js";
import * as eventsRoute from "../../../routes/api/events/+server.js";
import * as eventByIdRoute from "../../../routes/api/events/[id]/+server.js";
import * as eventAnalysisRoute from "../../../routes/api/events/[id]/analysis/+server.js";
import * as eventTransitionRoute from "../../../routes/api/events/[id]/transition/+server.js";
import * as networkCurrentRoute from "../../../routes/api/network/current/+server.js";
import * as networkFileRoute from "../../../routes/api/network/files/[file]/+server.js";
import * as pipelineRunRoute from "../../../routes/api/pipeline/run/+server.js";
import * as publicAddressRoute from "../../../routes/api/public/address/+server.js";
import * as settingsRoute from "../../../routes/api/settings/+server.js";
import * as usersRoute from "../../../routes/api/users/+server.js";
import * as userByIdRoute from "../../../routes/api/users/[id]/+server.js";
import { createSession, getSessionCookieName } from "../auth.js";
import { CSRF_HEADER_NAME, deriveCsrfToken } from "../csrf.js";
import {
  closures,
  createTestDatabase,
  events,
  settings as settingsTable,
  signEdits,
  type DatabaseHandle,
} from "../db/index.js";
import { SEED_EVENT_IDS, SEED_USER_IDS, seedDatabase } from "../db/seed.js";
import { createMemoryMailer, type MemoryMailer } from "../email.js";
import { computeAnalysisInputHash } from "../events-service.js";
import { createLoginRateLimiter, createPublicAddressRateLimiter } from "../ratelimit.js";
import { resetServerRuntime, setServerRuntime } from "../runtime.js";

interface RecordedCookieAction {
  op: "set" | "delete";
  name: string;
  value?: string;
}

function createMockCookies(initial: Record<string, string> = {}): {
  cookies: Cookies;
  jar: Map<string, string>;
  actions: RecordedCookieAction[];
} {
  const jar = new Map<string, string>(Object.entries(initial));
  const actions: RecordedCookieAction[] = [];

  const cookies: Cookies = {
    get: (name) => jar.get(name),
    getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
    set: (name, value) => {
      jar.set(name, value);
      actions.push({ op: "set", name, value });
    },
    delete: (name) => {
      jar.delete(name);
      actions.push({ op: "delete", name });
    },
    serialize: (name, value) => `${name}=${value}`,
  };

  return { cookies, jar, actions };
}

type RouteFn = (event: never) => Response | Promise<Response>;

async function invokeThroughHooks(params: {
  method: string;
  path: string;
  body?: unknown;
  headers?: Record<string, string>;
  cookies?: Record<string, string>;
  routeParams?: Record<string, string>;
  origin?: string;
  handler: RouteFn;
}): Promise<{
  response: Response;
  cookieActions: RecordedCookieAction[];
  jar: Map<string, string>;
  locals: App.Locals;
}> {
  const origin = params.origin ?? "http://localhost:5173";
  const url = new URL(params.path, origin);
  const headers = new Headers(params.headers ?? {});
  let rawBody: string | undefined;
  if (params.body !== undefined) {
    headers.set("content-type", "application/json");
    rawBody = JSON.stringify(params.body);
  }

  const request = new Request(url, {
    method: params.method,
    headers,
    body: rawBody,
  });

  const { cookies, jar, actions } = createMockCookies(params.cookies);
  const locals = {} as App.Locals;

  const event = {
    cookies,
    fetch,
    getClientAddress: () => "192.0.2.10",
    locals,
    params: params.routeParams ?? {},
    platform: undefined,
    request,
    route: { id: url.pathname },
    setHeaders: () => {},
    url,
    isDataRequest: false,
    isSubRequest: false,
  } as unknown as RequestEvent;

  const response = await handle({
    event,
    resolve: async () => params.handler(event as never),
  });

  return { response, cookieActions: actions, jar, locals };
}

let dbHandle: DatabaseHandle;
let mailer: MemoryMailer;
let clock: Date;
const CSRF_SECRET = "test-csrf-secret-value";

function authContextFor(
  userId: string,
  isProd: boolean = false,
): {
  cookies: Record<string, string>;
  headers: Record<string, string>;
} {
  const created = createSession(dbHandle.db, userId, clock);
  const csrf = deriveCsrfToken(created.session.id, CSRF_SECRET);
  return {
    cookies: { [getSessionCookieName(isProd)]: created.token },
    headers: { [CSRF_HEADER_NAME]: csrf },
  };
}

beforeEach(() => {
  dbHandle = createTestDatabase();
  seedDatabase(dbHandle.db);
  mailer = createMemoryMailer();
  clock = new Date("2027-03-01T10:00:00Z");

  setServerRuntime({
    db: dbHandle.db,
    mailer,
    csrfSecret: CSRF_SECRET,
    loginRateLimiter: createLoginRateLimiter({ now: () => clock.getTime() }),
    publicAddressRateLimiter: createPublicAddressRateLimiter({
      maxRequests: 5,
      windowMs: 60_000,
      now: () => clock.getTime(),
    }),
    isProduction: false,
    baseUrl: "https://deviation.chateau-landon.fr",
    now: () => clock,
    pipelineRunner: async () => ({
      started: true,
      buildId: "2027-03-01T10:00:00Z",
      at: clock.toISOString(),
      message: "Actualisation réussie.",
    }),
  });
});

afterEach(() => {
  resetServerRuntime();
  dbHandle.close();
});

describe("Hooks security headers, CSRF, and Auth API (REQ-SEC-01..04)", () => {
  it("REQ-SEC-03 REQ-SEC-04 attaches CSP, nosniff, Referrer-Policy, HSTS (in prod), and enforces CSRF on state-changing API routes", async () => {
    const editeur = authContextFor(SEED_USER_IDS.editeur);

    // Missing CSRF token on POST /api/events -> 403
    const noCsrf = await invokeThroughHooks({
      method: "POST",
      path: "/api/events",
      cookies: editeur.cookies,
      body: {
        name: "Test",
        type: "fete",
        startsAt: "2027-07-01T08:00:00+02:00",
        endsAt: "2027-07-01T18:00:00+02:00",
      },
      handler: eventsRoute.POST,
    });
    expect(noCsrf.response.status).toBe(403);
    expect(noCsrf.response.headers.get("Content-Security-Policy")).toBe(CONTENT_SECURITY_POLICY);
    expect(noCsrf.response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(noCsrf.response.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");

    // HTTPS / production attaches HSTS
    const prodResp = await invokeThroughHooks({
      method: "GET",
      path: "/api/public/address?q=test",
      origin: "https://deviation.chateau-landon.fr",
      handler: publicAddressRoute.GET,
    });
    expect(prodResp.response.headers.get("Strict-Transport-Security")).toBe(
      "max-age=31536000; includeSubDomains",
    );

    // HTML responses receive a per-request CSP script nonce (no unsafe-inline scripts)
    const { cookies } = createMockCookies();
    const htmlEvent = {
      cookies,
      fetch,
      getClientAddress: () => "192.0.2.10",
      locals: {} as App.Locals,
      params: {},
      platform: undefined,
      request: new Request("http://localhost:5173/dev/map"),
      route: { id: "/dev/map" },
      setHeaders: () => {},
      url: new URL("http://localhost:5173/dev/map"),
      isDataRequest: false,
      isSubRequest: false,
    } as unknown as RequestEvent;
    const htmlResp = await handle({
      event: htmlEvent,
      resolve: async (_ev, opts) => {
        const rawHtml = "<html><body><script>window.__boot=1;</script></body></html>";
        const transformed = opts?.transformPageChunk
          ? await opts.transformPageChunk({ html: rawHtml, done: true })
          : rawHtml;
        return new Response(transformed ?? rawHtml, {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      },
    });
    const htmlCsp = htmlResp.headers.get("Content-Security-Policy") ?? "";
    const nonceMatch = /script-src 'self' 'nonce-([^']+)'/.exec(htmlCsp);
    expect(nonceMatch?.[1]).toBeTruthy();
    expect(await htmlResp.text()).toContain(`<script nonce="${nonceMatch![1]!}">`);
  });

  it("REQ-SEC-01 REQ-SEC-04 supports magic-link request (rate-limited), verify redirect with cookie, and logout", async () => {
    // Unknown email -> 404 with French message
    const unknown = await invokeThroughHooks({
      method: "POST",
      path: "/api/auth/request-link",
      body: { email: "inconnu@example.fr" },
      handler: authRequestLinkRoute.POST,
    });
    expect(unknown.response.status).toBe(404);

    // Known user -> 200 and sends email with verify token
    const ok = await invokeThroughHooks({
      method: "POST",
      path: "/api/auth/request-link",
      body: { email: "agnes@chateau-landon.fr" },
      handler: authRequestLinkRoute.POST,
    });
    expect(ok.response.status).toBe(200);
    expect(mailer.sent).toHaveLength(1);

    const tokenMatch = /token=([^\s]+)/.exec(mailer.sent[0]!.text);
    expect(tokenMatch?.[1]).toBeTruthy();
    const rawToken = decodeURIComponent(tokenMatch![1]!);

    // Verify consumes token, sets session cookie, and throws 303 redirect to /app/evenements
    let redirectLocation = "";
    let verifiedCookie = "";
    try {
      await invokeThroughHooks({
        method: "GET",
        path: `/api/auth/verify?token=${encodeURIComponent(rawToken)}`,
        handler: async (ev: Parameters<typeof authVerifyRoute.GET>[0]) => {
          try {
            return await authVerifyRoute.GET(ev);
          } catch (err) {
            const redir = err as { status?: number; location?: string };
            if (redir.status === 303 && redir.location) {
              redirectLocation = redir.location;
              verifiedCookie = ev.cookies.get("deviation_session") ?? "";
              return new Response(null, { status: 303, headers: { location: redir.location } });
            }
            throw err;
          }
        },
      });
    } catch {
      // handled above
    }
    expect(redirectLocation).toBe("/app/evenements");
    expect(verifiedCookie.length).toBeGreaterThan(20);

    // Logout deletes session and clears cookie
    const csrf = deriveCsrfToken(
      dbHandle.db.select().from(events).all()
        ? (
            await invokeThroughHooks({
              method: "GET",
              path: "/api/events",
              cookies: { deviation_session: verifiedCookie },
              handler: eventsRoute.GET,
            })
          ).locals.sessionId!
        : "",
      CSRF_SECRET,
    );
    const logout = await invokeThroughHooks({
      method: "POST",
      path: "/api/auth/logout",
      cookies: { deviation_session: verifiedCookie },
      headers: { [CSRF_HEADER_NAME]: csrf },
      handler: authLogoutRoute.POST,
    });
    expect(logout.response.status).toBe(200);
    expect(logout.cookieActions.some((c) => c.op === "delete")).toBe(true);
  });
});

describe("Events, Closures, Analysis, Workflow, Corrections & Admin APIs", () => {
  it("REQ-EVT-01 REQ-EVT-08 REQ-EVT-09 REQ-WF-08 creates events and duplicates closures, sign edits, and post-event notes", async () => {
    const editeur = authContextFor(SEED_USER_IDS.editeur);
    const lecteur = authContextFor(SEED_USER_IDS.lecteur);

    // Lecteur can list events, cannot create
    const listRes = await invokeThroughHooks({
      method: "GET",
      path: "/api/events?filter=templates",
      cookies: lecteur.cookies,
      handler: eventsRoute.GET,
    });
    expect(listRes.response.status).toBe(200);
    const listJson = (await listRes.response.json()) as { events: Array<{ isTemplate: number }> };
    expect(listJson.events.length).toBeGreaterThanOrEqual(2);
    expect(listJson.events.every((e) => e.isTemplate === 1)).toBe(true);

    const forbiddenCreate = await invokeThroughHooks({
      method: "POST",
      path: "/api/events",
      cookies: lecteur.cookies,
      headers: lecteur.headers,
      body: {
        name: "Refusé",
        type: "fete",
        startsAt: "2027-07-01T08:00:00+02:00",
        endsAt: "2027-07-01T18:00:00+02:00",
      },
      handler: eventsRoute.POST,
    });
    expect(forbiddenCreate.response.status).toBe(403);

    // Add a sign_edit on seeded brocante so duplication copies closures + signEdits + notes
    dbHandle.db
      .insert(signEdits)
      .values({
        eventId: SEED_EVENT_IDS.brocante,
        signKey: "manual:barriere-1",
        action: "add",
        payload: JSON.stringify({
          lon: 2.703,
          lat: 48.1496,
          label: "Route barrée",
          type: "barree",
          facingDeg: 90,
        }),
      })
      .run();

    const dupRes = await invokeThroughHooks({
      method: "POST",
      path: "/api/events",
      cookies: editeur.cookies,
      headers: editeur.headers,
      body: {
        fromEventId: SEED_EVENT_IDS.brocante,
        name: "Brocante de printemps 2028",
        startsAt: "2028-04-09T06:00:00+02:00",
        endsAt: "2028-04-09T19:00:00+02:00",
      },
      handler: eventsRoute.POST,
    });
    expect(dupRes.response.status).toBe(201);
    const dup = (await dupRes.response.json()) as {
      event: { status: string; duplicatedFrom: string; notes: string | null };
      closures: unknown[];
      signEdits: unknown[];
    };
    expect(dup.event.status).toBe("brouillon");
    expect(dup.event.duplicatedFrom).toBe(SEED_EVENT_IDS.brocante);
    expect(dup.event.notes).toContain("barrières");
    expect(dup.closures).toHaveLength(2);
    expect(dup.signEdits).toHaveLength(1);
  });

  it("REQ-EVT-04 REQ-EVT-05 REQ-EVT-10 REQ-EVT-11 REQ-EVT-12 REQ-IMP-09 enforces optimistic locking 409, RD warning, 500m overlap warning, and blocking-alert ack guard", async () => {
    const editeur = authContextFor(SEED_USER_IDS.editeur);

    // Create an event overlapping brocante's time window (2027-04-12 06:00-19:00) and closing D 7 (Rue du Gâtinais, ~150m away)
    const createdRes = await invokeThroughHooks({
      method: "POST",
      path: "/api/events",
      cookies: editeur.cookies,
      headers: editeur.headers,
      body: {
        name: "Travaux Rue du Gâtinais",
        type: "travaux",
        startsAt: "2027-04-12T08:00:00+02:00",
        endsAt: "2027-04-12T17:00:00+02:00",
      },
      handler: eventsRoute.POST,
    });
    const created = (await createdRes.response.json()) as {
      event: { id: string; version: number };
    };

    // PATCH with partial closure, custom window, exceptions, and D 7 section ref
    const patchRes = await invokeThroughHooks({
      method: "PATCH",
      path: `/api/events/${created.event.id}`,
      routeParams: { id: created.event.id },
      cookies: editeur.cookies,
      headers: editeur.headers,
      body: {
        version: created.event.version,
        closures: [
          {
            sectionRefs: [
              {
                a: [2.70179, 48.14945],
                b: [2.70153, 48.14949],
                name: "Rue du Gâtinais",
                osmWayIds: [23336907],
              },
            ],
            startOffset: 0.1,
            endOffset: 0.9,
            direction: "forward",
            startsAt: "2027-04-12T09:00:00+02:00",
            endsAt: "2027-04-12T16:00:00+02:00",
            excRiverains: true,
            excSecours: true,
            excBus: false,
            excLivraisons: true,
            geometry: {
              type: "LineString",
              coordinates: [
                [2.70179, 48.14945],
                [2.70153, 48.14949],
              ],
            },
            label: "Rue du Gâtinais (D 7)",
          },
        ],
      },
      handler: eventByIdRoute.PATCH,
    });
    expect(patchRes.response.status).toBe(200);
    const patched = (await patchRes.response.json()) as {
      event: { version: number };
      rdWarnings: Array<{ refRoute: string }>;
      overlaps: Array<{ eventId: string; minDistanceM: number }>;
    };
    expect(patched.event.version).toBe(2);
    expect(patched.rdWarnings.some((r) => r.refRoute.startsWith("D"))).toBe(true);
    expect(
      patched.overlaps.some((o) => o.eventId === SEED_EVENT_IDS.brocante && o.minDistanceM <= 500),
    ).toBe(true);

    // Stale version -> 409 Conflict (optimistic locking)
    const stalePatch = await invokeThroughHooks({
      method: "PATCH",
      path: `/api/events/${created.event.id}`,
      routeParams: { id: created.event.id },
      cookies: editeur.cookies,
      headers: editeur.headers,
      body: { version: 1, name: "Ancienne version" },
      handler: eventByIdRoute.PATCH,
    });
    expect(stalePatch.response.status).toBe(409);

    // Save analysis with verified server-side inputHash (tampered hash rejected with 409)
    const eventClosures = dbHandle.db
      .select()
      .from(closures)
      .where(eq(closures.eventId, created.event.id))
      .all();
    const currentSettings = dbHandle.db.select().from(settingsTable).all();
    const validHash = computeAnalysisInputHash(eventClosures, currentSettings, "build-test");
    const sampleAnalysis: AnalysisResult = {
      buildId: "build-test",
      inputHash: validHash,
      profiles: {
        car: { detours: [], noRoute: [], load: [] },
        hgv: { detours: [], noRoute: [], load: [] },
        emergency: { detours: [], noRoute: [], load: [] },
      },
      unreachable: [],
      places: [],
      emergency: { delayed: [], unreachable: [] },
      alerts: [
        {
          key: "noRoute:g1:g2",
          kind: "noRoute",
          severity: "bloquant",
          params: { from: "Nord", to: "Sud" },
          geometry: { type: "Point", coordinates: [2.7016, 48.1494] },
        },
        {
          key: "hgv.unknown:sec1",
          kind: "hgv.unknown",
          severity: "a_verifier",
          params: { street: "Rue X" },
          geometry: { type: "Point", coordinates: [2.7016, 48.1494] },
        },
      ],
      signs: [],
    };

    const tamperedAnalysis = await invokeThroughHooks({
      method: "POST",
      path: `/api/events/${created.event.id}/analysis`,
      routeParams: { id: created.event.id },
      cookies: editeur.cookies,
      headers: editeur.headers,
      body: { buildId: "build-test", inputHash: "tampered-hash", result: sampleAnalysis },
      handler: eventAnalysisRoute.POST,
    });
    expect(tamperedAnalysis.response.status).toBe(409);

    const savedAnalysis = await invokeThroughHooks({
      method: "POST",
      path: `/api/events/${created.event.id}/analysis`,
      routeParams: { id: created.event.id },
      cookies: editeur.cookies,
      headers: editeur.headers,
      body: { buildId: "build-test", inputHash: validHash, result: sampleAnalysis },
      handler: eventAnalysisRoute.POST,
    });
    expect(savedAnalysis.response.status).toBe(200);

    // REQ-IMP-09: Cannot acknowledge a `bloquant` alert
    const badAck = await invokeThroughHooks({
      method: "PATCH",
      path: `/api/events/${created.event.id}`,
      routeParams: { id: created.event.id },
      cookies: editeur.cookies,
      headers: editeur.headers,
      body: {
        version: patched.event.version,
        alertAcks: [{ alertKey: "noRoute:g1:g2", comment: "Ignoré" }],
      },
      handler: eventByIdRoute.PATCH,
    });
    expect(badAck.response.status).toBe(400);

    // Can acknowledge an `a_verifier` alert
    const goodAck = await invokeThroughHooks({
      method: "PATCH",
      path: `/api/events/${created.event.id}`,
      routeParams: { id: created.event.id },
      cookies: editeur.cookies,
      headers: editeur.headers,
      body: {
        version: patched.event.version,
        alertAcks: [
          { alertKey: "hgv.unknown:sec1", comment: "Largeur vérifiée sur place (4,2 m)" },
        ],
      },
      handler: eventByIdRoute.PATCH,
    });
    expect(goodAck.response.status).toBe(200);

    // Transition blocked while `bloquant` alert exists (REQ-IMP-10)
    const blockedTransition = await invokeThroughHooks({
      method: "POST",
      path: `/api/events/${created.event.id}/transition`,
      routeParams: { id: created.event.id },
      cookies: editeur.cookies,
      headers: editeur.headers,
      body: { to: "a_valider" },
      handler: eventTransitionRoute.POST,
    });
    expect(blockedTransition.response.status).toBe(400);
  });

  it("REQ-COR-01 REQ-COR-02 REQ-COR-03 REQ-NET-06 REQ-NET-07 REQ-NET-08 REQ-NET-11 supports corrections, network metadata, settings, users, and pipeline run with strict RBAC", async () => {
    const lecteur = authContextFor(SEED_USER_IDS.lecteur);
    const editeur = authContextFor(SEED_USER_IDS.editeur);
    const admin = authContextFor(SEED_USER_IDS.admin);

    // Network metadata & file serving
    const metaRes = await invokeThroughHooks({
      method: "GET",
      path: "/api/network/current",
      cookies: lecteur.cookies,
      handler: networkCurrentRoute.GET,
    });
    expect(metaRes.response.status).toBe(200);
    const meta = (await metaRes.response.json()) as { buildId: string; isStale: boolean };
    expect(meta.buildId).toBeTruthy();

    const fileRes = await invokeThroughHooks({
      method: "GET",
      path: "/api/network/files/gateways.json",
      routeParams: { file: "gateways.json" },
      cookies: lecteur.cookies,
      handler: networkFileRoute.GET,
    });
    expect(fileRes.response.status).toBe(200);

    const traversalRes = await invokeThroughHooks({
      method: "GET",
      path: "/api/network/files/secret.txt",
      routeParams: { file: "secret.txt" },
      cookies: lecteur.cookies,
      handler: networkFileRoute.GET,
    });
    expect(traversalRes.response.status).toBe(404);

    // Corrections CRUD (editeur allowed, lecteur denied)
    const corRes = await invokeThroughHooks({
      method: "POST",
      path: "/api/corrections",
      cookies: editeur.cookies,
      headers: editeur.headers,
      body: {
        sectionRef: {
          a: [2.70277, 48.14962],
          b: [2.70198, 48.14957],
          name: "Rue Albert Ouvré",
          osmWayIds: [23336906],
        },
        field: "width",
        value: "3.2",
        reason: "Mesuré sur place avec les services techniques",
      },
      handler: correctionsRoute.POST,
    });
    expect(corRes.response.status).toBe(201);
    const createdCor = (await corRes.response.json()) as {
      correction: { id: string; createdBy: string };
    };
    expect(createdCor.correction.createdBy).toBe(SEED_USER_IDS.editeur);

    const listCor = await invokeThroughHooks({
      method: "GET",
      path: "/api/corrections",
      cookies: lecteur.cookies,
      handler: correctionsRoute.GET,
    });
    expect(
      ((await listCor.response.json()) as { corrections: unknown[] }).corrections,
    ).toHaveLength(1);

    const delCor = await invokeThroughHooks({
      method: "DELETE",
      path: `/api/corrections/${createdCor.correction.id}`,
      routeParams: { id: createdCor.correction.id },
      cookies: editeur.cookies,
      headers: editeur.headers,
      handler: correctionByIdRoute.DELETE,
    });
    expect(delCor.response.status).toBe(200);

    // Admin-only settings, users, and pipeline run
    const deniedSettings = await invokeThroughHooks({
      method: "GET",
      path: "/api/settings",
      cookies: editeur.cookies,
      handler: settingsRoute.GET,
    });
    expect(deniedSettings.response.status).toBe(403);

    const putSettings = await invokeThroughHooks({
      method: "PUT",
      path: "/api/settings",
      cookies: admin.cookies,
      headers: admin.headers,
      body: {
        settings: {
          emergency: {
            stationName: "CIS Château-Landon",
            stationLatLon: [48.1492, 2.7014],
            thresholdMin: 3,
            respectOneway: true,
          },
        },
        placesMairie: [
          { id: "mairie:1", kind: "ecole", name: "École élémentaire", lon: 2.701, lat: 48.149 },
        ],
        gatewayEdits: [{ gatewayId: "gw-d43", name: "D43 vers Nemours", weight: 2.5, enabled: 1 }],
      },
      handler: settingsRoute.PUT,
    });
    expect(putSettings.response.status).toBe(200);
    const updatedSettings = (await putSettings.response.json()) as {
      placesMairie: unknown[];
      gatewayEdits: unknown[];
    };
    expect(updatedSettings.placesMairie).toHaveLength(1);
    expect(updatedSettings.gatewayEdits).toHaveLength(1);

    // Users CRUD
    const createUserRes = await invokeThroughHooks({
      method: "POST",
      path: "/api/users",
      cookies: admin.cookies,
      headers: admin.headers,
      body: { email: "voirie@chateau-landon.fr", name: "Agent Voirie", role: "lecteur" },
      handler: usersRoute.POST,
    });
    expect(createUserRes.response.status).toBe(201);
    const createdUser = (await createUserRes.response.json()) as { user: { id: string } };

    const patchUserRes = await invokeThroughHooks({
      method: "PATCH",
      path: `/api/users/${createdUser.user.id}`,
      routeParams: { id: createdUser.user.id },
      cookies: admin.cookies,
      headers: admin.headers,
      body: { role: "editeur" },
      handler: userByIdRoute.PATCH,
    });
    expect(patchUserRes.response.status).toBe(200);

    // Pipeline run (editeur denied, admin allowed)
    const deniedPipe = await invokeThroughHooks({
      method: "POST",
      path: "/api/pipeline/run",
      cookies: editeur.cookies,
      headers: editeur.headers,
      handler: pipelineRunRoute.POST,
    });
    expect(deniedPipe.response.status).toBe(403);

    const okPipe = await invokeThroughHooks({
      method: "POST",
      path: "/api/pipeline/run",
      cookies: admin.cookies,
      headers: admin.headers,
      handler: pipelineRunRoute.POST,
    });
    expect(okPipe.response.status).toBe(202);
  });

  it("REQ-PUB-03 REQ-PUB-06 checks Château-Landon BAN addresses without setting cookies, enforces rate limit, and classifies closed / ok / notFound", async () => {
    // Closed street with riverains=1 (Rue Albert Ouvré on seeded published brocante)
    const closedRes = await invokeThroughHooks({
      method: "GET",
      path: "/api/public/address?q=Rue+Albert+Ouvre&slug=brocante-de-printemps-2027",
      handler: publicAddressRoute.GET,
    });
    expect(closedRes.response.status).toBe(200);
    expect(closedRes.cookieActions).toHaveLength(0);
    expect(closedRes.response.headers.get("set-cookie")).toBeNull();
    const closedData = (await closedRes.response.json()) as {
      status: string;
      address: { street: string } | null;
    };
    expect(closedData.status).toBe("closed");
    expect(closedData.address?.street).toContain("Albert Ouvré");

    // Unaffected Château-Landon address (Rue du Bas Larry)
    const okRes = await invokeThroughHooks({
      method: "GET",
      path: "/api/public/address?q=13+Rue+du+Bas+Larry&slug=brocante-de-printemps-2027",
      handler: publicAddressRoute.GET,
    });
    expect(okRes.response.status).toBe(200);
    expect(((await okRes.response.json()) as { status: string }).status).toBe("ok");

    // Address outside Château-Landon -> notFound
    const notFoundRes = await invokeThroughHooks({
      method: "GET",
      path: "/api/public/address?q=10+Champs+Elysees+Paris&slug=brocante-de-printemps-2027",
      handler: publicAddressRoute.GET,
    });
    expect(notFoundRes.response.status).toBe(200);
    expect(((await notFoundRes.response.json()) as { status: string }).status).toBe("notFound");

    // Draft event is NOT exposed on public endpoint -> 404
    const draftRes = await invokeThroughHooks({
      method: "GET",
      path: "/api/public/address?q=Place+du+Marche&slug=marche-hebdomadaire-place-du-marche",
      handler: publicAddressRoute.GET,
    });
    expect(draftRes.response.status).toBe(404);

    // Rate-limit triggers on 6th public request within window (configured maxRequests=5)
    await invokeThroughHooks({
      method: "GET",
      path: "/api/public/address?q=13+Rue+du+Bas+Larry",
      handler: publicAddressRoute.GET,
    });
    const rateLimited = await invokeThroughHooks({
      method: "GET",
      path: "/api/public/address?q=13+Rue+du+Bas+Larry",
      handler: publicAddressRoute.GET,
    });
    expect(rateLimited.response.status).toBe(429);
  });
});
