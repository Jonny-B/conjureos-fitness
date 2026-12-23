/**
 * Fit an existing plan to the safety answers as they are now. Someone who
 * declares an injury while editing their plan keeps the plan, its groups and
 * its progress; only what that injury rules out is replaced, from a short list
 * of equipment-free movements checked against the same exclusion list as
 * everything else. Pure, so the wizard can say what will change before it is
 * saved.
 */

import type { Benchmark, Exercise, Plan, PlanGoal, ProgramWorkout, SafetyIntake, Workout, WorkoutProgram } from "../../types";
import { newId } from "../../data/id";
import { normalizeExerciseKey } from "../explainers/normalizeKey";
import { isExerciseExcluded, isRunExcluded } from "../safety/injuryExclusions";
import { workoutSurfaceHidden } from "../safety/intakeGate";
import { currentGroup } from "./groups";

/** One gentle movement, with what a set of it is and what a first target is. */
interface Movement {
  name: string;
  reps?: number;
  holdSec?: number;
  target: number;
  /** In the name of the same movement by another name ("Air Squats"). */
  word: string;
  /** Regions it loads that its name does not say. */
  avoid?: readonly string[];
}

const MOVEMENTS: readonly Movement[] = [
  { name: "Bodyweight Squats", word: "squat", reps: 12, target: 30 },
  { name: "Wall Push-ups", word: "push", reps: 12, target: 25 },
  { name: "Glute Bridge", word: "bridge", reps: 12, target: 30, avoid: ["hip"] },
  { name: "Dead Bug", word: "bug", reps: 10, target: 20 },
  { name: "Plank", word: "plank", holdSec: 30, target: 60, avoid: ["shoulder", "elbow"] },
  { name: "Standing Side Leg Lifts", word: "side leg", reps: 12, target: 25, avoid: ["hip", "ankle"] },
  { name: "Seated March", word: "march", holdSec: 45, target: 120 },
];

const RUN_SESSION = "Strength session";
const MAX_REPS = 15;

function fits(m: Movement, injuries: readonly string[]): boolean {
  return !isExerciseExcluded(m.name, injuries) && !m.avoid?.some((region) => injuries.includes(region));
}

const isNamed = (m: Movement, name: string) => name.toLowerCase().includes(m.word);

function exerciseOf(m: Movement, was?: Exercise): Exercise {
  const sets = was?.sets.length ? was.sets : [{ reps: null, durationSec: null, restSec: 45 }];
  return {
    id: was?.id ?? newId(),
    name: m.name,
    sets: sets.map((s) => ({
      reps: m.reps != null ? Math.min(s.reps ?? m.reps, MAX_REPS) : null,
      durationSec: m.holdSec ?? null,
      restSec: s.restSec,
    })),
  };
}

const benchmarkOf = (m: Movement): Benchmark => ({
  id: newId(),
  exerciseKey: normalizeExerciseKey(m.name),
  name: m.name,
  metric: m.holdSec != null ? "durationSec" : "reps",
  baseline: null,
  target: m.target,
  unit: m.holdSec != null ? "sec" : "reps",
  history: [],
});

/** The parts of a plan the safety answers decide, and what changed, in plain words. */
export interface Refit {
  safety: SafetyIntake;
  goals: PlanGoal[];
  program?: WorkoutProgram;
  changes: string[];
}

/** Check a plan against safety answers and replace what no longer fits. */
export function refitPlan(plan: Plan, safety: SafetyIntake): Refit {
  const injuries = safety?.injuries ?? [];
  const changes: string[] = [];
  const say = (line: string) => {
    if (!changes.includes(line)) changes.push(line);
  };

  let program = plan.program;
  if (program) {
    const fitted = refitProgram(program, injuries, say);
    if (fitted !== program) program = fitted;
  }

  const kept = plan.goals.filter(
    (g) => g.kind !== "workout" || !isExerciseExcluded(`${g.label} ${g.detail ?? ""}`, injuries),
  );
  for (const g of plan.goals) if (!kept.includes(g)) say(`Your goal “${g.label}” is taken off.`);
  const goals: PlanGoal[] =
    plan.goals.length > 0 && kept.length === 0
      ? [{ id: newId(), label: "Do your planned workouts", kind: "workout" }]
      : kept;

  return { safety, goals: goals.length === plan.goals.length ? plan.goals : goals, program, changes };
}

/** What a plan holds that its own safety answers rule out: saved before the check
 *  knew the name, or by an older version of the app on another device. */
export interface RuledOut {
  /** The same lines `refitPlan` says, for the person to OK before any of it is done. */
  changes: string[];
  /** The program workouts (by id) that wait until then. */
  waiting: ReadonlySet<string>;
  /** Their answers mean a plan without workouts (safety/intakeGate.ts) and this one
   *  has them: all of them wait, for the plan to be built again in Edit plan. */
  noWorkouts?: boolean;
}

/** Null when everything in the plan fits. Changes nothing itself. */
export function ruledOutIn(plan: Plan | null | undefined): RuledOut | null {
  if (plan?.program?.workouts.length && plan.mode !== "logging_only" && workoutSurfaceHidden(plan))
    return { changes: [], waiting: new Set(plan.program.workouts.map((pw) => pw.id)), noWorkouts: true };
  if (!plan?.safety?.injuries?.length) return null;
  const fitted = refitPlan(plan, plan.safety);
  if (fitted.changes.length === 0) return null;
  const waiting = (plan.program?.workouts ?? []).filter(
    (pw, i) => fitted.program?.workouts[i]?.workout !== pw.workout,
  );
  return { changes: fitted.changes, waiting: new Set(waiting.map((pw) => pw.id)) };
}

