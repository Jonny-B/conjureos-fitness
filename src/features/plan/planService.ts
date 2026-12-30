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
import { answersOn, changeAnswers } from "../../data/mergeStores";
import { getRepository } from "../../data/repository";
import { persist, persistTellingOnce } from "../../data/saveFailure";
import { readJsonToEdit, writeJsonOrThrow } from "../../bridge/vfs";
import { trainingSessions } from "../workoutHistory";
import { recordBenchmarkResult, recordKnownResults } from "./program";
import {
  SESSION_LIMIT,
  adjustPlan,
  analyzeRecent,
  calibrateToBenchmark,
  shouldAnalyze,
  type PlanAdjustment,
} from "./analyze";
import { advanceToNextGroup, setWorkoutDone } from "./groups";
import { kcalFloor, modeTracksFood, planTracksFood } from "./model";
import { refitPlan, ruledOutIn } from "./refit";
import { planChanges, programChanges } from "./whatChanged";
import { deriveDirection, macrosForCalories, recommendGoals } from "../goals";
import { isAssumedWeight, latestWeightKg } from "../calories";
import { isGiven } from "../profile";
import { GATED_LOSS_LINE, LOW_WEIGHT_LINE, requiresLoggingOnly, rulesOutWeightLoss, saysPregnant } from "../safety/intakeGate";
import { loadMemory, summarizeMemoryForProgram } from "../coach/memory";
import { clamp } from "../num";
import { fmtWeight } from "../units";
import { healthConsentGeneration, stillCollecting } from "../healthConsent";

/** The body stats the person changed in the wizard. One they left as it opened
 *  is absent: another device may have changed it since. */
export interface WizardBody {
  sex?: Profile["sex"];
  heightCm?: number;
  weightKg?: number;
  /** The latest weigh-in, where the weight box was left at it. The plan is worked
   *  out from it, and it never replaces a weight that was typed. */
  weighedKg?: number;
  goalWeightKg?: number;
  age?: number;
  activityLevel?: Profile["activityLevel"];
  experienceLevel?: Profile["experienceLevel"];
  direction?: Profile["direction"];
  units?: Profile["units"];
  /** For a new plan: the same with every box as it read, changed here or not. */
  shown?: WizardBody;
}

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
 * Merge the body stats the person changed onto the stored profile. Shared by
 * plan creation and in-place plan edits so both reconcile the profile
 * identically. Storage stays metric — the wizard's `PlanFields` already convert
 * display→kg before we get here.
 */
export function mergeBodyIntoProfile(base: Profile, b: WizardBody): Profile {
  const weightKg = b.weightKg ?? (isGiven(base, "weightKg") ? undefined : b.weighedKg);
  const stats = (["age", "sex", "heightCm", "weightKg"] as const).filter((k) => (k === "weightKg" ? weightKg : b[k]) != null || base.given?.includes(k));
  return {
    ...base,
    given: stats,
    sex: b.sex ?? base.sex,
    heightCm: b.heightCm ?? base.heightCm,
    weightKg: weightKg ?? base.weightKg,
    ...(weightKg != null ? { placeholderStats: false } : {}),
    ...(b.weightKg != null ? { weightTypedAt: new Date().toISOString() } : {}),
    goalWeightKg: b.goalWeightKg ?? base.goalWeightKg,
    age: b.age ?? base.age,
    activityLevel: b.activityLevel ?? base.activityLevel,
    experienceLevel: b.experienceLevel ?? base.experienceLevel,
    direction: b.direction ?? base.direction,
    units: b.units ?? base.units,
  };
}

/** What a commit needs of the screen that saves. */
export interface CommitContext {
  currentProfile: Profile | null;
  currentGoals: Goals;
  /** What the wizard opened with of the safety check: the answers, and the
   *  questions still open. Null for none. Absent: as stored. */
  seen?: { safety?: Partial<SafetyIntake>; safetyOpen?: Plan["safetyOpen"] } | null;
}

const blankProfile = (): Profile => ({ ...DEFAULT_PROFILE, placeholderStats: true });

/** The profile as stored by now: another device may have changed it since the
 *  screen that saves was opened, or since the last save here. */
