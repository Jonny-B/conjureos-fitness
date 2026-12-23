import { useEffect, useState } from "react";
import type { ExerciseActual, Profile, SetActual, Workout, WorkoutSession } from "../types";
import { getRepository } from "../data/repository";
import { detectPRs, formatSet, summarize } from "../features/workoutHistory";
import { fmtClock, fmtLift, fmtSeconds, kgToLb, liftToDisplay, liftToKg, weightUnit } from "../features/units";
import { CheckIcon } from "../components/icons";
import { AskFirst } from "../components/AskFirst";
import { NumberField } from "../components/NumberField";
import { useDialog } from "../hooks/useDialog";

interface Props {
  workout: Workout;
  byExercise: ExerciseActual[];
  units: Profile["units"];
  /** Exercises (by key) where the shortest time is the record. */
  faster: string[];
  /** The benchmarks it measured, when it was a test. */
  benchmarkIds: string[];
  /** A set was corrected or taken out. */
  onChange: (byExercise: ExerciseActual[]) => void;
  /** Advance to the calorie-burn estimate step (the terminal save happens there). */
  onContinue: () => void;
  onDiscard: () => void;
}

/**
 * End-of-workout stats: sets, reps, volume, time, PR callouts, and a per-
 * exercise breakdown. Loads prior sessions itself so PRs compare against
 * history that excludes this (not-yet-saved) session.
 */
