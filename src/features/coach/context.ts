/**
 * Coach context assembly — one compact snapshot of everything the coach may
 * reason about: what the person told the app about their safety, the active
 * plan, recent food days vs goal (when food is tracked), weight trend,
 * recent workout sessions, check-in history, archived (past) plans, and the
 * coach's own memory. Built once per surface and shared by every coach call
 * in that surface so the prompts stay consistent.
 */

import type { DailyCheckoff, DiaryEntry, Goals, Plan, Profile, WeightEntry, WorkoutSession } from "../../types";
import { DEFAULT_GOALS } from "../../types";
import { getRepository } from "../../data/repository";
import { readJson } from "../../bridge/vfs";
import { buildDayView, shiftDate, todayISO } from "../diary";
import { normalizeExerciseKey } from "../explainers/normalizeKey";
import { summarize, trainingSessions } from "../workoutHistory";
import { describeBenchmark } from "../plan/analyze";
import { PLAN_ARCHIVE_PATH, targetsToGoals } from "../plan/planService";
import { droppedAnswers, type DroppedAnswers } from "../plan/droppedAnswers";
import { ruledOutIn } from "../plan/refit";
import { NUTRITION_ENABLED } from "../flags";
import { deriveDirection } from "../goals";
import { isAssumedWeight, latestWeightKg } from "../calories";
import { isGiven } from "../profile";
import { belowHealthyWeight, rulesOutWeightLoss } from "../safety/intakeGate";
import { INJURY_REGIONS, injuryName, movementsExcludedFor } from "../safety/injuryExclusions";
import { loadMemory } from "./memory";
import type { CoachContext } from "./model";

const FOOD_DAYS = 7;
const SESSION_WINDOW = 8;

/**
 * Assemble everything the coach is allowed to know: active plan, profile,
 * goals, recent weigh-ins, recent sessions, its own memory, and archived
 * plans. Every read is individually fault-tolerant — a missing or failing
 * store degrades that slice to a default rather than failing the whole turn,
 * so the coach still answers with partial context.
 */
export async function buildCoachContext(): Promise<CoachContext> {
  const repo = await getRepository();
  const today = todayISO();

  const [plan, profile, storedGoals, weights, sessions, memory, archived] = await Promise.all([
    repo.getPlan().catch(() => null),
    repo.getProfile().catch(() => null),
    repo.getGoals().catch(() => ({ ...DEFAULT_GOALS })),
    repo.listWeights().catch(() => [] as WeightEntry[]),
    trainingSessions(SESSION_WINDOW),
    loadMemory(),
    readJson<Plan[]>(PLAN_ARCHIVE_PATH, []),
  ]);
  const goals = targetsToGoals(plan, storedGoals);
  const open = plan && (await droppedAnswers(plan));

  // Last N calendar days of food, oldest first, with the day's check-off.
  const days: string[] = [];
  for (let i = FOOD_DAYS - 1; i >= 0; i--) days.push(shiftDate(today, -i));
  const [diaryDays, dayLogs] = await Promise.all([
    NUTRITION_ENABLED ? Promise.all(days.map((d) => repo.listDiary(d).catch(() => []))) : [],
    Promise.all(days.map((d) => repo.getDayLog(d).catch(() => null))),
  ]);

  const rendered = render({ plan, open, profile, goals, weights, sessions, archived, days, diaryDays, dayLogs, today });
  return { plan, profile, goals, memory, rendered };
}

/**
 * What the person told the app about their safety, for the coach: the injuries
 * with the movements to avoid, and, for someone the app itself gives no
 * workouts to (safety/intakeGate.ts), that the coach must not either. Without a plan there are no answers: it is told to ask.
 */
