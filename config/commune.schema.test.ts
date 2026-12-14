import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

interface DefaultSpeeds {
  urban: number;
  rural: number;
  residential: number;
  living_street: number;
  service: number;
}

interface HgvLimits {
  minWidthM: number;
  minWeightT: number;
  minHeightM: number;
}

interface EmergencyConfig {
  stationName: string;
  stationLatLon: [number, number];
  thresholdMin: number;
  respectOneway: boolean;
}

interface PublicContact {
  phone: string;
}

interface CommuneConfig {
  name: string;
  postcode: string;
  insee: string;
  bufferKm: number;
  timezone: string;
  defaultSpeeds: DefaultSpeeds;
  hgvLimits: HgvLimits;
  emergency: EmergencyConfig;
  publicContact: PublicContact;
  builtUpArea: number[][][][] | null;
  zone30Notes: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function loadCommuneConfig(): CommuneConfig {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const raw = fs.readFileSync(path.join(dir, "commune.json"), "utf8");
  const parsed: unknown = JSON.parse(raw);

  if (!isRecord(parsed)) {
    throw new Error("commune.json must be a JSON object");
  }

  return parsed as unknown as CommuneConfig;
}

describe("config/commune.json schema", () => {
  it("REQ-NET-01 validates Château-Landon commune config and 3 km buffer", () => {
    const config = loadCommuneConfig();

    expect(config.name).toBe("Château-Landon");
    expect(config.postcode).toBe("77570");
    expect(config.insee).toMatch(/^\d{5}$/);
    expect(config.insee).toBe("77099");
    expect(config.bufferKm).toBe(3);
    expect(isPositiveNumber(config.bufferKm)).toBe(true);
    expect(config.timezone).toBe("Europe/Paris");

    // Default speeds per technical-architecture.md §12
    expect(config.defaultSpeeds).toEqual({
      urban: 50,
      rural: 80,
      residential: 30,
      living_street: 20,
      service: 20,
    });
    for (const speed of Object.values(config.defaultSpeeds)) {
      expect(isPositiveNumber(speed)).toBe(true);
    }

    // HGV limits per technical-architecture.md §12 & REQ-IMP-04
    expect(config.hgvLimits).toEqual({
      minWidthM: 3.5,
      minWeightT: 19,
      minHeightM: 4.0,
    });

    // Emergency and public contact schema (placeholders kept explicit until mairie confirmation)
    expect(typeof config.emergency.stationName).toBe("string");
    expect(config.emergency.stationName.length).toBeGreaterThan(0);
    expect(Array.isArray(config.emergency.stationLatLon)).toBe(true);
    expect(config.emergency.stationLatLon).toHaveLength(2);
    expect(typeof config.emergency.stationLatLon[0]).toBe("number");
    expect(typeof config.emergency.stationLatLon[1]).toBe("number");
    expect(isPositiveNumber(config.emergency.thresholdMin)).toBe(true);
    expect(config.emergency.respectOneway).toBe(true);

    expect(typeof config.publicContact.phone).toBe("string");
    expect(config.publicContact.phone.length).toBeGreaterThan(0);

    // Verified from service-public.gouv.fr (Mairie de Château-Landon)
    expect(config.publicContact.phone).toBe("01 60 55 50 20");
    // Unconfirmed mairie fields must remain explicitly marked TO_CONFIRM / null
    expect(config.emergency.stationName).toBe("TO_CONFIRM");
    expect(config.emergency.stationLatLon).toEqual([0, 0]);
    expect(config.builtUpArea).toBeNull();
    expect(config.zone30Notes).toBe("TO_CONFIRM");
  });
});
