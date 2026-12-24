/**
 * The AI step after a workout can take a while (bug hunt D8 F16). The tick and
 * the result are saved before it, and its answer goes on the plan as it is
 * stored by then: nothing changed meanwhile is put back.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Plan, WorkoutSession } from "../../types";

let answer: (s: string) => void = () => {};
const complete = vi.fn(() => new Promise<string>((r) => (answer = r)));
vi.mock("../../bridge/ai", async (orig) => ({
  ...(await orig<typeof import("../../bridge/ai")>()),
  complete: () => complete(),
  isAiAvailable: () => true,
}));
vi.mock("../healthConsent", async (orig) => ({
  ...(await orig<typeof import("../healthConsent")>()),
  healthConsentOnFile: async () => true,
  healthAgreementOnFile: async () => "2026-10-01T00:00:00.000Z",
  stillCollecting: () => true,
}));

import { getRepository, __resetRepository } from "../../data/repository";
import { recordSessionAndAdapt, saveProgram, startNextGroup, toggleWorkoutDone, updatePlan } from "./planService";
import { DEFAULT_GOALS } from "../../types";

const day = (id: string, group: number, exercise: string) => ({
  id,
  group,
  workout: { id: `w-${id}`, name: id, exercises: [{ id: `e-${id}`, name: exercise, sets: [{ reps: 10, durationSec: null, restSec: 60 }] }] },
});
const PLAN: Plan = {
  id: "p1",
  mode: "get_fit",
  durationWeeks: 4,
  startDate: "2026-10-01",
  endDate: "2026-10-28",
  goals: [],
  safety: { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "active" },
  liability: { acknowledged: true, acceptedAt: "2026-10-01T00:00:00Z" },
  createdAt: "2026-10-01T00:00:00Z",
  program: {
    workouts: [
      { ...day("test", 1, "Push-ups"), isBenchmark: true, benchmarkId: "b", benchmarkIds: ["b"] },
      day("legs", 2, "Squats"),
      day("back", 2, "Rows"),
    ],
    benchmarks: [
      { id: "b", exerciseKey: "push-ups", name: "Push-ups", metric: "reps", baseline: null, target: 40, unit: "reps", history: [] },
    ],
    currentGroup: 1,
  },
};
const AT = "2026-10-05T10:00:00.000Z";
const TESTED: WorkoutSession = {
  id: "s1", date: "2026-10-05", planned: [], actual: [], reprompts: [], completedAt: AT, benchmarkIds: ["b"],
  byExercise: [{ exerciseKey: "push-ups", name: "Push-ups", sets: [{ reps: 22, startedAt: AT, completedAt: AT }] }],
};
const LIGHTER = JSON.stringify({ summary: "x", changes: [{ op: "setReps", exerciseKey: "squats", reps: 6 }] });

const stored = async () => (await getRepository()).getPlan();
const reps = (p: Plan | null, id: string) =>
  p?.program?.workouts.find((w) => w.id === id)?.workout.exercises[0]?.sets[0]?.reps;
const asked = () => vi.waitFor(() => expect(complete).toHaveBeenCalled());

beforeEach(async () => {
  __resetRepository();
  complete.mockClear();
  await (await getRepository()).savePlan(structuredClone(PLAN));
});

describe("finishing a workout", () => {
  it("saves the tick and the result before the AI answers", async () => {
    const done = recordSessionAndAdapt(PLAN, TESTED, { programWorkoutId: "test" });
    await asked();
    const p = await stored();
    expect(p?.program?.workouts[0]?.completedAt).toBe(AT);
    expect(p?.program?.benchmarks[0]?.baseline).toBe(22);
    answer(LIGHTER);
    expect(reps(await done, "legs")).toBe(6);
    expect(reps(await stored(), "legs")).toBe(6);
  });

  it("leaves a program change made while the AI was thinking", async () => {
    const done = recordSessionAndAdapt(PLAN, TESTED, { programWorkoutId: "test" });
    await asked();
    const now = (await stored())!;
    const mine = structuredClone(now.program!);
    mine.workouts[1]!.workout.exercises[0]!.sets[0]!.reps = 15;
    await saveProgram(now, mine);
    answer(LIGHTER);
    expect(reps(await done, "legs")).toBe(15);
    const p = await stored();
    expect(reps(p, "legs")).toBe(15);
    expect(p?.program?.benchmarks[0]?.baseline).toBe(22);
  });

  it("keeps a tick and an end date changed meanwhile, and still takes the AI's change", async () => {
    const done = recordSessionAndAdapt(PLAN, TESTED, { programWorkoutId: "test" });
    await asked();
    const ticked = await toggleWorkoutDone((await stored())!, "back", true);
    await updatePlan(ticked, { endDate: "2026-11-15" }, { currentGoals: DEFAULT_GOALS });
    answer(LIGHTER);
    await done;
    const p = await stored();
    expect(p?.endDate).toBe("2026-11-15");
    expect(p?.program?.workouts.find((w) => w.id === "back")?.completedAt).toBeTruthy();
    expect(reps(p, "legs")).toBe(6);
  });

  it("does not bring back a plan cleared meanwhile", async () => {
    const done = recordSessionAndAdapt(PLAN, TESTED, { programWorkoutId: "test" });
    await asked();
    await (await getRepository()).clearPlan();
    answer(LIGHTER);
    expect(await done).toBeNull();
    expect(await stored()).toBeNull();
  });
});

describe("starting the next group", () => {
  const inGroup2 = (): Plan => {
    const p = structuredClone(PLAN);
    p.program!.currentGroup = 2;
    for (const w of p.program!.workouts) w.completedAt = AT;
    return p;
  };

  it("adds the group to the plan as it is by then", async () => {
    const plan = inGroup2();
    await (await getRepository()).savePlan(structuredClone(plan));
    const done = startNextGroup(plan);
    await asked();
    await updatePlan((await stored())!, { endDate: "2026-11-15" }, { currentGoals: DEFAULT_GOALS });
    answer(LIGHTER);
    await done;
    const p = await stored();
    expect(p?.endDate).toBe("2026-11-15");
    expect(p?.program?.currentGroup).toBe(3);
    expect(p?.program?.workouts.filter((w) => w.group === 3)).toHaveLength(2);
  });

  it("does not start it when a workout was unticked meanwhile", async () => {
    const plan = inGroup2();
    await (await getRepository()).savePlan(structuredClone(plan));
    const done = startNextGroup(plan);
    await asked();
    await toggleWorkoutDone((await stored())!, "legs", false);
    answer(LIGHTER);
    await done;
    expect((await stored())?.program?.currentGroup).toBe(2);
  });
});
