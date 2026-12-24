import { isGiven } from "../features/profile";
import { useEffect, useMemo, useState } from "react";
import type { Benchmark, Goals, Plan, ProgramWorkout, Profile, WeightEntry } from "../types";
import { DEFAULT_GOALS } from "../types";
import { isAssumedWeight } from "../features/calories";
import { getRepository } from "../data/repository";
import { todayISO } from "../features/diary";
import { bmi } from "../features/goals";
import { benchmarkProgress, lowerIsBetter } from "../features/plan/program";
import { planTracksFood } from "../features/plan/model";
import { ruledOutIn, type RuledOut } from "../features/plan/refit";
import {
  currentGroup,
  isEvaluationGroup,
  isGroupComplete,
  workoutsInGroup,
} from "../features/plan/groups";
import {
  floorFor,
  nextGroupUnderway,
  recordManualBenchmarkEntry,
  saveTypedTargets,
  startNextGroup,
  targetsToGoals,
  toggleWorkoutDone,
  underFloorLine,
  type ManualBenchmarkEntry,
} from "../features/plan/planService";
import { formatBenchmarkValue } from "../features/plan/display";
import { fmtWeight, liftToKg, weightToDisplay, weightToKg, weightUnit } from "../features/units";
import { Sparkline } from "../components/Sparkline";
import { NumberField } from "../components/NumberField";
import { RuledOutCard } from "../components/RuledOutCard";
import { requiresLoggingOnly } from "../features/safety/intakeGate";
import { StillTrueCard } from "../components/StillTrueCard";
import { pickWeightKg } from "../components/WeightCard";
import { CheckIcon, PlayIcon } from "../components/icons";
import { useScrollLock } from "../hooks/useScrollLock";
import type { WorkoutRun } from "../features/unfinished";
import { metaLine } from "./WorkoutRunner";
import { toIntInRange } from "../features/num";
import { weekExerciseProgress, type WeekExerciseProgress } from "../features/exercise";
import { COACH_AND_WORKOUTS_ENABLED, NUTRITION_ENABLED } from "../features/flags";
import { useDialog } from "../hooks/useDialog";

/**
 * Plan hub — the home for the user's plan, tracking + coaching, condensing what
 * used to be the separate Trends and Coach tabs and now also owning the plan's
 * workouts (moved off the Workouts tab, which is a pure library). Sections:
 *   1. Your plan: benchmarks + plan workouts, each tappable into the runner.
 *   2. Trends: the weight graph + weigh-in + history, with a graceful empty
 *      state that keeps the graph's footprint fixed (no layout jump).
 *   3. Coach session: prefilled starter questions + a free-text box that open
 *      the full Coach chat with the question already submitted.
 */