function refitProgram(
  program: WorkoutProgram,
  injuries: readonly string[],
  say: (line: string) => void,
): WorkoutProgram {
  const pool = MOVEMENTS.filter((m) => fits(m, injuries));
  /** What each ruled-out exercise became, so it is the same everywhere. */
  const swaps = new Map<string, Movement>();
  /** What a workout got in place of its run or its first ruled-out exercise, by the
   *  workout's id: what to measure when a target is not named like its exercise. */
  const instead = new Map<string, Movement>();

  const refitExercises = (w: Workout): Exercise[] => {
    const used = w.exercises.filter((e) => !isExerciseExcluded(e.name, injuries)).map((e) => e.name);
    const said: string[] = [];
    const exercises = w.exercises.flatMap((e): Exercise[] => {
      if (!isExerciseExcluded(e.name, injuries)) {
        if (!e.notes || !isExerciseExcluded(`${e.name} ${e.notes}`, injuries)) return [e];
        const { notes: _drop, ...rest } = e;
        said.push(`the note on ${e.name} is taken off`);
        return [rest];
      }
      const key = normalizeExerciseKey(e.name);
      const before = swaps.get(key);
      const free = (m: Movement) => !used.some((name) => isNamed(m, name));
      const m = before && free(before) ? before : pool.find(free);
      if (!m) {
        said.push(`${e.name} is taken out`);
        return [];
      }
      if (!before) swaps.set(key, m);
      if (!instead.has(w.id)) instead.set(w.id, m);
      used.push(m.name);
      said.push(`${m.name} instead of ${e.name}`);
      return [exerciseOf(m, e)];
    });
    if (said.length && [w.summary, w.description].some((text) => text && isExerciseExcluded(text, injuries)))
      said.push("its description is taken off");
    if (said.length) say(`${w.name}: ${said.join(", ")}.`);
    return exercises;
  };

  const refitWorkout = (w: Workout): Workout => {
    if (isRunExcluded(w, injuries)) {
      say(`${w.name}: a strength session instead of the run.`);
      if (pool[0]) instead.set(w.id, pool[0]);
      return {
        id: w.id,
        name: RUN_SESSION,
        exercises: pool.slice(0, 4).map((m) => exerciseOf(m)),
        ...(w.origin ? { origin: w.origin } : {}),
      };
    }
    const exercises = refitExercises(w);
    if (exercises.every((e, i) => e === w.exercises[i]) && exercises.length === w.exercises.length) return w;
    const next = { ...w, exercises };
    for (const text of ["summary", "description"] as const)
      if (next[text] && isExerciseExcluded(next[text], injuries)) delete next[text];
    return next;
  };

  const workouts = program.workouts.map((pw) => {
    const workout = refitWorkout(pw.workout);
    return workout === pw.workout ? pw : { ...pw, workout };
  });

  // A target for a movement that is no longer done moves to the one that took
  // its place, measured from scratch: old results say nothing about the new one.
  const benchmarks = program.benchmarks.filter((b) => !isExerciseExcluded(b.name, injuries));
  const moved = new Map<string, string | null>();
  for (const b of program.benchmarks) {
    if (benchmarks.includes(b)) continue;
    const measuredIn = program.workouts.find((pw) => idsOf(pw).includes(b.id) && instead.has(pw.workout.id));
    const last = b === program.benchmarks[program.benchmarks.length - 1] && benchmarks.length === 0;
    const m =
      swaps.get(b.exerciseKey) ??
      (measuredIn && instead.get(measuredIn.workout.id)) ??
      // A program needs one target to be measured by.
      (last ? pool[0] : undefined);
    const already = m && benchmarks.find((x) => x.exerciseKey === normalizeExerciseKey(m.name));
    const next = m && !benchmarks.some((x) => isNamed(m, x.name)) ? benchmarkOf(m) : null;
    if (next) benchmarks.push(next);
    moved.set(b.id, next?.id ?? already?.id ?? null);
    say(
      next
        ? `Your ${b.name} target becomes ${next.target} ${next.unit} of ${next.name}, measured from scratch.`
        : `Your ${b.name} target is taken off.`,
    );
  }

  const relinked = moved.size
    ? workouts.map((pw) => {
        const ids = idsOf(pw);
        if (!ids.some((id) => moved.has(id))) return pw;
        const next = [...new Set(ids.flatMap((id) => (moved.has(id) ? (moved.get(id) ?? []) : id)))];
        const { benchmarkId: _one, benchmarkIds: _all, ...rest } = pw;
        return next.length ? { ...rest, benchmarkId: next[0], benchmarkIds: next } : rest;
      })
    : workouts;

  if (moved.size === 0 && relinked.every((pw, i) => pw === program.workouts[i])) return program;
  // A new target has no result yet, which must not send an older plan back to its first group.
  return { ...program, workouts: relinked, benchmarks, currentGroup: currentGroup(program) };
}

const idsOf = (pw: ProgramWorkout): string[] => pw.benchmarkIds ?? (pw.benchmarkId ? [pw.benchmarkId] : []);
