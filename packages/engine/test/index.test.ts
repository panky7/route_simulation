import { describe, expect, it } from "vitest";
import { ENGINE_VERSION } from "../src/index.js";

describe("@deviation/engine smoke", () => {
  it("exports engine version", () => {
    expect(ENGINE_VERSION).toBe("0.1.0");
  });
});