export function WorkoutSummary({ workout, byExercise, units, faster, benchmarkIds, onChange, onContinue, onDiscard }: Props) {
  const [prior, setPrior] = useState<WorkoutSession[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [fixing, setFixing] = useState<{ ex: number; set: number } | null>(null);

  useEffect(() => {
    let alive = true;
    getRepository()
      .then((r) => r.listWorkoutSessions(200))
      .then((s) => alive && setPrior(s))
      .catch(() => alive && setPrior([]));
    return () => {
      alive = false;
    };
  }, []);

  const stats = summarize(byExercise);
  const prs = prior ? detectPRs({ byExercise, benchmarkIds }, prior, faster) : [];
  const fixed = fixing && byExercise[fixing.ex]?.sets[fixing.set];
  const change = (next: SetActual | null) => {
    if (!fixing) return;
    onChange(
      byExercise
        .map((ex, i) =>
          i !== fixing.ex
            ? ex
            : { ...ex, sets: ex.sets.flatMap((s, j) => (j !== fixing.set ? [s] : next ? [next] : [])) },
        )
        .filter((ex) => ex.sets.length > 0),
    );
    setFixing(null);
  };
  const mins = Math.max(1, Math.round(stats.totalWorkSec / 60));

  return (
    <div className="mode-body workout-summary">
      <div className="summary-head">
        <h1>Nice work!</h1>
        <p className="muted">{workout.name}</p>
      </div>

      <div className="summary-stats">
        <Stat label="Sets" value={stats.totalSets} />
        <Stat label="Reps" value={stats.totalReps} />
        <Stat label="Volume" value={`${Math.round(units === "imperial" ? kgToLb(stats.totalVolumeKg) : stats.totalVolumeKg)} ${weightUnit(units)}`} />
        <Stat label="Time" value={`${mins} min`} />
      </div>

      {prs.length > 0 && (
        <div className="summary-prs">
          {prs.map((pr) => (
            <div className="pr-badge" key={pr.exerciseKey}>
              🏆 New PR, {pr.name}:{" "}
              {pr.kind === "weight"
                ? fmtLift(pr.value, units)
                : pr.kind === "hold"
                  ? fmtSeconds(pr.value)
                  : pr.kind === "time"
                    ? fmtClock(pr.value)
                  : `${pr.value} reps`}
            </div>
          ))}
        </div>
      )}

      <p className="muted small">Something not right? Choose a set to change it.</p>
      <ul className="summary-exercises">
        {byExercise.map((ex, e) => (
          <li key={ex.exerciseKey} className="summary-ex">
            <div className="summary-ex-name">{ex.name}</div>
            <div className="summary-ex-sets">
              {ex.sets.map((s, i) => (
                <button
                  key={i}
                  type="button"
                  className="summary-set"
                  aria-label={`Change ${ex.name}, set ${i + 1}: ${formatSet(s, units)}`}
                  onClick={() => setFixing({ ex: e, set: i })}
                >
                  {formatSet(s, units)}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>

      <div className="wizard-nav">
        <button className="btn" onClick={() => setAsking(true)}>Discard</button>
        <button className="btn primary" onClick={onContinue}>
          <CheckIcon size={16} /> Continue
        </button>
      </div>

      {asking && (
        <AskFirst
          title="Discard this workout?"
          body={`${stats.totalSets} ${stats.totalSets === 1 ? "set" : "sets"} will not be saved.`}
          keep="Keep it"
          lose="Discard workout"
          onKeep={() => setAsking(false)}
          onLose={onDiscard}
        />
      )}
      {fixing && fixed && (
        <FixSet
          name={byExercise[fixing.ex]!.name}
          set={fixed}
          units={units}
          onSave={change}
          onRemove={stats.totalSets > 1 ? () => change(null) : undefined}
          onClose={() => setFixing(null)}
        />
      )}
    </div>
  );
}

/** Correct one recorded set before the workout is saved. */
function FixSet({
  name,
  set,
  units,
  onSave,
  onRemove,
  onClose,
}: {
  name: string;
  set: SetActual;
  units: Profile["units"];
  onSave: (set: SetActual) => void;
  onRemove?: () => void;
  onClose: () => void;
}) {
  const [next, setNext] = useState(set);
  const timed = set.durationSec != null;
  // Two numbers until they are saved, so that 90 seconds can be typed as 90.
  const [min, setMin] = useState<number | undefined>(Math.floor((set.durationSec ?? 0) / 60));
  const [sec, setSec] = useState<number | undefined>((set.durationSec ?? 0) % 60);
  const durationSec = (min ?? 0) * 60 + (sec ?? 0);
  const { dialog } = useDialog(`Change a set of ${name}`, onClose);
  return (
    <div className="pause-overlay" {...dialog}>
      <div className="pause-card">
        <h2>{name}</h2>
        <div className="set-fields">
          {timed ? (
            <>
              <label className="set-field">
                <span>Minutes</span>
                <NumberField value={min} max={1440} onChange={setMin} aria-label="Minutes" />
              </label>
              <label className="set-field">
                <span>Seconds</span>
                <NumberField value={sec} max={86_400} onChange={setSec} aria-label="Seconds" />
              </label>
            </>
          ) : (
            <>
              <label className="set-field">
                <span>Reps</span>
                <NumberField
                  value={next.reps}
                  max={1000}
                  onChange={(reps) => setNext({ ...next, reps })}
                  aria-label="Reps"
                />
              </label>
              {set.weightKg != null && (
                <label className="set-field">
                  <span>Weight ({weightUnit(units)})</span>
                  <NumberField
                    value={next.weightKg == null ? undefined : liftToDisplay(next.weightKg, units)}
                    max={units === "imperial" ? 2200 : 1000}
                    decimals={2}
                    onChange={(n) => setNext({ ...next, weightKg: n == null ? undefined : liftToKg(n, units) })}
                    aria-label="Weight"
                  />
                </label>
              )}
            </>
          )}
        </div>
        <button
          className="btn primary block"
          disabled={timed ? !durationSec : next.reps == null}
          onClick={() => onSave(timed ? { ...next, durationSec } : next)}
        >
          Save
        </button>
        {onRemove && (
          <button className="btn block" onClick={onRemove}>
            Remove this set
          </button>
        )}
        <button className="link-btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="summary-stat">
      <span className="summary-stat-value">{value}</span>
      <span className="summary-stat-label">{label}</span>
    </div>
  );
}
