import { describe, expect, it } from "vitest";
import { APP_TITLE, getAppBanner } from "./index.js";

describe("@deviation/web smoke", () => {
  it("builds French banner with engine version", () => {
    expect(APP_TITLE).toContain("Château-Landon");
    expect(getAppBanner()).toContain("moteur 0.1.0");
  });
});
