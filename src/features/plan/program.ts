/**
 * Workout-program parsing + assembly (W4). Turns the AI's small `program` JSON
 * block into a structured `WorkoutProgram` (workouts + exactly one benchmark),
 * with fresh ids and hard caps so a program can never blow up the app. Kept
 * separate from generate.ts so the adaptation engine (W5) and the editor (W6)
 * can reuse the same builders + guards.
 *
 * Storage stays metric (weightKg / distanceKm / durationSec); the benchmark's
 * `unit` is a display label only.
 */

import type {
  Benchmark,
  BenchmarkMetric,
  BenchmarkPoint,
  Exercise,
  ExerciseSet,
  ProgramWorkout,
  Workout,
  WorkoutKind,
  WorkoutProgram,
  WorkoutSession,
} from "../../types";
import { newId } from "../../data/id";
import { normalizeExerciseKey } from "../explainers/normalizeKey";
import { toIntInRange, toNumInRange } from "../num";

const MAX_WORKOUTS = 6;
const MAX_EXERCISES = 10;
const MAX_SETS = 8;

const KINDS = new Set<WorkoutKind>(["strength", "run", "bike"]);
const METRICS = new Set<BenchmarkMetric>(["reps", "weightKg", "durationSec", "distanceKm"]);

function parseSet(raw: unknown): ExerciseSet | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const reps = toIntInRange(o.reps, 1, 100);
  const durationSec = toIntInRange(o.durationSec, 1, 3600);
  // A set is either rep-based or timed; require at least one.
  if (reps == null && durationSec == null) return null;
  const restSec = toIntInRange(o.restSec, 0, 600) ?? 45;
  const weightKg = toNumInRange(o.weightKg, 0, 500);
  return {
    reps: reps ?? null,
    durationSec: durationSec ?? null,
    restSec,
    ...(weightKg != null && weightKg > 0 ? { weightKg } : {}),
  };
}

function parseExercise(raw: unknown): Exercise | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name.trim().slice(0, 80) : "";
  if (!name) return null;
  const rawSets = Array.isArray(o.sets) ? o.sets : [];
  const sets = rawSets.slice(0, MAX_SETS).map(parseSet).filter((s): s is ExerciseSet => s !== null);
  if (sets.length === 0) return null;
  const notes = typeof o.notes === "string" ? o.notes.trim().slice(0, 160) : undefined;
  return { id: newId(), name, sets, ...(notes ? { notes } : {}) };
}

function parseWorkout(raw: unknown): Workout | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name.trim().slice(0, 80) : "";
  if (!name) return null;
  const kind = KINDS.has(o.kind as WorkoutKind) ? (o.kind as WorkoutKind) : undefined;
  const summary = typeof o.summary === "string" ? o.summary.trim().slice(0, 120) : undefined;
  const description = typeof o.description === "string" ? o.description.trim().slice(0, 400) : undefined;
  // Cardio workouts legitimately carry no exercises; strength must have some.
  const rawEx = Array.isArray(o.exercises) ? o.exercises : [];
  const exercises = rawEx
    .slice(0, MAX_EXERCISES)
    .map(parseExercise)
    .filter((e): e is Exercise => e !== null);
  const isCardio = kind === "run" || kind === "bike";
  if (!isCardio && exercises.length === 0) return null;
  return {
    id: newId(),
    name,
    ...(summary ? { summary } : {}),
    ...(description ? { description } : {}),
    ...(kind ? { kind } : {}),
    exercises,
    origin: "built-in",
  };
}

const MAX_BENCHMARKS = 4;

/**
 * Parse the benchmark(s) the plan improves. Accepts a `benchmarks` array (a
 * multi-part assessment like Murph: pull-ups + push-ups + run) or a legacy
 * single `benchmark` object. Deduped by exercise key, capped, at least one.
 */
function parseBenchmarks(o: Record<string, unknown>): Benchmark[] {
  const rawList = Array.isArray(o.benchmarks)
    ? o.benchmarks
    : o.benchmark != null
      ? [o.benchmark]
      : [];
  const seen = new Set<string>();
  const out: Benchmark[] = [];
  for (const raw of rawList) {
    const b = parseBenchmark(raw);
    if (!b || seen.has(b.exerciseKey)) continue;
    seen.add(b.exerciseKey);
    out.push(b);
    if (out.length >= MAX_BENCHMARKS) break;
  }
  return out;
}

/** Parse the AI's `benchmark` object into a Benchmark (baseline null, no history). */
function parseBenchmark(raw: unknown): Benchmark | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const name = typeof o.exercise === "string" ? o.exercise.trim().slice(0, 80) : "";
  if (!name) return null;
  const metric = METRICS.has(o.metric as BenchmarkMetric) ? (o.metric as BenchmarkMetric) : "reps";
  const target = toNumInRange(o.target, 0.1, 100000);
  if (target == null) return null;
  const unit =
    typeof o.unit === "string" && o.unit.trim()
      ? o.unit.trim().slice(0, 12)
      : defaultUnit(metric);
  // Higher is better, except a timed effort: faster wins unless the model says not.
  const lower = lowerIsBetter({
    name,
    metric,
    lowerIsBetter: o.lowerIsBetter === true || (metric === "durationSec" && o.lowerIsBetter !== false),
  });
  return {
    id: newId(),
    exerciseKey: normalizeExerciseKey(name),
    name,
    metric,
    baseline: null,
    target,
    unit,
    ...(lower ? { lowerIsBetter: true } : {}),
    history: [],
  };
}

