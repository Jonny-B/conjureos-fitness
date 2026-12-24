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
    for (let cents = 1; cents <= 100_000; cents += 7) {
      expect(liftToDisplay(liftToKg(cents / 100, "imperial"), "imperial")).toBe(cents / 100);
    }
  });
  it("shows a weight set in kilograms to the half pound", () => {
    expect(fmtLift(20, "imperial")).toBe("44 lb");
    expect(fmtLift(12, "imperial")).toBe("26.5 lb");
    for (let kg = 0.25; kg <= 105; kg += 0.25) expect((liftToDisplay(kg, "imperial") * 4) % 1).toBe(0);
  });
  it("keeps small plates in kilograms", () => {
    expect(fmtLift(61.25, "metric")).toBe("61.25 kg");
  });
});
