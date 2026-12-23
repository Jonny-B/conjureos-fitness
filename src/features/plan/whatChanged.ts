/** What a change to a program comes to, in the app's own words: the AI's sentence
 *  about it can say one thing and the change do another (bug hunt D8 S2). */
import type { Benchmark, ExerciseSet, Plan, Profile, WorkoutProgram } from "../../types";
import { fmtLift, fmtSeconds, fmtWeight } from "../units";
import { formatBenchmarkValue } from "./display";

type Units = Profile["units"];

/** One line for each exercise and target that differs. */
export function programChanges(before: WorkoutProgram, after: WorkoutProgram, units: Units): string[] {
  const lines = new Set<string>();
  before.workouts.forEach((pw, w) =>
    pw.workout.exercises.forEach((was, i) => {
      const now = after.workouts[w]?.workout.exercises[i];
      if (!now) return;
      const parts = setChanges(was.sets, now.sets, units);
      if (now.name !== was.name) lines.add(`${now.name} instead of ${was.name}${parts ? `, ${parts}` : ""}`);
      else if (parts) lines.add(`${was.name}: ${parts}`);
    }),
  );
  before.benchmarks.forEach((was, i) => {
    const now = after.benchmarks[i];
    if (now && now.target !== was.target) lines.add(`${was.name} target: ${target(was, units)} to ${target(now, units)}`);
  });
  return [...lines];
}

const target = (b: Benchmark, units: Units) => formatBenchmarkValue(b.target, b, units);

function setChanges(was: ExerciseSet[], now: ExerciseSet[], units: Units): string {
  const differs = (of: (s: ExerciseSet) => string | null) => {
    const each = (sets: ExerciseSet[]) => [...new Set(sets.map(of).filter((v): v is string => v != null))].join("/");
    const [a, b] = [each(was), each(now)];
    return a === b ? null : [a, b];
  };
  const reps = differs((s) => (s.reps != null ? String(s.reps) : null));
  const weight = differs((s) => (s.weightKg ? fmtLift(s.weightKg, units) : null));
  // "60s to 90s", not "60s to 1:30": both sides in one form.
  const short = [...was, ...now].some((s) => s.restSec < 90);
  const rest = differs((s) => (short ? `${Math.round(s.restSec)}s` : fmtSeconds(s.restSec)));
  return [
    reps && `${reps[0]} to ${reps[1]} reps`,
    weight && `${weight[0] || "no added weight"} to ${weight[1] || "no added weight"}`,
    rest && `${rest[0]} to ${rest[1]} rest`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** The same for the parts of a plan around its workouts. */
export function planChanges(
  before: { plan: Plan; profile: Profile | null },
  after: { plan: Plan; profile: Profile | null },
): string[] {
  const units = before.profile?.units ?? "metric";
  const lines: string[] = [];
  const goal = after.profile?.goalWeightKg;
  if (goal != null && goal !== before.profile?.goalWeightKg) {
    const was = before.profile?.goalWeightKg;
    lines.push(`Goal weight: ${was != null ? `${fmtWeight(was, units)} to ` : ""}${fmtWeight(goal, units)}`);
  }
  const [cal, calNow] = [before.plan.targets?.dailyCalories, after.plan.targets?.dailyCalories];
  if (calNow != null && calNow !== cal) lines.push(`Daily calories: ${cal != null ? `${cal} to ` : ""}${calNow}`);
  if (after.plan.endDate !== before.plan.endDate) lines.push(`Ends: ${before.plan.endDate} to ${after.plan.endDate}`);
  return lines;
}
