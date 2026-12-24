/**
 * What a run or ride adds up to, worked out from its location fixes. Pure and
 * serialisable: a run in progress is saved as this object and picked up again
 * from it. Every time here is when the fix arrived, in epoch ms, except a
 * fix's own `t`, which its speed is worked out from: fixes can arrive bunched.
 *
 * Distance is measured from the ANCHOR, the last point that counted. A step too
 * small to tell from GPS noise is not counted and does not move the anchor, so
 * the next one is measured from the same place and a slow walk adds up. Someone
 * standing still drifts away from the anchor slowly, so a move only counts at
 * MIN_SPEED or more, and an anchor nobody left in time is replaced by the fix
 * at hand.
 *
 * The clock stops with the person. One stretch that took far longer than the
 * pace so far is a stop: it counts for what the distance takes at that pace. A
 * second one in a row is someone going slower, and gets the first one's time
 * back. The numbers were chosen on simulated walks, runs and rides
 * (track.test.ts).
 */

import { haversineMeters, type LocationSample } from "../../bridge/location";

const NOISE = 1.5; // a real move is this many times the reported accuracy...
const MIN_MOVE_M = 5; // ...and at least this
const MIN_SPEED = 0.5; // m/s: slower than any walk
const MAX_SPEED = 25; // m/s: faster is a bad fix
const WORST_ACCURACY_M = 50; // a fix rougher than this says nothing
const UNKNOWN_ACCURACY_M = 20;
const AUTOPAUSE_MS = 10_000;
const LATE_FIX_MS = 10_000; // a fix older than the last by up to this came out of order
const STOP_MS = 10_000; // a stretch is a stop at this much over...
const STOP_TIMES = 1.5; // ...this many times what the pace so far makes it
const PACE_OVER_M = 150; // `pace` is that of about the last this many metres
const GAP_MS = 60_000; // longer than this without a fix is a gap, not a move

/** A point the distance was measured at. `gap` marks the first one after a
 *  stretch that was not recorded: no line runs to it from the point before. */
export interface TrackPoint {
  lat: number;
  lon: number;
  t: number;
  accuracy?: number;
  gap?: true;
}

export interface Track {
  running: boolean;
  autoPaused: boolean;
  distanceM: number;
  /** Moving time up to `movedAt`. */
  movedMs: number;
  /** When the last counted move ended, or the clock last started. */
  movedAt: number;
  anchor: TrackPoint | null;
  anchorAt: number;
  /** The last fix that was not late. */
  last: TrackPoint | null;
  /** The pace lately, in ms a metre; null before the first move. */
  pace: number | null;
  /** When the last stretch was a slow one: what was left out of it as a stop. */
  heldMs: number | null;
  /** When the last usable fix arrived; 0 while waiting for one. */
  fixAt: number;
  /** Time not recorded, in the distance or the clock. */
  gapMs: number;
  points: TrackPoint[];
  /** Moving time (ms) at each whole kilometre and each whole mile. */
  kmAt: number[];
  miAt: number[];
}

export const KM_M = 1000;
export const MILE_M = 1609.344;

export const newTrack = (): Track => ({
  running: false,
  autoPaused: false,
  distanceM: 0,
  movedMs: 0,
  movedAt: 0,
  anchor: null,
  anchorAt: 0,
  last: null,
  pace: null,
  heldMs: null,
  fixAt: 0,
  gapMs: 0,
  points: [],
  kmAt: [],
  miAt: [],
});

/** Moving time so far. While it is going, time since the last move counts until
 *  that turns out to be a stop. */
export function elapsedMs(t: Track, now: number): number {
  return t.movedMs + (t.running && !t.autoPaused ? Math.max(0, now - t.movedAt) : 0);
}

export function startClock(t: Track, now: number): Track {
  return { ...t, running: true, autoPaused: false, movedAt: now };
}

export function stopClock(t: Track, now: number): Track {
  return { ...t, movedMs: elapsedMs(t, now), movedAt: now, running: false, autoPaused: false, anchor: null };
}

/** The app was closed or reloaded with this run in progress: nothing since the
 *  last thing it heard counts, and the next fix starts a new stretch. */
export function resumeAfterGap(t: Track, now: number): Track {
  if (!t.running) return t;
  const lastHeard = Math.max(t.fixAt, t.movedAt);
  return {
    ...t,
    movedMs: elapsedMs(t, lastHeard),
    movedAt: now,
    autoPaused: false,
    anchor: null,
    fixAt: 0,
    gapMs: t.gapMs + Math.max(0, now - lastHeard),
  };
}

/** How far is far enough to be a move, between two fixes this accurate. */
const farEnough = (accuracy: number) => Math.max(MIN_MOVE_M, NOISE * accuracy);
const accuracyOf = (p: { accuracy?: number } | null) => p?.accuracy ?? UNKNOWN_ACCURACY_M;