export function PlanScreen({
  profile,
  plan,
  goals,
  units,
  onPlanChange,
  onRun,
  onAskCoach,
  onEditPlan,
  onChangeAnswers,
  onEditWorkouts,
  onStartPlan,
  nonce = 0,
}: {
  profile: Profile | null;
  plan: Plan | null;
  goals: Goals;
  units: Profile["units"];
  onPlanChange: (plan: Plan | null) => void;
  /** Open one of the plan's workouts. */
  onRun: (run: WorkoutRun) => void;
  onAskCoach: (question: string) => void;
  /** Edit the whole plan — re-opens the wizard questions (goals, dates, stats). */
  onEditPlan: () => void;
  /** Edit the plan, opened at the safety answers. */
  onChangeAnswers: () => void;
  /** Edit just the workouts/sets — opens the program editor. */
  onEditWorkouts: () => void;
  /** Open the plan wizard — the Plan tab's own entry point when no plan exists. */
  onStartPlan: () => void;
  /** Bumped by the app after any write, so derived views re-read. */
  nonce?: number;
}) {
  // ProgramSection carries its own "Your plan / Edit plan" header, but renders
  // nothing without a workout program — so a food-only plan needs its own
  // header or there is no way to reach the plan editor at all.
  const showProgram = COACH_AND_WORKOUTS_ENABLED && !!plan?.program;
  const ruledOut = useMemo(() => ruledOutIn(plan), [plan]);

  return (
    <div className="plan-screen">
      {plan && <StillTrueCard plan={plan} onPlanChange={onPlanChange} />}
      {plan && ruledOut && (
        <RuledOutCard
          plan={plan}
          ruledOut={ruledOut}
          onPlanChange={onPlanChange}
          onEditPlan={onEditPlan}
          onChangeAnswers={onChangeAnswers}
        />
      )}
      {!plan && <PlanCtaCard onStartPlan={onStartPlan} />}
      {plan && !showProgram && (
        <PlanHeaderSection plan={plan} onEditPlan={onEditPlan} onChangeAnswers={onChangeAnswers} />
      )}
      {plan && showProgram && (
        <ProgramSection
          plan={plan}
          ruledOut={ruledOut}
          units={units}
          onEditPlan={onEditPlan}
          onEditWorkouts={onEditWorkouts}
          onStart={(pw) =>
            onRun({
              workout: pw.workout,
              programWorkoutId: pw.id,
              benchmarkId: pw.benchmarkId,
              benchmarkIds: pw.benchmarkIds,
              isBenchmark: pw.isBenchmark,
              fromPlan: true,
            })
          }
          onPlanChange={onPlanChange}
        />
      )}
      {plan && planTracksFood(plan) && (
        <PlanTargetsSection plan={plan} goals={goals} profile={profile} onPlanChange={onPlanChange} />
      )}
      {plan && (plan.weeklyExerciseDays ?? 0) > 0 && (
        <ExerciseGoalSection target={plan.weeklyExerciseDays!} nonce={nonce} />
      )}
      <TrendsPanel profile={profile} />
      {COACH_AND_WORKOUTS_ENABLED && <CoachLauncher onAsk={onAskCoach} />}
    </div>
  );
}

/**
 * The plan's headline + the "Edit plan" entry point, for plans that render no
 * program section (any food-only plan, and every plan while the coach and
 * workout program are paused — see features/flags).
 */
function PlanHeaderSection({
  plan,
  onEditPlan,
  onChangeAnswers,
}: {
  plan: Plan;
  onEditPlan: () => void;
  onChangeAnswers: () => void;
}) {
  return (
    <section className="plan-section">
      <div className="section-label">
        Your plan
        <span className="section-actions">
          <button className="link-btn section-action" onClick={onEditPlan}>
            Edit plan
          </button>
        </span>
      </div>
      {plan.goalText && <p className="plan-goal-text">{plan.goalText}</p>}
      <p className="muted small">
        {plan.targets?.dailyCalories != null
          ? `${plan.targets.dailyCalories.toLocaleString()} cal a day`
          : "Daily targets below"}
        {plan.endDate ? ` · until ${plan.endDate}` : ""}
      </p>
      {COACH_AND_WORKOUTS_ENABLED && !plan.program && plan.safety && requiresLoggingOnly(plan.safety) && (
        <p className="muted small">
          No workouts, because of your safety answers.{" "}
          <button type="button" className="link-btn" onClick={onChangeAnswers}>
            Change my answers
          </button>
        </p>
      )}
    </section>
  );
}

// ── Daily targets (advanced manual override) ───────────────────────────

type GoalsDraft = { calories?: number; protein?: number; carbs?: number; fat?: number };
/** A draft field the user may have blanked out: fall back to `dflt`. */
function clampNum(v: number | undefined, min: number, max: number, dflt: number): number {
  return toIntInRange(v, min, max) ?? dflt;
}
function draftToGoals(d: GoalsDraft): Goals {
  return {
    calories: clampNum(d.calories, 0, 10000, DEFAULT_GOALS.calories),
    protein: clampNum(d.protein, 0, 600, DEFAULT_GOALS.protein),
    carbs: clampNum(d.carbs, 0, 900, DEFAULT_GOALS.carbs),
    fat: clampNum(d.fat, 0, 400, DEFAULT_GOALS.fat),
  };
}

