import { describe, expect, it } from "vitest";
import type { Benchmark, WorkoutSession } from "../../types";
import { benchmarkProgress, lowerIsBetter, measureSession, parseProgram, recordBenchmarkResult, timedTests } from "./program";
import { fallbackProgram } from "./fallbackTemplates";
import { normalizeExerciseKey } from "../explainers/normalizeKey";

const T = "2026-07-18T10:00:00Z";

describe("parseProgram — multi-benchmark", () => {
  it("parses a multi-part assessment (Murph-style) and links the assessment workout to every benchmark", () => {
    const prog = parseProgram({
      workouts: [
        {
          name: "Assessment",
          exercises: [
            { name: "Pull-ups", sets: [{ reps: 5, restSec: 60 }] },
            { name: "Push-ups", sets: [{ reps: 10, restSec: 60 }] },
          ],
        },
        { name: "Strength Day", exercises: [{ name: "Goblet Squat", sets: [{ reps: 10, restSec: 60 }] }] },
      ],
      benchmarks: [
        { exercise: "Pull-ups", metric: "reps", target: 20, unit: "reps" },
        { exercise: "Push-ups", metric: "reps", target: 50, unit: "reps" },
      ],
    });
    expect(prog).not.toBeNull();
    expect(prog!.benchmarks).toHaveLength(2);
    const assess = prog!.workouts[0]!;
    expect(assess.isBenchmark).toBe(true);
    expect(assess.benchmarkIds).toHaveLength(2);
    // The non-assessment workout measures nothing.
    expect(prog!.workouts[1]!.isBenchmark).toBeUndefined();
  });

  it("still accepts a legacy single `benchmark` object", () => {
    const prog = parseProgram({
      workouts: [{ name: "A", exercises: [{ name: "Squat", sets: [{ reps: 12, restSec: 45 }] }] }],
      benchmark: { exercise: "Squat", metric: "reps", target: 20, unit: "reps" },
    });
    expect(prog!.benchmarks).toHaveLength(1);
    expect(prog!.workouts[0]!.benchmarkIds).toEqual([prog!.benchmarks[0]!.id]);
  });

  it("caps benchmarks at 4 and dedupes by exercise", () => {
    const prog = parseProgram({
      workouts: [{ name: "A", exercises: [{ name: "Squat", sets: [{ reps: 12, restSec: 45 }] }] }],
      benchmarks: [
        { exercise: "Squat", metric: "reps", target: 20, unit: "reps" },
        { exercise: "Squat", metric: "reps", target: 30, unit: "reps" }, // dup key
        { exercise: "Push-ups", metric: "reps", target: 40, unit: "reps" },
        { exercise: "Pull-ups", metric: "reps", target: 15, unit: "reps" },
        { exercise: "Dips", metric: "reps", target: 25, unit: "reps" },
        { exercise: "Lunges", metric: "reps", target: 30, unit: "reps" },
      ],
    });
    expect(prog!.benchmarks.length).toBeLessThanOrEqual(4);
    // The duplicate Squat collapses to one.
    expect(prog!.benchmarks.filter((b) => b.exerciseKey === normalizeExerciseKey("Squat"))).toHaveLength(1);
  });
});

describe("recordBenchmarkResult — an assessment sets several baselines at once", () => {
  it("measures every benchmark tagged by benchmarkIds", () => {
    const prog = parseProgram({
      workouts: [
        {
          name: "Assessment",
          exercises: [
            { name: "Pull-ups", sets: [{ reps: 5, restSec: 60 }] },
            { name: "Push-ups", sets: [{ reps: 10, restSec: 60 }] },
          ],
        },
      ],
      benchmarks: [
        { exercise: "Pull-ups", metric: "reps", target: 20, unit: "reps" },
        { exercise: "Push-ups", metric: "reps", target: 50, unit: "reps" },
      ],
    })!;
    const session: WorkoutSession = {
      id: "s1",
      date: "2026-07-18",
      planned: [],
      actual: [],
      reprompts: [],
      benchmarkIds: prog.benchmarks.map((b) => b.id),
      byExercise: [
        { exerciseKey: normalizeExerciseKey("Pull-ups"), name: "Pull-ups", sets: [{ reps: 8, startedAt: T, completedAt: T }] },
        { exerciseKey: normalizeExerciseKey("Push-ups"), name: "Push-ups", sets: [{ reps: 15, startedAt: T, completedAt: T }] },
      ],
      completedAt: T,
    };
    const after = recordBenchmarkResult(prog, session);
    const pull = after.benchmarks.find((b) => b.exerciseKey === normalizeExerciseKey("Pull-ups"))!;
    const push = after.benchmarks.find((b) => b.exerciseKey === normalizeExerciseKey("Push-ups"))!;
    expect(pull.baseline).toBe(8);
    expect(push.baseline).toBe(15);
    // The same workout, saved from a second tab: one result, the later one.
    const again = structuredClone(session);
    again.byExercise![0]!.sets[0]!.reps = 9;
    expect(recordBenchmarkResult(after, again).benchmarks.map((b) => b.history.map((p) => p.value))).toEqual([[9], [15]]);
  });
});