/** Efforts held for time: the longer, the better. "Hang clean" is a lift. */
const HOLD = /\b(planks?|holds?|hollow|hangs?(?!\s+(power|clean|snatch))|wall[\s-]*sits?|l[\s-]*sits?|handstand|balance|isometric)\b/i;

/** Efforts kept up for as long as the person can... */
const LASTING =
  /\b(max(imum)?\.? (time|duration)|longest|as long as|how long|duration|endurance|non[\s-]?stop|continuous(ly)?|sustained|uninterrupted|steady|brisk walk|poses?|tread(ing)? water|(single|one)[\s-]leg(ged)? (stand|stance)|\d+[\s-]*(min(ute)?s?|hours?)|(without|no) (taking )?(a |any )?(stop(s|ping)?|walk(s|ing)?|rest(s|ing)?|breaks?|paus(es?|ing))|(to|until) (exhaustion|failure|fatigue))\b/i;
/** ...unless the name says how much is to be done: then the time is how fast. */
const SET_AMOUNT =
  /\b(\d[\d.,]*[\s-]*(k|km|m|mi|yd|kilomet\w+|met(er|re)s?|yards?)\b(?!\s*(\/|per)\s*h)|\d+ (?!min|sec|hour)[a-z-]+s|miles?|laps?|marathon|for time|fastest|time trial|murph|circuit|sprints?)\b/i;

/**
 * Whether a smaller number is the improvement. Read through this, never off the
 * field: older plans have every time saved as "lower is better", a plank and a
 * jog "without stopping" too.
 */
export function lowerIsBetter(b: Pick<Benchmark, "name" | "metric" | "lowerIsBetter">): boolean {
  if (b.metric === "durationSec" && (HOLD.test(b.name) || (LASTING.test(b.name) && !SET_AMOUNT.test(b.name)))) return false;
  return b.lowerIsBetter === true;
}

/** The exercises (by key) whose shortest time is the record. */
export const fasterWins = (program: WorkoutProgram | null | undefined): string[] =>
  (program?.benchmarks ?? []).filter((b) => b.metric === "durationSec" && lowerIsBetter(b)).map((b) => b.exerciseKey);

/** The display unit implied by a benchmark's metric — "reps", "kg", "sec",
 *  "km" — used when the model didn't supply one. */
export function defaultUnit(metric: BenchmarkMetric): string {
  switch (metric) {
    case "weightKg":
      return "kg";
    case "durationSec":
      return "sec";
    case "distanceKm":
      return "km";
    default:
      return "reps";
  }
}

/**
 * Parse a raw AI `program` object into a validated-shape WorkoutProgram, or null
 * if it can't yield at least one workout and exactly one benchmark. Ids are
 * regenerated; baselines start null; the workout whose exercises include the
 * benchmark effort is flagged `isBenchmark` (else the first workout is).
 */
export function parseProgram(raw: unknown): WorkoutProgram | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const rawWorkouts = Array.isArray(o.workouts) ? o.workouts : [];
  const workouts = rawWorkouts
    .slice(0, MAX_WORKOUTS)
    .map(parseWorkout)
    .filter((w): w is Workout => w !== null);
  if (workouts.length === 0) return null;

  const benchmarks = parseBenchmarks(o);
  if (benchmarks.length === 0) return null;

  // Link each benchmark to the workout that contains its movement (by key). A
  // benchmark whose movement appears nowhere is attached to the first workout so
  // it stays reachable; a workout can measure several (a Murph assessment). Any
  // workout that measures ≥1 benchmark is flagged so its card reads "assessment".
  const byWorkout: string[][] = workouts.map(() => []);
  for (const b of benchmarks) {
    let idx = workouts.findIndex((w) => w.exercises.some((e) => normalizeExerciseKey(e.name) === b.exerciseKey));
    if (idx < 0) idx = 0;
    byWorkout[idx]!.push(b.id);
  }

  // Groups: assessment workouts form the EVALUATION group (group 1 — measure
  // first); everything else is the first training group (group 2). The user
  // works one group at a time; finishing a group unlocks the next (groups.ts).
  const programWorkouts: ProgramWorkout[] = workouts.map((workout, i) => {
    const ids = byWorkout[i]!;
    return {
      id: newId(),
      workout,
      ...(ids.length
        ? { isBenchmark: true, benchmarkId: ids[0], benchmarkIds: ids, group: 1 }
        : { group: 2 }),
    };
  });

  return { workouts: programWorkouts, benchmarks, analysisCursor: 0, currentGroup: 1 };
}

const maxOf = (nums: (number | undefined)[]): number | null => {
  const vals = nums.filter((n): n is number => typeof n === "number" && Number.isFinite(n));
  return vals.length ? Math.max(...vals) : null;
};

