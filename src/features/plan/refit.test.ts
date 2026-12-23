/** Bug hunt D8 F4: a plan is fitted to the safety answers given while editing it. */
import { describe, expect, it } from "vitest";
import type { Benchmark, Plan, ProgramWorkout, SafetyIntake, Workout } from "../../types";
import { INJURY_REGIONS } from "../safety/injuryExclusions";
import { refitPlan, ruledOutIn } from "./refit";
import { validateProgram } from "./validate";

const SAFETY: SafetyIntake = { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "moderate" };
const w = (id: string, name: string, exercises: string[], more: Partial<Workout> = {}): Workout => ({
  id,
  name,
  exercises: exercises.map((n, i) => ({ id: `${id}-${i}`, name: n, sets: [{ reps: 20, durationSec: null, restSec: 60, weightKg: 20 }] })),
  ...more,
});
const bench = (id: string, key: string, name: string): Benchmark => ({
  id, exerciseKey: key, name, metric: "reps", baseline: 10, target: 30, unit: "reps", history: [{ at: "2026-07-02", value: 10 }] as never,
});
const EVAL: ProgramWorkout = {
  id: "ev", workout: w("w0", "Evaluation", ["Push-ups", "Bodyweight Squats"]), isBenchmark: true,
  benchmarkId: "b1", benchmarkIds: ["b1", "b2"], group: 1, completedAt: "2026-07-02T10:00:00Z",
};
const PLAN: Plan = {
  id: "p", mode: "get_fit", durationWeeks: 4, startDate: "2026-07-01", endDate: "2026-07-28",
  goals: [
    { id: "g1", label: "Pull-ups every other day", kind: "workout" },
    { id: "g2", label: "Stretch", kind: "habit" },
  ],
  safety: SAFETY,
  liability: { acknowledged: true, acceptedAt: "2026-07-01T00:00:00Z" },
  createdAt: "2026-07-01T00:00:00Z",
  program: {
    workouts: [
      EVAL,
      { id: "t1", workout: w("w1", "Push Day", ["Push-ups", "Shoulder Press", "Plank"], { description: "Push-ups and presses." }), group: 2 },
      { id: "t2", workout: w("w2", "Easy Run", [], { kind: "run", cardioTarget: { distanceKm: 5 } }), group: 2 },
      { id: "t3", workout: w("w3", "Leg Day", ["Bodyweight Squats"]), group: 2 },
    ],
    benchmarks: [bench("b1", "push-ups", "Push-ups"), bench("b2", "bodyweight-squats", "Bodyweight Squats")],
    analysisCursor: 3,
  },
};
const refit = (injuries: string[]) => refitPlan(PLAN, { ...SAFETY, injuries });