/** Lately or on the whole, whichever is slower. */
const paceSoFar = (t: Track) => (t.pace == null ? Infinity : Math.max(t.pace, t.movedMs / t.distanceM));
/** From this long on, a stretch of `m` metres is a stop. */
const stopAfterMs = (t: Track, m: number) => STOP_MS + STOP_TIMES * m * paceSoFar(t);

/** Someone going at the pace so far, or at MIN_SPEED, has moved by now, so this one has stopped. */
export function checkStopped(t: Track, now: number): Track {
  if (!t.running || t.autoPaused) return t;
  const enough = farEnough(accuracyOf(t.anchor));
  const slowest = Math.max(AUTOPAUSE_MS, (enough / MIN_SPEED) * 1000);
  const patience = t.heldMs == null ? Math.min(slowest, stopAfterMs(t, enough)) : slowest;
  return now - t.movedAt > patience ? { ...t, autoPaused: true } : t;
}

const crossings = (at: number[], every: number, fromM: number, toM: number, fromMs: number, toMs: number) => {
  const out = [...at];
  for (let mark = (out.length + 1) * every; mark <= toM; mark += every) {
    out.push(fromMs + ((mark - fromM) / (toM - fromM)) * (toMs - fromMs));
  }
  return out;
};

export function addFix(t: Track, s: LocationSample, now: number): Track {
  if ((s.accuracy ?? 0) > WORST_ACCURACY_M) return t;
  const here: TrackPoint = { lat: s.lat, lon: s.lon, t: s.t, ...(s.accuracy != null ? { accuracy: s.accuracy } : {}) };
  if (!t.running) return { ...t, fixAt: now };
  const anchored = { ...t, anchor: here, anchorAt: now, fixAt: now, last: here };
  const newStretch = [...t.points, t.points.length > 0 ? { ...here, gap: true as const } : here];
  if (!t.anchor) return { ...anchored, points: newStretch };

  const last = t.last ?? t.anchor;
  const silent = now - t.fixAt > GAP_MS;
  // One from before the last says only that the GPS is there, and not even that after a silence.
  if (here.t <= last.t && last.t - here.t < LATE_FIX_MS) return silent ? t : { ...t, fixAt: now };

  const moved = haversineMeters(t.anchor, here);
  // Once stopped, it takes a clearer move to start again.
  const enough = farEnough(Math.max(accuracyOf(t.anchor), accuracyOf(here))) * (t.autoPaused ? 2 : 1);
  const sec = (now - t.anchorAt) / 1000;
  if (moved < enough) return sec > enough / MIN_SPEED ? anchored : { ...t, fixAt: now, last: here };
  if (silent) {
    return {
      ...anchored,
      // What was counted before the silence stays; the silence does not.
      movedMs: elapsedMs(t, t.fixAt),
      movedAt: now,
      autoPaused: false,
      gapMs: t.gapMs + (now - t.fixAt),
      points: newStretch,
    };
  }
  const secSince = (p: TrackPoint, arrived: number) => Math.max(0.001, (here.t > p.t ? here.t - p.t : now - arrived) / 1000);
  const speed = moved / secSince(t.anchor, t.anchorAt);
  if (speed < MIN_SPEED || speed > MAX_SPEED) return anchored;
  // After standing a while the jump of a bad fix looks slow: the last step does not.
  const step = haversineMeters(last, here) - farEnough(Math.max(accuracyOf(last), accuracyOf(here)));
  if (step / secSince(last, t.fixAt) > MAX_SPEED) return anchored;

  const distanceM = t.distanceM + moved;
  const took = now - (t.autoPaused ? t.anchorAt : t.movedAt);
  const pace = t.pace ?? took / moved;
  const slow = took > stopAfterMs(t, moved);
  const stopped = slow && t.heldMs == null;
  const counted = stopped ? moved * paceSoFar(t) : took + (slow ? t.heldMs! : 0);
  const movedMs = t.movedMs + counted;
  return {
    ...anchored,
    distanceM,
    movedMs,
    movedAt: now,
    autoPaused: false,
    pace: stopped ? pace : pace + (took / moved - pace) * Math.min(1, moved / PACE_OVER_M),
    heldMs: stopped ? took - counted : slow ? 0 : null,
    points: [...t.points, here],
    kmAt: crossings(t.kmAt, KM_M, t.distanceM, distanceM, t.movedMs, movedMs),
    miAt: crossings(t.miAt, MILE_M, t.distanceM, distanceM, t.movedMs, movedMs),
  };
}

/** The time each finished kilometre or mile took, in seconds. */
export function splitTimes(at: number[]): number[] {
  return at.map((ms, i) => Math.round(ms / 1000) - Math.round((at[i - 1] ?? 0) / 1000));
}