const storedProfile = async (otherwise: Profile | null): Promise<Profile> =>
  (await (await getRepository()).getProfile().catch(() => null)) ?? otherwise ?? blankProfile();

/** The profile to save with a new plan. None stored by now means everything was
 *  deleted on another device since the wizard opened: its boxes are all there is. */
async function profileWith(body: WizardBody, currentProfile: Profile | null): Promise<Profile> {
  const stored = await (await getRepository()).getProfile().catch(() => currentProfile);
  return stored || !body.shown ? mergeBodyIntoProfile(stored ?? currentProfile ?? blankProfile(), body) : mergeBodyIntoProfile(blankProfile(), body.shown);
}

/** The stored answers with those the person gave in the wizard. An age that was
 *  typed is an answer, also when it is in the same band. */
function answersGiven(stored: SafetyIntake | undefined, ctx: CommitContext, edited: SafetyIntake, body?: WizardBody): SafetyIntake {
  const seen = ctx.seen === undefined ? stored : ctx.seen?.safety;
  return changeAnswers(stored, seen ?? null, edited, Date.now(), body?.age != null ? ["ageBand"] : []);
}

/** `plan`, just saved, as it is stored: a save takes in what other devices saved. */
async function asSaved(plan: Plan): Promise<Plan> {
  const stored = await storedPlan(plan);
  return stored?.id === plan.id ? stored : plan;
}

/**
 * Persist a newly-created plan and reconcile the other two stores:
 *  - merge the wizard's body stats into the Profile (so Trends/BMI work and the
 *    user never re-enters height/weight in settings), and
 *  - project the plan's targets into stored Goals (so the diary rings match even
 *    on code paths that read Goals directly).
 */
export async function commitNewPlan(
  created: Plan,
  ctx: CommitContext & { body?: WizardBody },
): Promise<CommitResult> {
  const repo = await getRepository();
  // An answer given on another device since the wizard was opened goes along, and
  // what it rules out waits on the Plan tab.
  const safety = answersGiven(answersOn(await loadPlan()), ctx, created.safety, ctx.body);
  const plan: Plan = { ...created, safety, ...(requiresLoggingOnly(safety) ? { targets: { dailyCalories: null } } : {}) };
  await persist("your plan", repo.savePlan(plan));

  // ALWAYS persist a profile once a plan exists — never leave store.json.profile
  // null. A null profile makes the cog fall back to DEFAULT_PROFILE (and older
  // code could then cement those defaults), which reads as "my stats reverted to
  // default" after a reload. Fall back to the current profile, else DEFAULT.
  const profile: Profile = ctx.body ? await profileWith(ctx.body, ctx.currentProfile) : await storedProfile(ctx.currentProfile);
  await persist("your profile", repo.saveProfile(profile));

  const goals = targetsToGoals(plan, ctx.currentGoals);
  if (plan.targets?.dailyCalories != null) {
    await persist("your daily targets", repo.saveGoals(goals));
  }
  return { plan: await asSaved(plan), profile, goals };
}

/** Now, or just after `before` when that is later: a slow clock does not make what
 *  is said now the older (data/mergeStores.ts). */
function laterThan(before: string | undefined): string {
  const last = Date.parse(before ?? "");
  return new Date(Math.max(Date.now(), Number.isNaN(last) ? 0 : last + 1)).toISOString();
}

/** `plan` with what is still to be asked about its safety answers. Null: nothing. */
function withOpenAnswers(plan: Plan, open: Plan["safetyOpen"] | null): Plan {
  const { safetyOpen: _open, safetyAsked: _asked, ...rest } = plan;
  return { ...rest, ...(open ? { safetyOpen: open } : { safetyAsked: true }), safetyAskedAt: laterThan(plan.safetyAskedAt) };
}

/** One question of the safety check, by its name in data/mergeStores.ts (`repliesTo`). */
export type SafetyQuestion = "pregnant" | "cardiacFlag" | `injury:${string}`;

function withReply(safety: SafetyIntake, question: SafetyQuestion, yes: boolean): SafetyIntake {
  if (question === "pregnant" || question === "cardiacFlag") return { ...safety, [question]: yes };
  const region = question.slice("injury:".length);
  const others = (safety?.injuries ?? []).filter((id) => id !== region);
  return { ...safety, injuries: yes ? [...others, region] : others };
}

