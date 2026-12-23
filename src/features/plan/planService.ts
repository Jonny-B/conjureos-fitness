/**
 * Plan service — the single API surface for the active plan.
 *
 * Everything that reads or writes a plan goes through here: the wizard (create),
 * the settings editor (mode / targets / program edits), and the workouts screen
 * (post-session adaptation). Screens never call `getRepository()` for plan ops
 * or hand-spread `{ ...plan }` inline anymore — that glue lived in three places
 * and drifted. This module also owns the reconciliation between the three
 * previously-disjoint stores (Plan ↔ Profile ↔ Goals) so a plan actually
 * informs the diary and body stats aren't entered twice.
 *
 * A write that fails is reported through `persist` (logged, and the user is
 * told) and the returned in-memory plan stays authoritative for the session.
 */

import type {
  AgeBand,
  Goals,
  Plan,
  PlanGoal,
  PlanTargets,
  Profile,
  SafetyIntake,
  WorkoutProgram,
  WorkoutSession,
} from "../../types";
import { DEFAULT_PROFILE } from "../../types";
import { getRepository } from "../../data/repository";
import { persist, persistTellingOnce } from "../../data/saveFailure";
import { readJsonToEdit, writeJsonOrThrow } from "../../bridge/vfs";
import { newId } from "../../data/id";
import { measureSession, recordBenchmarkResult } from "./program";
import {
  SESSION_LIMIT,
  adjustPlan,
  analyzeRecent,
  calibrateToBenchmark,
  shouldAnalyze,
  type PlanAdjustment,
} from "./analyze";
import { advanceToNextGroup, setWorkoutDone } from "./groups";
import { modeTracksFood } from "./model";
import { refitPlan } from "./refit";
import { deriveDirection, macrosForCalories, recommendGoals } from "../goals";
import { loadMemory, summarizeMemoryForProgram } from "../coach/memory";
import { clamp } from "../num";
import { todayISO } from "../diary";
import { fmtWeight } from "../units";
import { healthConsentGeneration, stillCollecting } from "../healthConsent";

/** Body stats the wizard collects, reconciled into the Profile on commit. */
export interface WizardBody {
  sex?: Profile["sex"];
  heightCm?: number;
  weightKg?: number;
  goalWeightKg?: number;
  /** Exact age (preferred); ageBand is the coarse fallback. */
  age?: number;
  ageBand?: AgeBand;
  activityLevel?: Profile["activityLevel"];
  experienceLevel?: Profile["experienceLevel"];
  direction?: Profile["direction"];
  units?: Profile["units"];
}

/** Coarse age bands → a representative age for Mifflin-based recompute later. */
export const AGE_FOR_BAND: Record<AgeBand, number> = {
  under_18: 16,
  "18_39": 28,
  "40_59": 50,
  "60_plus": 68,
};

/** Load the active plan, or null (Supabase throws → treated as no plan). */
export async function loadPlan(): Promise<Plan | null> {
  const repo = await getRepository();
  return repo.getPlan().catch(() => null);
}

/** The same, with what other devices saved taken in first: for a change made to
 *  a plan that was opened a while ago. */
export async function latestPlan(): Promise<Plan | null> {
  await (await getRepository()).refresh();
  return loadPlan();
}

/** The plan as stored right now, or `fallback` when it cannot be read. A slow AI
 *  answer is applied to this, never to the plan as it was when it was asked. */
async function storedPlan(fallback: Plan): Promise<Plan | null> {
  const repo = await getRepository();
  return repo.getPlan().catch(() => fallback);
}

/** The same workouts and targets, whatever was ticked off meanwhile. */
function sameWork(a: WorkoutProgram, b: WorkoutProgram): boolean {
  const work = (p: WorkoutProgram) =>
    JSON.stringify([p.workouts.map((pw) => pw.workout), p.benchmarks.map((x) => [x.exerciseKey, x.target])]);
  return work(a) === work(b);
}