function renderSafety(plan: Plan | null, profile: Profile | null): string[] {
  const s = plan?.safety;
  if (!s && !(profile && profile.age < 18))
    return [
      "SAFETY: the app has no answers from them about injuries, pregnancy or a heart condition. Ask before you suggest any exercise.",
    ];
  const why: string[] = [];
  if (s?.ageBand === "under_18" || (profile && profile.age < 18)) why.push("they are under 18");
  if (s?.pregnant) why.push("they are pregnant or recently postpartum");
  if (s?.cardiacFlag) why.push("they have a heart condition, or a doctor told them to be careful with exercise");
  const lines: string[] = [];
  if (why.length)
    lines.push(
      `  Do NOT prescribe exercise of any kind to this person, even if they ask: ${why.join("; ")}. The app gives them no workouts for the same reason. Say why, kindly, and point them to their doctor.`,
    );
  for (const id of s?.injuries ?? []) {
    const label = INJURY_REGIONS.find((r) => r.id === id)?.label ?? id;
    lines.push(`  Injury: ${label}. Never suggest: ${movementsExcludedFor([id]).join(", ") || "anything that loads it"}.`);
  }
  return lines.length ? ["SAFETY, as they told the app:", ...lines] : [];
}

/**
 * What the coach must leave alone about their weight (ConjureOS bug hunt D11,
 * SW1), and whether the app knows how tall they are: only a profile from an older
 * version has it. The coach is told what not to do, never why: the agreement
 * does not name their height.
 */
function renderWeightRule(profile: Profile | null, weights: WeightEntry[]): string[] {
  if (!isGiven(profile, "heightCm")) return ["The app does not know how tall they are."];
  if (isAssumedWeight(weights, profile)) return [];
  const { heightCm, goalWeightKg } = profile!;
  const weightKg = latestWeightKg(weights, profile) ?? undefined;
  if (belowHealthyWeight(weightKg, heightCm))
    return [
      "SAFETY: do not help them lose weight or eat less, and set no goal weight below their weight, whatever they ask. Say kindly that they should talk to a doctor or dietitian first.",
    ];
  if (rulesOutWeightLoss({ direction: deriveDirection(weightKg, goalWeightKg), heightCm, weightKg, goalWeightKg }))
    return [
      "SAFETY: do not work towards the goal weight they have now, whatever they ask. Say kindly that they should talk to a doctor or dietitian first. A higher goal weight can be set.",
    ];
  return [];
}

