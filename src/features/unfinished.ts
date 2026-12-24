/**
 * The workout or run in progress, kept on this device so that a tab tap, a
 * reload or the phone closing the app does not lose it. It goes in browser
 * storage, which ConjureOS keeps apart for each account, and never syncs.
 */

import type { ExerciseActual, Profile, Workout, WorkoutSession } from "../types";
import type { Track } from "./cardio/track";
import { stopwatchRunning, type PlayerState } from "./player";
import { fmtDistance } from "./units";
import { buildSteps } from "./workouts";

export const UNFINISHED_KEY = "conjure-fitness:unfinished:v1";

/** What is being done, and what finishing it counts toward. */
export interface WorkoutRun {
  workout: Workout;
  programWorkoutId?: string;
  benchmarkId?: string;
  benchmarkIds?: string[];
  isBenchmark?: boolean;
  fromPlan?: boolean;
}

/** How far it has got. */
export type Stage =
  | { screen: "player"; player: PlayerState }
  | { screen: "cardio"; track: Track }
  | { screen: "summary"; byExercise: ExerciseActual[]; elapsedSec: number; endedAt: number }
  | { screen: "burn"; session: WorkoutSession; saving?: true };

export interface Unfinished {
  v: 1;
  run: WorkoutRun;
  /** Exercise keys that get a stopwatch. */
  timed: string[];
  startedAt: number;
  stage: Stage;
}

/** The copy that did not fit in storage, so a tab tap still keeps it. */
let unstored: Unfinished | null = null;

export function saveUnfinished(u: Unfinished): void {
  try {
    localStorage.setItem(UNFINISHED_KEY, JSON.stringify(u));
    unstored = null;
  } catch {
    unstored = u;
  }
}

export function readUnfinished(): Unfinished | null {
  if (unstored) return unstored;
  try {
    const u = JSON.parse(localStorage.getItem(UNFINISHED_KEY) ?? "null") as Unfinished | null;
    const ok = u?.v === 1 && Array.isArray(u.run?.workout?.exercises) && !!u.stage?.screen && u.startedAt > 0;
    return ok ? u : null;
  } catch {
    return null;
  }
}

/** Forget it. With `startedAt`, only if it is still that workout. */
export function clearUnfinished(startedAt?: number): void {
  if (startedAt != null && readUnfinished()?.startedAt !== startedAt) return;
  unstored = null;
  try {
    localStorage.removeItem(UNFINISHED_KEY);
  } catch {
    /* nothing was stored */
  }
}

/** What a workout is saved as. Finished twice (in two tabs), it is still one. */
export const sessionIdFor = (startedAt: number) => `workout-${startedAt.toString(36)}`;

/** Goes on by itself behind the other tabs: a run being recorded, a stopwatch. */
export function isLive({ run, timed, stage }: Unfinished): boolean {
  if (stage.screen === "cardio") return stage.track.running;
  return stage.screen === "player" && stopwatchRunning(stage.player, buildSteps(run.workout, timed));
}

const setsIn = (stage: Stage): number =>
  stage.screen === "player"
    ? Object.keys(stage.player.sets).length
    : (stage.screen === "summary" ? stage.byExercise : stage.screen === "burn" ? (stage.session.byExercise ?? []) : [])
        .reduce((n, e) => n + e.sets.length, 0);

/** "4 sets", "2.31 km"; null when nothing was done. */
export function whatIsDone(stage: Stage, units: Profile["units"]): string | null {
  const km = stage.screen === "cardio" ? stage.track.distanceM / 1000 : stage.screen === "burn" && stage.session.cardio?.distanceKm;
  if (typeof km === "number") return fmtDistance(km, units);
  const n = setsIn(stage);
  return n > 0 ? `${n} ${n === 1 ? "set" : "sets"}` : null;
}

/** What throwing it away would lose, in words; null when that is nothing. */
export const wouldBeLost = (u: Unfinished, units: Profile["units"]): string | null =>
  whatIsDone(u.stage, units) ?? (isLive(u) ? STOPWATCH : null);
export const STOPWATCH = "The time on the stopwatch";

export function startedAgo(startedAt: number, now: number): string {
  const min = Math.floor((now - startedAt) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return h === 1 ? "an hour ago" : `${h} hours ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? "a day ago" : `${d} days ago`;
}
