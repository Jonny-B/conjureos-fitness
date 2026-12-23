// @vitest-environment jsdom
/** What the coach is told about a person's safety (bug hunt D8 F5) and food (F21). */
import { beforeEach, describe, expect, it } from "vitest";
import type { Plan, Profile } from "../../types";
import { DEFAULT_PROFILE } from "../../types";
import { getRepository, __resetRepository } from "../../data/repository";
import { freshDevice } from "../../testing/screen";
import { buildCoachContext } from "./context";

const base: Plan = {
  id: "p",
  mode: "get_fit",
  durationWeeks: 4,
  startDate: "2026-07-01",
  endDate: "2026-07-28",
  goals: [],
  targets: { dailyCalories: 2000 },
  safety: { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "active" },
  liability: { acknowledged: true, acceptedAt: "2026-07-01T00:00:00Z" },
  createdAt: "2026-07-01T00:00:00Z",
};
const withSafety = (safety: Partial<Plan["safety"]>): Plan => ({ ...base, safety: { ...base.safety, ...safety } });

async function told(plan: Plan | null, profile: Partial<Profile> = {}): Promise<string> {
  const repo = await getRepository();
  if (plan) await repo.savePlan(plan);
  await repo.saveProfile({ ...DEFAULT_PROFILE, ...profile });
  return (await buildCoachContext()).rendered;
}

let files: Map<string, string>;
beforeEach(() => {
  files = freshDevice();
  __resetRepository();
});

describe("safety", () => {
  it("names each declared injury with the movements to avoid", async () => {
    const text = await told(withSafety({ injuries: ["shoulder", "knee"] }));
    expect(text).toMatch(/Shoulder.*push-up.*pull-up/);
    expect(text).toMatch(/Knee.*squat.*lunge/);
    expect(text).not.toMatch(/Do NOT prescribe/);
  });

  it.each([
    ["pregnancy", { pregnant: true }, /pregnant or recently postpartum/],
    ["a heart condition", { cardiacFlag: true }, /heart condition/],
    ["being under 18", { ageBand: "under_18" as const }, /under 18/],
  ])("says not to prescribe exercise, and why: %s", async (_name, safety, why) => {
    const text = await told({ ...withSafety(safety), mode: "logging_only" });
    expect(text).toMatch(/Do NOT prescribe/);
    expect(text).toMatch(why);
  });

  it("takes the age from the profile when there is no plan", async () => {
    expect(await told(null, { age: 16 })).toMatch(/under 18/);
  });

  it("is told to ask when the plan and its answers are gone (nit 7)", async () => {
    expect(await told(null)).toMatch(/no answers from them about injuries, pregnancy or a heart condition\. Ask before/);
    expect(await told({ ...base, safety: undefined as never })).toMatch(/Ask before/);
  });

  it("says nothing about safety when nothing was declared", async () => {
    expect(await told(base)).not.toMatch(/SAFETY/);
  });
});

describe("with no food log", () => {
  it("leaves food and calories out", async () => {
    expect(await told(base)).not.toMatch(/food|calorie|kcal/i);
  });
});

it("tells the coach nobody trained when numbers were only typed in (bug hunt D8 L10)", async () => {
  await (await getRepository()).saveWorkoutSession({
    id: "typed", date: "2026-07-02", planned: [], actual: [], reprompts: [],
    cardio: { distanceKm: 1.2, durationSec: 1500, source: "manual" }, benchmarkIds: ["b1"], completedAt: "2026-07-02T10:00:00.000Z",
  });
  expect(await told(base)).toMatch(/No workouts recorded yet/);
});

it("tells the coach a plan waits for an OK, and which movement for (bug hunt D8 M1)", async () => {
  const day = { id: "pw", group: 1, workout: { id: "w", name: "Upper body", exercises: [{ id: "e", name: "Pushups", sets: [] }] } };
  const plan = { ...withSafety({ injuries: ["shoulder"] }), program: { workouts: [day], benchmarks: [], currentGroup: 1 } };
  expect(await told(plan)).toMatch(/Upper body: Bodyweight Squats instead of Pushups.*Plan tab/s);
});

it("lists every benchmark, and which way each gets better", async () => {
  const text = await told({
    ...base,
    program: {
      workouts: [],
      benchmarks: [
        { id: "a", exerciseKey: "push-up", name: "Push-up", metric: "reps", baseline: 8, target: 20, unit: "reps", history: [] },
        { id: "b", exerciseKey: "plank", name: "Plank", metric: "durationSec", baseline: 30, target: 60, unit: "sec", lowerIsBetter: true, history: [] },
      ],
      analysisCursor: 0,
    },
  });
  expect(text).toMatch(/Push-up.*target 20/);
  expect(text).toMatch(/Plank.*target 60 \(higher is better\)/);
});

describe("answers the plan lost (bug hunt D8 review 2 M1, nit 7)", () => {
  const day = { id: "pw", group: 1, workout: { id: "w", name: "Legs", exercises: [{ id: "e", name: "Squats", sets: [] }] } };
  const program = { workouts: [day], benchmarks: [], currentGroup: 1 };

  it("is told which are still to be asked, and to ask before any exercise", async () => {
    files.set("plan-archive.json", JSON.stringify([withSafety({ injuries: ["knee"], pregnant: true })]));
    const text = await told({ ...base, program });
    expect(text).toMatch(/an earlier plan had an injury \(knee\), that they were pregnant.*Ask them before you suggest any exercise/);
    expect(await told({ ...base, program, safetyAsked: true })).not.toMatch(/an earlier plan had/);
  });

  it("is told that the plan has to be built again once they said they are pregnant", async () => {
    const text = await told({ ...withSafety({ pregnant: true }), program });
    expect(text).toMatch(/Do NOT prescribe/);
    expect(text).toMatch(/still has workouts from before.*Propose no change to the plan/);
  });
});