/**
 * The effective daily targets the diary should show: the plan's targets when it
 * tracks food, else the separately-stored Goals. Missing macros fall back to
 * the stored ones so a plan that only pinned calories still shows sane macros.
 */
export function targetsToGoals(plan: Plan | null, stored: Goals): Goals {
  const t = plan?.targets;
  if (t && t.dailyCalories != null) {
    return {
      calories: t.dailyCalories,
      protein: t.protein ?? stored.protein,
      carbs: t.carbs ?? stored.carbs,
      fat: t.fat ?? stored.fat,
    };
  }
  return stored;
}

/** Build PlanTargets from an explicit Goals object (settings edits). */
export function goalsToTargets(goals: Goals): PlanTargets {
  return {
    dailyCalories: goals.calories,
    protein: goals.protein,
    carbs: goals.carbs,
    fat: goals.fat,
  };
}

/** What a plan commit produced. All three are already persisted; they're
 *  returned so the caller can update React state without re-reading. */
export interface CommitResult {
  plan: Plan;
  profile: Profile | null;
  goals: Goals;
}

/**
 * Merge the wizard's body stats onto a profile (each field falls back to the
 * base when the wizard didn't collect it). Shared by plan creation and in-place
 * plan edits so both reconcile the profile identically. Storage stays metric —
 * the wizard's `PlanFields` already convert display→kg before we get here.
 */
export function mergeBodyIntoProfile(base: Profile, b: WizardBody): Profile {
  return {
    ...base,
    sex: b.sex ?? base.sex,
    heightCm: b.heightCm ?? base.heightCm,
    weightKg: b.weightKg ?? base.weightKg,
    goalWeightKg: b.goalWeightKg ?? base.goalWeightKg,
    // Prefer the exact age; fall back to the age-band's representative age.
    age: b.age ?? (b.ageBand ? AGE_FOR_BAND[b.ageBand] : base.age),
    activityLevel: b.activityLevel ?? base.activityLevel,
    experienceLevel: b.experienceLevel ?? base.experienceLevel,
    direction: b.direction ?? base.direction,
    units: b.units ?? base.units,
  };
}

/**
 * Persist a newly-created plan and reconcile the other two stores:
 *  - merge the wizard's body stats into the Profile (so Trends/BMI work and the
 *    user never re-enters height/weight in settings), and
 *  - project the plan's targets into stored Goals (so the diary rings match even
 *    on code paths that read Goals directly).
 */
export async function commitNewPlan(
  plan: Plan,
  ctx: { body?: WizardBody; currentProfile: Profile | null; currentGoals: Goals },
): Promise<CommitResult> {
  const repo = await getRepository();
  await persist("your plan", repo.savePlan(plan));

  let profile = ctx.currentProfile;
  const b = ctx.body;
  if (b && (b.heightCm != null || b.weightKg != null || b.sex != null || b.age != null)) {
    profile = mergeBodyIntoProfile(ctx.currentProfile ?? DEFAULT_PROFILE, b);
  }
  // ALWAYS persist a profile once a plan exists — never leave store.json.profile
  // null. A null profile makes the cog fall back to DEFAULT_PROFILE (and older
  // code could then cement those defaults), which reads as "my stats reverted to
  // default" after a reload. Fall back to the current profile, else DEFAULT.
  const finalProfile: Profile = profile ?? { ...DEFAULT_PROFILE };
  await persist("your profile", repo.saveProfile(finalProfile));
  profile = finalProfile;

  const goals = targetsToGoals(plan, ctx.currentGoals);
  if (plan.targets?.dailyCalories != null) {
    await persist("your daily targets", repo.saveGoals(goals));
  }
  return { plan, profile, goals };
}

/** Persist a program edit, on the plan as it is stored: what another device
 *  ticked meanwhile stays. (ProgramEditor validates before calling this.) */