/**
 * Manual override of the plan's daily calorie/macro targets. Lives on the Plan
 * tab (targets are a plan property); collapsed by default. Editing here writes
 * straight to `plan.targets` so the diary ring updates — until the next plan
 * edit recomputes them from your stats.
 */
function PlanTargetsSection({
  plan,
  goals,
  profile,
  onPlanChange,
}: {
  plan: Plan;
  goals: Goals;
  profile: Profile | null;
  onPlanChange: (plan: Plan | null) => void;
}) {
  const current = targetsToGoals(plan, goals);
  const [open, setOpen] = useState(false);
  const [g, setG] = useState<GoalsDraft>(current);
  const [busy, setBusy] = useState(false);
  const [tooLow, setTooLow] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      const next = await saveTypedTargets(plan, draftToGoals(g), profile);
      setTooLow(!next);
      if (!next) return;
      onPlanChange(next);
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="plan-section">
      <div className="section-label">
        Daily targets
        <button
          className="link-btn section-action"
          onClick={() => {
            setG(current);
            setTooLow(false);
            setOpen((o) => !o);
          }}
        >
          {open ? "Cancel" : "Adjust"}
        </button>
      </div>

      {!open ? (
        <div className="summary-card targets-summary">
          <span className="targets-cal">
            <strong>{current.calories}</strong> cal
          </span>
          <span className="muted small">
            P {current.protein} · C {current.carbs} · F {current.fat} g
          </span>
        </div>
      ) : (
        <div className="summary-card column">
          <p className="muted small">
            Set your own targets. This overrides what your plan computed, until your next plan edit
            recalculates it.
          </p>
          <div className="form-grid">
            <label className="field">
              <span>Calories</span>
              <NumberField
                value={g.calories}
                min={0}
                max={10000}
                onChange={(n) => {
                  setG({ ...g, calories: n });
                  setTooLow(false);
                }}
                aria-label="Calories"
              />
            </label>
            <label className="field">
              <span>Protein (g)</span>
              <NumberField value={g.protein} min={0} max={600} onChange={(n) => setG({ ...g, protein: n })} aria-label="Protein grams" />
            </label>
            <label className="field">
              <span>Carbs (g)</span>
              <NumberField value={g.carbs} min={0} max={900} onChange={(n) => setG({ ...g, carbs: n })} aria-label="Carbs grams" />
            </label>
            <label className="field">
              <span>Fat (g)</span>
              <NumberField value={g.fat} min={0} max={400} onChange={(n) => setG({ ...g, fat: n })} aria-label="Fat grams" />
            </label>
          </div>
          {tooLow && (
            <p className="notice notice-error" role="alert">
              {underFloorLine(floorFor(profile))}
            </p>
          )}
          <button className="btn primary block" disabled={busy} onClick={() => void save()}>
            {busy ? "Saving…" : "Save targets"}
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * Empty-state entry point shown on the Plan tab when the user has no plan yet —
 * so the tab is a second, obvious way to start one (not a blank screen). Any
 * body stats / weigh-ins already entered are carried into the wizard, so
 * starting here never loses that data.
 */
function PlanCtaCard({ onStartPlan }: { onStartPlan: () => void }) {
  return (
    <section className="plan-section">
      <div className="section-label">Your plan</div>
      <div className="summary-card column plan-cta-card">
        <div className="plan-cta-title">Build your plan</div>
        <p className="muted small plan-cta-blurb">
          {COACH_AND_WORKOUTS_ENABLED
            ? "A personalized plan sets your daily targets and, if you want, your workouts and benchmarks. It takes a minute, and anything you've already entered — your stats and weigh-ins — is carried straight in."
            : "A plan sets your daily calorie and macro targets from your goal, and tracks your weight against it. It takes a minute, and your stats and weigh-ins carry straight in."}
        </p>
        <button className="btn primary block" onClick={onStartPlan}>
          Build your plan
        </button>
      </div>
    </section>
  );
}

// ── Your plan: benchmarks + plan workouts ──────────────────────────────

function ProgramSection({
  plan,
  ruledOut,
  units,
  onEditPlan,
  onEditWorkouts,
  onStart,
  onPlanChange,
}: {
  plan: Plan | null;
  /** What waits for the person's OK (RuledOutCard). */
  ruledOut: RuledOut | null;
  units: Profile["units"];
  onEditPlan: () => void;
  onEditWorkouts: () => void;
  onStart: (pw: ProgramWorkout) => void;
  onPlanChange: (plan: Plan | null) => void;
}) {
  const planId = plan?.id;
  const [advancing, setAdvancing] = useState(() => nextGroupUnderway(planId) != null);
  // Left while the next group was being written: it comes in here on return.
  useEffect(() => {
    const underway = nextGroupUnderway(planId);
    if (!underway) return;
    let alive = true;
    void underway.then(
      (next) => alive && (setAdvancing(false), onPlanChange(next)),
      () => alive && setAdvancing(false),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planId]);
  // The evaluation workout whose results are being typed in manually, or null.
  const [entryFor, setEntryFor] = useState<ProgramWorkout | null>(null);

  const program = plan?.program;
  if (!plan || !program || program.workouts.length === 0) return null;

  const cur = currentGroup(program);
  const evaluating = isEvaluationGroup(program, cur);
  const waits = (pw: ProgramWorkout) => ruledOut?.waiting.has(pw.id) === true;
  const whyWaits = ruledOut?.noWorkouts ? ON_HOLD : WAITS;
  const groupWorkouts = workoutsInGroup(program, cur);
  const doneCount = groupWorkouts.filter((w) => w.completedAt != null).length;
  const complete = isGroupComplete(program, cur);
  const nextIsEvaluation = isEvaluationGroup(program, cur + 1);

  // Benchmark-first: until every benchmark has a baseline, the training workouts
  // are provisional — the evaluation is what calibrates them. Surface that.
  const needsAssessment = program.benchmarks.some((b) => b.baseline == null);
  // A benchmark card is tappable when its measuring workout is in the CURRENT
  // group and still undone (i.e. tapping it is a sensible next action).
  const toggleDone = async (pw: ProgramWorkout) => {
    onPlanChange(await toggleWorkoutDone(plan, pw.id, pw.completedAt == null));
  };

  const advance = async () => {
    setAdvancing(true);
    try {
      onPlanChange(await startNextGroup(plan));
    } finally {
      setAdvancing(false);
    }
  };

  // ── Benchmark-first gate ─────────────────────────────────────────────
  // Until the benchmark is done, the Plan tab shows ONE thing: a single,
  // clearly-labeled Benchmark card (the old four benchmark cards stacked above
  // workout cards read as seven workouts). Training stays visibly locked —
  // the coach can't calibrate it until the scores exist.
  if (evaluating && needsAssessment && !complete) {
    const evalWorkouts = groupWorkouts.filter((w) => w.isBenchmark);
    const nextEval = evalWorkouts.find((w) => w.completedAt == null) ?? evalWorkouts[0];
    return (
      <section className="plan-section program-section">
        <div className="section-label">
          Your plan
          <span className="section-actions">
            <button className="link-btn section-action" onClick={onEditPlan}>
              Edit plan
            </button>
            {!ruledOut && (
              <button className="link-btn section-action" onClick={onEditWorkouts}>
                Edit workouts
              </button>
            )}
          </span>
        </div>

        <div className="benchmark-hero">
          <div className="benchmark-hero-head">
            <span className="benchmark-badge">Benchmark</span>
            <h3 className="benchmark-hero-title">First, measure where you are</h3>
          </div>
          <p className="muted small benchmark-hero-blurb">
            One test session — it sets your starting numbers so your coach can size every
            training workout to you. Not a workout to beat, just an honest measurement.
          </p>
          <ul className="benchmark-hero-rows">
            {program.benchmarks.map((b) => (
              <li key={b.id}>
                <span className="bh-name">{b.name}</span>
                <span className="muted small">
                  goal {lowerIsBetter(b) ? "≤ " : ""}
                  {formatBenchmarkValue(b.target, b, units)}
                </span>
              </li>
            ))}
          </ul>
          {nextEval && waits(nextEval) && <p className="muted small">{whyWaits}</p>}
          {nextEval && !waits(nextEval) && (
            <>
              <button className="btn primary block" onClick={() => onStart(nextEval)}>
                Start the benchmark
              </button>
              <button className="link-btn benchmark-hero-manual" onClick={() => setEntryFor(nextEval)}>
                Know your numbers? Enter them instead
              </button>
            </>
          )}
        </div>

        <div className="muted small program-locked">
          Your training workouts unlock once the benchmark is done — the coach adjusts them to
          your scores.
        </div>

        {entryFor && (
          <EvalEntrySheet
            plan={plan}
            programWorkout={entryFor}
            units={units}
            onClose={() => setEntryFor(null)}
            onPlanChange={onPlanChange}
          />
        )}
      </section>
    );
  }

  return (
    <section className="plan-section program-section">
      <div className="section-label">
        Your workouts
        <span className={`group-chip${evaluating ? " eval" : ""}`}>
          {evaluating ? "Evaluation" : `Group ${cur}`}
        </span>
        <span className="section-actions">
          <button className="link-btn section-action" onClick={onEditPlan}>
            Edit plan
          </button>
          {!ruledOut && (
            <button className="link-btn section-action" onClick={onEditWorkouts}>
              Edit workouts
            </button>
          )}
        </span>
      </div>

      <div className="mini-label muted small">This group's workouts</div>
      <ul className="workout-list">
        {groupWorkouts.map((pw) => {
          const done = pw.completedAt != null;
          // A non-evaluation workout is "provisional" until the baselines exist.
          const provisional = needsAssessment && !pw.isBenchmark;
          return (
            <li key={pw.id} className="workout-row">
              <button
                className={`workout-check${done ? " done" : ""}`}
                aria-label={done ? `Mark ${pw.workout.name} not done` : `Mark ${pw.workout.name} done`}
                onClick={() => void toggleDone(pw)}
              >
                {done && <CheckIcon size={16} />}
              </button>
              <div className="workout-row-main">
                <button className={`workout-card${done ? " done" : ""}`} disabled={waits(pw)} onClick={() => onStart(pw)}>
                  <div className="workout-card-text">
                    <div className="workout-name">
                      {pw.workout.name}
                      {pw.isBenchmark && <span className="benchmark-badge">Evaluation</span>}
                    </div>
                    {pw.workout.summary && <div className="workout-summary">{pw.workout.summary}</div>}
                    <div className="workout-meta">
                      {metaLine(pw.workout)}
                      {provisional && <span className="provisional-tag"> · provisional</span>}
                    </div>
                    {waits(pw) && <div className="workout-summary">{whyWaits}</div>}
                  </div>
                  {!waits(pw) && (
                    <span className="workout-play" aria-hidden>
                      <PlayIcon size={18} />
                    </span>
                  )}
                </button>
                {pw.isBenchmark && !done && !waits(pw) && (
                  <button className="link-btn workout-manual-entry" onClick={() => setEntryFor(pw)}>
                    Know your numbers? Enter results instead
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="group-progress muted small">
        {doneCount} of {groupWorkouts.length} done
        {complete ? " — nice work." : ""}
      </div>

      {complete && ruledOut && !ruledOut.noWorkouts && (
        <p className="muted small">Your next group of workouts waits for your OK at the top of this page.</p>
      )}
      {complete && !ruledOut && (
        <button className="btn primary block" disabled={advancing} onClick={() => void advance()}>
          {advancing
            ? "Building your next workouts…"
            : nextIsEvaluation
              ? "Start your next evaluation"
              : "Start your next group"}
        </button>
      )}

      {/* Progress: benchmarks are what the plan is measured by — reference, not
          tasks. Read-only, below the actionable workouts. */}
      {program.benchmarks.length > 0 && (
        <div className="progress-strip">
          <div className="mini-label muted small">Your progress</div>
          {program.benchmarks.map((b) => (
            <BenchmarkCard key={b.id} benchmark={b} units={units} />
          ))}
        </div>
      )}

      {entryFor && (
        <EvalEntrySheet
          plan={plan}
          programWorkout={entryFor}
          units={units}
          onClose={() => setEntryFor(null)}
          onPlanChange={onPlanChange}
        />
      )}
    </section>
  );
}

const WAITS = "Waiting for your OK at the top of this page.";
const ON_HOLD = "On hold because of your safety answers. The top of this page says what to do.";

// ── Manual evaluation entry ────────────────────────────────────────────

/** Convert a display-units entry to the benchmark's storage value. */
function toStorageValue(b: Benchmark, shown: number, units: Profile["units"]): number {
  if (b.metric === "weightKg") return liftToKg(shown, units);
  if (b.metric === "distanceKm" && units === "imperial") return shown * 1.609344;
  return shown;
}

/** What the input's unit label should read for a benchmark, per display units. */
function entryUnitLabel(b: Benchmark, units: Profile["units"]): string {
  if (b.metric === "weightKg") return weightUnit(units);
  if (b.metric === "distanceKm") return units === "imperial" ? "mi" : "km";
  return b.unit;
}

/**
 * "I already know my numbers" — a sheet that records evaluation results without
 * running the workout. One row per benchmark the evaluation measures (time
 * entries split into min + sec); saving routes through the same fold-in +
 * calibration path a performed evaluation takes and checks the workout off.
 */
function EvalEntrySheet({
  plan,
  programWorkout,
  units,
  onClose,
  onPlanChange,
}: {
  plan: Plan;
  programWorkout: ProgramWorkout;
  units: Profile["units"];
  onClose: () => void;
  onPlanChange: (plan: Plan | null) => void;
}) {
  useScrollLock();
  const program = plan.program!;
  const ids = new Set(programWorkout.benchmarkIds ?? (programWorkout.benchmarkId ? [programWorkout.benchmarkId] : []));
  const benchmarks = program.benchmarks.filter((b) => ids.size === 0 || ids.has(b.id));
  // Values per benchmark id; duration benchmarks get ":min" and ":sec" keys.
  const [typed, setTyped] = useState<Record<string, number | undefined>>({});
  const [busy, setBusy] = useState(false);

  const { layer, dialog, close } = useDialog("Enter your results", onClose, busy);

  const numOf = (key: string): number => typed[key] ?? 0;

  const entries = (): ManualBenchmarkEntry[] =>
    benchmarks
      .map((b) => {
        const value =
          b.metric === "durationSec"
            ? numOf(`${b.id}:min`) * 60 + numOf(`${b.id}:sec`)
            : toStorageValue(b, numOf(b.id), units);
        return { benchmarkId: b.id, value };
      })
      .filter((e) => e.value > 0);

  const canSave = entries().length > 0 && !busy;

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    try {
      let saved = false;
      const next = await recordManualBenchmarkEntry(plan, programWorkout.id, entries(), (p) => {
        saved = true;
        onPlanChange(p);
        onClose();
      });
      // The workouts sized to them come in later, whatever is open by then.
      onPlanChange(next);
      if (!saved) onClose();
    } finally {
      setBusy(false);
    }
  };

  const fieldFor = (key: string, label: string, placeholder: string, decimals: number) => (
    <NumberField
      value={typed[key]}
      decimals={decimals}
      placeholder={placeholder}
      aria-label={label}
      onChange={(n) => setTyped((prev) => ({ ...prev, [key]: n }))}
    />
  );

  return (
    <div className="sheet-backdrop" {...layer}>
      <div className="sheet entry-edit" {...dialog}>
        <header className="sheet-head">
          <h2>Enter your results</h2>
          <button className="link-btn" disabled={busy} onClick={close}>
            Cancel
          </button>
        </header>

        <div className="sheet-body">
          <p className="muted small">
            Already know where you stand? Enter your numbers and your workouts calibrate to them,
            same as doing the evaluation. They count as test results, not as a workout you did today.
            Leave anything you're unsure of blank.
          </p>
          {benchmarks.map((b) => (
            <div className="field" key={b.id}>
              <span>{b.name}</span>
              {b.metric === "durationSec" ? (
                <div className="row gap eval-entry-duration">
                  {fieldFor(`${b.id}:min`, `${b.name} minutes`, "min", 2)}
                  {fieldFor(`${b.id}:sec`, `${b.name} seconds`, "sec", 2)}
                </div>
              ) : (
                <div className="row gap eval-entry-value">
                  {fieldFor(b.id, b.name, "0", b.metric === "reps" ? 0 : 2)}
                  <span className="muted small eval-entry-unit">{entryUnitLabel(b, units)}</span>
                </div>
              )}
            </div>
          ))}
        </div>

        <footer className="sheet-foot">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!canSave} onClick={() => void save()}>
            {busy ? "Saving…" : "Save results"}
          </button>
        </footer>
      </div>
    </div>
  );
}

/**
 * A single benchmark as a compact, READ-ONLY progress row: name + target, then a
 * baseline→target bar with the current value (or "Not measured yet"). Benchmarks
 * are what the plan is measured by — they are never tapped to launch a workout
 * (the Evaluation workout in the list does the measuring), so this is not a
 * button and carries no play affordance.
 */
function BenchmarkCard({ benchmark: b, units }: { benchmark: Benchmark; units: Profile["units"] }) {
  const pct = benchmarkProgress(b);
  const latest = b.history.length ? b.history[b.history.length - 1]!.value : null;
  const fmt = (v: number) => formatBenchmarkValue(v, b, units);

  return (
    <div className="progress-row">
      <div className="progress-row-head">
        <span className="progress-name">{b.name}</span>
        <span className="progress-target muted small">
          {lowerIsBetter(b) ? "target ≤ " : "target "}
          {fmt(b.target)}
        </span>
      </div>
      {b.baseline == null ? (
        <div className="muted small">Not measured yet</div>
      ) : (
        <>
          <div className="benchmark-track">
            <div className="benchmark-fill" style={{ width: `${Math.round((pct ?? 0) * 100)}%` }} />
          </div>
          <div className="benchmark-row">
            <span className="muted small">start {fmt(b.baseline)}</span>
            {latest != null && <span className="benchmark-now">now {fmt(latest)}</span>}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Weekly movement goal: how many days this week the user recorded any exercise,
 * against their plan's target. Read-only — nothing is prescribed; it just
 * reflects what already reached the calorie ring, so the two can never disagree.
 */
function ExerciseGoalSection({ target, nonce = 0 }: { target: number; nonce?: number }) {
  const [prog, setProg] = useState<WeekExerciseProgress | null>(null);

  useEffect(() => {
    let alive = true;
    weekExerciseProgress(target)
      .then((r) => alive && setProg(r))
      .catch(() => alive && setProg(null));
    return () => {
      alive = false;
    };
  }, [target, nonce]);

  const done = prog?.days ?? 0;
  const hit = done >= target;
  return (
    <section className="plan-section">
      <div className="section-label">Movement</div>
      <div className="summary-card column">
        <div className="exercise-goal-head">
          <strong>
            {done} of {target}
          </strong>{" "}
          <span className="muted">days this week</span>
          {hit && <span className="exercise-goal-hit">✓ goal met</span>}
        </div>
        <div className="exercise-goal-dots" aria-hidden>
          {(prog?.weekDates ?? []).map((d) => (
            <span
              key={d}
              className={`exercise-dot${prog?.activeDates.includes(d) ? " on" : ""}`}
              title={d}
            />
          ))}
        </div>
        <p className="muted small">
          Counts any day with exercise — logged here or synced from Apple Health.
        </p>
      </div>
    </section>
  );
}

// ── Trends ─────────────────────────────────────────────────────────────

function TrendsPanel({ profile }: { profile: Profile | null }) {
  const [weights, setWeights] = useState<WeightEntry[]>([]);
  const [shown, setShown] = useState<number | undefined>(undefined);
  // A new key empties the field after a log, even while it still has the caret.
  const [logged, setLogged] = useState(0);

  const reload = async () => {
    const repo = await getRepository();
    setWeights(await repo.listWeights());
  };
  useEffect(() => {
    reload();
  }, []);

  const units = profile?.units ?? "metric";

  const add = async () => {
    if (!shown) return;
    const kg = weightToKg(shown, units);
    const repo = await getRepository();
    // Store kg to 2 decimals so a 1-decimal lb entry (0.1 lb ≈ 0.045 kg) round-trips.
    await repo.upsertWeight({ date: todayISO(), weightKg: Math.round(kg * 100) / 100 });
    setShown(undefined);
    setLogged((n) => n + 1);
    await reload();
  };

  // Graceful "last known weight": newest weigh-in, else the plan/profile weight;
  // only truly empty when neither exists (then a prompt, never a bare dash).
  const latestKg = pickWeightKg(weights);
  const oldest = weights[weights.length - 1];
  const latest = weights[0];
  const changeKg = latest && oldest && weights.length > 1 ? latest.weightKg - oldest.weightKg : 0;
  const changeDisplay =
    units === "imperial" ? Math.round(changeKg * 2.2046226218 * 10) / 10 : Math.round(changeKg * 10) / 10;

  return (
    <section className="plan-section">
      <div className="section-label">Trends</div>
      {/* Fixed min-height so the card's footprint stays constant whether it's
          empty, a single weigh-in, or a full trend. */}
      <section className="summary-card column trends-card">
        {latestKg != null ? (
          <>
            <div className="big-stat">
              <span className="big-number">{weightToDisplay(latestKg, units)}</span>
              <span className="big-unit">{weightUnit(units)}</span>
            </div>
            <div className="stat-row">
              {weights.length > 1 && (
                <span className={changeKg <= 0 ? "good" : "bad"}>
                  {changeKg > 0 ? "+" : ""}
                  {changeDisplay} {weightUnit(units)} overall
                </span>
              )}
              {profile && !isAssumedWeight([], profile) && isGiven(profile, "heightCm") && (
                <span className="muted">
                  BMI {bmi({ ...profile, weightKg: latest?.weightKg ?? profile.weightKg })}
                </span>
              )}
            </div>
            <Sparkline points={[...weights].reverse().map((w) => w.weightKg)} />
          </>
        ) : (
          <div className="trends-empty muted">Log your first weigh-in to start tracking your trend.</div>
        )}
      </section>

      <div className="row gap weigh-in">
        <NumberField
          key={logged}
          value={shown}
          decimals={1}
          placeholder={`Today's weight (${weightUnit(units)})`}
          aria-label="Today's weight"
          onChange={setShown}
        />
        <button className="btn primary" disabled={!shown} onClick={add}>
          Log
        </button>
      </div>

      {weights.length > 0 && (
        <ul className="weight-list">
          {weights.map((w) => (
            <li key={w.date} className="weight-row">
              <span>{w.date}</span>
              <span>{fmtWeight(w.weightKg, units)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ── Coach session launcher ─────────────────────────────────────────────

const STARTERS = [
  "How am I doing this week?",
  "What should I focus on tomorrow?",
  "This plan feels too hard",
  ...(NUTRITION_ENABLED ? ["What should I eat before a workout?"] : []),
];

export function CoachLauncher({ onAsk }: { onAsk: (question: string) => void }) {
  const [text, setText] = useState("");
  const ask = (q: string) => {
    const t = q.trim();
    if (t) onAsk(t);
  };

  return (
    <section className="plan-section coach-launch">
      <div className="section-label">Talk to your coach</div>
      <p className="muted small coach-launch-hint">
        Start with a question below or ask your own — it opens a full chat with your coach, who can
        see your plan{NUTRITION_ENABLED ? ", food, weight," : ""} and workouts.
      </p>
      <div className="coach-launch-chips">
        {STARTERS.map((s) => (
          <button key={s} className="chip" onClick={() => ask(s)}>
            {s}
          </button>
        ))}
      </div>
      <div className="row gap coach-launch-compose">
        <textarea
          className="text-input"
          rows={1}
          value={text}
          placeholder="Ask your coach anything…"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              ask(text);
            }
          }}
        />
        <button className="btn primary" disabled={!text.trim()} onClick={() => ask(text)}>
          Ask
        </button>
      </div>
    </section>
  );
}
