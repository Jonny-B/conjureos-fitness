import { useState } from "react";
import type { Profile, SetActual } from "../types";
import { NumberField } from "./NumberField";
import { formatSet, overloadSuggestion } from "../features/workoutHistory";
import { liftToDisplay, liftToKg, weightUnit } from "../features/units";

/** What the user actually did on a set, as typed into the recorder — all
 *  fields optional because a set can be logged before every box is filled. */
export interface SetEntry {
  reps?: number;
  weightKg?: number;
  rpe?: number;
}

interface Props {
  /** The prescribed set (reps/weight/duration targets). */
  prescribed: { reps?: number | null; weightKg?: number | null; durationSec?: number | null };
  /** The same exercise's last recorded set, for "last time" + the suggestion. */
  last?: SetActual;
  value: SetEntry;
  units: Profile["units"];
  onChange: (next: SetEntry) => void;
}

const RPE_OPTIONS = [6, 7, 8, 9, 10];

/**
 * Records reps + weight (+ optional RPE) for a rep/weighted work step. Shows
 * "last time" and a progressive-overload nudge, and a plate calculator for
 * weighted sets. Timed sets don't use this — their countdown IS the metric.
 */
export function SetRecorder({ prescribed, last, value, units, onChange }: Props) {
  const [platesOpen, setPlatesOpen] = useState(false);
  const weighted = prescribed.weightKg != null || last?.weightKg != null || value.weightKg != null;
  const suggestion = overloadSuggestion(last, prescribed, units);

  return (
    <div className="set-recorder">
      {last && <div className="set-lasttime muted small">Last time: {formatSet(last, units)}</div>}

      <div className="set-fields">
        <label className="set-field">
          <span>Reps</span>
          <NumberField
            value={value.reps}
            max={1000}
            onChange={(reps) => onChange({ ...value, reps })}
            aria-label="Reps"
          />
        </label>
        {weighted && (
          <label className="set-field">
            <span>Weight ({weightUnit(units)})</span>
            <NumberField
              value={value.weightKg == null ? undefined : liftToDisplay(value.weightKg, units)}
              max={units === "imperial" ? 2200 : 1000}
              decimals={2}
              onChange={(n) => onChange({ ...value, weightKg: n == null ? undefined : liftToKg(n, units) })}
              aria-label="Weight"
            />
          </label>
        )}
      </div>

      {suggestion && <div className="set-suggestion">💪 {suggestion}</div>}

      <div className="set-rpe">
        <span className="muted small">How hard? (RPE)</span>
        <div className="chip-row">
          {RPE_OPTIONS.map((r) => (
            <button
              key={r}
              type="button"
              className={`chip${value.rpe === r ? " active" : ""}`}
              onClick={() => onChange({ ...value, rpe: value.rpe === r ? undefined : r })}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      {weighted && (
        <div className="plate-calc">
          <button type="button" className="link-btn" onClick={() => setPlatesOpen((o) => !o)}>
            {platesOpen ? "Hide" : "Plate calculator"}
          </button>
          {platesOpen && (
            <PlateBreakdown
              total={liftToDisplay(value.weightKg ?? prescribed.weightKg ?? 0, units)}
              units={units}
            />
          )}
        </div>
      )}
    </div>
  );
}

const PLATES = {
  metric: { bar: 20, plates: [25, 20, 15, 10, 5, 2.5, 1.25] },
  imperial: { bar: 45, plates: [45, 35, 25, 10, 5, 2.5] },
};

/** Plates per side for a standard barbell, in the person's own plates. */
function PlateBreakdown({ total, units }: { total: number; units: Profile["units"] }) {
  const { bar, plates } = PLATES[units];
  const barLabel = `${bar} ${weightUnit(units)} bar`;
  if (total <= bar) {
    return <div className="muted small">Just the {barLabel}.</div>;
  }
  let perSide = (total - bar) / 2;
  const used: number[] = [];
  for (const p of plates) {
    while (perSide >= p - 1e-6) {
      used.push(p);
      perSide -= p;
    }
  }
  const leftover = perSide > 1e-6;
  return (
    <div className="plate-breakdown small">
      <span className="muted">Per side ({barLabel}):</span>{" "}
      {used.length ? used.map((p, i) => <span key={i} className="plate-chip">{p}</span>) : <span className="muted">—</span>}
      {leftover && <span className="muted"> (approx)</span>}
    </div>
  );
}
