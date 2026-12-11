import { describe, expect, it } from "vitest";
import {
  extractConditionalTags,
  isAnyMotorVehicleAllowed,
  parseAccess,
  parseDirection,
  parseHighwayClass,
  parseLimits,
  parseMaxspeed,
  parseMetres,
  parseTonnes,
  resolveSpeed,
} from "../src/parse-tags.js";

const DEFAULT_SPEEDS = {
  urban: 50,
  rural: 80,
  residential: 30,
  living_street: 20,
  service: 20,
};

describe("REQ-NET-02 highway class inclusion", () => {
  it("REQ-NET-02 accepts all required highway classes and their _link variants", () => {
    expect(parseHighwayClass("motorway")).toBe("motorway");
    expect(parseHighwayClass("motorway_link")).toBe("motorway");
    expect(parseHighwayClass("trunk")).toBe("trunk");
    expect(parseHighwayClass("trunk_link")).toBe("trunk");
    expect(parseHighwayClass("primary")).toBe("primary");
    expect(parseHighwayClass("primary_link")).toBe("primary");
    expect(parseHighwayClass("secondary")).toBe("secondary");
    expect(parseHighwayClass("secondary_link")).toBe("secondary");
    expect(parseHighwayClass("tertiary")).toBe("tertiary");
    expect(parseHighwayClass("tertiary_link")).toBe("tertiary");
    expect(parseHighwayClass("unclassified")).toBe("unclassified");
    expect(parseHighwayClass("residential")).toBe("residential");
    expect(parseHighwayClass("living_street")).toBe("living_street");
    expect(parseHighwayClass("service")).toBe("service");
  });

  it("REQ-NET-02 rejects non-motorized highway classes", () => {
    expect(parseHighwayClass("footway")).toBeNull();
    expect(parseHighwayClass("cycleway")).toBeNull();
    expect(parseHighwayClass("path")).toBeNull();
    expect(parseHighwayClass("track")).toBeNull();
    expect(parseHighwayClass("steps")).toBeNull();
    expect(parseHighwayClass("pedestrian")).toBeNull();
    expect(parseHighwayClass(undefined)).toBeNull();
  });
});

describe("REQ-NET-03 direction parsing — every row of specs/data-model.md §3.1", () => {
  it("REQ-NET-03 §3.1 Row 1: no oneway or oneway=no -> forward + backward", () => {
    const noTag = parseDirection({ highway: "residential" });
    expect(noTag).toMatchObject({
      forward: true,
      backward: true,
      backwardBusOnly: false,
      reversible: false,
    });

    const explicitNo = parseDirection({ highway: "residential", oneway: "no" });
    expect(explicitNo).toMatchObject({
      forward: true,
      backward: true,
      backwardBusOnly: false,
      reversible: false,
    });
  });

  it("REQ-NET-03 §3.1 Row 2: oneway=yes / true / 1 -> forward only", () => {
    for (const val of ["yes", "true", "1"]) {
      const res = parseDirection({ highway: "residential", oneway: val });
      expect(res.forward).toBe(true);
      expect(res.backward).toBe(false);
      expect(res.reversible).toBe(false);
    }
  });

  it("REQ-NET-03 §3.1 Row 3: oneway=-1 / reverse -> backward only", () => {
    for (const val of ["-1", "reverse"]) {
      const res = parseDirection({ highway: "residential", oneway: val });
      expect(res.forward).toBe(false);
      expect(res.backward).toBe(true);
      expect(res.reversible).toBe(false);
    }
  });

  it("REQ-NET-03 §3.1 Row 4: junction=roundabout or circular (no oneway tag) -> forward only", () => {
    const rb = parseDirection({ highway: "secondary", junction: "roundabout" });
    expect(rb.forward).toBe(true);
    expect(rb.backward).toBe(false);

    const circ = parseDirection({ highway: "tertiary", junction: "circular" });
    expect(circ.forward).toBe(true);
    expect(circ.backward).toBe(false);

    // Explicit oneway=no overrides implicit roundabout rule
    const explicit = parseDirection({ highway: "tertiary", junction: "circular", oneway: "no" });
    expect(explicit.forward).toBe(true);
    expect(explicit.backward).toBe(true);
  });

  it("REQ-NET-03 §3.1 Row 5: oneway=reversible / alternating -> none for routing and flagged", () => {
    for (const val of ["reversible", "alternating"]) {
      const res = parseDirection({ highway: "secondary", oneway: val });
      expect(res.forward).toBe(false);
      expect(res.backward).toBe(false);
      expect(res.reversible).toBe(true);
    }
  });

  it("REQ-NET-03 §3.1 Row 6: highway=motorway / motorway_link (no oneway tag) -> forward only", () => {
    const mw = parseDirection({ highway: "motorway" });
    expect(mw.forward).toBe(true);
    expect(mw.backward).toBe(false);

    const mwLink = parseDirection({ highway: "motorway_link" });
    expect(mwLink.forward).toBe(true);
    expect(mwLink.backward).toBe(false);
  });

  it("REQ-NET-03 §3.1 Row 7: oneway:bus=no and oneway:psv=no -> adds backward edge allowed only for bus", () => {
    const busContra = parseDirection({ highway: "residential", oneway: "yes", "oneway:bus": "no" });
    expect(busContra.forward).toBe(true);
    expect(busContra.backward).toBe(false);
    expect(busContra.backwardBusOnly).toBe(true);

    const psvContra = parseDirection({ highway: "residential", oneway: "yes", "oneway:psv": "no" });
    expect(psvContra.forward).toBe(true);
    expect(psvContra.backward).toBe(false);
    expect(psvContra.backwardBusOnly).toBe(true);
  });

  it("REQ-NET-03 §3.1 Row 8: oneway:bicycle=no -> ignored for motor vehicles", () => {
    const res = parseDirection({ highway: "residential", oneway: "yes", "oneway:bicycle": "no" });
    expect(res.forward).toBe(true);
    expect(res.backward).toBe(false);
    expect(res.backwardBusOnly).toBe(false);
  });
});

