import { describe, expect, it } from "vitest";
import {
  EVENT_STATUSES,
  EVENT_TYPES,
  NNBSP,
  formatAddedTimeFr,
  formatDateFr,
  formatDateRangeFr,
  formatDistanceFr,
  formatShortDateFr,
  formatSingleDayFr,
  formatTimeFr,
  t,
} from "./index.js";

describe("apps/web/src/lib/i18n", () => {
  it("REQ-NFR-01 resolves typed French keys and interpolates parameters", () => {
    expect(t("app.name")).toBe("Déviation");
    expect(t("app.commune")).toBe("Château-Landon");
    expect(t("map.attribution")).toBe("© les contributeurs d'OpenStreetMap");

    const live = t("calc.done.live", { detours: 3, alerts: 2 });
    expect(live).toBe(`Calcul terminé${NNBSP}: 3 déviations, 2 alertes.`);

    const email = t("auth.sent", { email: "agnes@chateau-landon.fr" });
    expect(email).toContain("agnes@chateau-landon.fr");

    for (const status of EVENT_STATUSES) {
      expect(t(`status.${status}`)).toBeTruthy();
    }
    for (const eventType of EVENT_TYPES) {
      expect(t(`event.type.${eventType}`)).toBeTruthy();
    }
  });

  it("REQ-NFR-08 formats times in Europe/Paris with narrow no-break spaces (U+202F)", () => {
    // 2027-04-12 is in CEST (UTC+2)
    expect(formatTimeFr("2027-04-12T05:00:00Z")).toBe(`7${NNBSP}h`);
    expect(formatTimeFr("2027-04-12T05:30:00Z")).toBe(`7${NNBSP}h${NNBSP}30`);
    expect(formatTimeFr("2027-04-12T05:05:00Z")).toBe(`7${NNBSP}h${NNBSP}05`);

    // 2027-01-15 is in CET (UTC+1)
    expect(formatTimeFr("2027-01-15T06:00:00Z")).toBe(`7${NNBSP}h`);
    // Midnight in Europe/Paris must be 0 h (never 24 h)
    expect(formatTimeFr("2027-01-15T23:00:00Z")).toBe(`0${NNBSP}h`);
  });

  it("REQ-NFR-08 formats single-day and multi-day French date ranges in Europe/Paris", () => {
    // Saturday 12 April 2027? Wait: let's verify weekday dynamically — 2027-04-12 is Monday, 2027-06-12 is Saturday!
    // Let's test Saturday 13 June 2026 & Sunday 13 June 2027, and exact weekday output:
    const singleDay = formatSingleDayFr("2027-06-12T04:00:00Z", "2027-06-12T17:00:00Z");
    expect(singleDay).toBe(`samedi 12 juin 2027, 6${NNBSP}h – 19${NNBSP}h`);

    expect(formatDateRangeFr("2027-06-12T04:00:00Z", "2027-06-12T17:00:00Z")).toBe(singleDay);

    // Multi-day same month: Friday 11 June 2027 to Sunday 13 June 2027
    expect(formatDateRangeFr("2027-06-11T06:00:00Z", "2027-06-13T17:00:00Z")).toBe(
      "du vendredi 11 au dimanche 13 juin 2027",
    );

    // Multi-day across months: Sunday 30 May 2027 to Tuesday 1 June 2027
    expect(formatDateRangeFr("2027-05-30T06:00:00Z", "2027-06-01T17:00:00Z")).toBe(
      "du dimanche 30 mai au mardi 1 juin 2027",
    );

    // Multi-day across years
    expect(formatDateRangeFr("2026-12-31T08:00:00Z", "2027-01-01T18:00:00Z")).toBe(
      "du jeudi 31 décembre 2026 au vendredi 1 janvier 2027",
    );
  });

  it("REQ-NFR-08 formats short dates and calendar dates in French", () => {
    // 2025-04-12 is Saturday 12 April 2025
    expect(formatShortDateFr("2025-04-12T10:00:00Z")).toBe("sam. 12 avr.");
    expect(formatDateFr("2027-04-12T10:00:00Z")).toBe("12 avril 2027");
  });

  it("REQ-NFR-08 formats distances with comma decimal and narrow NBSP before units", () => {
    expect(formatDistanceFr(0)).toBe(`0${NNBSP}m`);
    expect(formatDistanceFr(650)).toBe(`650${NNBSP}m`);
    expect(formatDistanceFr(999.4)).toBe(`999${NNBSP}m`);
    expect(formatDistanceFr(999.6)).toBe(`1,0${NNBSP}km`);
    expect(formatDistanceFr(1000)).toBe(`1,0${NNBSP}km`);
    expect(formatDistanceFr(1400)).toBe(`1,4${NNBSP}km`);
    expect(formatDistanceFr(2360)).toBe(`2,4${NNBSP}km`);
  });

  it("REQ-NFR-08 formats added travel times rounded to 0.5 min with narrow NBSP", () => {
    expect(formatAddedTimeFr(0)).toBe(`+ 0${NNBSP}min`);
    expect(formatAddedTimeFr(90)).toBe(`+ 1,5${NNBSP}min`);
    expect(formatAddedTimeFr(180)).toBe(`+ 3${NNBSP}min`);
    expect(formatAddedTimeFr(195)).toBe(`+ 3,5${NNBSP}min`);
    expect(formatAddedTimeFr(170)).toBe(`+ 3${NNBSP}min`);
    expect(formatAddedTimeFr(72)).toBe(`+ 1${NNBSP}min`);
  });
});
