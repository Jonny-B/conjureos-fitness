/**
 * Where a guided workout has got to: which step, what its clock says, and the
 * sets done. Pure and serialisable, so a workout in progress is saved as this
 * object and picked up again from it. Times are epoch ms.
 *
 * There is one clock. It runs from a start time rather than by counting ticks,
 * so a phone that slept is caught up on return, and it stops while the workout
 * is paused, so paused time is neither exercise nor rest.
 */

import type { ExerciseActual, SetActual } from "../types";
import { normalizeExerciseKey } from "./explainers/normalizeKey";
import type { PlayerStep } from "./workouts";

/** What was typed for the set on screen; a missing key was not touched. */
export interface SetEntry {
  reps?: number;
  weightKg?: number;
  rpe?: number;
}

export interface PlayerState {
  /** The step on screen; one past the last when the workout is over. */
  index: number;
  /** What the clock read when it was last started or stopped. */
  ms: number;
  /** When it was last started; null while it is stopped. */
  since: number | null;
  /** When the app was last seen running. */
  seenAt: number;
  /** What the clock read when this step began; null for a stopwatch that has
   *  not been started. */
  stepAt: number | null;
  entry: SetEntry;
  /** The sets done, by step. A step that is not here was not done. */
  sets: Record<number, SetActual>;
}

/** A step left open longer than this with the app asleep is not all exercise. */
const MAX_AWAY_MS = 10 * 60_000;

export const newPlayer = (steps: PlayerStep[], now: number): PlayerState =>
  toStep({ index: 0, ms: 0, since: now, seenAt: now, stepAt: 0, entry: {}, sets: {} }, steps, 0, now);

/** Time in the workout so far, without the pauses. */
export const clockMs = (s: PlayerState, now: number) => s.ms + (s.since == null ? 0 : Math.max(0, now - s.since));

/** Time on this step so far. */
export const stepMs = (s: PlayerState, now: number) => (s.stepAt == null ? 0 : clockMs(s, now) - s.stepAt);

/** The time this step runs down from, or null when the person ends it. */
export const countdownSec = (step: PlayerStep | undefined): number | null =>
  !step || (step.kind === "work" && step.stopwatch) ? null : step.durationSec;

/** A set recorded with reps and weight rather than time. */
export const isRepStep = (step: PlayerStep | undefined): step is Extract<PlayerStep, { kind: "work" }> =>
  step?.kind === "work" && !step.stopwatch && step.durationSec == null;

export const stopwatchRunning = (s: PlayerState, steps: PlayerStep[]) => {
  const step = steps[s.index];
  return step?.kind === "work" && !!step.stopwatch && s.stepAt != null;
};

export const pausePlayer = (s: PlayerState, now: number): PlayerState => ({ ...s, ms: clockMs(s, now), since: null });
export const runPlayer = (s: PlayerState, now: number): PlayerState =>
  s.since != null ? s : { ...s, since: now, seenAt: now };

export const startStopwatch = (s: PlayerState, now: number): PlayerState => ({ ...s, stepAt: clockMs(s, now) });
export const resetStopwatch = (s: PlayerState): PlayerState => ({ ...s, stepAt: null });

function toStep(s: PlayerState, steps: PlayerStep[], index: number, now: number): PlayerState {
  const step = steps[index];
  return { ...s, index, entry: {}, stepAt: step?.kind === "work" && step.stopwatch ? null : clockMs(s, now) };
}

/** Leave this step without saving anything for it. */
export const skipStep = (s: PlayerState, steps: PlayerStep[], now: number) => toStep(s, steps, s.index + 1, now);

/** This set is done: save it, as `shown` for a rep set and as the time it took
 *  for a timed one, and go on. */
export function doneStep(s: PlayerState, steps: PlayerStep[], shown: SetEntry, now: number): PlayerState {
  const step = steps[s.index];
  if (step?.kind !== "work") return skipStep(s, steps, now);
  const took = stepMs(s, now);
  const durationSec = Math.round(took / 1000);
  if (!isRepStep(step) && durationSec === 0) return skipStep(s, steps, now);
  const set: SetActual = {
    ...(isRepStep(step)
      ? { reps: shown.reps ?? step.reps ?? undefined, weightKg: shown.weightKg ?? step.weightKg, rpe: shown.rpe }
      : { durationSec }),
    startedAt: new Date(now - took).toISOString(),
    completedAt: new Date(now).toISOString(),
  };
  return toStep({ ...s, sets: { ...s.sets, [s.index]: set } }, steps, s.index + 1, now);
}

/**
 * Bring a running workout up to `now`. Every countdown that has run out ends at
 * the moment it did, even with the phone asleep, except that the next set waits
 * for the person: it starts now. `ended` is the last countdown to run out, and
 * how long ago, for the beep.
 */
export function catchUp(
  s: PlayerState,
  steps: PlayerStep[],
  now: number,
): { state: PlayerState; ended?: { kind: PlayerStep["kind"]; lateMs: number } } {
  if (s.since == null) return { state: s };
  let state = s;
  let ended: { kind: PlayerStep["kind"]; lateMs: number } | undefined;
  for (;;) {
    const step = steps[state.index];
    const sec = countdownSec(step);
    if (!step || sec == null) break;
    const lateMs = stepMs(state, now) - sec * 1000;
    if (lateMs < 0) break;
    ended = { kind: step.kind, lateMs };
    state = doneStep(state, steps, {}, now - lateMs);
    if (steps[state.index]?.kind === "work") {
      state = toStep(state, steps, state.index, now);
      break;
    }
  }
  const away = now - s.seenAt;
  if (away > MAX_AWAY_MS && !stopwatchRunning(state, steps)) {
    const extra = away - MAX_AWAY_MS;
    const clock = clockMs(state, now) - extra;
    state = { ...state, since: state.since! + extra, stepAt: state.stepAt && Math.min(state.stepAt, clock) };
  }
  return { state: { ...state, seenAt: now }, ended };
}

/**
 * Pick up a workout after the app was closed. A stopwatch kept going, because
 * the person did. Anything else stopped when the app did: a rest goes on from
 * there, and a set starts over.
 */
export function restorePlayer(s: PlayerState, steps: PlayerStep[], now: number): PlayerState {
  if (s.since != null && stopwatchRunning(s, steps)) return { ...s, seenAt: now };
  const stopped = s.since == null ? s : pausePlayer(s, s.seenAt);
  const step = steps[s.index];
  const startOver = step?.kind === "work" && !stopwatchRunning(s, steps);
  return runPlayer(startOver && s.stepAt != null ? { ...stopped, stepAt: stopped.ms } : stopped, now);
}

/** The sets done, by exercise, in the order of the workout. */
export function setsDone(s: PlayerState, steps: PlayerStep[]): ExerciseActual[] {
  const out = new Map<string, ExerciseActual>();
  steps.forEach((step, i) => {
    const set = s.sets[i];
    if (step.kind !== "work" || !set) return;
    const exerciseKey = normalizeExerciseKey(step.exerciseName);
    const found = out.get(exerciseKey);
    if (found) found.sets.push(set);
    else out.set(exerciseKey, { exerciseKey, name: step.exerciseName, sets: [set] });
  });
  return [...out.values()];
}
