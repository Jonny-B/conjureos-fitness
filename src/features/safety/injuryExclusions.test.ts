/**
 * The last check on AI plans, coach swaps and hand edits reads names people
 * and models write in many ways (bug hunt D8 F20).
 */
import { describe, expect, it } from "vitest";
import { isExerciseExcluded } from "./injuryExclusions";
import { validateProgram } from "../plan/validate";
import { BUILT_IN_WORKOUTS, injuryFlags } from "../workouts";
import type { Workout, WorkoutProgram } from "../../types";

describe("isExerciseExcluded", () => {
  it.each([
    ["Pushups", "shoulder"],
    ["Diamond Pushup", "shoulder"],
    ["Push Ups", "shoulder"],
    ["Press-ups", "shoulder"],
    ["Pullups", "shoulder"],
    ["Chin-ups", "shoulder"],
    ["Overhead  Presses", "shoulder"],
    ["OHP", "shoulder"],
    ["Situps", "lower_back"],
    ["Romanian Dead lift", "lower_back"],
    ["RDLs", "lower_back"],
    ["Toe Touches", "lower_back"],
    ["Rowing Machine", "lower_back"],
    ["Stepups", "knee"],
    ["Wall-sit", "knee"],
    ["Reverse Lunges", "knee"],
    ["Box Jumps", "ankle"],
    ["Boxjumps", "ankle"],
    ["Easy Jog", "ankle"],
    ["Hopping", "ankle"],
    ["Skull Crushers", "elbow"],
    ["Triceps Extensions", "elbow"],
    // Words between (nit 2).
    ["Overhead Dumbbell Press", "shoulder"],
    ["Shoulder Machine Press", "shoulder"],
    ["Side Dumbbell Raises", "shoulder"],
    ["Upright Barbell Row", "lower_back"],
    ["Tricep Rope Extension", "elbow"],
    // A run by another name.
    ["Treadmill Intervals", "ankle"],
    ["Couch to 5K", "ankle"],
    ["10k tempo", "ankle"],
    ["Half Marathon Pace", "ankle"],
    // A skip that is one.
    ["Skip rope", "ankle"],
    ["Skipping, 5 minutes", "ankle"],
    ["B Skips", "ankle"],
  ])("%s is out for a %s injury", (name, region) => {
    expect(isExerciseExcluded(name, [region])).toBe(true);
  });

  it.each([
    ["Crunches", "ankle"], // c-run-ch
    ["Trunk Rotations", "ankle"],
    ["Wood Chops", "ankle"], // c-hop
    ["Narrow Bench Press", "lower_back"], // nar-row
    ["Sit Upright Breathing", "lower_back"],
    ["Seated Dumbbell Press", "lower_back"],
    ["Bird Dog", "shoulder"],
    ["Side Lying Leg Raise", "shoulder"],
    ["Shoulder-Width Bench Press", "shoulder"],
    ["Treadmill Walk", "ankle"],
    ["5K row", "ankle"],
    ["10k bike ride", "ankle"],
    // Plain words, not a movement (nit 3).
    ["Train 3 days, skip none", "ankle"],
    ["Never skip a Monday", "ankle"],
    ["Don’t skip the warm-up", "ankle"],
    ["Run through my stretches", "ankle"],
    ["Stay strong in the long run", "ankle"],
    ["Work out 3 days in a row", "lower_back"],
    ["Clean eating on training days", "shoulder"],
    ["Jump-start my mornings", "knee"],
    ["Dip into my mobility routine", "elbow"],
  ])("%s is fine for a %s injury", (name, region) => {
    expect(isExerciseExcluded(name, [region])).toBe(false);
  });
});

describe("a run is checked like any other movement", () => {
  const run: Workout = { id: "r", name: "Easy Miles", kind: "run", exercises: [] };
  const program: WorkoutProgram = {
    workouts: [{ id: "pw", workout: run }],
    benchmarks: [
      { id: "b", exerciseKey: "ride", name: "Ride", metric: "distanceKm", baseline: null, target: 5, unit: "km", history: [] },
    ],
  };

  it("fails the program check for an ankle injury, and only there", () => {
    expect(validateProgram(program, "get_fit", ["ankle"]).join(" ")).toContain("Easy Miles");
    expect(validateProgram(program, "get_fit", ["shoulder"])).toEqual([]);
  });

  it("is flagged in the library", () => {
    const morning = BUILT_IN_WORKOUTS.find((w) => w.kind === "run")!;
    expect(injuryFlags(morning, ["ankle"])).toEqual([{ label: "ankle / foot", exercises: [morning.name] }]);
    expect(injuryFlags(morning, ["wrist"])).toEqual([]);
  });
});