export async function saveProgram(plan: Plan, program: WorkoutProgram): Promise<Plan> {
  const done = new Map(plan.program?.workouts.map((w) => [w.id, w.completedAt]));
  const workouts = program.workouts.map((w) => (done.get(w.id) ? { ...w, completedAt: done.get(w.id) } : w));
  const next: Plan = { ...plan, program: { ...program, workouts } };
  const repo = await getRepository();
  await persist("your plan", repo.savePlan(next));
  return next;
}

/** The plan fields an edit may change, never its `id`. `program` comes only
 *  from `refitPlan`, which keeps group progress and what still fits. */
export interface PlanPatch {
  mode?: Plan["mode"];
  /** Weekly exercise-days target; 0 clears it (see Plan.weeklyExerciseDays). */
  weeklyExerciseDays?: number;
  /** Workout days a week a training plan is for (see Plan.daysPerWeek). */
  daysPerWeek?: number;
  /** The safety answers as they are now. The plan is checked against them. */
  safety?: SafetyIntake;
  program?: WorkoutProgram;
  goals?: PlanGoal[];
  targets?: PlanTargets;
  startDate?: string;
  endDate?: string;
  durationWeeks?: number;
}

const PLAN_ARCHIVE_PATH = "plan-archive.json";

/**
 * Archive the outgoing plan so history/insight survives a "start a new plan"
 * reset. Keeps the 20 most recent, newest first.
 *
 * Diary, weight, and workout-session history live in separate stores and are
 * never touched here. A failed save is reported and never blocks the new plan,
 * and an archive that is there but cannot be read is not written over.
 */
export async function archivePlan(plan: Plan): Promise<void> {
  await persistTellingOnce("your past plan", async () => {
    const prev = (await readJsonToEdit<Plan[]>(PLAN_ARCHIVE_PATH)) ?? [];
    await writeJsonOrThrow(PLAN_ARCHIVE_PATH, [{ ...plan }, ...prev].slice(0, 20));
  });
}

/**
 * Patch the plan (mode / plan-goals / targets) from the settings editor, persist
 * it, and re-project targets into stored Goals when they changed.
 */
export async function updatePlan(
  plan: Plan,
  patch: PlanPatch,
  ctx: { currentGoals: Goals },
): Promise<{ plan: Plan; goals: Goals }> {
  const next: Plan = { ...plan, ...patch };
  const repo = await getRepository();
  await persist("your plan", repo.savePlan(next));
  const goals = targetsToGoals(next, ctx.currentGoals);
  if (patch.targets && next.targets?.dailyCalories != null) {
    await persist("your daily targets", repo.saveGoals(goals));
  }
  return { plan: next, goals };
}

// ── Editing an existing plan: new vs modify-in-place ───────────────────

/** The wizard answers that decide whether an edit forks a new plan. */
export interface PlanEditAnswers {
  mode: Plan["mode"];
  goalText: string;
  startDate: string;
}

/** What an edit does: fork a brand-new plan (archiving the old one) or patch
 *  the existing one in place, keeping its id, groups, and benchmarks. */
export type PlanEditDecision = "new" | "modify";

const normGoal = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Decide whether editing a plan should regenerate a brand-new plan or modify
 * the existing one in place. Owner-locked trigger: a change to the GOAL TEXT,
 * the MODE, or the START DATE means the plan itself is different → new plan
 * (archive + regenerate workouts). Everything else (end date, calories/macros,
 * goal weight, activity, experience, days/week, equipment) is a tune of the
 * same plan → modify in place, keeping the plan id + program/group progress.
 * Safety answers that start or end the no-workouts gate change the mode;
 * injuries modify in place and `refitPlan` replaces what they rule out.
 *
 * Legacy plans created before `goalText` was persisted can't be diffed on text,
 * so for those only mode/start-date fork a new plan (a freshly typed goal won't
 * surprise-archive an old plan the user is just tweaking).
 */
