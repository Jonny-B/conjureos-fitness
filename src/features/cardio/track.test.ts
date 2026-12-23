import { describe, expect, it } from "vitest";
import type { LocationSample } from "../../bridge/location";
import { simulate, type Leg, type Sim } from "./simulate";
import {
  addFix,
  checkStopped,
  elapsedMs,
  newTrack,
  resumeAfterGap,
  splitTimes,
  startClock,
  stopClock,
  type Track,
} from "./track";

const T0 = 1_700_000_000_000;

/** Feed fixes at their own times, with the once-a-second check between them. */
function play(fixes: LocationSample[], from: Track = startClock(newTrack(), T0), offset = 0): Track {
  let t = from;
  let clock = 0;
  for (const f of fixes) {
    while (clock + 1000 <= f.t) {
      clock += 1000;
      t = checkStopped(t, T0 + offset + clock);
    }
    t = addFix(t, f, T0 + offset + f.t);
  }
  return t;
}
const end = (fixes: LocationSample[]) => T0 + fixes[fixes.length - 1]!.t;

/** Distance and moving time over several noisy goes at the same outing. */
function average(sim: Sim) {
  const N = 6;
  let ratio = 0;
  let counted = 0;
  let sec = 0;
  for (let seed = 1; seed <= N; seed++) {
    const { fixes, metres } = simulate({ ...sim, seed });
    const t = play(fixes);
    ratio += t.distanceM / (metres || 1) / N;
    counted += t.distanceM / N;
    sec += elapsedMs(t, end(fixes)) / 1000 / N;
  }
  return { ratio, counted, sec };
}

const PHONE = 2.5;
const BROWSER = 1;
const MIN = 60;

describe("distance adds up", () => {
  const outings: [string, Leg][] = [
    ["a slow walk", { kmh: 3, sec: 10 * MIN }],
    ["a walk", { kmh: 5, sec: 10 * MIN }],
    ["a jog", { kmh: 8, sec: 10 * MIN }],
    ["a run", { kmh: 12, sec: 10 * MIN }],
    ["a ride", { kmh: 25, sec: 10 * MIN }],
    ["a fast ride", { kmh: 40, sec: 10 * MIN }],
  ];
  for (const [name, leg] of outings) {
    for (const every of [PHONE, BROWSER]) {
      for (const accuracy of [5, 10, 20]) {
        it(`${name} (${leg.kmh} km/h), a fix every ${every} s, good to ${accuracy} m`, () => {
          const road = average({ legs: [leg], every, accuracy });
          expect(road.ratio).toBeGreaterThan(0.95);
          expect(road.ratio).toBeLessThan(1.05);
          expect(road.sec).toBeGreaterThan(leg.sec * 0.94);
          // Laps of a block: corners are cut a little.
          const block = average({ legs: [leg], every, accuracy, route: "block" });
          expect(block.ratio).toBeGreaterThan(0.88);
          expect(block.ratio).toBeLessThan(1.05);
        });
      }
    }
  }

  it("is exact with a perfect signal", () => {
    const { fixes, metres } = simulate({ legs: [{ kmh: 5, sec: 600 }], every: PHONE, accuracy: 5, noise: 0 });
    const t = play(fixes);
    expect(t.distanceM / metres).toBeGreaterThan(0.98);
    expect(t.autoPaused).toBe(false);
  });
});

describe("standing still", () => {
  for (const every of [PHONE, BROWSER]) {
    for (const accuracy of [5, 10, 20, 30]) {
      it(`adds next to nothing in 10 minutes, a fix every ${every} s, good to ${accuracy} m`, () => {
        const { counted, sec } = average({ legs: [{ kmh: 0, sec: 10 * MIN }], every, accuracy });
        expect(counted).toBeLessThan(15);
        expect(sec).toBeLessThan(30);
      });
    }
  }

  it("pauses the clock at a stop in a walk, and starts it again after", () => {
    const walk = { kmh: 5, sec: 5 * MIN };
    const { fixes, metres } = simulate({ legs: [walk, { kmh: 0, sec: 5 * MIN }, walk], every: PHONE, accuracy: 10 });
    const atStop = play(fixes.filter((f) => f.t < 9 * MIN * 1000));
    expect(atStop.autoPaused).toBe(true);
    const t = play(fixes);
    expect(t.autoPaused).toBe(false);
    expect(t.distanceM / metres).toBeGreaterThan(0.93);
    expect(t.distanceM / metres).toBeLessThan(1.07);
    // Ten minutes of walking, not fifteen.
    expect(Math.abs(elapsedMs(t, end(fixes)) / 1000 - 600)).toBeLessThan(40);
  });
});

