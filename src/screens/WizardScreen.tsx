import { isGiven } from "../features/profile";
import { useEffect, useRef, useState } from "react";
import { reportSaveFailure } from "../data/saveFailure";
import type {
  ActivityLevel,
  AgeBand,
  BodyStat,
  ExperienceLevel,
  GoalDirection,
  Plan,
  PlanMode,
  Profile,
  SafetyIntake,
  Sex,
} from "../types";
import { INJURY_REGIONS } from "../features/safety/injuryExclusions";
import { requiresLoggingOnly, resolveSafeMode } from "../features/safety/intakeGate";
import { alsoTold, notInPlan, toldSafety } from "../features/safety/toldSafety";
import { toldAsIf } from "../components/NotInPlan";
import { activityForDaysPerWeek, daysPerWeekForActivity, deriveDirection, recommendGoals } from "../features/goals";
import { newerThanTyped } from "../features/calories";
import { fmtSeconds } from "../features/units";
import { shiftDate, todayISO } from "../features/diary";
import { DisclaimerCard, DISCLAIMER_SHORT } from "../components/DisclaimerCard";
import { ProgramEditor } from "../components/ProgramEditor";
import {
  AgeField,
  BodyStatsFields,
  GoalWeightField,
  WeightOnlyField,
  PlanDatesField,
  SexField,
  weeksBetween,
} from "../components/PlanFields";
import { AlertTriangle, CheckIcon, CloseIcon } from "../components/icons";
import { createPlan, regenerateProgram, type CreatePlanResult, type PlanStage } from "../features/plan/generate";
import { getRepository } from "../data/repository";
import type { PlanInput } from "../features/plan/model";
import { modeHasWorkouts, modeTracksFood } from "../features/plan/model";
import type { CommitContext, PlanEdit, WizardBody } from "../features/plan/planService";
import { decidePlanEdit } from "../features/plan/planService";
import { refitPlan } from "../features/plan/refit";
import type { ExerciseSet, ProgramWorkout } from "../types";
import { COACH_AND_WORKOUTS_ENABLED, NUTRITION_ENABLED } from "../features/flags";

type Step = "disclaimer" | "mode" | "safety" | "inputs" | "review";

const APP_VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";

interface Props {
  /** `body`: only what was changed here. `seen`: the safety check as it opened. */
  onComplete: (plan: Plan, body: WizardBody, seen: CommitContext["seen"]) => void;
  onClose?: () => void;
  units?: Profile["units"];
  /**
   * The user's existing profile, if they've already entered body stats via the
   * cog (or a prior plan). The wizard PREFILLS from it so those metrics aren't
   * re-typed — and, critically, aren't overwritten on commit: without prefill
   * the wizard's hardcoded defaults (female/30/…) would clobber real cog data
   * when `commitNewPlan` merges `body.sex ?? base.sex`.
   */
  profile?: Profile | null;
  /**
   * EDIT MODE. When set, the wizard is the single "edit my plan" surface: it
   * prefills every answer from this plan and, on commit, decides via
   * `decidePlanEdit` whether the change forks a brand-new plan (`onComplete`,
   * archive + regenerate) or modifies this one in place (`onModify`, keep id +
   * workout progress, recompute calories). Absent → create mode as before.
   */
  editPlan?: Plan | null;
  /** The safety answers stored now, for a plan that is not an edit of one. */
  answers?: SafetyIntake | null;
  /** Edit mode: open on the safety answers, which is what they came to change. */
  atAnswers?: boolean;
  /** Commit an in-place modification (edit mode, non-forking change). */
  onModify?: (body: WizardBody, patch: PlanEdit, seen: CommitContext["seen"]) => void;
}

const MODE_CARDS: { mode: PlanMode; title: string; blurb: string; recommended?: boolean }[] = [
  { mode: "eat_better", title: "Eat better", blurb: "Nutrition only — calories, protein, habits." },
  { mode: "both", title: "Both", blurb: "Food and movement together.", recommended: true },
  { mode: "get_fit", title: "Get fit", blurb: "Movement only — short, guided sessions." },
];

const STAGE_LABELS: Record<PlanStage, string> = {
  calories: "Calculating your calories…",
  workouts: "Building your workouts…",
  checking: "Checking it's safe for you…",
};

function ageToBand(age: number): AgeBand {
  if (age < 18) return "under_18";
  if (age <= 39) return "18_39";
  if (age <= 59) return "40_59";
  return "60_plus";
}