/** The best of several timed tries: the shortest when faster is better. */
const bestTime = (sets: { durationSec?: number }[], faster: boolean): number | null => {
  const best = maxOf(sets.map((s) => (faster && s.durationSec != null ? -s.durationSec : s.durationSec)));
  return best == null ? null : Math.abs(best);
};

/**
 * The single comparable value a finished session contributes to a benchmark, or
 * null if the session doesn't measure it. Strength metrics read the best set of
 * the matching exercise; cardio metrics read the tracked distance/duration.
 */
export function measureSession(benchmark: Benchmark, session: WorkoutSession): number | null {
  // Keyed strength result first: a manually-entered assessment can carry both
  // strength results (pull-ups, a plank) AND a cardio block (the run) in one
  // session, and each benchmark should read its own slice. A result recorded
  // against the benchmark's own exercise key always wins.
  const ex = session.byExercise?.find((e) => e.exerciseKey === benchmark.exerciseKey);
  if (ex && ex.sets.length > 0) {
    const keyed =
      benchmark.metric === "reps"
        ? maxOf(ex.sets.map((s) => s.reps))
        : benchmark.metric === "weightKg"
          ? maxOf(ex.sets.map((s) => s.weightKg))
          : benchmark.metric === "durationSec"
            ? bestTime(ex.sets, lowerIsBetter(benchmark))
            : null;
    if (keyed != null) return keyed;
  }
  // Cardio benchmark: read straight off the tracked result (cardio carries no
  // exercise key, so distance/duration metrics claim it).
  if (session.cardio) {
    if (benchmark.metric === "distanceKm") return session.cardio.distanceKm ?? null;
    if (benchmark.metric === "durationSec") return session.cardio.durationSec ?? null;
  }
  return null;
}

/**
 * Record a finished session against the program's benchmark(s). Returns a NEW
 * program with the measured value appended to the matching benchmark's history
 * (and `baseline`/`measuredAt` set on the first measurement), or the same
 * program unchanged when the session measures nothing. Immutable — the caller
 * persists the result via `savePlan`.
 */
export function recordBenchmarkResult(
  program: WorkoutProgram,
  session: WorkoutSession,
): WorkoutProgram {
  // The set of benchmarks this session is allowed to measure. An assessment
  // tags every benchmark it covers (benchmarkIds); a legacy single run tags one
  // (benchmarkId). When neither is tagged, any benchmark may match by key.
  const tagged = new Set<string>([
    ...(session.benchmarkIds ?? []),
    ...(session.benchmarkId != null ? [session.benchmarkId] : []),
  ]);
  return withResults(
    program,
    (b) => (tagged.size > 0 && !tagged.has(b.id) ? null : measureSession(b, session)),
    { at: session.completedAt, sessionId: session.id },
  );
}

/** Results somebody already knew and typed in, by benchmark id, in the benchmark's
 *  own unit. No session stands behind them. */
export function recordKnownResults(
  program: WorkoutProgram,
  known: ReadonlyMap<string, number>,
  at: string,
): WorkoutProgram {
  return withResults(
    program,
    (b) => {
      const v = known.get(b.id);
      if (v == null || !Number.isFinite(v) || v <= 0) return null;
      return b.metric === "reps" || b.metric === "durationSec" ? Math.round(v) || null : v;
    },
    { at },
  );
}

function withResults(
  program: WorkoutProgram,
  valueOf: (b: Benchmark) => number | null,
  from: Omit<BenchmarkPoint, "value">,
): WorkoutProgram {
  let changed = false;
  const benchmarks = program.benchmarks.map((b) => {
    const value = valueOf(b);
    if (value == null) return b;
    changed = true;
    return {
      ...b,
      baseline: b.baseline ?? value,
      measuredAt: b.measuredAt ?? from.at,
      // One workout is one result, saved again or not.
      history: [...b.history.filter((p) => !from.sessionId || p.sessionId !== from.sessionId), { value, ...from }],
    };
  });
  return changed ? { ...program, benchmarks } : program;
}

/**
 * Progress toward a benchmark target as a 0..1 fraction, from baseline → target
 * using the latest measurement; 1 whenever that measurement meets the target.
 * Returns null until a baseline exists.
 */
export function benchmarkProgress(b: Benchmark): number | null {
  if (b.baseline == null || b.history.length === 0) return null;
  const latest = b.history[b.history.length - 1]!.value;
  const lower = lowerIsBetter(b);
  const met = (v: number) => (lower ? v <= b.target : v >= b.target);
  if (met(latest)) return 1;
  // Started past the target and fell back: no way left to measure from the baseline.
  const frac = met(b.baseline)
    ? lower
      ? b.target / latest
      : latest / b.target
    : (latest - b.baseline) / (b.target - b.baseline);
  return Math.max(0, Math.min(1, frac));
}

/** The tests in `ids` that are done for time, by exercise key: the player puts a
 *  stopwatch on these. */
export function timedTests(program: WorkoutProgram | null | undefined, ids: readonly string[]): string[] {
  return (program?.benchmarks ?? [])
    .filter((b) => b.metric === "durationSec" && ids.includes(b.id))
    .map((b) => b.exerciseKey);
}