describe("bad fixes", () => {
  const walk = () => simulate({ legs: [{ kmh: 5, sec: 300 }], every: PHONE, accuracy: 5, noise: 0 });

  it("ignores a fix that jumps away and back", () => {
    const { fixes, metres } = walk();
    fixes[40] = { ...fixes[40]!, lat: fixes[40]!.lat + 0.005 }; // half a kilometre
    const t = play(fixes);
    expect(t.distanceM).toBeLessThan(metres);
    expect(t.distanceM / metres).toBeGreaterThan(0.93);
  });

  it("ignores fixes too rough to mean anything", () => {
    const { fixes } = walk();
    const t = play(fixes.map((f) => ({ ...f, accuracy: 400 })));
    expect(t.distanceM).toBe(0);
    expect(t.fixAt).toBe(0);
  });
});

describe("a stretch that was not recorded", () => {
  const legs = [{ kmh: 10, sec: 300 }];
  const { fixes } = simulate({ legs, every: PHONE, accuracy: 5, noise: 0 });
  /** The same road, picked up 1 km further on, ten minutes later. */
  const later = fixes.map((f) => ({ ...f, lon: f.lon + 0.02, t: f.t }));

  it("draws no line across the time the app was closed", () => {
    const first = play(fixes);
    const closedAt = end(fixes);
    const reopened = resumeAfterGap(first, closedAt + 600_000);
    const t = play(later, reopened, closedAt - T0 + 600_000);
    expect(t.gapMs).toBeGreaterThanOrEqual(600_000);
    expect(t.distanceM).toBeGreaterThan(1600);
    expect(t.distanceM).toBeLessThan(1670);
    expect(elapsedMs(t, closedAt + 600_000 + fixes[fixes.length - 1]!.t) / 1000).toBeLessThan(605);
    expect(t.points.filter((p) => p.gap)).toHaveLength(1);
  });

  it("does the same when the phone slept with the app open", () => {
    const first = play(fixes);
    const t = play(later, first, end(fixes) - T0 + 600_000);
    expect(t.gapMs).toBeGreaterThanOrEqual(600_000);
    expect(t.distanceM).toBeLessThan(1670);
  });

  it("carries on across a short loss of signal", () => {
    const t = play(fixes.filter((f) => f.t < 100_000 || f.t > 140_000));
    expect(t.gapMs).toBe(0);
    expect(t.distanceM).toBeGreaterThan(810);
    expect(elapsedMs(t, end(fixes)) / 1000).toBeGreaterThan(290);
  });

  it("does not count the way walked while paused by hand", () => {
    const paused = stopClock(play(fixes), end(fixes));
    const moved = addFix(paused, later[0]!, end(fixes) + 60_000);
    const t = play(later, startClock(moved, end(fixes) + 120_000), end(fixes) - T0 + 120_000);
    expect(t.distanceM).toBeLessThan(1670);
    expect(t.gapMs).toBe(0);
  });
});

describe("splits", () => {
  it("times each kilometre and each mile", () => {
    const { fixes } = simulate({ legs: [{ kmh: 12, sec: 1000 }], every: PHONE, accuracy: 5, noise: 0 });
    const t = play(fixes);
    expect(splitTimes(t.kmAt)).toHaveLength(3);
    for (const s of splitTimes(t.kmAt)) expect(Math.abs(s - 300)).toBeLessThanOrEqual(2);
    expect(splitTimes(t.miAt)).toHaveLength(2);
    for (const s of splitTimes(t.miAt)) expect(Math.abs(s - 483)).toBeLessThanOrEqual(2);
  });
});
