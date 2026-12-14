import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import type { NetworkBuild, SectionRef } from "@deviation/engine";
import { decodePolyline } from "@deviation/engine";
import {
  closures,
  events,
  openDatabase,
  settings,
  users,
  type AppDatabase,
  type NewClosureRow,
  type NewEventRow,
  type NewUserRow,
} from "./index.js";

export const SEED_USER_IDS = {
  editeur: "11111111-1111-4111-8111-111111111101",
  valideur: "11111111-1111-4111-8111-111111111102",
  lecteur: "11111111-1111-4111-8111-111111111103",
  admin: "11111111-1111-4111-8111-111111111104",
  ownerAdmin: "11111111-1111-4111-8111-111111111105",
} as const;

export const SEED_EVENT_IDS = {
  brocante: "22222222-2222-4222-8222-222222222201",
  marche: "22222222-2222-4222-8222-222222222202",
  saintJean: "22222222-2222-4222-8222-222222222203",
} as const;

export const SEED_CLOSURE_IDS = {
  brocantePlaceDuMarche: "33333333-3333-4333-8333-333333333301",
  brocanteRueAlbertOuvre: "33333333-3333-4333-8333-333333333302",
  marchePlaceDuMarche: "33333333-3333-4333-8333-333333333303",
  saintJeanCharlesDeGaulle: "33333333-3333-4333-8333-333333333304",
} as const;

const DEFAULT_CREATED_AT = "2027-01-15T09:00:00+01:00";
const DEFAULT_BUILD_ID = "2026-12-11T14:44:02.040Z";

export const DEMO_USERS: readonly NewUserRow[] = [
  {
    id: SEED_USER_IDS.editeur,
    email: "agnes@chateau-landon.fr",
    name: "Secrétariat de mairie",
    role: "editeur",
    active: 1,
    createdAt: DEFAULT_CREATED_AT,
  },
  {
    id: SEED_USER_IDS.valideur,
    email: "maire@chateau-landon.fr",
    name: "Benjamin Itié (Maire)",
    role: "valideur",
    active: 1,
    createdAt: DEFAULT_CREATED_AT,
  },
  {
    id: SEED_USER_IDS.lecteur,
    email: "technique@chateau-landon.fr",
    name: "Services techniques",
    role: "lecteur",
    active: 1,
    createdAt: DEFAULT_CREATED_AT,
  },
  {
    id: SEED_USER_IDS.admin,
    email: "admin@chateau-landon.fr",
    name: "Administration Mairie",
    role: "admin",
    active: 1,
    createdAt: DEFAULT_CREATED_AT,
  },
  {
    id: SEED_USER_IDS.ownerAdmin,
    email: "pankaj.purple@gmail.com",
    name: "Pankaj",
    role: "admin",
    active: 1,
    createdAt: DEFAULT_CREATED_AT,
  },
];

interface SeedSectionData {
  ref: SectionRef;
  coordinates: [number, number][];
}

// Verified fallback sections from packages/engine/test/fixtures/chateau-landon.network.json
const FALLBACK_SECTIONS: Record<
  | "placeDuMarche"
  | "rueAlbertOuvreA"
  | "rueAlbertOuvreB"
  | "rueCharlesDeGaulleA"
  | "rueCharlesDeGaulleB",
  SeedSectionData