export function decidePlanEdit(plan: Plan, next: PlanEditAnswers): PlanEditDecision {
  if (next.mode !== plan.mode) return "new";
  if (next.startDate !== plan.startDate) return "new";
  if (plan.goalText != null && normGoal(next.goalText) !== normGoal(plan.goalText)) return "new";
  return "modify";
}

/** What an in-place edit from the wizard may change. */
export type PlanEdit = Pick<PlanPatch, "endDate" | "durationWeeks" | "weeklyExerciseDays" | "daysPerWeek" | "safety">;

/**
 * Modify the active plan in place from an edit that didn't change its identity.
 * Keeps the plan id, the workout program (group progress, benchmark history,
 * every `completedAt`), and the plan goals, except what the safety answers now
 * rule out (`refitPlan`) — but re-merges body stats into the profile and
 * RECOMPUTES the daily calorie target from that updated profile.
 *
 * The recompute is the fix for the old cog behaviour, where editing goal weight
 * only moved `profile.direction` and never touched the calorie target, so the
 * diary ring never changed. Targets only recompute when the mode tracks food; a
 * workouts-only plan keeps whatever (null) target it had.
 */
export async function modifyPlanInPlace(
  plan: Plan,
  body: WizardBody,
  patch: PlanEdit,
  ctx: { currentProfile: Profile | null; currentGoals: Goals },
): Promise<CommitResult> {
  const profile = mergeBodyIntoProfile(ctx.currentProfile ?? DEFAULT_PROFILE, body);
  const repo = await getRepository();
  await persist("your profile", repo.saveProfile(profile));

  const targets: PlanTargets = modeTracksFood(plan.mode)
    ? goalsToTargets(recommendGoals(profile))
    : plan.targets ?? { dailyCalories: null };

  const { changes: _said, ...fitted } = refitPlan(plan, patch.safety ?? plan.safety);
  const { plan: next, goals } = await updatePlan(
    plan,
    { targets, ...patch, ...fitted },
    { currentGoals: ctx.currentGoals },
  );
  return { plan: next, profile, goals };
}

/** Drop the active plan. */
export async function clearPlan(): Promise<void> {
  const repo = await getRepository();
  await persist("that change to your plan", repo.clearPlan());
}

/**
 * Persist a finished session, then run the adaptive loop: fold any benchmark
 * result into the program (measurement) and save it with the workout's tick,
 * then — after an assessment, or every N sessions — ask the AI for a bounded
 * adjustment (adaptation). The adjustment goes on the plan as it is stored by
 * then, and is dropped when its workouts were changed meanwhile. Returns the
 * (possibly updated) plan for the caller to set in state.
 */
