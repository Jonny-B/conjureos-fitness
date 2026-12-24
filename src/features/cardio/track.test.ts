import { describe, expect, it } from "vitest";
import { simulate, type Leg, type Sim, type SimFix } from "./simulate";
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

/** Feed fixes as they arrive, with the once-a-second check between them. */
function play(fixes: SimFix[], from: Track = startClock(newTrack(), T0), offset = 0): Track {
  let t = from;
  let clock = 0;
  for (const f of fixes) {
    while (clock + 1000 <= f.at) {
      clock += 1000;
      t = checkStopped(t, T0 + offset + clock);
    }
    t = addFix(t, f, T0 + offset + f.at);
  }
  return t;
}
const end = (fixes: SimFix[]) => T0 + fixes[fixes.length - 1]!.at;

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

describe("stops on the way", () => {
  const trip = (kmh: number, go: number, stop: number): Leg[] =>
    Array.from({ length: 8 }, () => [{ kmh, sec: go }, { kmh: 0, sec: stop }]).flat();
  const trips: [string, Leg[]][] = [
    ["a run with red lights", trip(10, 60, 45)],
    ["a run with short stops", trip(10, 180, 25)],
    ["a ride with red lights", trip(20, 45, 30)],
    ["a walk with red lights", trip(5, 90, 40)],
  ];
  for (const [name, legs] of trips) {
    for (const accuracy of [5, 10, 20]) {
      it(`${name}, good to ${accuracy} m: the clock counts the moving and not the stops`, () => {
        const moving = legs.filter((l) => l.kmh > 0).reduce((sum, l) => sum + l.sec, 0);
        const { ratio, sec } = average({ legs, every: PHONE, accuracy });
        expect(ratio).toBeGreaterThan(0.92);
        expect(ratio).toBeLessThan(1.06);
        expect(sec / moving).toBeGreaterThan(0.9);
        expect(sec / moving).toBeLessThan(1.15);
      });
    }
  }

  it("does not put a stop back on the clock when the run goes on", () => {
    const legs = [{ kmh: 10, sec: 300 }, { kmh: 0, sec: 45 }, { kmh: 10, sec: 60 }];
    const { fixes } = simulate({ legs, every: PHONE, accuracy: 10, noise: 0 });
    const clockAt = (sec: number) => elapsedMs(play(fixes.filter((f) => f.t <= sec * 1000)), T0 + sec * 1000) / 1000;
    expect(Math.abs(clockAt(340) - 300)).toBeLessThan(5);
    expect(Math.abs(clockAt(360) - 315)).toBeLessThan(5);
    expect(Math.abs(clockAt(400) - 355)).toBeLessThan(5);
  });

  it("gives someone who goes on slower all of their time", () => {
    const legs = [{ kmh: 20, sec: 600 }, { kmh: 4, sec: 600 }];
    for (const accuracy of [5, 10, 20]) {
      expect(average({ legs, every: PHONE, accuracy }).sec).toBeGreaterThan(1200 * 0.94);
    }
  });
});

describe("fixes that arrive late", () => {
  for (const kmh of [30, 45, 60]) {
    it(`loses nothing of a ride at ${kmh} km/h when they come bunched`, () => {
      const { ratio } = average({ legs: [{ kmh, sec: 600 }], every: PHONE, accuracy: 5, late: 2.4 });
      expect(ratio).toBeGreaterThan(0.98);
      expect(ratio).toBeLessThan(1.02);
    });
  }

  it("measures nothing back to one that comes out of order", () => {
    const { fixes, metres } = simulate({ legs: [{ kmh: 25, sec: 600 }], every: PHONE, accuracy: 5, noise: 0 });
    for (let i = 10; i < fixes.length; i += 10) {
      const [a, b] = [fixes[i - 1]!, fixes[i]!];
      fixes[i - 1] = { ...b, at: a.at };
      fixes[i] = { ...a, at: b.at };
    }
    const { distanceM } = play(fixes);
    expect(distanceM / metres).toBeGreaterThan(0.98);
    expect(distanceM / metres).toBeLessThan(1.02);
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

  for (const [metres, sec] of [[150, 15], [250, 5], [400, 30], [800, 30]] as const) {
    it(`does not count a jump of ${metres} m for ${sec} s after standing 4 minutes`, () => {
      const { fixes } = simulate({ legs: [{ kmh: 0, sec: 300 }], every: PHONE, accuracy: 10 });
      const off = fixes.map((f) => (f.t >= 240_000 && f.t < 240_000 + sec * 1000 ? { ...f, lat: f.lat + metres / 111_195 } : f));
      expect(play(off).distanceM).toBeLessThan(5);
    });
  }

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
  const later = fixes.map((f) => ({ ...f, lon: f.lon + 0.02 }));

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

  it("does the same when the first fix after it is the last one again", () => {
    const after = 600_000;
    const real = later.map((f) => ({ ...f, t: f.t + end(fixes) - T0 + after }));
    const woken = addFix(play(fixes), fixes[fixes.length - 1]!, end(fixes) + after);
    const t = real.reduce((now, f) => addFix(now, f, T0 + f.t), woken);
    expect(t.gapMs).toBeGreaterThanOrEqual(after);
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