> = {
  placeDuMarche: {
    ref: {
      a: [2.70351, 48.14968],
      b: [2.70317, 48.14948],
      name: "Place du Marché",
      osmWayIds: [23336908],
    },
    coordinates: [
      [2.70351, 48.14968],
      [2.70317, 48.14948],
    ],
  },
  rueAlbertOuvreA: {
    ref: {
      a: [2.70277, 48.14962],
      b: [2.70198, 48.14957],
      name: "Rue Albert Ouvré",
      osmWayIds: [23336906],
    },
    coordinates: [
      [2.70277, 48.14962],
      [2.70198, 48.14957],
    ],
  },
  rueAlbertOuvreB: {
    ref: {
      a: [2.70198, 48.14957],
      b: [2.70179, 48.14945],
      name: "Rue Albert Ouvré",
      osmWayIds: [23336906],
    },
    coordinates: [
      [2.70198, 48.14957],
      [2.70179, 48.14945],
    ],
  },
  rueCharlesDeGaulleA: {
    ref: {
      a: [2.70094, 48.14786],
      b: [2.70052, 48.1473],
      name: "Rue Charles de Gaulle",
      osmWayIds: [27154863],
    },
    coordinates: [
      [2.70094, 48.14786],
      [2.70052, 48.1473],
    ],
  },
  rueCharlesDeGaulleB: {
    ref: {
      a: [2.70052, 48.1473],
      b: [2.70029, 48.14696],
      name: "Rue Charles de Gaulle",
      osmWayIds: [27154863],
    },
    coordinates: [
      [2.70052, 48.1473],
      [2.70029, 48.14696],
    ],
  },
};

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../../..");
const DEFAULT_FIXTURE_NETWORK_PATH = path.join(
  REPO_ROOT,
  "packages/engine/test/fixtures/chateau-landon.network.json",
);

interface ResolvedNetworkSections {
  buildId: string;
  placeDuMarche: SeedSectionData;
  rueAlbertOuvre: SeedSectionData[];
  rueCharlesDeGaulle: SeedSectionData[];
}

function loadNetworkSections(networkPath: string): ResolvedNetworkSections {
  if (!fs.existsSync(networkPath)) {
    return {
      buildId: DEFAULT_BUILD_ID,
      placeDuMarche: FALLBACK_SECTIONS.placeDuMarche,
      rueAlbertOuvre: [FALLBACK_SECTIONS.rueAlbertOuvreA, FALLBACK_SECTIONS.rueAlbertOuvreB],
      rueCharlesDeGaulle: [
        FALLBACK_SECTIONS.rueCharlesDeGaulleA,
        FALLBACK_SECTIONS.rueCharlesDeGaulleB,
      ],
    };
  }

  const raw = fs.readFileSync(networkPath, "utf8");
  const network = JSON.parse(raw) as NetworkBuild;

  const findByName = (streetName: string, limit: number): SeedSectionData[] =>
    network.sections
      .filter((s) => s.inCommune && s.name === streetName)
      .slice(0, limit)
      .map((s) => ({
        ref: s.ref,
        coordinates: decodePolyline(s.geometry),
      }));

  const placeDuMarche = findByName("Place du Marché", 1)[0] ?? FALLBACK_SECTIONS.placeDuMarche;
  const rueAlbertOuvreFound = findByName("Rue Albert Ouvré", 2);
  const rueCharlesDeGaulleFound = findByName("Rue Charles de Gaulle", 2);

  return {
    buildId: network.buildId || DEFAULT_BUILD_ID,
    placeDuMarche,
    rueAlbertOuvre:
      rueAlbertOuvreFound.length > 0
        ? rueAlbertOuvreFound
        : [FALLBACK_SECTIONS.rueAlbertOuvreA, FALLBACK_SECTIONS.rueAlbertOuvreB],
    rueCharlesDeGaulle:
      rueCharlesDeGaulleFound.length > 0
        ? rueCharlesDeGaulleFound
        : [FALLBACK_SECTIONS.rueCharlesDeGaulleA, FALLBACK_SECTIONS.rueCharlesDeGaulleB],
  };
}

function mergeCoordinates(sections: SeedSectionData[]): [number, number][] {
  const coords: [number, number][] = [];
  for (const section of sections) {
    for (const point of section.coordinates) {
      const prev = coords[coords.length - 1];
      if (!prev || prev[0] !== point[0] || prev[1] !== point[1]) {
        coords.push(point);
      }
    }
  }
  return coords;
}

function toLineStringJson(sections: SeedSectionData[]): string {
  return JSON.stringify({
    type: "LineString",
    coordinates: mergeCoordinates(sections),
  });
}