export async function recordSessionAndAdapt(
  plan: Plan | null,
  session: WorkoutSession,
  opts?: {
    /** The ProgramWorkout this session fulfilled — checks it off in its group. */
    programWorkoutId?: string;
    /** Called once the tick and the result are saved, before the AI is asked. */
    onSaved?: (plan: Plan) => void;
  },
): Promise<Plan | null> {
  // The agreement to keep health data this workout is recorded under. A plan
  // the engine builds from an answer that lands after a withdrawal is not
  // saved (ConjureOS #1163, conjureos-fitness#96).
  const collecting = healthConsentGeneration();
  const repo = await getRepository();
  await persist("this workout", repo.saveWorkoutSession(session));
  if (!plan?.program) return plan;

  const measuresBenchmark = Boolean(session.benchmarkId || session.benchmarkIds?.length);

  let program = plan.program;
  if (opts?.programWorkoutId) {
    program = setWorkoutDone(program, opts.programWorkoutId, true, session.completedAt);
  }
  let baselineJustSet = false;
  if (measuresBenchmark) {
    const before = program;
    program = recordBenchmarkResult(before, session);
    // A benchmark whose baseline flipped null → value this fold-in means the
    // user just did their first assessment — time to calibrate the program.
    // (recordBenchmarkResult preserves benchmark order, so indexes align.)
    baselineJustSet = before.benchmarks.some(
      (b, i) => b.baseline == null && program.benchmarks[i]?.baseline != null,
    );
  }

  const next: Plan = program === plan.program ? plan : { ...plan, program };
  if (next !== plan) {
    const saved = await persist("your plan", repo.savePlan(next));
    opts?.onSaved?.(next);
    if (!saved) return next;
  }

  const readAt = new Date().toISOString();
  const sessions = await repo.listWorkoutSessions(SESSION_LIMIT).catch(() => [] as WorkoutSession[]);
  // Benchmark-first: the assessment just set the baselines, so tune the
  // provisional workouts to the measured capacity before the periodic loop.
  if (!baselineJustSet && !shouldAnalyze(next, sessions)) return next;
  // Feed the coach's memory of the user (stated dislikes/constraints + recent
  // reflections) into the program engine so adaptation honors their feedback.
  const prefs = await coachPreferences();
  const adj = await (baselineJustSet ? calibrateToBenchmark : analyzeRecent)(program, sessions, prefs);
  if (!stillCollecting(collecting)) return next;

  const current = await storedPlan(next);
  if (current?.id !== next.id || !current.program) return current;
  let result = current.program;
  if (adj && sameWork(result, program)) result = adjustPlan(current, adj).program ?? result;
  // The pass counts even when it changed nothing, so the next one waits its turn.
  if (!baselineJustSet) result = { ...result, analysisCursor: sessions.length, analyzedAt: readAt };
  if (result === current.program) return current;
  const adapted: Plan = { ...current, program: result };
  await persist("your plan", repo.savePlan(adapted));
  return adapted;
}

/** Manually toggle a program workout's done state (skipped workouts shouldn't
 *  wedge the group) and persist. Returns the updated plan. */
export async function toggleWorkoutDone(plan: Plan, programWorkoutId: string, done: boolean): Promise<Plan> {
  if (!plan.program) return plan;
  const program = setWorkoutDone(plan.program, programWorkoutId, done);
  if (program === plan.program) return plan;
  const next: Plan = { ...plan, program };
  const repo = await getRepository();
  await persist("your plan", repo.savePlan(next));
  return next;
}

/** Advance to the next group (generating it when needed) and persist. The next
 *  group's progression is shaped by recorded stats AND the coach's memory of the
 *  user's feedback/preferences. */
export async function startNextGroup(plan: Plan): Promise<Plan | null> {
  // A group built from an answer that lands after consent to keep health data
  // was withdrawn is not saved (ConjureOS #1163).
  const collecting = healthConsentGeneration();
  const repo = await getRepository();
  const sessions = await repo.listWorkoutSessions(SESSION_LIMIT).catch(() => [] as WorkoutSession[]);
  let stored = plan as Plan | null;
  const next = await advanceToNextGroup(plan, sessions, await coachPreferences(), async () => {
    stored = await storedPlan(plan);
    return stored?.id === plan.id ? stored : null;
  });
  if (!stillCollecting(collecting)) return plan;
  if (stored?.id !== plan.id) return stored; // cleared or replaced meanwhile
  if (next !== plan && next !== stored) await persist("your plan", repo.savePlan(next));
  return next;
}

/** The coach-memory feedback block for the program engine, or "" if none/error. */
async function coachPreferences(): Promise<string> {
  try {
    return summarizeMemoryForProgram(await loadMemory());
  } catch {
    return "";
  }
}

/** A plan-level change the coach can apply from chat (ask-first, like program
 *  tweaks). All fields optional; kg + kcal are validated/clamped on apply. */