function render(x: {
  plan: Plan | null;
  /** Safety answers a past plan had that the Plan tab still asks about. */
  open: DroppedAnswers | null;
  profile: Profile | null;
  goals: Goals;
  weights: WeightEntry[];
  sessions: WorkoutSession[];
  archived: Plan[];
  days: string[];
  diaryDays: DiaryEntry[][];
  dayLogs: (DailyCheckoff | null)[];
  today: string;
}): string {
  const lines: string[] = [];
  lines.push(`Today: ${x.today}.`);
  lines.push(...renderSafety(x.plan, x.profile));
  lines.push(...renderWeightRule(x.profile, x.weights));
  if (x.open) {
    const had = [
      ...x.open.injuries.map((id) => `an injury (${injuryName(id)})`),
      ...(x.open.pregnant ? ["that they were pregnant or recently postpartum"] : []),
      ...(x.open.cardiacFlag ? ["a heart condition, or a doctor telling them to be careful with exercise"] : []),
    ];
    lines.push(
      `SAFETY, not answered yet: ${x.open.told ? "they told you something that sounded like" : "an earlier plan had"} ${had.join(", ")}. The Plan tab asks whether that is still so. Ask them before you suggest any exercise, and send them to the Plan tab to answer.`,
    );
  }
  const ruledOut = ruledOutIn(x.plan);
  if (ruledOut?.noWorkouts)
    lines.push(
      "Their plan still has workouts from before they gave those answers. The Plan tab asks them to build it again in Edit plan, without workouts, and none can be started until then. Propose no change to the plan: send them to the Plan tab.",
    );
  else if (ruledOut)
    lines.push(
      `Their plan still holds movements their injuries rule out. The Plan tab lists what replaces them (${ruledOut.changes.join(" ")}) and waits for their OK. Until then no change to the plan can be made: propose none, and send them to the Plan tab.`,
    );

  if (x.plan) {
    const p = x.plan;
    lines.push(
      `Active plan: ${p.mode}, ${p.startDate} → ${p.endDate}. Goals: ${p.goals.map((g) => g.label).join("; ")}.`,
    );
    if (NUTRITION_ENABLED && p.targets?.dailyCalories != null) lines.push(`Daily calorie target: ${p.targets.dailyCalories}.`);
    const prog = p.program;
    if (prog) {
      lines.push(`Program workouts: ${prog.workouts.map((w) => w.workout.name).join(", ")}.`);
      const keys = new Set<string>();
      for (const pw of prog.workouts)
        for (const ex of pw.workout.exercises) keys.add(normalizeExerciseKey(ex.name));
      if (keys.size)
        lines.push(`Program exercise keys (for plan adjustments, use these exactly): ${[...keys].join(", ")}.`);
      for (const b of prog.benchmarks) lines.push(`Benchmark ${describeBenchmark(b)}`);
    }
  } else {
    lines.push("No active plan (logging only right now).");
  }

  // Food: last week vs goal, one line per day with data.
  const foodLines: string[] = [];
  x.days.forEach((d, i) => {
    const entries = x.diaryDays[i] ?? [];
    if (entries.length === 0) return;
    const total = buildDayView(d, entries).total;
    foodLines.push(`  ${d}: ${total.calories} kcal (goal ${x.goals.calories}), ${total.protein}g protein`);
  });
  if (NUTRITION_ENABLED) lines.push(foodLines.length ? `Food, last ${FOOD_DAYS} days:\n${foodLines.join("\n")}` : "No food logged this week.");

  if (x.weights.length) {
    const recent = x.weights.slice(0, 5);
    const newest = recent[0]!;
    const oldest = x.weights[x.weights.length - 1]!;
    lines.push(
      `Weight: ${newest.weightKg} kg on ${newest.date} (was ${oldest.weightKg} kg on ${oldest.date}).`,
    );
  }

  if (x.sessions.length) {
    const sLines = x.sessions.map((s) => {
      if (s.cardio)
        return `  ${s.date}: cardio ${s.cardio.distanceKm.toFixed(2)} km in ${Math.round(s.cardio.durationSec / 60)} min`;
      const st = summarize(s.byExercise ?? []);
      const rpes = (s.byExercise ?? []).flatMap((e) => e.sets.map((set) => set.rpe)).filter((v): v is number => v != null);
      const rpe = rpes.length ? `, avg RPE ${(rpes.reduce((a, b) => a + b, 0) / rpes.length).toFixed(1)}` : "";
      return `  ${s.date}: ${st.totalSets} sets, ${st.totalReps} reps, ${Math.round(st.totalVolumeKg)} kg volume${rpe}`;
    });
    lines.push(`Recent workouts (newest first):\n${sLines.join("\n")}`);
  } else {
    lines.push("No workouts recorded yet.");
  }

  const checkins = x.dayLogs
    .filter((l): l is DailyCheckoff => Boolean(l?.checkin))
    .map((l) => `  ${l.date}: ${l.checkin!.answers.map((a) => `${a.question} → ${a.answer}`).join(" · ")}`);
  if (checkins.length) lines.push(`Recent day check-ins:\n${checkins.join("\n")}`);

  if (x.archived.length) {
    const past = x.archived
      .slice(0, 3)
      .map((p) => `  ${p.startDate} → ${p.endDate} (${p.mode}): ${p.goals.slice(0, 3).map((g) => g.label).join("; ")}`);
    lines.push(`Past plans (archived):\n${past.join("\n")}`);
  }

  return lines.join("\n");
}

/** The memory block appended to every coach prompt (kept separate from the
 *  history so prompts can order them consistently). */
export function renderMemory(ctx: CoachContext): string {
  const m = ctx.memory;
  const lines: string[] = [];
  if (m.summary) lines.push(`Running summary: ${m.summary}`);
  if (m.notes.length) lines.push(`Notes to remember:\n${m.notes.map((n) => `  - ${n}`).join("\n")}`);
  const ev = m.events.slice(0, 10);
  if (ev.length) lines.push(`Recent events:\n${ev.map((e) => `  ${e.at.slice(0, 10)} [${e.kind}] ${e.text}`).join("\n")}`);
  const met = m.metrics.slice(0, 14);
  if (met.length) lines.push(`Recent check-in metrics (1–5):\n${met.map((v) => `  ${v.date} ${v.key}=${v.value}`).join("\n")}`);
  return lines.length ? lines.join("\n") : "(no coach memory yet)";
}