describe("fallbackProgram — scaled to experience", () => {
  it("gives an advanced user a real session, never the beginner Sit-to-Stand", () => {
    const prog = fallbackProgram("both", [], "advanced")!;
    expect(prog.workouts[0]!.workout.name).not.toBe("Bodyweight Starter");
    const bench = prog.benchmarks[0]!;
    expect(bench.name).toBe("Push-ups");
    expect(bench.target).toBe(50);
    // No sit-to-stand anywhere in an advanced fallback.
    const names = prog.workouts[0]!.workout.exercises.map((e) => e.name.toLowerCase());
    expect(names.some((n) => n.includes("sit-to-stand"))).toBe(false);
  });

  it("keeps the beginner default gentle", () => {
    const prog = fallbackProgram("both", [], "beginner")!;
    expect(prog.workouts[0]!.workout.name).toBe("Bodyweight Starter");
    expect(prog.benchmarks[0]!.name).toBe("Sit-to-Stand");
  });
});

/** Bug hunt D8 F14. */
describe("which way a benchmark improves", () => {
  const parse = (b: Record<string, unknown>) =>
    parseProgram({
      workouts: [{ name: "A", exercises: [{ name: "Squat", sets: [{ reps: 12, restSec: 45 }] }] }],
      benchmarks: [b],
    })!.benchmarks[0]!;

  it("a longer hold is better, whatever the model said", () => {
    expect(lowerIsBetter(parse({ exercise: "Plank", metric: "durationSec", target: 120 }))).toBe(false);
    expect(lowerIsBetter(parse({ exercise: "Dead hang", metric: "durationSec", target: 60, lowerIsBetter: true }))).toBe(false);
  });
  it("a timed distance is still faster-wins, unless the model said otherwise", () => {
    expect(lowerIsBetter(parse({ exercise: "1-mile run", metric: "durationSec", target: 480 }))).toBe(true);
    expect(lowerIsBetter(parse({ exercise: "Threshold run", metric: "durationSec", target: 480 }))).toBe(true);
    expect(lowerIsBetter(parse({ exercise: "Easy run", metric: "durationSec", target: 1800, lowerIsBetter: false }))).toBe(false);
  });
  it("goes by whether the time is for a set amount or as long as it lasts, in older plans too (bug hunt D8 L11)", () => {
    const old = (name: string) => lowerIsBetter({ name, metric: "durationSec", lowerIsBetter: true });
    for (const name of [
      "Continuous easy jog (max time without stopping)",
      "Continuous 20 min jog",
      "Longest non-stop run",
      "Jog as long as possible",
      "Walk to exhaustion",
      "Easy jog, no walking breaks",
      "Ride duration",
      "Cycling endurance",
      "30-minute walk",
      "Brisk walk",
      "Walk without taking a break",
      "Steady bike ride",
      "Single-leg stand",
      "Tree pose",
      "Tread water",
      "Jog at 8 km/h as long as possible",
    ]) {
      expect([name, old(name)]).toEqual([name, false]);
      expect(lowerIsBetter(parse({ exercise: name, metric: "durationSec", target: 1200 }))).toBe(false);
    }
    for (const name of [
      "1-mile run",
      "Continuous 1-mile run",
      "5K run without walking",
      "Non-stop 2,000 m row",
      "400m repeats",
      "Half marathon, no breaks",
      "100 push-ups without rest",
      "Endurance circuit for time",
      "Murph",
      "Stop-and-go shuttle",
      "Murph (no partition, no breaks)",
      "Core endurance circuit",
      "Track sprint endurance",
    ]) {
      expect([name, old(name)]).toEqual([name, true]);
    }
  });
  it("reads a plank saved by an older version the right way round", () => {
    const old = { name: "Forearm Plank", metric: "durationSec", lowerIsBetter: true } as Benchmark;
    expect(lowerIsBetter(old)).toBe(false);
  });
});