describe("REQ-NET-04 access parsing — every row of specs/data-model.md §3.2", () => {
  it("REQ-NET-04 §3.2 Row 1: yes / permissive / designated -> yes", () => {
    for (const val of ["yes", "permissive", "designated"]) {
      expect(parseAccess({ access: val })).toEqual({
        car: "yes",
        hgv: "yes",
        bus: "yes",
        emergency: "yes",
      });
    }
  });

  it("REQ-NET-04 §3.2 Row 2: destination / delivery / customers -> destination", () => {
    for (const val of ["destination", "delivery", "customers"]) {
      expect(parseAccess({ motor_vehicle: val })).toEqual({
        car: "destination",
        hgv: "destination",
        bus: "destination",
        emergency: "destination",
      });
    }
  });

  it("REQ-NET-04 §3.2 Row 3: no / private / agricultural / forestry -> no (emergency private -> yes)", () => {
    expect(parseAccess({ access: "private" })).toEqual({
      car: "no",
      hgv: "no",
      bus: "no",
      emergency: "yes",
    });
    expect(isAnyMotorVehicleAllowed(parseAccess({ access: "private" }))).toBe(true);

    for (const val of ["no", "agricultural", "forestry"]) {
      const allow = parseAccess({ access: val });
      expect(allow).toEqual({
        car: "no",
        hgv: "no",
        bus: "no",
        emergency: "no",
      });
      expect(isAnyMotorVehicleAllowed(allow)).toBe(false);
    }
  });

  it("REQ-NET-04 §3.2 evaluation order: access -> vehicle -> motor_vehicle -> profile-specific", () => {
    const allow = parseAccess({
      access: "no",
      vehicle: "destination",
      motor_vehicle: "yes",
      hgv: "no",
      psv: "yes",
      bus: "destination",
      emergency: "yes",
    });
    expect(allow).toEqual({
      car: "yes",
      hgv: "no",
      bus: "destination",
      emergency: "yes",
    });

    const busOnlyStreet = parseAccess({
      motor_vehicle: "no",
      psv: "designated",
      emergency: "yes",
    });
    expect(busOnlyStreet).toEqual({
      car: "no",
      hgv: "no",
      bus: "yes",
      emergency: "yes",
    });
  });

  it("REQ-NET-04 §3.2 collects *:conditional tags for data report without evaluating them", () => {
    const conditionals = extractConditionalTags({
      highway: "residential",
      "access:conditional": "no @ (Tu 07:00-14:00)",
      "hgv:conditional": "no @ (22:00-06:00)",
      name: "Place du Marché",
    });
    expect(conditionals).toEqual([
      { key: "access:conditional", value: "no @ (Tu 07:00-14:00)" },
      { key: "hgv:conditional", value: "no @ (22:00-06:00)" },
    ]);
  });
});