/** Terse "3 × 10" / "4 × 30s" / "1 × 8:00" summary of an exercise's sets. */
function setSummary(sets: ExerciseSet[]): string {
  if (!sets.length) return "";
  const s = sets[0]!;
  const per = s.durationSec != null ? fmtSeconds(s.durationSec) : s.reps != null ? `${s.reps}` : "";
  return per ? `${sets.length} × ${per}` : `${sets.length} sets`;
}

const DAYS_OPTIONS = [2, 3, 4, 5, 6] as const;
const EXPERIENCE_OPTIONS: { value: ExperienceLevel; label: string }[] = [
  { value: "beginner", label: "Beginner" },
  { value: "intermediate", label: "Intermediate" },
  { value: "advanced", label: "Advanced" },
];
const EXERCISE_DAY_OPTIONS = [0, 2, 3, 4, 5, 6] as const;
const EATER_ACTIVITY_OPTIONS: { value: ActivityLevel; label: string }[] = [
  { value: "sedentary", label: "Mostly sitting" },
  { value: "light", label: "Lightly active" },
  { value: "moderate", label: "Moderately active" },
  { value: "active", label: "Very active" },
];

/**
 * The plan questionnaire — used both to CREATE a plan and to EDIT one.
 *
 * Passing `editPlan` switches to edit mode: answers are prefilled, the
 * disclaimer is skipped (already acked), and the start date becomes editable.
 * On commit, `decidePlanEdit` decides whether the change forks a brand-new
 * plan or patches the existing one — which is why edit mode needs `onModify`
 * alongside `onComplete`.
 */
