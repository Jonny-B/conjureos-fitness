import { useCallback, useEffect, useRef, useState } from "react";
import type { CardioActual } from "../../types";
import { isLocationAvailable, watchLocation } from "../../bridge/location";
import { useWakeLock } from "../../hooks/useWakeLock";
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

/** Live state of a GPS-tracked cardio session, recomputed on every fix. */
export interface CardioTrackState {
  distanceKm: number;
  elapsedSec: number;
  /** Seconds per km, or null until enough distance to be meaningful. */
  paceSecPerKm: number | null;
  /** Completed-km split times, seconds. */
  splits: number[];
  /** Completed-mile split times, seconds. */
  mileSplits: number[];
  running: boolean;
  autoPaused: boolean;
  /** True once at least one usable GPS fix has arrived. */
  gps: boolean;
  /** True when location could not be read (permission denied or unavailable). */
  gpsError: boolean;
  /** True when half a minute has brought no usable fix: none at all, or only rough ones. */
  gpsPoor: boolean;
  /** Seconds that were not recorded: the app was closed, or the phone slept. */
  gapSec: number;
}

const GPS_WAIT_MS = 30_000;

const view = (t: Track, gpsError: boolean, waitingSince: number): CardioTrackState => {
  const distanceKm = t.distanceM / 1000;
  const elapsedSec = Math.round(elapsedMs(t, Date.now()) / 1000);
  return {
    distanceKm,
    elapsedSec,
    paceSecPerKm: distanceKm > 0.05 ? elapsedSec / distanceKm : null,
    splits: splitTimes(t.kmAt),
    mileSplits: splitTimes(t.miAt),
    running: t.running,
    autoPaused: t.autoPaused,
    gps: t.fixAt > 0,
    gpsError,
    gpsPoor: t.fixAt === 0 && Date.now() - waitingSince > GPS_WAIT_MS,
    gapSec: Math.round(t.gapMs / 1000),
  };
};

/**
 * GPS run/bike tracker: the location stream and the clock around `track.ts`,
 * which does the measuring. Pass the track of an unfinished run as `saved` to
 * carry on with it; `track()` is that object at any moment.
 */
export function useGpsTracker(saved?: Track) {
  const available = isLocationAvailable();
  const trackRef = useRef<Track | null>(null);
  trackRef.current ??= saved ? startClock(resumeAfterGap(saved, Date.now()), Date.now()) : newTrack();
  const gpsErrorRef = useRef(false);
  const watchedAtRef = useRef(Date.now());
  const unsubRef = useRef<(() => void) | null>(null);
  const [state, setState] = useState<CardioTrackState>(() => view(trackRef.current!, false, watchedAtRef.current));

  const update = useCallback((next: Track) => {
    trackRef.current = next;
    setState(view(next, gpsErrorRef.current, watchedAtRef.current));
  }, []);

  const watch = useCallback(() => {
    if (unsubRef.current) return;
    watchedAtRef.current = Date.now();
    unsubRef.current = watchLocation(
      (s) => {
        gpsErrorRef.current = false;
        update(addFix(trackRef.current!, s, Date.now()));
      },
      () => {
        gpsErrorRef.current = true;
        update(trackRef.current!);
      },
    );
  }, [update]);

  // 1 Hz clock: the elapsed time on screen, and auto-pause on a stop.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (trackRef.current!.running) update(checkStopped(trackRef.current!, Date.now()));
    }, 1000);
    return () => window.clearInterval(id);
  }, [update]);

  // A run picked up where it was left is already going.
  useEffect(() => {
    if (saved) watch();
    return () => {
      unsubRef.current?.();
      unsubRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useWakeLock(state.running);

  const start = useCallback(() => {
    update(startClock(trackRef.current!, Date.now()));
    watch();
  }, [update, watch]);

  const pause = useCallback(() => update(stopClock(trackRef.current!, Date.now())), [update]);

  const stop = useCallback((): CardioActual => {
    const t = stopClock(trackRef.current!, Date.now());
    update(t);
    unsubRef.current?.();
    unsubRef.current = null;
    const km = t.distanceM / 1000;
    const sec = Math.round(t.movedMs / 1000);
    return {
      distanceKm: Math.round(km * 1000) / 1000,
      durationSec: sec,
      avgPaceSecPerKm: km > 0.05 ? Math.round(sec / km) : undefined,
      source: "gps",
      splits: splitTimes(t.kmAt),
      track: t.points,
    };
  }, [update]);

  const track = useCallback(() => trackRef.current!, []);

  return { available, state, start, pause, resume: start, stop, track };
}