const DEFAULT_SETTINGS: ReadonlyArray<{ key: string; value: Record<string, unknown> }> = [
  {
    key: "speeds",
    value: {
      urban: 50,
      rural: 80,
      residential: 30,
      living_street: 20,
      service: 20,
    },
  },
  {
    key: "hgvLimits",
    value: {
      minWidthM: 3.5,
      minWeightT: 19,
      minHeightM: 4.0,
    },
  },
  {
    key: "emergency",
    value: {
      stationName: "Centre de secours de Château-Landon",
      stationLatLon: [48.1492, 2.7014],
      thresholdMin: 2,
      respectOneway: true,
    },
  },
];

export interface SeedOptions {
  networkFixturePath?: string;
}

export interface SeedSummary {
  usersInserted: number;
  eventsInserted: number;
  closuresInserted: number;
  settingsInserted: number;
  buildId: string;
}

/**
 * Idempotently seeds demo users (all 4 roles), default settings, and sample Château-Landon events
 * backed by real sections from `chateau-landon.network.json`.
 */
export function seedDatabase(db: AppDatabase, options: SeedOptions = {}): SeedSummary {
  const sections = loadNetworkSections(options.networkFixturePath ?? DEFAULT_FIXTURE_NETWORK_PATH);

  let usersInserted = 0;
  for (const user of DEMO_USERS) {
    const existing = db.select({ id: users.id }).from(users).where(eq(users.id, user.id)).get();
    if (!existing) {
      db.insert(users).values(user).onConflictDoNothing().run();
      usersInserted += 1;
    }
  }

  let settingsInserted = 0;
  for (const entry of DEFAULT_SETTINGS) {
    const existing = db
      .select({ key: settings.key })
      .from(settings)
      .where(eq(settings.key, entry.key))
      .get();
    if (!existing) {
      db.insert(settings)
        .values({ key: entry.key, value: JSON.stringify(entry.value) })
        .onConflictDoNothing()
        .run();
      settingsInserted += 1;
    }
  }

  const sampleEvents: readonly NewEventRow[] = [
    {
      id: SEED_EVENT_IDS.brocante,
      slug: "brocante-de-printemps-2027",
      name: "Brocante de printemps",
      type: "brocante",
      organiser: "Comité des fêtes de Château-Landon",
      description:
        "Brocante annuelle dans le centre-bourg autour de la Place du Marché et de la Rue Albert Ouvré.",
      startsAt: "2027-04-12T06:00:00+02:00",
      endsAt: "2027-04-12T19:00:00+02:00",
      status: "publie",
      isTemplate: 1,
      duplicatedFrom: null,
      arreteNumber: "2027-042",
      arreteDate: "2027-04-01",
      notes: "Prévoir les barrières dès 5 h 30 sur la Place du Marché.",
      networkBuildId: sections.buildId,
      version: 3,
      createdBy: SEED_USER_IDS.editeur,
      createdAt: DEFAULT_CREATED_AT,
      updatedAt: "2027-04-01T14:30:00+02:00",
    },
    {
      id: SEED_EVENT_IDS.marche,
      slug: "marche-hebdomadaire-place-du-marche",
      name: "Marché hebdomadaire — Place du Marché",
      type: "marche",
      organiser: "Mairie de Château-Landon",
      description: "Fermeture de la Place du Marché pour le marché du jeudi matin.",
      startsAt: "2027-05-06T07:00:00+02:00",
      endsAt: "2027-05-06T13:30:00+02:00",
      status: "brouillon",
      isTemplate: 1,
      duplicatedFrom: null,
      arreteNumber: null,
      arreteDate: null,
      notes: null,
      networkBuildId: sections.buildId,
      version: 1,
      createdBy: SEED_USER_IDS.editeur,
      createdAt: DEFAULT_CREATED_AT,
      updatedAt: DEFAULT_CREATED_AT,
    },
    {
      id: SEED_EVENT_IDS.saintJean,
      slug: "fete-de-la-saint-jean-2027",
      name: "Fête de la Saint-Jean",
      type: "fete",
      organiser: "Association Animation Château-Landon",
      description: "Défilé et animations en soirée dans la Rue Charles de Gaulle.",
      startsAt: "2027-06-19T18:00:00+02:00",
      endsAt: "2027-06-20T01:00:00+02:00",
      status: "a_valider",
      isTemplate: 0,
      duplicatedFrom: null,
      arreteNumber: null,
      arreteDate: null,
      notes: null,
      networkBuildId: sections.buildId,
      version: 2,
      createdBy: SEED_USER_IDS.editeur,
      createdAt: DEFAULT_CREATED_AT,
      updatedAt: "2027-05-20T10:15:00+02:00",
    },
  ];

  let eventsInserted = 0;
  for (const event of sampleEvents) {
    const existing = db.select({ id: events.id }).from(events).where(eq(events.id, event.id)).get();
    if (!existing) {
      db.insert(events).values(event).onConflictDoNothing().run();
      eventsInserted += 1;
    }
  }

  const sampleClosures: readonly NewClosureRow[] = [
    {
      id: SEED_CLOSURE_IDS.brocantePlaceDuMarche,
      eventId: SEED_EVENT_IDS.brocante,
      sectionRefs: JSON.stringify([sections.placeDuMarche.ref]),
      startOffset: 0,
      endOffset: 1,
      direction: "both",
      startsAt: null,
      endsAt: null,
      excRiverains: 0,
      excSecours: 1,
      excBus: 0,
      excLivraisons: 0,
      geometry: toLineStringJson([sections.placeDuMarche]),
      label: "Place du Marché",
    },
    {
      id: SEED_CLOSURE_IDS.brocanteRueAlbertOuvre,
      eventId: SEED_EVENT_IDS.brocante,
      sectionRefs: JSON.stringify(sections.rueAlbertOuvre.map((s) => s.ref)),
      startOffset: 0,
      endOffset: 1,
      direction: "both",
      startsAt: null,
      endsAt: null,
      excRiverains: 1,
      excSecours: 1,
      excBus: 0,
      excLivraisons: 1,
      geometry: toLineStringJson(sections.rueAlbertOuvre),
      label: "Rue Albert Ouvré (de la Place du Marché à la Rue du Gâtinais)",
    },
    {
      id: SEED_CLOSURE_IDS.marchePlaceDuMarche,
      eventId: SEED_EVENT_IDS.marche,
      sectionRefs: JSON.stringify([sections.placeDuMarche.ref]),
      startOffset: 0,
      endOffset: 1,
      direction: "both",
      startsAt: null,
      endsAt: null,
      excRiverains: 0,
      excSecours: 1,
      excBus: 0,
      excLivraisons: 1,
      geometry: toLineStringJson([sections.placeDuMarche]),
      label: "Place du Marché",
    },
    {
      id: SEED_CLOSURE_IDS.saintJeanCharlesDeGaulle,
      eventId: SEED_EVENT_IDS.saintJean,
      sectionRefs: JSON.stringify(sections.rueCharlesDeGaulle.map((s) => s.ref)),
      startOffset: 0,
      endOffset: 1,
      direction: "both",
      startsAt: null,
      endsAt: null,
      excRiverains: 1,
      excSecours: 1,
      excBus: 0,
      excLivraisons: 0,
      geometry: toLineStringJson(sections.rueCharlesDeGaulle),
      label: "Rue Charles de Gaulle",
    },
  ];

  let closuresInserted = 0;
  for (const closure of sampleClosures) {
    const existing = db
      .select({ id: closures.id })
      .from(closures)
      .where(eq(closures.id, closure.id))
      .get();
    if (!existing) {
      db.insert(closures).values(closure).onConflictDoNothing().run();
      closuresInserted += 1;
    }
  }

  return {
    usersInserted,
    eventsInserted,
    closuresInserted,
    settingsInserted,
    buildId: sections.buildId,
  };
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const handle = openDatabase({ migrate: true });
  try {
    const summary = seedDatabase(handle.db);
    console.log(
      `Seeded database (${handle.path}): ${summary.usersInserted} users, ${summary.eventsInserted} events, ${summary.closuresInserted} closures, ${summary.settingsInserted} settings (build ${summary.buildId}).`,
    );
  } finally {
    handle.close();
  }
}