/** Put the answer to one question on the plan as stored now. `open` is what is
 *  still to be asked. */
export async function saveSafetyAnswer(
  seen: Plan,
  question: SafetyQuestion,
  yes: boolean,
  open?: Plan["safetyOpen"],
): Promise<Plan | null> {
  const plan = await storedPlan(seen);
  if (plan?.id !== seen.id) return plan;
  const stored = answersOn(plan);
  const safety = changeAnswers(stored, stored ?? null, withReply(plan.safety, question, yes), Date.now(), [question]);
  const next: Plan = withOpenAnswers({ ...plan, safety }, open);
  await persist("your answer", (await getRepository()).savePlan(next));
  return asSaved(next);
}

/** Change what the plan as stored now still has to be asked about. Null asks nothing more. */
export async function changeOpenAnswers(
  seen: Plan,
  change: (plan: Plan) => Promise<Plan["safetyOpen"] | null>,
): Promise<Plan | null> {
  const plan = await storedPlan(seen);
  if (plan?.id !== seen.id) return plan;
  const next: Plan = withOpenAnswers(plan, await change(plan));
  await persist("your plan", (await getRepository()).savePlan(next));
  return next;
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

export const PLAN_ARCHIVE_PATH = "plan-archive.json";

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

/** Save the daily targets someone typed. Null, with nothing saved, when the
 *  calories are under the floor: one saved before this was checked stays as it
 *  is until it is edited. */
export async function saveTypedTargets(plan: Plan, typed: Goals, profile: Profile | null): Promise<Plan | null> {
  if (typed.calories < floorFor(profile)) return null;
  return (await updatePlan(plan, { targets: goalsToTargets(typed) }, { currentGoals: typed })).plan;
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
 * workouts-only plan keeps whatever (null) target it had, and one whose safety
 * answers rule a target out gets none.
 */
export async function modifyPlanInPlace(
  plan: Plan,
  body: WizardBody,
  patch: PlanEdit,
  ctx: CommitContext,
): Promise<CommitResult> {
  const profile = mergeBodyIntoProfile(await storedProfile(ctx.currentProfile), body);
  const repo = await getRepository();
  await persist("your profile", repo.saveProfile(profile));

  const safety = patch.safety ? answersGiven(answersOn(plan), ctx, patch.safety, body) : plan.safety;
  const targets: PlanTargets = safety && requiresLoggingOnly(safety)
    ? { dailyCalories: null }
    : modeTracksFood(plan.mode)
      ? goalsToTargets(recommendGoals({ ...profile, weightKg: body.weightKg ?? body.weighedKg ?? profile.weightKg }))
      : plan.targets ?? { dailyCalories: null };

  // An injury they have not seen here waits for their OK (`ruledOutIn`).
  const { changes: _said, ...fitted } = refitPlan(plan, patch.safety ?? plan.safety);
  // They went through the answers with these questions open, or never asked.
  const open = JSON.stringify(plan.safetyOpen);
  const asked = patch.safety && (open ? open === JSON.stringify((ctx.seen === undefined ? plan : ctx.seen)?.safetyOpen) : !plan.safetyAsked);
  const { plan: next, goals } = await updatePlan(
    asked ? withOpenAnswers(plan, null) : plan,
    { ...patch, ...fitted, targets, safety },
    { currentGoals: ctx.currentGoals },
  );
  return { plan: await asSaved(next), profile, goals };
}

/**
 * The person's OK to what `ruledOutIn` found. Saves exactly the changes they
 * read (`said`): when the stored plan is another one by now, nothing is saved
 * and that plan comes back, to be looked at afresh.
 */
export async function fitPlanToSafety(seen: Plan, said: readonly string[]): Promise<Plan | null> {
  const plan = await storedPlan(seen);
  if (!plan || plan.id !== seen.id) return plan;
  const { changes, ...fitted } = refitPlan(plan, plan.safety);
  if (changes.length === 0 || changes.join("\n") !== said.join("\n")) return plan;
  const next: Plan = { ...plan, ...fitted };
  const repo = await getRepository();
  await persist("your plan", repo.savePlan(next));
  return next;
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
 * (possibly updated) plan for the caller to set in state. Throws, once the
 * person has been told, when the workout itself could not be saved.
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
  if (!(await persist("this workout", repo.saveWorkoutSession(session)))) throw new Error("The workout was not saved.");
  if (!plan?.program) return plan;

  const measuresBenchmark = Boolean(session.benchmarkId || session.benchmarkIds?.length);

  let program = plan.program;
  if (opts?.programWorkoutId) {
    program = setWorkoutDone(program, opts.programWorkoutId, true, session.completedAt);
  }
  if (measuresBenchmark) program = sizeToFirstResults(program, recordBenchmarkResult(program, session));

  const next: Plan = program === plan.program ? plan : { ...plan, program };
  if (next !== plan) {
    const saved = await persist("your plan", repo.savePlan(next));
    opts?.onSaved?.(next);
    if (!saved) return next;
  }
  return adapt(next, collecting);
}

/** Marks the workouts as due to be sized when `after` holds a benchmark's first result. */
function sizeToFirstResults(before: WorkoutProgram, after: WorkoutProgram): WorkoutProgram {
  const first = after.benchmarks.some((b, i) => b.baseline != null && before.benchmarks[i]?.baseline == null);
  return first ? { ...after, calibrationDue: true } : after;
}

/** The AI's turn after a save: sizing the workouts to a first result when that is
 *  due, else the periodic pass when enough workouts went by. */
async function adapt(plan: Plan, collecting: number): Promise<Plan | null> {
  const program = plan.program;
  // What the person's injuries rule out waits for their OK on the Plan tab.
  if (!program || ruledOutIn(plan)) return plan;
  if (program.calibrationDue) return calibrateIfDue(plan);
  const readAt = new Date().toISOString();
  const sessions = await trainingSessions(SESSION_LIMIT);
  if (!shouldAnalyze(plan, sessions)) return plan;
  // Feed the coach's memory of the user (stated dislikes/constraints + recent
  // reflections) into the program engine so adaptation honors their feedback.
  const adj = await analyzeRecent(program, sessions, await coachPreferences());
  // The pass counts even when it changed nothing, so the next one waits its turn.
  return applyPass(plan, adj, { analysisCursor: sessions.length, analyzedAt: readAt }, collecting);
}

let calibrating: Promise<Plan | null> | null = null;

/**
 * Benchmark-first: the first results set the baselines, so the provisional
 * workouts are tuned to them. The plan carries that it is due until it is done,
 * so closing the app in between only puts it off to the next open.
 */
export function calibrateIfDue(plan: Plan): Promise<Plan | null> {
  const program = plan.program;
  if (!program?.calibrationDue || ruledOutIn(plan)) return Promise.resolve(plan);
  const collecting = healthConsentGeneration();
  calibrating ??= (async () => {
    const sessions = await trainingSessions(SESSION_LIMIT);
    const adj = await calibrateToBenchmark(program, sessions, await coachPreferences());
    return adj ? applyPass(plan, adj, { calibrationDue: undefined }, collecting) : storedPlan(plan);
  })().finally(() => {
    calibrating = null;
  });
  return calibrating;
}

/** Put what the AI answered about `seen` on the plan as it is stored by now, with
 *  `mark`. Workouts changed meanwhile are left alone. */
async function applyPass(
  seen: Plan,
  adj: PlanAdjustment | null,
  mark: Partial<WorkoutProgram>,
  collecting: number,
): Promise<Plan | null> {
  if (!stillCollecting(collecting)) return seen;
  const current = await storedPlan(seen);
  if (current?.id !== seen.id || !current.program || !seen.program) return current;
  const adjusted = adj && sameWork(current.program, seen.program) ? adjustPlan(current, adj).program : null;
  const adapted: Plan = { ...current, program: { ...(adjusted ?? current.program), ...mark } };
  const repo = await getRepository();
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

let starting: { planId: string; done: Promise<Plan | null> } | null = null;

/** The next group of this plan being written right now, if it is: leaving the Plan
 *  tab does not stop it, and coming back must not write (and pay for) another. */
export function nextGroupUnderway(planId: string | undefined): Promise<Plan | null> | null {
  return starting && starting.planId === planId ? starting.done : null;
}

/** Advance to the next group (generating it when needed) and persist. The next
 *  group's progression is shaped by recorded stats AND the coach's memory of the
 *  user's feedback/preferences. */
export function startNextGroup(plan: Plan): Promise<Plan | null> {
  // What the person's injuries rule out is not copied on.
  if (ruledOutIn(plan)) return Promise.resolve(plan);
  const underway = nextGroupUnderway(plan.id);
  if (underway) return underway;
  const mine = {
    planId: plan.id,
    done: writeNextGroup(plan).finally(() => {
      if (starting === mine) starting = null;
    }),
  };
  starting = mine;
  return mine.done;
}

async function writeNextGroup(plan: Plan): Promise<Plan | null> {
  // A group built from an answer that lands after consent to keep health data
  // was withdrawn is not saved (ConjureOS #1163).
  const collecting = healthConsentGeneration();
  const repo = await getRepository();
  const sessions = await trainingSessions(SESSION_LIMIT);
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
  /** How tall they told the coach they are, in CENTIMETRES. The goal weight is
   *  checked against it, and it is not kept: the agreement to keep health data
   *  does not name it. */
  heightCm?: number;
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
 *  null when nothing changed, and what was and was not done, in plain words. */
export interface CoachChangeResult {
  plan: Plan | null;
  /** Each thing that changed (plan/whatChanged.ts). */
  done: string[];
  notDone: string[];
}

const nothingDone = (...notDone: string[]): CoachChangeResult => ({ plan: null, done: [], notDone });

/** Said when a daily calorie target is under the lowest one the app sets itself. */
export const underFloorLine = (floor: number): string =>
  `The lowest this app sets is ${floor.toLocaleString()} calories a day. For less, talk to a doctor or dietitian first.`;

/** The floor for this person. A sex nobody gave counts as unknown. */
export const floorFor = (profile: Profile | null): number =>
  kcalFloor(profile?.placeholderStats ? undefined : profile?.sex);

const PLAN_GONE = "That plan is no longer the one you are on.";

/**
 * Apply a coach-proposed PLAN-LEVEL change (goal weight, daily calories, end
 * date) to the plan and profile as they are stored now — the confirmation-gated
 * counterpart to program tweaks. Persists the profile (for goal weight, which
 * also recomputes the calorie target) and the plan/goals.
 *
 * A goal below the weight now is only set where it can be checked that neither
 * is below the healthy range (ConjureOS bug hunt D11, SW1), and never when the
 * safety answers call for logging only. The wizard does not ask how tall someone
 * is, so the coach asks.
 */
export async function applyCoachPlanChange(
  seen: Plan | null,
  seenProfile: Profile | null,
  goals: Goals,
  change: CoachPlanChange,
): Promise<CoachChangeResult> {
  if (!seen) return nothingDone("You have no plan yet.");
  const repo = await getRepository();
  const plan = await storedPlan(seen);
  if (plan?.id !== seen.id) return nothingDone(PLAN_GONE);
  const profile = (await repo.getProfile().catch(() => null)) ?? seenProfile;
  let nextProfile = profile;
  const patch: PlanPatch = {};
  const notDone: string[] = [];

  if (change.goalWeightKg != null && Number.isFinite(change.goalWeightKg)) {
    const gw = Math.round(clamp(change.goalWeightKg, 25, 400) * 10) / 10;
    const weights = await repo.listWeights().catch(() => []);
    const now = latestWeightKg(weights, profile) ?? undefined;
    const direction = deriveDirection(now, gw);
    // Any goal under the weight now, a little under too: `direction` calls that
    // staying, and it could be asked for again and again.
    const lower = now != null && gw < Math.round(now * 10) / 10;
    const gated = (plan.safety != null && requiresLoggingOnly(plan.safety)) || saysPregnant(plan);
    // The taller of the one they told the coach and the one they gave before: the
    // range starts at a higher weight for it.
    const told = change.heightCm != null && change.heightCm >= 90 && change.heightCm <= 250 ? change.heightCm : undefined;
    const heightCm = Math.max(told ?? 0, isGiven(profile, "heightCm") ? profile!.heightCm : 0) || undefined;
    if (!profile || isAssumedWeight(weights, profile)) {
      notDone.push("There is no weight for you yet to set a goal against.");
    } else if (lower && gated) {
      notDone.push(GATED_LOSS_LINE);
    } else if (lower && rulesOutWeightLoss({ direction: "lose", heightCm, weightKg: now, goalWeightKg: gw })) {
      notDone.push(LOW_WEIGHT_LINE);
    } else if (profile.goalWeightKg === gw) {
      notDone.push(`Your goal weight is already ${fmtWeight(gw, profile.units)}.`);
    } else if (lower && heightCm == null) {
      notDone.push("A goal to lose weight needs your height first. Tell the coach how tall you are.");
    } else {
      nextProfile = { ...profile, goalWeightKg: gw, direction };
      await persist("your profile", repo.saveProfile(nextProfile));
      if (planTracksFood(plan)) patch.targets = goalsToTargets(recommendGoals(nextProfile));
    }
  }
  if (change.dailyCalories != null && Number.isFinite(change.dailyCalories)) {
    const cal = clamp(Math.round(change.dailyCalories), 0, 10000);
    const floor = floorFor(profile);
    if (!planTracksFood(plan)) {
      notDone.push("Your plan has no calorie target.");
    } else if (cal < floor) {
      notDone.push(underFloorLine(floor));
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

  if (Object.keys(patch).length === 0 && nextProfile === profile) return nothingDone(...notDone);
  const { plan: next } = await updatePlan(plan, patch, { currentGoals: goals });
  const done = planChanges({ plan, profile }, { plan: next, profile: nextProfile });
  return { plan: next, done, notDone };
}

/**
 * Apply a program change the coach worked out from `seen` to the plan as it is
 * stored now, under the same checks as the adaptation engine (`adjustPlan`).
 * Workouts or targets changed since then are left alone.
 */
export async function applyCoachAdjustment(seen: Plan | null, adj: PlanAdjustment): Promise<CoachChangeResult> {
  if (!seen) return nothingDone("You have no plan yet.");
  const current = await storedPlan(seen);
  if (current?.id !== seen.id) return nothingDone(PLAN_GONE);
  if (seen.program && current.program && !sameWork(seen.program, current.program)) {
    return nothingDone("Your workouts changed while this was being worked out, so they were left as they are.");
  }
  const { program, notDone } = adjustPlan(current, adj);
  if (!program || !current.program) return nothingDone(...notDone);
  const profile = await (await getRepository()).getProfile().catch(() => null);
  const done = programChanges(current.program, program, profile?.units ?? "metric");
  return { plan: await saveProgram(current, program), done, notDone };
}

/** One manually-entered benchmark result: the Benchmark id + the value in the
 *  benchmark's STORAGE metric (reps / kg / seconds / km). */
export interface ManualBenchmarkEntry {
  benchmarkId: string;
  value: number;
}

/**
 * Record an evaluation's results WITHOUT running the workout: an experienced
 * lifter often already knows their numbers. They go on the benchmarks and check
 * the evaluation off its group, and the workouts are sized to them like after a
 * test. No workout is saved: nobody trained (bug hunt D8 L10).
 */
export async function recordManualBenchmarkEntry(
  plan: Plan,
  programWorkoutId: string,
  entries: ManualBenchmarkEntry[],
  onSaved?: (plan: Plan) => void,
): Promise<Plan | null> {
  if (!plan.program) return plan;
  const collecting = healthConsentGeneration();
  const at = new Date().toISOString();
  const known = recordKnownResults(plan.program, new Map(entries.map((e) => [e.benchmarkId, e.value])), at);
  if (known === plan.program) return plan;
  const program = sizeToFirstResults(plan.program, setWorkoutDone(known, programWorkoutId, true, at));
  const next: Plan = { ...plan, program };
  const repo = await getRepository();
  const saved = await persist("your plan", repo.savePlan(next));
  onSaved?.(next);
  return saved && program.calibrationDue ? adapt(next, collecting) : next;
}
