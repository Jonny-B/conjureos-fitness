// @vitest-environment jsdom
/** What the calories are worked out from, and what the screen says about it. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getRepository } from "../data/repository";
import { freshDevice, mount, text, unmount } from "../testing/screen";
import { DEFAULT_PROFILE, type Workout, type WorkoutSession } from "../types";
import { BurnEstimate } from "./BurnEstimate";

const RUN: Workout = { id: "w", name: "Easy run", kind: "run", exercises: [] };
// 5 km in 30 minutes: MET 10.
const SESSION: WorkoutSession = {
  id: "s",
  date: "2026-12-23",
  planned: [],
  actual: [],
  reprompts: [],
  completedAt: "2026-12-23T10:00:00Z",
  durationSec: 1800,
  cardio: { distanceKm: 5, durationSec: 1800, source: "manual" },
};

beforeEach(() => void freshDevice());
afterEach(unmount);

const show = () =>
  mount(<BurnEstimate session={SESSION} workout={RUN} onConfirm={async () => {}} onSkip={async () => {}} />);

describe("BurnEstimate", () => {
  it("uses the newest weigh-in, not the profile, and says which weight", async () => {
    const repo = await getRepository();
    await repo.saveProfile({ ...DEFAULT_PROFILE, weightKg: 80, age: 41 });
    await repo.upsertWeight({ date: "2026-12-01", weightKg: 100 });
    await repo.upsertWeight({ date: "2026-12-20", weightKg: 110 });
    const el = await show();
    expect(el.querySelector(".big-number")!.textContent).toBe("550");
    expect(text()).toContain("your weight, 110 kg");
  });

  it("uses the profile when there is no weigh-in", async () => {
    await (await getRepository()).saveProfile({ ...DEFAULT_PROFILE, weightKg: 80, units: "imperial" });
    const el = await show();
    expect(el.querySelector(".big-number")!.textContent).toBe("400");
    expect(text()).toContain("your weight, 176.4 lb");
  });

  it("says so when the weight is only the average a plan starts from (bug hunt D8 S5)", async () => {
    const repo = await getRepository();
    for (const over of [{}, { age: 45, sex: "male" }, { age: 45, heightCm: 182, placeholderStats: true }] as const) {
      await repo.saveProfile({ ...DEFAULT_PROFILE, ...over });
      await show();
      expect(text()).toContain("Calories need your weight, so this uses an average of 70 kg");
      await unmount();
    }
  });

  it("knows a real weight that happens to be the average", async () => {
    await (await getRepository()).saveProfile({ ...DEFAULT_PROFILE, placeholderStats: false });
    await show();
    expect(text()).toContain("your weight, 70 kg");
  });

  it("asks for a weight when there is none, and never talks about food", async () => {
    await show();
    expect(text()).toContain("Calories need your weight. Log yours in Plan, under Trends");
    expect(text()).toContain("It counts toward today's activity.");
    expect(text()).not.toContain("calorie budget");
  });
});
