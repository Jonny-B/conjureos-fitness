/** A change said in the app's own words (bug hunt D8 S2). */
import { describe, expect, it } from "vitest";
import type { Plan, Profile, WorkoutProgram } from "../../types";
import { applyAdjustment, type PlanAdjustment } from "./analyze";
import { planChanges, programChanges } from "./whatChanged";

const set = (over: object = {}) => ({ reps: 10, durationSec: null, restSec: 60, ...over });
const day = (id: string, exercises: [string, object[]][]) => ({
  id,
  workout: { id, name: id, exercises: exercises.map(([name, sets], i) => ({ id: `${id}${i}`, name, sets: sets as never })) },
});
const program: WorkoutProgram = {
  workouts: [
    day("Mon", [["Squat", [set(), set()]], ["Pull-ups", [set({ reps: 5 })]], ["Deadlift", [set({ weightKg: 40 }), set({ weightKg: 50, reps: 8 })]]]),
    day("Fri", [["Squat", [set()]], ["Plank", [{ reps: null, durationSec: 30, restSec: 30 }]]]),
  ],
  benchmarks: [
    { id: "b", exerciseKey: "deadlift", name: "Deadlift", metric: "weightKg", baseline: 50, target: 80, unit: "kg", history: [] },
  ],
};
const said = (changes: PlanAdjustment["changes"], units: Profile["units"] = "metric", more: Partial<PlanAdjustment> = {}) =>
  programChanges(program, applyAdjustment(program, { summary: "", changes, ...more }), units);

describe("programChanges", () => {
  it.each<[string, PlanAdjustment["changes"], string[]]>([
    ["reps, once for an exercise in two workouts", [{ op: "setReps", exerciseKey: "squat", reps: 60 }], ["Squat: 10 to 60 reps"]],
    ["a swap", [{ op: "swap", exerciseKey: "pull-ups", toName: "Rows" }], ["Rows instead of Pull-ups"]],
    ["reps and rest together", [{ op: "setReps", exerciseKey: "squat", reps: 8 }, { op: "setRest", exerciseKey: "squat", restSec: 120 }], ["Squat: 10 to 8 reps, 60s to 2:00 rest"]],
    ["sets that were not alike", [{ op: "setReps", exerciseKey: "deadlift", reps: 6 }], ["Deadlift: 10/8 to 6 reps"]],
    ["the first added weight", [{ op: "setWeight", exerciseKey: "squat", weightKg: 20 }], ["Squat: no added weight to 20 kg"]],
    ["weight taken off", [{ op: "setWeight", exerciseKey: "deadlift", weightKg: 0 }], ["Deadlift: 40 kg/50 kg to no added weight"]],
    ["nothing", [], []],
  ])("%s", (_name, changes, lines) => expect(said(changes)).toEqual(lines));

  it("is in the person's units", () => {
    expect(said([{ op: "setWeight", exerciseKey: "squat", weightKg: 20 }], "imperial")).toEqual(["Squat: no added weight to 44 lb"]);
  });

  it("names a deload and a moved target", () => {
    expect(said([], "metric", { deload: true, benchmarkTargetDelta: -5 })).toEqual([
      "Deadlift: 40 kg/50 kg to 36 kg/45 kg",
      "Deadlift target: 80 kg to 75 kg",
    ]);
  });
});

it("planChanges names the goal weight and the end date", () => {
  const plan = { endDate: "2026-10-28" } as Plan;
  const profile = { units: "metric", weightKg: 80 } as Profile;
  expect(
    planChanges({ plan, profile }, { plan: { ...plan, endDate: "2026-11-11" }, profile: { ...profile, goalWeightKg: 75 } }),
  ).toEqual(["Goal weight: 75 kg", "Ends: 2026-10-28 to 2026-11-11"]);
  expect(planChanges({ plan, profile }, { plan, profile })).toEqual([]);
});