export function WizardScreen({ onComplete, onClose, units = "metric", profile, editPlan, answers, atAnswers, onModify }: Props) {
  const editMode = !!editPlan;
  // In edit mode the liability was already acked on the original plan, so skip
  // the disclaimer gate and open on the first real question.
  const [step, setStep] = useState<Step>(editMode ? (atAnswers ? "safety" : "mode") : "disclaimer");

  // Step 1 — mode + free-text goal prefill from the plan being edited.
  const [weeklyExerciseDays, setWeeklyExerciseDays] = useState<number>(editPlan?.weeklyExerciseDays ?? 0);
  // Seeding straight from editPlan.mode stranded legacy plans: with the mode
  // picker hidden, a "both" plan could never stop being one, so decidePlanEdit
  // saw an unchanged mode, chose "modify", and carried every workout goal
  // forward through each edit. While workouts are paused, editing any plan
  // lands on the food-only mode — which also makes the edit fork a fresh plan
  // instead of patching the old one.
  const [mode, setMode] = useState<PlanMode>(() => {
    const existing = editPlan?.mode;
    if (!COACH_AND_WORKOUTS_ENABLED) {
      return existing === "logging_only" ? existing : "eat_better";
    }
    // Food tracking off: every plan is a training plan (see features/flags),
    // unless the safety answers say no workouts. They decide again on an edit.
    if (!NUTRITION_ENABLED) return "get_fit";
    return existing ?? "both";
  });
  // Step 2 (safety intake) — age is a number now; the band is derived.
  // Prefill every body-stat field the person gave before; the rest is asked,
  // never filled in for them.
  const given = editPlan ? editPlan.safety : answers;
  const own = <K extends BodyStat>(stat: K) => (isGiven(profile, stat) ? profile![stat] : undefined);
  // An age that does not fit what they answered last about being under 18 is asked again.
  const ageFits = !!profile && (!given || (given.ageBand === "under_18") === profile.age < 18);
  const [age, setAge] = useState<number | undefined>(ageFits ? own("age") : undefined);
  // What the boxes open with. The age in its box is an answer that was shown too.
  const [answered] = useState((): Partial<SafetyIntake> | null =>
    given || age != null ? { ...given, ageBand: age == null ? undefined : ageToBand(age) } : null,
  );
  const [pregnant, setPregnant] = useState(given?.pregnant ?? false);
  const [cardiacFlag, setCardiacFlag] = useState(given?.cardiacFlag ?? false);
  const [injuries, setInjuries] = useState<Set<string>>(new Set(given?.injuries));
  // Step 3 (inputs)
  const [goalText, setGoalText] = useState(editPlan?.goalText ?? "");
  const [startDate, setStartDate] = useState(editPlan?.startDate ?? todayISO());
  const [endDate, setEndDate] = useState(editPlan?.endDate ?? shiftDate(todayISO(), 13)); // ~2 weeks
  // Seed days/week so the editor re-derives the SAME activity the plan was built
  // with — otherwise a trivial edit would silently downgrade a 6-day trainer's
  // activity (and calorie target) back to the 3-day default.
  const [daysPerWeek, setDaysPerWeek] = useState(
    editPlan?.daysPerWeek ?? (editMode && profile ? daysPerWeekForActivity(profile.activityLevel) : 3),
  );
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>(profile?.experienceLevel ?? "beginner");
  const [equipment, setEquipment] = useState("");
  const [unitPref, setUnitPref] = useState<Profile["units"]>(profile?.units ?? units);
  const [heightCm, setHeightCm] = useState<number | undefined>(own("heightCm"));
  const [weightKg, setWeightKg] = useState<number | undefined>(own("weightKg"));
  const [goalWeightKg, setGoalWeightKg] = useState<number | undefined>(profile?.goalWeightKg);
  const [sex, setSex] = useState<Sex | undefined>(own("sex"));
  const [activityLevel, setActivityLevel] = useState<ActivityLevel>(profile?.activityLevel ?? "moderate");
  // No lose/maintain/gain selector — the goal weight vs current weight already
  // says it. Below = lose, above = gain, blank/equal = maintain.
  const direction: GoalDirection = deriveDirection(weightKg, goalWeightKg);
  // The user's current weight is best represented by their latest weigh-in (a
  // real measurement) over the profile's stored number, so seed from it when
  // present and newer than one they typed in an earlier edit — but never stomp a
  // value the user has already typed in the wizard.
  const weightTouched = useRef(false);
  const [weighedKg, setWeighedKg] = useState<number>();
  useEffect(() => {
    let alive = true;
    (async () => {
      const repo = await getRepository();
      const ws = await repo.listWeights();
      if (!alive || !ws.length || !newerThanTyped(ws[0]!, profile)) return;
      setWeighedKg(ws[0]!.weightKg);
      if (!weightTouched.current) setWeightKg(ws[0]!.weightKg);
    })();
    return () => {
      alive = false;
    };
  }, []);
  // What was there when this opened. What still reads so was not given here, and
  // another device may have changed it since.
  const [opened] = useState({ profile, seen: answered && { safety: answered, safetyOpen: editPlan?.safetyOpen }, age, sex, heightCm, weightKg, units: unitPref });
  const changed = <T,>(is: T, was: T): T | undefined => (is === was ? undefined : is);
  // Step 4 (review)
  const [preview, setPreview] = useState<CreatePlanResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [stage, setStage] = useState<PlanStage | null>(null);
  const [tweakOpen, setTweakOpen] = useState(false);
  const [tweakText, setTweakText] = useState("");
  /** Every tweak asked for so far. */
  const [tweaks, setTweaks] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  // "Rebuild workouts" (program-only retry when the goals are AI but the
  // workouts fell back to the starter template).
  const [rebuilding, setRebuilding] = useState(false);

  // Who to call is said at the top of the review, and why below, as ever.
  const whyNot = preview?.usedFallback ? preview.failureReason : preview?.programFallbackReason;
  const inDanger = /^If you are in danger\b[^.]*\./.exec(whyNot ?? "")?.[0];
  const why = whyNot?.slice(inDanger?.length ?? 0).trim();

  const rebuildWorkouts = async () => {
    if (!preview || rebuilding) return;
    setRebuilding(true);
    try {
      const res = await regenerateProgram(buildInput(), preview.gen.goals, [...injuries]);
      if (res.program) {
        setPreview((prev) =>
          prev
            ? {
                ...prev,
                programFallback: false,
                programFallbackReason: undefined,
                gen: { ...prev.gen, program: res.program! },
                plan: { ...prev.plan, program: res.program! },
              }
            : prev,
        );
      } else {
        setPreview((prev) =>
          prev
            ? {
                ...prev,
                programFallbackReason: res.reason,
                ...(res.inDanger ? { plan: { ...prev.plan, goalText: undefined } } : {}),
              }
            : prev,
        );
      }
    } finally {
      setRebuilding(false);
    }
  };

  // Continue waits for an age; until then, what the plan was made with.
  const ageBand = age != null ? ageToBand(age) : (given?.ageBand ?? "18_39");
  // Activity is DERIVED from training days for workout modes — asking "how
  // active are you" next to "how many days will you train" was a duplicate.
  // The explicit chips remain only for food-only plans (no days/week there).
  const effectiveActivity: ActivityLevel =
    mode === "eat_better" ? activityLevel : activityForDaysPerWeek(daysPerWeek);
  const intake: SafetyIntake = {
    ageBand,
    pregnant,
    cardiacFlag,
    injuries: [...injuries],
    activityLevel: effectiveActivity,
  };
  // What they wrote about their body that is not ticked, here and in a tweak.
  const tweaked = notInPlan(toldSafety(`${tweaks}\n${tweakText}`), { safety: intake });
  const wrote = alsoTold(notInPlan(toldSafety(goalText), { safety: intake }), tweaked);
  const gated = requiresLoggingOnly(intake);
  const effectiveMode = resolveSafeMode(mode, intake);
  const tracksFood = modeTracksFood(effectiveMode);
  const hasWorkouts = modeHasWorkouts(effectiveMode);

  /** Calorie target computed from the profile (Mifflin) — the app owns this, so
   *  a plan is never rejected just because the AI omitted the number. */
  const localCalorieTarget = (): number | null => {
    if (!tracksFood || age == null || sex == null || heightCm == null || weightKg == null) return null;
    const p: Profile = {
      sex,
      age,
      heightCm,
      weightKg,
      activityLevel: effectiveActivity,
      direction,
      units: unitPref,
    };
    return recommendGoals(p).calories;
  };

  const buildInput = (extraGoal = ""): PlanInput => ({
    mode: effectiveMode,
    goalText: [goalText, extraGoal].filter(Boolean).join(". Also: "),
    durationWeeks: weeksBetween(startDate, endDate),
    startDate,
    endDate,
    daysPerWeek: hasWorkouts ? daysPerWeek : undefined,
    experienceLevel: hasWorkouts ? experienceLevel : undefined,
    equipment: hasWorkouts ? equipment : undefined,
    heightCm: tracksFood ? heightCm : undefined,
    weightKg: tracksFood ? weightKg : undefined,
    goalWeightKg: tracksFood && direction !== "maintain" ? goalWeightKg : undefined,
    age: tracksFood ? age : undefined,
    sex: tracksFood ? sex : undefined,
    calorieTarget: localCalorieTarget(),
    units: unitPref,
    safety: intake,
  });

  const toggleInjury = (id: string) => {
    setInjuries((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const PLACEHOLDER_ACK = { acknowledged: false, acceptedAt: "" };

  const runPreview = async (extraGoal = "") => {
    setPreviewLoading(true);
    setPreview(null);
    setStage("calories");
    try {
      const result = await createPlan(buildInput(extraGoal), PLACEHOLDER_ACK, { onStage: setStage });
      setPreview(result);
    } finally {
      setPreviewLoading(false);
      setStage(null);
    }
  };

  // In edit mode, whether the current answers fork a brand-new plan or modify
  // the existing one in place. Drives whether we regenerate (createPlan) or just
  // recompute targets — see decidePlanEdit for the locked trigger.
  const editDecision = editMode && editPlan
    ? decidePlanEdit(editPlan, { mode: effectiveMode, goalText, startDate })
    : "new";
  const isModify = editMode && editDecision === "modify";
  // What the safety answers replace in a plan that is kept.
  const safetyChanges = isModify && editPlan ? refitPlan(editPlan, intake).changes : [];

  const goReview = () => {
    setStep("review");
    // A modify keeps the existing workouts + goals, so there's nothing to
    // generate — we only recompute the calorie target locally. Regenerating
    // here would throw away the program/progress we intend to preserve.
    if (!isModify) void runPreview();
  };

  const inputsValid = age != null && (!tracksFood || (sex != null && heightCm != null && weightKg != null));

  const bodyOf = (pick: typeof changed): WizardBody => ({
    sex: pick(sex, opened.sex),
    heightCm: tracksFood ? pick(heightCm, opened.heightCm) : undefined,
    weightKg: pick(weightKg, opened.weightKg),
    goalWeightKg: tracksFood && direction !== "maintain" ? pick(goalWeightKg, opened.profile?.goalWeightKg) : undefined,
    age: pick(age, opened.age),
    activityLevel: pick(effectiveActivity, opened.profile?.activityLevel),
    experienceLevel: hasWorkouts ? pick(experienceLevel, opened.profile?.experienceLevel) : undefined,
    direction: tracksFood ? pick(direction, opened.profile?.direction) : undefined,
    units: pick(unitPref, opened.units),
  });
  /** The body stats changed here, to reconcile into the profile on commit (shared
   *  by the new-plan and modify-in-place paths). */
  const buildBody = (): WizardBody => ({
    ...bodyOf(changed),
    ...(weightTouched.current ? {} : { weightKg: undefined, weighedKg }),
  });

  /** Save once, however often the button is pressed: a second Start plan
   *  archived the plan the first had just made. */
  const saving = useRef(false);
  const saveOnce = async (save: () => unknown) => {
    if (saving.current) return;
    saving.current = true;
    try {
      await save();
    } catch (err) {
      reportSaveFailure("your plan", err);
    } finally {
      saving.current = false;
    }
  };

  const start = () => {
    if (!preview) return;
    const plan: Plan = {
      ...preview.plan,
      safetyAsked: true,
      liability: { acknowledged: true, acceptedAt: new Date().toISOString(), appVersion: APP_VERSION },
      // Asked only when the plan has no workouts. 0 means "not tracking" —
      // store it as absent rather than a zero target.
      ...(!hasWorkouts && weeklyExerciseDays > 0 ? { weeklyExerciseDays } : {}),
    };
    void saveOnce(() => onComplete(plan, { ...buildBody(), shown: bodyOf((is) => is) }, opened.seen));
  };

  /** Commit an in-place plan modification (edit mode, non-forking change). */
  const commitModify = () => {
    void saveOnce(() =>
      onModify?.(buildBody(), {
        endDate,
        durationWeeks: weeksBetween(startDate, endDate),
        ...(hasWorkouts ? { daysPerWeek } : { weeklyExerciseDays }),
        safety: intake,
      }, opened.seen),
    );
  };

  return (
    <div className="wizard">
      {onClose && (
        <div className="wizard-top">
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <CloseIcon size={20} />
          </button>
        </div>
      )}
      {step === "disclaimer" && <DisclaimerCard onAccept={() => setStep("mode")} />}

      {step === "mode" && (
        <div className="mode-body wizard-step">
          <WizardHead
            n={1}
            title={COACH_AND_WORKOUTS_ENABLED ? "What do you want to focus on?" : "What's your goal?"}
          />
          {COACH_AND_WORKOUTS_ENABLED && NUTRITION_ENABLED && (
            <div className="mode-cards">
              {MODE_CARDS.map((c) => (
                <button
                  key={c.mode}
                  className={`mode-card${mode === c.mode ? " active" : ""}`}
                  aria-pressed={mode === c.mode}
                  onClick={() => setMode(c.mode)}
                >
                  <span className="mode-card-title">
                    {c.title}
                    {c.recommended && <span className="mode-card-badge">Recommended</span>}
                  </span>
                  <span className="mode-card-blurb">{c.blurb}</span>
                </button>
              ))}
            </div>
          )}

          <label className="field goal-describe">
            <span className="field-label">Describe it in your own words (optional)</span>
            <textarea
              className="text-area"
              rows={2}
              placeholder={
                !NUTRITION_ENABLED
                  ? "e.g. get better at the Murph, or run a 5K"
                  : COACH_AND_WORKOUTS_ENABLED
                  ? "e.g. lose a few pounds and get better at the Murph"
                  : "e.g. lose a couple of pounds"
              }
              value={goalText}
              onChange={(e) => setGoalText(e.target.value)}
            />
            <span className="muted small field-hint">
              {COACH_AND_WORKOUTS_ENABLED
                ? "The more specific you are, the better your plan and benchmark fit."
                : "The more specific you are, the better your plan fits."}
            </span>
          </label>

          <div className="wizard-nav">
            <button className="btn primary block" onClick={() => setStep("safety")}>
              Continue
            </button>
          </div>
        </div>
      )}

      {step === "safety" && (
        <div className="mode-body wizard-step">
          <WizardHead n={2} title="About you" />
          <p className="muted small">
            Everything about your body in one place. To build your plan, the AI is told which
            movements your injuries rule out, whether you are 60 or older, and whether the plan is
            without workouts. When you talk to the coach or check in, it is told your injuries,
            your weigh-ins, and whether you are pregnant, have a heart condition or are under 18.
          </p>

          <div className="form-grid">
            <AgeField age={age} onChange={setAge} />
            <SexField sex={sex} onChange={setSex} optional={!tracksFood} />
          </div>
          {age == null && (
            <>
              <p className="muted small">Your age is needed: it decides what kind of plan is safe for you.</p>
              {/* Kept from before it was noted who gave it: theirs only if they say so. */}
              {editMode && profile && ageFits && (
                <button type="button" className="btn age-same" onClick={() => setAge(profile.age)}>
                  I’m {profile.age}
                </button>
              )}
            </>
          )}

          {tracksFood && (
            <>
              <BodyStatsFields
                units={unitPref}
                heightCm={heightCm}
                weightKg={weightKg}
                onUnits={setUnitPref}
                onHeightCm={setHeightCm}
                onWeightKg={(kg) => {
                  weightTouched.current = true;
                  setWeightKg(kg);
                }}
              />
              <GoalWeightField
                units={unitPref}
                goalWeightKg={goalWeightKg}
                onChange={setGoalWeightKg}
                optional
              />
            </>
          )}

          {!tracksFood && (
            <WeightOnlyField
              units={unitPref}
              weightKg={weightKg}
              onUnits={setUnitPref}
              onWeightKg={(kg) => {
                weightTouched.current = true;
                setWeightKg(kg);
              }}
            />
          )}

          <div className="section-label">Safety check</div>
          <label className="check-row">
            <input type="checkbox" checked={pregnant} onChange={(e) => setPregnant(e.target.checked)} />
            <span>Pregnant or recently postpartum</span>
          </label>
          <label className="check-row">
            <input type="checkbox" checked={cardiacFlag} onChange={(e) => setCardiacFlag(e.target.checked)} />
            <span>A heart condition, or a doctor has told me to be careful with exercise</span>
          </label>

          <div className="field">
            <span className="field-label">Any injuries to work around?</span>
            <div className="chip-row" role="group" aria-label="Any injuries to work around?">
              {INJURY_REGIONS.map((r) => (
                <button
                  key={r.id}
                  className={`chip${injuries.has(r.id) ? " active" : ""}`}
                  aria-pressed={injuries.has(r.id)}
                  onClick={() => toggleInjury(r.id)}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          {gated && (
            <div className="notice notice-soft">
              <AlertTriangle />
              <span>
                {!NUTRITION_ENABLED
                  ? "Based on your answers, this plan has no workouts. You can still weigh in, count the days you move, and tell your coach how your days go. Talk to your doctor before adding exercise."
                  : COACH_AND_WORKOUTS_ENABLED
                  ? "Based on your answers we'll keep this to food & habit tracking, with no workout prescriptions. You can always talk to your doctor about adding exercise."
                  : "Based on your answers we'll keep this to food & habit tracking. Talk to your doctor before adding exercise."}
              </span>
            </div>
          )}

          {wrote && (
            <p className="notice" role="status">
              You wrote something about this in your own words. If {toldAsIf(wrote)}, tick it here: the plan is built on
              these answers.
            </p>
          )}

          <div className="wizard-nav">
            <button className="btn" onClick={() => setStep("mode")}>Back</button>
            <button className="btn primary" disabled={!inputsValid} onClick={() => setStep("inputs")}>
              Continue
            </button>
          </div>
        </div>
      )}

      {step === "inputs" && (
        <div className="mode-body wizard-step">
          <WizardHead n={3} title={hasWorkouts ? "Your training" : "Your plan"} />

          {/* Start date is only editable when editing a plan — moving it forks a
              new plan. On first creation it's simply "today". */}
          <PlanDatesField
            startDate={startDate}
            endDate={endDate}
            onStart={setStartDate}
            onEnd={setEndDate}
            hideStart={!editMode}
          />

          {hasWorkouts && (
            <>
              <div className="field">
                <span className="field-label">Workout days per week</span>
                <div className="chip-row" role="group" aria-label="Workout days per week">
                  {DAYS_OPTIONS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      className={`chip${daysPerWeek === d ? " active" : ""}`}
                      aria-pressed={daysPerWeek === d}
                      onClick={() => setDaysPerWeek(d)}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <span className="field-label">Experience level</span>
                <div className="chip-row" role="group" aria-label="Experience level">
                  {EXPERIENCE_OPTIONS.map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      className={`chip${experienceLevel === o.value ? " active" : ""}`}
                      aria-pressed={experienceLevel === o.value}
                      onClick={() => setExperienceLevel(o.value)}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="field">
                <span className="field-label">Equipment (optional)</span>
                <input
                  className="text-input"
                  placeholder="none / dumbbells / pull-up bar…"
                  value={equipment}
                  onChange={(e) => setEquipment(e.target.value)}
                />
              </label>
            </>
          )}

          {!hasWorkouts && NUTRITION_ENABLED && (
            <div className="field">
              <span className="field-label">How active is a typical day?</span>
              <div className="chip-row" role="group" aria-label="How active is a typical day?">
                {EATER_ACTIVITY_OPTIONS.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    className={`chip${activityLevel === o.value ? " active" : ""}`}
                    aria-pressed={activityLevel === o.value}
                    onClick={() => setActivityLevel(o.value)}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
              <span className="muted small field-hint">Used only to estimate your daily calories.</span>
            </div>
          )}

          {!hasWorkouts && (
            <div className="field">
              <span className="field-label">Want to move most days?</span>
              <div className="chip-row" role="group" aria-label="Want to move most days?">
                {EXERCISE_DAY_OPTIONS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={`chip${weeklyExerciseDays === d ? " active" : ""}`}
                    aria-pressed={weeklyExerciseDays === d}
                    onClick={() => setWeeklyExerciseDays(d)}
                  >
                    {d === 0 ? "Not tracking" : `${d}× a week`}
                  </button>
                ))}
              </div>
              <span className="muted small field-hint">
                We just count the days you record any exercise. Nothing is prescribed.
              </span>
            </div>
          )}

          <div className="wizard-nav">
            <button className="btn" onClick={() => setStep("safety")}>Back</button>
            <button className="btn primary" disabled={!inputsValid} onClick={goReview}>
              {isModify ? "Review changes" : editMode ? "Rebuild my plan" : "Build my plan"}
            </button>
          </div>
        </div>
      )}

      {step === "review" && isModify && (
        <div className="mode-body wizard-step">
          <WizardHead n={4} title="Review your changes" />

          {safetyChanges.length > 0 ? (
            <>
              <p className="plan-summary">
                Some of your plan doesn't fit the injuries you told us about. We'll change this and
                keep the rest, with your groups and progress:
              </p>
              <ul className="plan-summary plan-changes">
                {safetyChanges.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </>
          ) : (
            <p className="plan-summary">
              {hasWorkouts
                ? "We'll update your plan and keep your workouts, groups, and progress exactly where they are."
                : "We'll update your plan and keep the rest exactly where it is."}
            </p>
          )}

          {tracksFood && localCalorieTarget() != null ? (
            <div className="calorie-callout">
              <div className="calorie-callout-num">
                <span className="big-number">{Math.round(localCalorieTarget()!)}</span>
                <span className="big-unit">kcal / day</span>
              </div>
              <span className="muted small">
                Your new daily calorie target, recomputed from your stats and goal weight. This is
                what the ring on your home screen tracks.
              </span>
            </div>
          ) : NUTRITION_ENABLED ? (
            <p className="muted small">Your daily targets stay the same for this kind of plan.</p>
          ) : null}

          <div className="wizard-nav">
            <button className="btn" onClick={() => setStep("inputs")}>Back</button>
            <button className="btn primary" onClick={commitModify}>
              <CheckIcon size={16} /> Save changes
            </button>
          </div>
        </div>
      )}

      {step === "review" && !isModify && (
        <div className="mode-body wizard-step">
          <WizardHead n={4} title="Here's your plan" />

          {previewLoading || !preview ? (
            <div className="center-fill">
              <div className="spinner" />
              <p className="muted small">{stage ? STAGE_LABELS[stage] : "Putting your plan together…"}</p>
            </div>
          ) : (
            <>
              {inDanger && (
                <div className="notice notice-error" role="alert">
                  <div>{inDanger}</div>
                </div>
              )}
              {preview.usedFallback && (
                <div className="notice notice-soft">
                  <div>
                    We used a safe starter plan for now — tweak it or regenerate any time.
                    {why && (
                      <div className="muted small">Why the AI didn't generate one: {why}</div>
                    )}
                  </div>
                </div>
              )}
              {!preview.usedFallback && preview.programFallback && (
                <div className="notice notice-soft">
                  <span>
                    Your goals are custom, but the workout builder hit a snag — these are STARTER
                    workouts, not tuned to your goal yet.
                  </span>
                  {why && (
                    <div className="muted small">Why: {why}</div>
                  )}
                  <button className="btn block" disabled={rebuilding} onClick={() => void rebuildWorkouts()}>
                    {rebuilding ? "Rebuilding workouts…" : "Rebuild workouts"}
                  </button>
                </div>
              )}
              <p className="plan-summary">{preview.gen.summary}</p>

              {tracksFood && preview.plan.targets?.dailyCalories != null && (
                <div className="calorie-callout">
                  <div className="calorie-callout-num">
                    <span className="big-number">{Math.round(preview.plan.targets.dailyCalories)}</span>
                    <span className="big-unit">kcal / day</span>
                  </div>
                  <span className="muted small">
                    Your daily calorie target, computed from your stats and goal weight. This is
                    what the ring on your home screen tracks.
                  </span>
                </div>
              )}

              {preview.plan.program && preview.plan.program.workouts.length > 0 && (
                <div className="plan-workouts">
                  {(() => {
                    const all = preview.plan.program!.workouts as ProgramWorkout[];
                    const evals = all.filter((pw) => pw.isBenchmark);
                    const training = all.filter((pw) => !pw.isBenchmark);
                    const card = (pw: ProgramWorkout) => (
                      <div className="plan-workout" key={pw.id}>
                        <div className="plan-workout-name">
                          {pw.workout.name}
                          {pw.isBenchmark && <span className="benchmark-badge">Evaluation</span>}
                        </div>
                        <ul className="plan-exercise-list">
                          {pw.workout.exercises.map((e) => (
                            <li key={e.id}>
                              <span className="pe-name">{e.name}</span>
                              <span className="pe-sets">{setSummary(e.sets)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                    return (
                      <>
                        {evals.length > 0 && (
                          <>
                            <div className="section-label">Evaluation — do this first</div>
                            <p className="muted small plan-section-hint">
                              Measures your benchmarks so your training calibrates to your real
                              numbers. Already know them? Enter them on the Plan tab instead.
                            </p>
                            {evals.map(card)}
                          </>
                        )}
                        {training.length > 0 && (
                          <>
                            <div className="section-label">Training workouts</div>
                            <p className="muted small plan-section-hint">
                              You'll work through these in groups, at your own pace — finish a
                              group to unlock the next.
                            </p>
                            {training.map(card)}
                          </>
                        )}
                      </>
                    );
                  })()}
                </div>
              )}

              {tweakOpen && (
                <label className="field">
                  <span className="field-label">What should change?</span>
                  <input
                    className="text-input"
                    placeholder="e.g. more running, add a rest day"
                    value={tweakText}
                    onChange={(e) => setTweakText(e.target.value)}
                  />
                  <button
                    className="btn block"
                    onClick={() => {
                      setTweakOpen(false);
                      setTweaks((all) => `${all}\n${tweakText}`);
                      void runPreview(tweakText.trim());
                      setTweakText("");
                    }}
                  >
                    Regenerate
                  </button>
                </label>
              )}

              {tweaked && (
                <div className="notice not-in-plan" role="status">
                  <strong>Your plan does not know this yet</strong>
                  <p>If {toldAsIf(tweaked)}, say so under About you. The plan is built on those answers.</p>
                  <div className="not-in-plan-actions">
                    <button className="btn" onClick={() => setStep("safety")}>Change my answers</button>
                  </div>
                </div>
              )}

              <div className="notice notice-soft disclaimer-inline">
                <AlertTriangle />
                <span>{DISCLAIMER_SHORT}</span>
              </div>

              <div className="wizard-nav">
                {!tweakOpen && <button className="btn" onClick={() => setTweakOpen(true)}>Tweak it</button>}
                {preview.plan.program && (
                  <button className="btn" onClick={() => setEditOpen(true)}>Edit workouts</button>
                )}
                <button className="btn primary" onClick={start}>
                  <CheckIcon size={16} /> Start plan
                </button>
              </div>

              {editOpen && preview.plan.program && (
                <ProgramEditor
                  program={preview.plan.program}
                  mode={preview.plan.mode}
                  injuries={intake.injuries}
                  units={unitPref}
                  onCancel={() => setEditOpen(false)}
                  onSave={(updated) => {
                    setPreview((prev) => (prev ? { ...prev, plan: { ...prev.plan, program: updated } } : prev));
                    setEditOpen(false);
                  }}
                />
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function WizardHead({ n, title }: { n: number; title: string }) {
  return (
    <div className="wizard-head">
      <span className="wizard-step-num">Step {n} of 4</span>
      <h1>{title}</h1>
    </div>
  );
}
