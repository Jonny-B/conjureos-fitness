import { describe, it, expect } from "vitest";
import type { Benchmark, Plan, WorkoutProgram, WorkoutSession } from "../../types";
import { adjustPlan, applyAdjustment, buildAnalysisPrompt, parseAdjustment, shouldAnalyze } from "./analyze";

const program: WorkoutProgram = {
  workouts: [{ id: "pw1", group: 1, workout: { id: "w1", name: "A", exercises: [{ id: "e1", name: "Push-Ups", sets: [{ reps: 10, durationSec: null, restSec: 60 }] }] } }],
  benchmarks: [],
  currentGroup: 1,
  groupsPerCycle: 4,
};

describe("buildAnalysisPrompt preferences", () => {
  it("includes the coach-feedback block so progression honors it", () => {
    const out = buildAnalysisPrompt(program, [], "Preferences/constraints:\n  - hates burpees");
    expect(out).toMatch(/HONOR these/);
    expect(out).toMatch(/hates burpees/);
  });
  it("omits the block when there are no preferences", () => {
    const out = buildAnalysisPrompt(program, []);
    expect(out).not.toMatch(/HONOR these/);
  });
});

// ── What an adjustment changes (bug hunt D8 F12, F13, F14, F28) ─────────

const bench = (over: Partial<Benchmark> & Pick<Benchmark, "exerciseKey" | "name" | "target">): Benchmark => ({
  id: over.exerciseKey,
  metric: "reps",
  baseline: null,
  unit: "reps",
  history: [],
  ...over,
});
const RUN = bench({ exerciseKey: "1-mile-run", name: "1-mile run", metric: "durationSec", unit: "sec", lowerIsBetter: true, target: 480 });
const PULL = bench({ exerciseKey: "pull-ups", name: "Pull-ups", target: 10 });
const PUSH = bench({ exerciseKey: "push-ups", name: "Push-ups", target: 40 });

const day = (id: string, ...names: string[]) => ({
  id,
  group: 2,
  workout: {
    id: `w-${id}`,
    name: id,
    exercises: names.map((name) => ({ id: `${id}-${name}`, name, sets: [{ reps: 10, durationSec: null, restSec: 60 }] })),
  },
});
const planWith = (over: Partial<WorkoutProgram> = {}, injuries: string[] = []): Plan => ({
  id: "p",
  mode: "get_fit",
  durationWeeks: 4,
  startDate: "2026-10-01",
  endDate: "2026-10-28",
  goals: [],
  safety: { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries, activityLevel: "active" },
  liability: { acknowledged: true, acceptedAt: "2026-10-01T00:00:00Z" },
  createdAt: "2026-10-01T00:00:00Z",
  program: {
    workouts: [day("Monday", "Push-ups", "Squats"), day("Friday", "Push-ups", "Rows")],
    benchmarks: [RUN, PULL, PUSH],
    currentGroup: 2,
    ...over,
  },
});
const targets = (p: WorkoutProgram) => p.benchmarks.map((b) => b.target);

describe("a target change names its benchmark", () => {
  it("moves the one it names and no other", () => {
    const out = applyAdjustment(planWith().program!, {
      summary: "Faster mile",
      changes: [],
      benchmarkKey: "1-mile-run",
      benchmarkTargetDelta: -30,
    });
    expect(targets(out)).toEqual([450, 10, 40]);
  });

  it("moves nothing when it names none and there are several", () => {
    const out = applyAdjustment(planWith().program!, { summary: "x", changes: [], benchmarkTargetDelta: -30 });
    expect(targets(out)).toEqual([480, 10, 40]);
  });

  it("needs no name when there is only one", () => {
    const out = applyAdjustment(planWith({ benchmarks: [PUSH] }).program!, { summary: "x", changes: [], benchmarkTargetDelta: 5 });
    expect(targets(out)).toEqual([45]);
  });

  it("keeps the name the model gave, and tells the model about every benchmark", () => {
    expect(parseAdjustment('{"summary":"s","benchmarkKey":"push-ups","benchmarkTargetDelta":5,"changes":[]}')?.benchmarkKey).toBe("push-ups");
    const prompt = buildAnalysisPrompt(planWith().program!, []);
    for (const key of ["1-mile-run", "pull-ups", "push-ups"]) expect(prompt).toContain(`key ${key}`);
  });
});

