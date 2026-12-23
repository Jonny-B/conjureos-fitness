import { describe, expect, it } from "vitest";
import { fmtLift, fmtPace, liftToDisplay, liftToKg } from "./units";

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

describe("lifts", () => {
  it("shows a pound figure as it was typed", () => {
    for (let lb = 2.5; lb <= 1000; lb += 2.5) {
      expect(liftToDisplay(liftToKg(lb, "imperial"), "imperial")).toBe(lb);
    }
    expect(liftToDisplay(liftToKg(6.25, "imperial"), "imperial")).toBe(6.25);
  });
  it("shows a weight set in kilograms to the half pound", () => {
    expect(fmtLift(20, "imperial")).toBe("44 lb");
    expect(fmtLift(12, "imperial")).toBe("26.5 lb");
  });
  it("keeps small plates in kilograms", () => {
    expect(fmtLift(61.25, "metric")).toBe("61.25 kg");
  });
});