describe("REQ-NET-04 limits & maxspeed parsing — every row of specs/data-model.md §3.3", () => {
  it("REQ-NET-04 §3.3 Row 1: maxwidth and maxwidth:physical handle metres, decimal commas, m suffix, and imperial 7'6\"", () => {
    expect(parseMetres("3")).toBe(3);
    expect(parseMetres("3.5")).toBe(3.5);
    expect(parseMetres("3,5")).toBe(3.5);
    expect(parseMetres("2.5 m")).toBe(2.5);
    expect(parseMetres(`7'6"`)).toBeCloseTo(2.286, 3);

    const parsed = parseLimits({ maxwidth: "3,5", "maxwidth:physical": "2.8 m" });
    expect(parsed.limits.widthM).toBe(2.8);
    expect(parsed.widthKnown).toBe(true);
  });

  it("REQ-NET-04 §3.3 Row 2: maxweight and maxweightrating:hgv parsed as tonnes", () => {
    expect(parseTonnes("19")).toBe(19);
    expect(parseTonnes("7.5 t")).toBe(7.5);
    expect(parseTonnes("3.5")).toBe(3.5);
    expect(parseTonnes("3,5 t")).toBe(3.5);

    const parsed = parseLimits({ maxweight: "19", "maxweightrating:hgv": "7.5 t" });
    expect(parsed.limits.weightT).toBe(7.5);
  });

  it("REQ-NET-04 §3.3 Row 3: maxheight and maxheight:physical handle units and flag default/none/below_default", () => {
    const numeric = parseLimits({ maxheight: "3,8 m", "maxheight:physical": "4.2" });
    expect(numeric.limits.heightM).toBe(3.8);
    expect(numeric.flaggedMaxheightValues).toHaveLength(0);

    for (const special of ["default", "none", "below_default"]) {
      const flagged = parseLimits({ maxheight: special });
      expect(flagged.limits.heightM).toBeUndefined();
      expect(flagged.flaggedMaxheightValues).toEqual([{ key: "maxheight", value: special }]);
    }
  });

  it("REQ-NET-04 §3.3 Row 4: maxlength parsed as metres", () => {
    const parsed = parseLimits({ maxlength: "10,5 m" });
    expect(parsed.limits.lengthM).toBe(10.5);
  });

  it("REQ-NET-04 §3.3 Row 5: width used as carriageway hint when maxwidth absent (HGV warning if < 4.5 m) and sets widthKnown", () => {
    const narrow = parseLimits({ width: "4.0" });
    expect(narrow.carriagewayWidthM).toBe(4.0);
    expect(narrow.hgvWidthHintWarning).toBe(true);
    expect(narrow.widthKnown).toBe(true);

    const wide = parseLimits({ width: "6.0" });
    expect(wide.carriagewayWidthM).toBe(6.0);
    expect(wide.hgvWidthHintWarning).toBe(false);
    expect(wide.widthKnown).toBe(true);

    // When maxwidth is present, width is NOT treated as an absent-maxwidth hint warning
    const withMaxwidth = parseLimits({ maxwidth: "3.2", width: "4.0" });
    expect(withMaxwidth.limits.widthM).toBe(3.2);
    expect(withMaxwidth.hgvWidthHintWarning).toBe(false);
    expect(withMaxwidth.widthKnown).toBe(true);

    // Without width or maxwidth, widthKnown is false unless a width correction is present
    expect(parseLimits({}).widthKnown).toBe(false);
    expect(parseLimits({}, true).widthKnown).toBe(true);
  });

  it("REQ-NET-04 §3.3 Row 6: maxspeed parses numeric values and French implicit codes", () => {
    expect(parseMaxspeed("30")).toBe(30);
    expect(parseMaxspeed("FR:urban")).toBe(50);
    expect(parseMaxspeed("FR:rural")).toBe(80);
    expect(parseMaxspeed("FR:zone30")).toBe(30);
    expect(parseMaxspeed("FR:walk")).toBe(20);

    expect(resolveSpeed({ maxspeed: "FR:zone30" }, "secondary", true, DEFAULT_SPEEDS)).toEqual({
      speedKmh: 30,
      speedSource: "maxspeed",
    });
    expect(resolveSpeed({}, "secondary", true, DEFAULT_SPEEDS)).toEqual({
      speedKmh: 50,
      speedSource: "default",
    });
    expect(resolveSpeed({}, "secondary", false, DEFAULT_SPEEDS)).toEqual({
      speedKmh: 80,
      speedSource: "default",
    });
    expect(resolveSpeed({}, "residential", true, DEFAULT_SPEEDS)).toEqual({
      speedKmh: 30,
      speedSource: "default",
    });
    expect(resolveSpeed({}, "living_street", true, DEFAULT_SPEEDS)).toEqual({
      speedKmh: 20,
      speedSource: "default",
    });
  });
});
