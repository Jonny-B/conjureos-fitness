import { useState } from "react";
import type { CardioActual, Profile, Workout } from "../types";
import { useGpsTracker } from "../features/cardio/tracker";
import { distanceUnit, fmtClock, fmtDistance, fmtDuration, fmtPace, kmToMi, paceUnit } from "../features/units";
import type { Track } from "../features/cardio/track";
import { ManualCardioEntry } from "../components/ManualCardioEntry";
import { AskFirst } from "../components/AskFirst";
import { useKeepCopy } from "../hooks/useKeepCopy";
import { useNoDoubleTap } from "../hooks/useNoDoubleTap";
import { ChevronLeft } from "../components/icons";

interface Props {
  workout: Workout;
  units: Profile["units"];
  onFinish: (cardio: CardioActual) => void;
  onCancel: () => void;
  /** An unfinished run to carry on with. */
  saved?: Track;
  /** Called with the run so far, for keeping. */
  onKeep?: (track: Track) => void;
}

/** Cardio (run/bike) screen: live GPS distance/pace/time/splits, with a manual
 *  distance+duration path always reachable. */
export function CardioPlayer({ workout, units, onFinish, onCancel, saved, onKeep }: Props) {
  const { available, state, start, pause, resume, stop, track } = useGpsTracker(saved);
  const [manual, setManual] = useState(!available && !saved);
  const [started, setStarted] = useState(Boolean(saved));
  const [asking, setAsking] = useState(false);
  useKeepCopy(started ? String(state.running) : null, () => onKeep?.(track()), !state.running);
  useNoDoubleTap(`${started} ${state.running} ${manual} ${asking}`);
  const end = () => (started ? setAsking(true) : onCancel());
  const ride = workout.kind === "bike";
  const splits = units === "imperial" ? state.mileSplits : state.splits;
  const distDisplay = units === "imperial" ? kmToMi(state.distanceKm) : state.distanceKm;

  if (manual) {
    return (
      <div className="cardio-player">
        <div className="player-top">
          <button className="link-btn back-link" onClick={started ? () => setManual(false) : onCancel}>
            <ChevronLeft size={16} /> {started ? "Back" : "End"}
          </button>
          {available && !started && (
            <button className="link-btn" onClick={() => setManual(false)}>Use GPS</button>
          )}
        </div>
        <h2 className="cardio-title">{workout.name}</h2>
        <ManualCardioEntry
          units={units}
          onSave={onFinish}
          onCancel={started ? () => setManual(false) : onCancel}
        />
      </div>
    );
  }

  return (
    <div className="cardio-player">
      {asking && (
        <AskFirst
          title={`Discard this ${ride ? "ride" : "run"}?`}
          body={`${fmtDistance(state.distanceKm, units)} in ${fmtClock(state.elapsedSec)} will not be saved.`}
          keep="Keep going"
          lose={`Discard ${ride ? "ride" : "run"}`}
          onKeep={() => setAsking(false)}
          onLose={onCancel}
        />
      )}
      <div className="player-top">
        <button className="link-btn back-link" onClick={end}>
          <ChevronLeft size={16} /> End
        </button>
        <button className="link-btn" onClick={() => setManual(true)}>Enter manually</button>
      </div>

      <div className="cardio-stats">
        <div className="cardio-distance">
          {distDisplay.toFixed(2)}
          <span className="cardio-unit">{distanceUnit(units)}</span>
        </div>
        <div className="cardio-sub">
          <div className="cardio-metric">
            <span className="cardio-val">{fmtClock(state.elapsedSec)}</span>
            <span className="cardio-lbl">time</span>
          </div>
          <div className="cardio-metric">
            <span className="cardio-val">{fmtPace(state.paceSecPerKm, units)}</span>
            <span className="cardio-lbl">{paceUnit(units)}</span>
          </div>
        </div>
        {state.autoPaused && <div className="cardio-autopause">Auto-paused</div>}
        {state.gapSec > 0 && (
          <div className="notice notice-soft">
            Nothing was recorded for {fmtDuration(state.gapSec)}: the app was closed, the phone was asleep, or there was
            no GPS signal. That part is not in the distance or the time.
          </div>
        )}
        {started && !state.gps && state.gpsError && (
          <div className="notice notice-soft">
            <span>
              Can't get your location. Allow location for this app in your settings, or add the run yourself.
            </span>
            <button className="link-btn" onClick={() => setManual(true)}>Enter distance by hand</button>
          </div>
        )}
        {started && !state.gps && !state.gpsError && state.gpsPoor && (
          <div className="notice notice-soft">
            <span>
              No GPS signal good enough to measure distance yet. It works best outside, with precise location allowed
              for this app. You can also add the distance yourself.
            </span>
            <button className="link-btn" onClick={() => setManual(true)}>Enter distance by hand</button>
          </div>
        )}
        {started && !state.gps && !state.gpsError && !state.gpsPoor && (
          <div className="muted small">Waiting for GPS…</div>
        )}
      </div>

      {splits.length > 0 && (
        <div className="cardio-splits">
          {splits.map((s, i) => (
            <span key={i} className="split-chip">
              {distanceUnit(units)} {i + 1} · {fmtClock(s)}
            </span>
          ))}
        </div>
      )}

      <div className="player-controls">
        {!started ? (
          <button className="btn primary block" onClick={() => { setStarted(true); start(); }}>Start</button>
        ) : (
          <>
            <button className="btn" onClick={() => (state.running ? pause() : resume())}>
              {state.running ? "Pause" : "Resume"}
            </button>
            <button className="btn primary" onClick={() => onFinish(stop())}>Finish</button>
          </>
        )}
      </div>
    </div>
  );
}