/** Bug hunt D8 F14. */
describe("benchmarkProgress", () => {
  const b = (over: Partial<Benchmark>, ...values: number[]): Benchmark => ({
    id: "b", exerciseKey: "push-ups", name: "Push-ups", metric: "reps", unit: "reps", target: 50,
    baseline: values[0] ?? null, history: values.map((value) => ({ value, at: T })), ...over,
  });
  it("shows a met target as met, however good the first result was", () => {
    expect(benchmarkProgress(b({}, 60))).toBe(1);
    expect(benchmarkProgress(b({}, 60, 70))).toBe(1);
    expect(benchmarkProgress(b({}, 60, 55))).toBe(1);
    expect(benchmarkProgress(b({}, 40, 50))).toBe(1);
  });
  it("is not met once a result falls back under the target", () => {
    expect(benchmarkProgress(b({}, 60, 45))).toBeCloseTo(0.9);
  });
  it("still measures the way from the first result", () => {
    expect(benchmarkProgress(b({}, 40, 45))).toBeCloseTo(0.5);
    expect(benchmarkProgress(b({}, 40, 35))).toBe(0);
  });
  it("counts a faster time and a longer hold as progress", () => {
    const run = { name: "1-mile run", metric: "durationSec", lowerIsBetter: true, target: 480 } as const;
    expect(benchmarkProgress(b(run, 600, 540))).toBeCloseTo(0.5);
    expect(benchmarkProgress(b(run, 470))).toBe(1);
    const plank = { name: "Plank", metric: "durationSec", lowerIsBetter: true, target: 120 } as const;
    expect(benchmarkProgress(b(plank, 60, 90))).toBeCloseTo(0.5);
    expect(benchmarkProgress(b(plank, 60, 130))).toBe(1);
  });
  it("counts a longer jog as progress (bug hunt D8 L11)", () => {
    const jog = { name: "Continuous easy jog (max time without stopping)", metric: "durationSec", lowerIsBetter: true, target: 1200 } as const;
    expect(benchmarkProgress(b(jog, 600, 900))).toBeCloseTo(0.5);
    expect(benchmarkProgress(b(jog, 600, 1500))).toBe(1);
    expect(benchmarkProgress(b(jog, 600, 500))).toBe(0);
  });
});

describe("several timed tries in one workout (bug hunt D8 F7)", () => {
  const test = (name: string, metric: Benchmark["metric"], lower: boolean): Benchmark => ({
    id: name,
    name,
    exerciseKey: normalizeExerciseKey(name),
    metric,
    target: 100,
    unit: "sec",
    baseline: null,
    history: [],
    ...(lower ? { lowerIsBetter: true } : {}),
  });
  const session = (name: string, ...secs: number[]) =>
    ({
      byExercise: [
        { exerciseKey: normalizeExerciseKey(name), name, sets: secs.map((durationSec) => ({ durationSec, startedAt: T, completedAt: T })) },
      ],
    }) as unknown as WorkoutSession;

  it("takes the fastest run and the longest hold", () => {
    expect(measureSession(test("400m run", "durationSec", true), session("400m run", 95, 90, 99))).toBe(90);
    expect(measureSession(test("Plank", "durationSec", false), session("Plank", 60, 75, 40))).toBe(75);
  });

  it("puts a stopwatch on the timed tests of the workout, and nothing else", () => {
    const program = { workouts: [], benchmarks: [test("400m run", "durationSec", true), test("Plank", "durationSec", false), test("Squat", "weightKg", false)] };
    expect(timedTests(program, ["400m run", "Squat"])).toEqual([normalizeExerciseKey("400m run")]);
    expect(timedTests(null, ["400m run"])).toEqual([]);
  });
});
