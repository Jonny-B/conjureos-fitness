import { describe, expect, it } from "vitest";
import type { Exercise, Workout } from "../types";
import { normalizeExerciseKey } from "./explainers/normalizeKey";
import {
  catchUp,
  clockMs,
  doneStep,
  newPlayer,
  pausePlayer,
  restorePlayer,
  runPlayer,
  setsDone,
  skipStep,
  startStopwatch,
  stepMs,
  type PlayerState,
} from "./player";
import { buildSteps } from "./workouts";

const T0 = 1_700_000_000_000;
const at = (sec: number) => T0 + sec * 1000;

const reps = (n: number, restSec: number, weightKg?: number) => ({ reps: n, durationSec: null, restSec, weightKg });
const timed = (sec: number, restSec: number) => ({ reps: null, durationSec: sec, restSec });
const workout = (...exercises: [string, Exercise["sets"]][]): Workout => ({
  id: "w",
  name: "Test",
  exercises: exercises.map(([name, sets], i) => ({ id: `e${i}`, name, sets })),
});

/** Tick every quarter second, as the screen does. */
function tick(s: PlayerState, steps: ReturnType<typeof buildSteps>, from: number, to: number) {
  for (let t = from; t <= to; t += 0.25) s = catchUp(s, steps, at(t)).state;
  return s;
}

const JACKS = buildSteps(workout(["Jumping Jacks", [timed(40, 20), timed(40, 20)]], ["Squats", [reps(15, 0)]]));

describe("what a set saves (bug hunt D8 F7)", () => {
  it("saves the time a timed set was held, not the time prescribed", () => {
    let s = tick(newPlayer(JACKS, T0), JACKS, 0, 12);
    s = doneStep(s, JACKS, {}, at(12));
    expect(setsDone(s, JACKS)[0]!.sets.map((x) => x.durationSec)).toEqual([12]);
  });

  it("saves the whole time when it runs out, and goes on to the rest", () => {
    const s = tick(newPlayer(JACKS, T0), JACKS, 0, 41);
    expect(s.index).toBe(1);
    expect(setsDone(s, JACKS)[0]!.sets.map((x) => x.durationSec)).toEqual([40]);
  });

  it("saves nothing for a skipped set, or for one ended as it began", () => {
    let s = skipStep(newPlayer(JACKS, T0), JACKS, at(5));
    s = skipStep(s, JACKS, at(6));
    s = doneStep(s, JACKS, {}, at(6.2));
    expect(setsDone(s, JACKS)).toEqual([]);
  });

  it("times a test with a stopwatch that starts and stops when told", () => {
    const steps = buildSteps(workout(["1-mile run", [timed(600, 0)]]), [normalizeExerciseKey("1-mile run")]);
    let s = tick(newPlayer(steps, T0), steps, 0, 30);
    expect(stepMs(s, at(30))).toBe(0);
    s = startStopwatch(s, at(30));
    // Past the prescribed ten minutes it keeps counting.
    s = tick(s, steps, 30, 700);
    expect(s.index).toBe(0);
    s = doneStep(s, steps, {}, at(710));
    expect(setsDone(s, steps)[0]!.sets[0]!.durationSec).toBe(680);
  });
});

describe("the clock (bug hunt D8 F19)", () => {
  it("does not count a pause as exercise, or run a rest down during one", () => {
    let s = tick(newPlayer(JACKS, T0), JACKS, 0, 45); // 5 s into the rest
    s = pausePlayer(s, at(45));
    s = catchUp(s, JACKS, at(3645)).state;
    s = runPlayer(s, at(3645));
    expect(s.index).toBe(1);
    expect(stepMs(s, at(3650)) / 1000).toBe(10);
    expect(clockMs(s, at(3650)) / 1000).toBe(50);
  });

  it("ends a rest on time with the phone asleep, and starts the next set on return", () => {
    const s = tick(newPlayer(JACKS, T0), JACKS, 0, 45);
    const back = catchUp(s, JACKS, at(90));
    expect(back.ended).toEqual({ kind: "rest", lateMs: 30_000 });
    expect(back.state.index).toBe(2);
    expect(stepMs(back.state, at(90))).toBe(0);
    expect(clockMs(back.state, at(90)) / 1000).toBe(90);
  });

  it("runs through a set and the rest after it", () => {
    const s = tick(newPlayer(JACKS, T0), JACKS, 0, 10);
    const back = catchUp(s, JACKS, at(61));
    expect(back.state.index).toBe(2);
    expect(back.ended).toEqual({ kind: "rest", lateMs: 1000 });
    expect(setsDone(back.state, JACKS)[0]!.sets.map((x) => x.durationSec)).toEqual([40]);
  });

  it("does not call three hours in a pocket exercise", () => {
    let s = skipStep(newPlayer(JACKS, T0), JACKS, T0);
    s = skipStep(skipStep(skipStep(s, JACKS, T0), JACKS, T0), JACKS, T0); // on the squats
    s = catchUp(s, JACKS, at(3 * 3600)).state;
    expect(clockMs(s, at(3 * 3600)) / 60_000).toBe(10);
    expect(stepMs(s, at(3 * 3600))).toBeGreaterThanOrEqual(0);
  });
});

describe("picking a workout up again (bug hunt D8 F6)", () => {
  const saved = (s: PlayerState) => JSON.parse(JSON.stringify(s)) as PlayerState;

  it("keeps the sets and the rest where they were", () => {
    const s = tick(newPlayer(JACKS, T0), JACKS, 0, 45);
    const back = restorePlayer(saved(s), JACKS, at(5000));
    expect(back.index).toBe(1);
    expect(stepMs(back, at(5000)) / 1000).toBe(5);
    expect(clockMs(back, at(5000)) / 1000).toBe(45);
    expect(setsDone(back, JACKS)[0]!.sets).toHaveLength(1);
  });

  it("starts a half-done set over", () => {
    const s = tick(newPlayer(JACKS, T0), JACKS, 0, 25);
    expect(stepMs(restorePlayer(saved(s), JACKS, at(500)), at(500))).toBe(0);
  });

  it("keeps a running stopwatch true to the clock", () => {
    const steps = buildSteps(workout(["1-mile run", [timed(600, 0)]]), [normalizeExerciseKey("1-mile run")]);
    const s = tick(startStopwatch(newPlayer(steps, T0), T0), steps, 0, 100);
    const back = restorePlayer(saved(s), steps, at(520));
    const done = doneStep(back, steps, {}, at(530));
    expect(setsDone(done, steps)[0]!.sets[0]!.durationSec).toBe(530);
  });
});
