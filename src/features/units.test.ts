import { describe, expect, it } from "vitest";
import { fmtPace } from "./units";

describe("fmtPace", () => {
  it("never prints sixty seconds", () => {
    expect(fmtPace(359.6, "metric")).toBe("6:00");
    expect(fmtPace(359.4, "metric")).toBe("5:59");
    // 372.6 s/km is 599.6 s/mi.
    expect(fmtPace(372.6, "imperial")).toBe("10:00");
  });
  it("prints a dash when there is no pace", () => {
    expect(fmtPace(undefined, "metric")).toBe("—:—");
  });
});