export interface CoachPlanChange {
  summary: string;
  /** New goal weight in KILOGRAMS. Updates profile + recomputes calorie target. */
  goalWeightKg?: number;
  /** New daily calorie target. */
  dailyCalories?: number;
  /** New plan end date, YYYY-MM-DD. */
  endDate?: string;
}

const weeksBetweenIso = (start: string, end: string): number => {
  const ms = Date.parse(end) - Date.parse(start);
  return Number.isFinite(ms) ? Math.min(52, Math.max(1, Math.round(ms / (7 * 86400000)))) : 1;
};

/** What became of a change the coach was told to make: the plan as saved, or
 *  null when nothing changed, and what could not be done, in plain words. */
export interface CoachChangeResult {
  plan: Plan | null;
  notDone: string[];
}

const PLAN_GONE = "That plan is no longer the one you are on.";

/**
 * Apply a coach-proposed PLAN-LEVEL change (goal weight, daily calories, end
 * date) to the plan and profile as they are stored now — the confirmation-gated
 * counterpart to program tweaks. Persists the profile (for goal weight, which
 * also recomputes the calorie target) and the plan/goals.
 */
export async function applyCoachPlanChange(
  seen: Plan | null,
  seenProfile: Profile | null,
  goals: Goals,
  change: CoachPlanChange,
): Promise<CoachChangeResult> {
  if (!seen) return { plan: null, notDone: ["You have no plan yet."] };
  const repo = await getRepository();
  const plan = await storedPlan(seen);
  if (plan?.id !== seen.id) return { plan: null, notDone: [PLAN_GONE] };
  const profile = (await repo.getProfile().catch(() => null)) ?? seenProfile;
  let nextProfile = profile;
  const patch: PlanPatch = {};
  const notDone: string[] = [];

  if (change.goalWeightKg != null && Number.isFinite(change.goalWeightKg)) {
    const gw = Math.round(clamp(change.goalWeightKg, 25, 400) * 10) / 10;
    if (!profile) {
      notDone.push("There is no weight for you yet to set a goal against.");
    } else if (profile.goalWeightKg === gw) {
      notDone.push(`Your goal weight is already ${fmtWeight(gw, profile.units)}.`);
    } else {
      nextProfile = { ...profile, goalWeightKg: gw, direction: deriveDirection(profile.weightKg, gw) };
      await persist("your profile", repo.saveProfile(nextProfile));
      if (modeTracksFood(plan.mode)) patch.targets = goalsToTargets(recommendGoals(nextProfile));
    }
  }
  if (change.dailyCalories != null && Number.isFinite(change.dailyCalories)) {
    const cal = clamp(Math.round(change.dailyCalories), 800, 10000);
    if (!modeTracksFood(plan.mode)) {
      notDone.push("Your plan has no calorie target.");
    } else if (plan.targets?.dailyCalories === cal && !patch.targets) {
      notDone.push(`Your daily calorie target is already ${cal}.`);
    } else {
      patch.targets = { dailyCalories: cal, ...macrosForCalories(cal, nextProfile?.weightKg ?? 70) };
    }
  }
  if (change.endDate && /^\d{4}-\d{2}-\d{2}$/.test(change.endDate)) {
    if (change.endDate <= plan.startDate) {
      notDone.push("The end date has to be after the day your plan starts.");
    } else if (change.endDate === plan.endDate) {
      notDone.push("Your plan already ends on that day.");
    } else {
      patch.endDate = change.endDate;
      patch.durationWeeks = weeksBetweenIso(plan.startDate, change.endDate);
    }
  }

  if (Object.keys(patch).length === 0 && nextProfile === profile) return { plan: null, notDone };
  const { plan: next } = await updatePlan(plan, patch, { currentGoals: goals });
  return { plan: next, notDone };
}

/**
 * Apply a program change the coach worked out from `seen` to the plan as it is
 * stored now, under the same checks as the adaptation engine (`adjustPlan`).
 * Workouts or targets changed since then are left alone.
 */