describe("refitPlan", () => {
  it("changes nothing when everything fits", () => {
    const r = refit([]);
    expect(r.changes).toEqual([]);
    expect(r.program).toBe(PLAN.program);
    expect(r.goals).toBe(PLAN.goals);
  });

  it("replaces only what a shoulder rules out, and says what", () => {
    const r = refit(["shoulder"]);
    const [ev, push, run, legs] = r.program!.workouts;
    expect(legs).toBe(PLAN.program!.workouts[3]);
    expect(run).toBe(PLAN.program!.workouts[2]);
    expect(push!.workout.exercises.map((e) => e.name)).toEqual(["Glute Bridge", "Bodyweight Squats", "Plank"]);
    expect(push!.workout.exercises[0]!.sets).toEqual([{ reps: 15, durationSec: null, restSec: 60 }]);
    expect(push!.workout.description).toBeUndefined();
    expect(ev).toMatchObject({ id: "ev", group: 1, completedAt: "2026-07-02T10:00:00Z" });
    expect(r.changes).toEqual([
      "Evaluation: Glute Bridge instead of Push-ups.",
      "Push Day: Glute Bridge instead of Push-ups, Bodyweight Squats instead of Shoulder Press, its description is taken off.",
      "Your Push-ups target becomes 30 reps of Glute Bridge, measured from scratch.",
      "Your goal “Pull-ups every other day” is taken off.",
    ]);
  });

  it("does not put the same movement in twice under another name", () => {
    const now = { ...PLAN, program: { ...PLAN.program!, workouts: [{ ...EVAL, workout: w("w0", "Evaluation", ["Pull-ups", "Air Squats"]) }] } };
    const names = refitPlan(now, { ...SAFETY, injuries: ["shoulder"] }).program!.workouts[0]!.workout.exercises.map((e) => e.name);
    expect(names).toEqual(["Glute Bridge", "Air Squats"]);
  });

  it("says when a note goes, and drops only the note (nit 3)", () => {
    const now = structuredClone(PLAN);
    now.program!.workouts[3]!.workout.exercises[0]!.notes = "Finish with a box jump.";
    now.goals = [{ id: "g", label: "Train 3 days, skip none", kind: "workout" }];
    now.program!.workouts = [now.program!.workouts[3]!];
    now.program!.benchmarks = [now.program!.benchmarks[1]!];
    const r = refitPlan(now, { ...SAFETY, injuries: ["ankle"] });
    expect(r.changes).toEqual(["Leg Day: the note on Bodyweight Squats is taken off."]);
    expect(r.program!.workouts[0]!.workout.exercises[0]).toMatchObject({ name: "Bodyweight Squats", sets: [{ reps: 20 }] });
    expect(r.program!.workouts[0]!.workout.exercises[0]!.notes).toBeUndefined();
    expect(r.goals).toBe(now.goals);
  });

  it("leaves a note that says how to do it, and holds no workout for it (review 2 S1)", () => {
    const day = w("w9", "Full Body", ["Glute Bridge", "Dumbbell Bench Press", "Side Plank", "Step Touch"]);
    const notes = ["Press up through your heels, squeeze at the top", "Shoulders back, press straight up", "Raise your hips and hold", "Low impact, no hopping"];
    day.exercises.forEach((e, i) => (e.notes = notes[i]!));
    const program = { workouts: [{ id: "t9", workout: day, group: 2 }], benchmarks: [bench("b", "glute-bridge", "Glute Bridge")], analysisCursor: 0 };
    for (const injuries of [["shoulder"], ["elbow"], ["ankle"], ["knee"]]) {
      expect(ruledOutIn({ ...PLAN, goals: [], safety: { ...SAFETY, injuries }, program }), injuries[0]).toBeNull();
      expect(validateProgram(program, "get_fit", injuries), injuries[0]).toEqual([]);
    }
  });

  it("does not offer a hip the hip thrust's own movement (nit 2)", () => {
    const names = refit(["hip"]).program!.workouts.flatMap((pw) => pw.workout.exercises.map((e) => e.name));
    expect(names).not.toContain("Glute Bridge");
    expect(names).not.toContain("Bodyweight Squats");
  });

  it("moves the target to the new movement and keeps the other one's results", () => {
    const { program } = refit(["shoulder"]);
    const [kept, fresh] = program!.benchmarks;
    expect(kept).toBe(PLAN.program!.benchmarks[1]);
    expect(fresh).toMatchObject({ exerciseKey: "glute-bridge", baseline: null, history: [] });
    expect(program!.workouts[0]!.benchmarkIds).toEqual([fresh!.id, "b2"]);
    // A plan from before groups does not go back to its first group.
    expect(program!.currentGroup).toBe(2);
  });

  it("replaces a run for an ankle", () => {
    const run = refit(["ankle"]).program!.workouts[2]!;
    expect(run.id).toBe("t2");
    expect(run.workout.kind).toBeUndefined();
    expect(run.workout.exercises.length).toBeGreaterThan(1);
  });

  it("every combination of injuries leaves a program that passes the safety checks", () => {
    const regions = INJURY_REGIONS.map((x) => x.id);
    for (let bits = 0; bits < 1 << regions.length; bits++) {
      const injuries = regions.filter((_, i) => bits & (1 << i));
      const r = refit(injuries);
      expect(validateProgram(r.program!, PLAN.mode, injuries), injuries.join()).toEqual([]);
      expect(r.program!.workouts.every((pw) => pw.workout.exercises.length > 0 || pw.workout.kind)).toBe(true);
      // Fitting it again changes nothing.
      expect(refitPlan({ ...PLAN, ...r }, r.safety).changes).toEqual([]);
    }
  });
});