describe("adjustPlan says what it could not change", () => {
  it("a benchmark exercise cannot be swapped out", () => {
    const out = adjustPlan(planWith(), {
      summary: "Swapped push-ups",
      changes: [{ op: "swap", exerciseKey: "push-ups", toName: "Floor Press" }],
    });
    expect(out.program).toBeNull();
    expect(out.notDone.join(" ")).toMatch(/Push-ups.*benchmark/);
  });

  it("an exercise that is not in the program", () => {
    const out = adjustPlan(planWith(), { summary: "x", changes: [{ op: "setReps", exerciseKey: "burpees", reps: 5 }] });
    expect(out.program).toBeNull();
    expect(out.notDone.join(" ")).toMatch(/burpees/);
  });

  it("nothing to ease off without added weight", () => {
    const out = adjustPlan(planWith(), { summary: "Easier", changes: [], deload: true });
    expect(out.program).toBeNull();
    expect(out.notDone.join(" ")).toMatch(/no added weight/);
  });

  it("does the rest and names what it left", () => {
    const out = adjustPlan(planWith(), {
      summary: "x",
      changes: [
        { op: "setReps", exerciseKey: "squats", reps: 8 },
        { op: "swap", exerciseKey: "push-ups", toName: "Floor Press" },
      ],
    });
    expect(out.program?.workouts[0]?.workout.exercises[1]?.sets[0]?.reps).toBe(8);
    expect(out.notDone).toHaveLength(1);
  });

  it("refuses a swap into a movement an injury rules out", () => {
    const out = adjustPlan(planWith({}, ["neck"]), {
      summary: "x",
      changes: [{ op: "swap", exerciseKey: "squats", toName: "Overhead Press" }],
    });
    expect(out.program).toBeNull();
    expect(out.notDone.join(" ")).toMatch(/injury/);
  });

  it("a program that already holds such a movement waits for the person's OK (bug hunt D8 M1)", () => {
    const out = adjustPlan(planWith({}, ["shoulder"]), {
      summary: "x",
      changes: [{ op: "setReps", exerciseKey: "squats", reps: 8 }],
    });
    expect(out.program).toBeNull();
    expect(out.notDone.join(" ")).toMatch(/Open the Plan tab/);
  });
});

describe("shouldAnalyze counts the workouts since the last pass", () => {
  const sessions = (n: number, from = "2026-11-01"): WorkoutSession[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `s${i}`,
      date: from,
      planned: [],
      actual: [],
      reprompts: [],
      completedAt: new Date(Date.parse(`${from}T10:00:00Z`) + i * 86_400_000).toISOString(),
    })).reverse();

  it("is due after three workouts, however many came before", () => {
    const plan = planWith({ analyzedAt: "2026-11-01T12:00:00.000Z" });
    expect(shouldAnalyze(plan, sessions(3))).toBe(false);
    expect(shouldAnalyze(plan, sessions(4))).toBe(true);
  });

  it("goes on after the history was cleared", () => {
    const plan = planWith({ analysisCursor: 30, analyzedAt: "2026-11-01T12:00:00.000Z" });
    expect(shouldAnalyze(plan, sessions(3, "2026-11-10"))).toBe(true);
  });

  it("a plan saved with only the old counter does not get stuck", () => {
    expect(shouldAnalyze(planWith({ analysisCursor: 30 }), sessions(3, "2026-11-10"))).toBe(true); // cleared
    expect(shouldAnalyze(planWith({ analysisCursor: 200 }), sessions(200))).toBe(true); // only 200 are read
    expect(shouldAnalyze(planWith({ analysisCursor: 30 }), sessions(31))).toBe(false);
    expect(shouldAnalyze(planWith({ analysisCursor: 30 }), sessions(33))).toBe(true);
  });

  it("workouts from before the plan do not count towards its first pass", () => {
    const plan = planWith({ analysisCursor: 0 });
    expect(shouldAnalyze(plan, sessions(10, "2026-09-01"))).toBe(false);
  });
});