export async function applyCoachAdjustment(seen: Plan | null, adj: PlanAdjustment): Promise<CoachChangeResult> {
  if (!seen) return { plan: null, notDone: ["You have no plan yet."] };
  const current = await storedPlan(seen);
  if (current?.id !== seen.id) return { plan: null, notDone: [PLAN_GONE] };
  if (seen.program && current.program && !sameWork(seen.program, current.program)) {
    return { plan: null, notDone: ["Your workouts changed while this was being worked out, so they were left as they are."] };
  }
  const { program, notDone } = adjustPlan(current, adj);
  return { plan: program ? await saveProgram(current, program) : null, notDone };
}

/** One manually-entered benchmark result: the Benchmark id + the value in the
 *  benchmark's STORAGE metric (reps / kg / seconds / km). */
export interface ManualBenchmarkEntry {
  benchmarkId: string;
  value: number;
}

/**
 * Record an evaluation's results WITHOUT running the workout — an experienced
 * lifter often already knows their numbers. Builds a synthetic session carrying
 * each entered value in the shape `measureSession` reads (strength values as a
 * recorded set on the benchmark's exercise key; run/ride results as a cardio
 * block), then routes it through the exact same fold-in + calibration path a
 * performed assessment takes, checking the evaluation workout off its group.
 */
export async function recordManualBenchmarkEntry(
  plan: Plan,
  programWorkoutId: string,
  entries: ManualBenchmarkEntry[],
  onSaved?: (plan: Plan) => void,
): Promise<Plan | null> {
  const program = plan.program;
  if (!program || entries.length === 0) return plan;
  const now = new Date().toISOString();
  const stamp = { startedAt: now, completedAt: now };

  const byExercise: NonNullable<WorkoutSession["byExercise"]> = [];
  let cardio: WorkoutSession["cardio"];
  const benchmarkIds: string[] = [];

  for (const e of entries) {
    const b = program.benchmarks.find((x) => x.id === e.benchmarkId);
    if (!b || !Number.isFinite(e.value) || e.value <= 0) continue;
    benchmarkIds.push(b.id);
    if (b.metric === "distanceKm") {
      cardio = { distanceKm: e.value, durationSec: cardio?.durationSec ?? 0, source: "manual" };
    } else if (b.metric === "durationSec" && isCardioBenchmark(b.exerciseKey)) {
      cardio = { distanceKm: cardio?.distanceKm ?? 0, durationSec: e.value, source: "manual" };
    } else {
      const set =
        b.metric === "weightKg"
          ? { weightKg: e.value, ...stamp }
          : b.metric === "durationSec"
            ? { durationSec: Math.round(e.value), ...stamp }
            : { reps: Math.round(e.value), ...stamp };
      byExercise.push({ exerciseKey: b.exerciseKey, name: b.name, sets: [set] });
    }
  }
  if (benchmarkIds.length === 0) return plan;

  const session: WorkoutSession = {
    id: newId(),
    date: todayISO(),
    planned: [],
    actual: [],
    reprompts: [],
    ...(byExercise.length ? { byExercise } : {}),
    ...(cardio ? { cardio } : {}),
    benchmarkIds,
    completedAt: now,
  };
  // Sanity: every entered benchmark must actually be measurable off this
  // session; drop silently-unmeasurable ones rather than recording a no-op.
  const measurable = program.benchmarks.some(
    (b) => benchmarkIds.includes(b.id) && measureSession(b, session) != null,
  );
  if (!measurable) return plan;

  return recordSessionAndAdapt(plan, session, { programWorkoutId, onSaved });
}

/** Heuristic: a benchmark keyed to a run/ride/row-style movement records its
 *  time as a cardio result rather than a timed strength set. */
function isCardioBenchmark(exerciseKey: string): boolean {
  return /\b(run|jog|sprint|bike|cycle|cycling|row|rowing|swim|walk|ruck)\b/.test(exerciseKey);
}
