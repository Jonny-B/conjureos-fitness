/**
 * Post-workout adaptation engine (W5) — the AI half of the adaptive loop.
 *
 * Periodically (every N logged sessions) we summarize recent actuals — slow
 * sets, RPE, and benchmark stagnation — and ask the model for a SMALL, bounded
 * adjustment to the program (rep/weight/rest tweaks, a movement swap, a
 * benchmark target nudge, or a deload). The adjustment is applied to a COPY of
 * the program and re-validated against the exact same safety rails a generated
 * program clears; if anything fails to parse or validate, we make NO change —
 * a valid plan is never degraded by a bad adaptation.
 *
 * Mirrors generate.ts (one `complete` call, extract-json, strict parse) and is
 * deterministic in its trigger (workouts since the last pass, no scheduler).
 */

import type { Plan, WorkoutProgram, WorkoutSession } from "../../types";
import { extractJson } from "../../bridge/ai";
import { completeUnderAgreement } from "../aiGate";
import { normalizeExerciseKey } from "../explainers/normalizeKey";
import { lowerIsBetter } from "./program";
import { ruledOutIn } from "./refit";
import { validateProgram } from "./validate";
import { clamp } from "../num";
import { fmtLift } from "../units";

/** How many new sessions between adaptation passes. */
export const ANALYSIS_INTERVAL = 3;
/** How many recent sessions to summarize for the model. */
const RECENT_WINDOW = 6;
/** The most workouts read back when counting and summarizing. */
export const SESSION_LIMIT = 200;

type ChangeOp = "setReps" | "setWeight" | "setRest" | "swap";

interface ProgramChange {
  op: ChangeOp;
  /** Normalized key of the exercise to change. */
  exerciseKey: string;
  reps?: number;
  weightKg?: number;
  restSec?: number;
  /** New movement name for a swap. */
  toName?: string;
}

/** A bounded, validated change to an existing program — the only shape the
 *  adaptation loop will apply. Capped at 4 changes by the parser. */
export interface PlanAdjustment {
  /** One-line human summary of what changed and why. */
  summary: string;
  changes: ProgramChange[];
  /** Lighten the load this cycle (recovery). */
  deload?: boolean;
  /** Add to (or subtract from) one benchmark's target. */
  benchmarkTargetDelta?: number;
  /** Which benchmark `benchmarkTargetDelta` moves; optional when there is only one. */
  benchmarkKey?: string;
}

/**
 * The adjustment JSON (about 1,000 tokens) plus room to think: the capable
 * tier thinks before it answers, and thinking counts toward the cap
 * (conjureos-fitness#89, `CAPABLE_MIN_MAX_TOKENS` in bridge/ai.ts).
 */
const ADJUST_MAX_TOKENS = 4000;

const SYSTEM = `You are a wellness coach adjusting an existing workout program from recent performance data. You are NOT a doctor.
Return ONLY a JSON object describing a SMALL, safe adjustment:
  { "summary": string,
    "deload"?: boolean,
    "benchmarkKey"?: string,
    "benchmarkTargetDelta"?: number,
    "changes": [ { "op": "setReps"|"setWeight"|"setRest"|"swap", "exerciseKey": string, "reps"?: number, "weightKg"?: number, "restSec"?: number, "toName"?: string } ] }
Rules:
- Make at most 4 changes. Prefer the smallest nudge that helps.
- If sets were fast/easy or RPE was low and the benchmark is progressing, add a little (a rep, a small weight bump, or a slightly harder benchmark target).
- If sets were slow, RPE was high, or the benchmark has stalled/regressed, ease off (fewer reps, less weight, more rest) or set "deload": true; you may make a benchmark target easier.
- "benchmarkTargetDelta" moves ONE target, in that benchmark's own unit; name it in "benchmarkKey", using a benchmark key listed in the data. Where lower is better, a negative number makes the target harder.
- "exerciseKey" MUST be one of the keys listed in the data. Never invent an exercise. A "swap" keeps the same body area and stays equipment-light.
- If the user's preferences/feedback are listed, HONOR them — e.g. swap away a movement they dislike, respect a niggle/constraint, ease off what they said felt brutal.
- weightKg is in kilograms. Keep everything beginner-safe.
- Output ONLY the JSON. No prose, no markdown fences.`;

const CALIBRATION_SYSTEM = `You are a strength coach CALIBRATING a provisional workout program to a user's JUST-MEASURED benchmark results. You are NOT a doctor.
Their benchmark results are in, so you now know their real capacity; the prescribed working sets were placeholders. Return ONLY a JSON object describing the adjustment:
  { "summary": string,
    "deload"?: boolean,
    "benchmarkKey"?: string,
    "benchmarkTargetDelta"?: number,
    "changes": [ { "op": "setReps"|"setWeight"|"setRest"|"swap", "exerciseKey": string, "reps"?: number, "weightKg"?: number, "restSec"?: number, "toName"?: string } ] }
Rules:
- Scale the working sets to their measured level: training reps/weights that fit the capacity the benchmark just revealed (e.g. work sets well below a max-rep effort so they can complete the prescription).
- Up to 4 changes — spend them on the exercises that most need calibrating. Use ONLY the exerciseKeys listed in the data; never invent one.
- Only change a benchmark target if the measured baseline makes it clearly wrong. "benchmarkTargetDelta" moves ONE target, in that benchmark's own unit; name it in "benchmarkKey", using a benchmark key listed in the data.
- If the user's preferences/feedback are listed, honor them (swap disliked movements, respect constraints).
- Keep everything safe and realistic. Output ONLY the JSON. No prose, no markdown fences.`;

const OPS = new Set<ChangeOp>(["setReps", "setWeight", "setRest", "swap"]);
const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
};

/**
 * Parse + validate a model reply into a {@link PlanAdjustment}, or null when
 * it isn't usable. Fails CLOSED: unknown ops and unparseable numbers are
 * dropped, the change list is capped, and a null return leaves the program
 * untouched — a bad generation must never silently rewrite someone's plan.
 */
export function parseAdjustment(raw: string): PlanAdjustment | null {
  let json: unknown;
  try {
    json = JSON.parse(extractJson(raw));
  } catch {
    return null;
  }
  if (!json || typeof json !== "object") return null;
  const o = json as Record<string, unknown>;
  const rawChanges = Array.isArray(o.changes) ? o.changes : [];
  const changes: ProgramChange[] = [];
  for (const c of rawChanges.slice(0, 4)) {
    if (!c || typeof c !== "object") continue;
    const co = c as Record<string, unknown>;
    if (!OPS.has(co.op as ChangeOp)) continue;
    const exerciseKey = typeof co.exerciseKey === "string" ? normalizeExerciseKey(co.exerciseKey) : "";
    if (!exerciseKey) continue;
    const change: ProgramChange = { op: co.op as ChangeOp, exerciseKey };
    if (co.reps != null) change.reps = num(co.reps);
    if (co.weightKg != null) change.weightKg = num(co.weightKg);
    if (co.restSec != null) change.restSec = num(co.restSec);
    if (typeof co.toName === "string") change.toName = co.toName.trim().slice(0, 80);
    changes.push(change);
  }
  const delta = num(o.benchmarkTargetDelta);
  return {
    summary: (typeof o.summary === "string" && o.summary.trim().slice(0, 200)) || "A small change to your workouts",
    changes,
    ...(o.deload === true ? { deload: true } : {}),
    ...(delta != null && delta !== 0 ? { benchmarkTargetDelta: delta } : {}),
    ...(typeof o.benchmarkKey === "string" && o.benchmarkKey.trim() ? { benchmarkKey: o.benchmarkKey.trim() } : {}),
  };
}


/**
 * Apply a parsed adjustment to a COPY of the program. Pure — never mutates the
 * input. Unknown exercise keys are ignored; the benchmark movement can't be
 * swapped away (that would break the loop).
 */
export function applyAdjustment(program: WorkoutProgram, adj: PlanAdjustment): WorkoutProgram {
  const benchKeys = new Set(program.benchmarks.map((b) => b.exerciseKey));

  const workouts = program.workouts.map((pw) => {
    const exercises = pw.workout.exercises.map((ex) => {
      const key = normalizeExerciseKey(ex.name);
      const applicable = adj.changes.filter((c) => c.exerciseKey === key);
      if (applicable.length === 0 && !adj.deload) return ex;
      let sets = ex.sets.map((s) => ({ ...s }));
      let name = ex.name;
      for (const c of applicable) {
        if (c.op === "setReps" && c.reps != null) {
          const r = clamp(Math.round(c.reps), 1, 100);
          sets = sets.map((s) => (s.reps != null ? { ...s, reps: r } : s));
        } else if (c.op === "setWeight" && c.weightKg != null) {
          const w = clamp(c.weightKg, 0, 500);
          sets = sets.map((s) => ({ ...s, weightKg: w > 0 ? w : undefined }));
        } else if (c.op === "setRest" && c.restSec != null) {
          const rest = clamp(Math.round(c.restSec), 0, 600);
          sets = sets.map((s) => ({ ...s, restSec: rest }));
        } else if (c.op === "swap" && c.toName && !benchKeys.has(key)) {
          name = c.toName;
        }
      }
      // Deload: shave ~10% off any loaded set (recovery week).
      if (adj.deload) {
        sets = sets.map((s) =>
          s.weightKg != null ? { ...s, weightKg: Math.round(s.weightKg * 0.9 * 10) / 10 } : s,
        );
      }
      return { ...ex, name, sets };
    });
    return { ...pw, workout: { ...pw.workout, exercises } };
  });

  // Benchmark target nudge — keep it positive; preserve baseline/history.
  const moved = adj.benchmarkTargetDelta != null ? targetMoved(program, adj) : undefined;
  const benchmarks = moved
    ? program.benchmarks.map((b) =>
        b === moved ? { ...b, target: Math.max(0.1, Math.round((b.target + adj.benchmarkTargetDelta!) * 10) / 10) } : b,
      )
    : program.benchmarks;

  return { ...program, workouts, benchmarks };
}

/** The benchmark a target change is about, or undefined when it does not say. */
function targetMoved(program: WorkoutProgram, adj: PlanAdjustment): WorkoutProgram["benchmarks"][number] | undefined {
  if (adj.benchmarkKey != null) {
    const key = normalizeExerciseKey(adj.benchmarkKey);
    return program.benchmarks.find((b) => b.exerciseKey === key);
  }
  return program.benchmarks.length === 1 ? program.benchmarks[0] : undefined;
}

/** What an adjustment came to: the new program, or null when nothing moved. */
export interface AdjustedPlan {
  program: WorkoutProgram | null;
  /** Each part that could not be done, as a sentence for the person. */
  notDone: string[];
}

/** What a person would call the exercise behind a key. */
function nameOf(program: WorkoutProgram, key: string): string | undefined {
  for (const pw of program.workouts)
    for (const ex of pw.workout.exercises) if (normalizeExerciseKey(ex.name) === key) return ex.name;
  return undefined;
}

const aboutInjury = (reason: string) => reason.endsWith("conflicts with a declared injury");

function whyNot(program: WorkoutProgram, part: PlanAdjustment): string {
  if (part.deload) return "There is no added weight in your program to ease off.";
  const c = part.changes[0];
  if (!c) return "It was not clear which benchmark target to move.";
  const name = nameOf(program, c.exerciseKey);
  if (!name) return `"${c.exerciseKey}" is not in your program.`;
  if (c.op === "swap" && program.benchmarks.some((b) => b.exerciseKey === c.exerciseKey))
    return `${name} is one of your benchmarks, so it can't be swapped out.`;
  return `That change makes no difference to ${name}.`;
}

/**
 * Apply an adjustment to a plan's program under the plan's own safety checks,
 * and say what could not be done. The program comes back only when it is
 * different from the one that went in.
 */
export function adjustPlan(plan: Plan, adj: PlanAdjustment): AdjustedPlan {
  const program = plan.program;
  if (!program) return { program: null, notDone: ["Your plan has no workout program."] };
  if (ruledOutIn(plan)?.noWorkouts)
    return { program: null, notDone: ["With your safety answers your plan has to change first. The Plan tab says how."] };
  const before = JSON.stringify(program);
  const parts: PlanAdjustment[] = [
    ...adj.changes.map((c) => ({ summary: "", changes: [c] })),
    ...(adj.deload ? [{ summary: "", changes: [], deload: true }] : []),
    ...(adj.benchmarkTargetDelta != null
      ? [{ summary: "", changes: [], benchmarkTargetDelta: adj.benchmarkTargetDelta, benchmarkKey: adj.benchmarkKey }]
      : []),
  ];
  const notDone = parts
    .filter((part) => JSON.stringify(applyAdjustment(program, part)) === before)
    .map((part) => whyNot(program, part));
  const next = applyAdjustment(program, adj);
  if (JSON.stringify(next) === before) return { program: null, notDone };

  // Only what this change brings in counts, so a program saved before a check was
  // tightened can still be adjusted. Not for an injury: that waits for the
  // person's OK on the Plan tab, unless this very change takes it out.
  const injuries = plan.safety?.injuries ?? [];
  const had = new Set(validateProgram(program, plan.mode, injuries));
  const wrong = validateProgram(next, plan.mode, injuries).filter((r) => aboutInjury(r) || !had.has(r));
  if (wrong.length > 0) {
    return {
      program: null,
      notDone: [
        !wrong.some(aboutInjury)
          ? "That change did not pass the app's safety checks."
          : [...had].some(aboutInjury)
            ? "Your plan has something your injuries rule out. Open the Plan tab and OK the change there first."
            : "That would load an injury you told the app about.",
      ],
    };
  }
  return { program: next, notDone };
}

/** One benchmark as the model reads it: its key, direction and history. */
export function describeBenchmark(b: WorkoutProgram["benchmarks"][number]): string {
  const hist = b.history.map((h) => h.value);
  const direction = lowerIsBetter(b) ? "lower is better" : "higher is better";
  return `${b.name} (key ${b.exerciseKey}), metric ${b.metric}, unit ${b.unit}, baseline ${b.baseline ?? "unset"}, target ${b.target} (${direction}). History: ${hist.length ? hist.join(" -> ") : "none yet"}.`;
}

function fmtSet(s: { reps?: number; weightKg?: number; durationSec?: number; rpe?: number; startedAt: string; completedAt: string }): string {
  const parts: string[] = [];
  if (s.reps != null) parts.push(`${s.reps} reps`);
  if (s.weightKg != null) parts.push(fmtLift(s.weightKg, "metric"));
  if (s.durationSec != null) parts.push(`${s.durationSec}s`);
  const elapsed = (Date.parse(s.completedAt) - Date.parse(s.startedAt)) / 1000;
  if (Number.isFinite(elapsed) && elapsed > 0) parts.push(`took ${Math.round(elapsed)}s`);
  if (s.rpe != null) parts.push(`RPE ${s.rpe}`);
  return parts.join(", ");
}

/**
 * Summarize the program + recent actuals + benchmark trend for the model.
 * `preferences` (optional) is the coach-memory feedback block — the user's
 * stated dislikes/constraints and recent reflections — so progression/adaptation
 * respects what they've told the coach, not just the raw numbers.
 */
export function buildAnalysisPrompt(
  program: WorkoutProgram,
  sessions: WorkoutSession[],
  preferences?: string,
): string {
  const lines: string[] = [];

  const keys = new Set<string>();
  for (const pw of program.workouts) {
    for (const ex of pw.workout.exercises) keys.add(normalizeExerciseKey(ex.name));
  }
  lines.push(`Program exercises (use these exact keys): ${[...keys].join(", ") || "(none)"}.`);

  for (const b of program.benchmarks) lines.push(`Benchmark: ${describeBenchmark(b)}`);

  const recent = sessions.slice(0, RECENT_WINDOW);
  lines.push(`\nRecent sessions (newest first, ${recent.length}):`);
  for (const s of recent) {
    if (s.cardio) {
      lines.push(`- ${s.date}: cardio ${s.cardio.distanceKm.toFixed(2)} km in ${Math.round(s.cardio.durationSec / 60)} min.`);
      continue;
    }
    const exLines = (s.byExercise ?? []).map(
      (e) => `  · ${e.name} (${e.exerciseKey}): ${e.sets.map(fmtSet).join(" | ")}`,
    );
    lines.push(`- ${s.date}:`);
    lines.push(...(exLines.length ? exLines : ["  · (no recorded sets)"]));
  }

  if (preferences && preferences.trim()) {
    lines.push(`\nUser preferences & recent feedback (HONOR these):\n${preferences.trim()}`);
  }

  return lines.join("\n");
}

/**
 * Whether an adaptation pass is due: three workouts since the last one, or
 * since the plan was made. `sessions` are the stored ones, newest first.
 */
export function shouldAnalyze(plan: Plan, sessions: WorkoutSession[]): boolean {
  const program = plan.program;
  if (!program) return false;
  const cursor = program.analysisCursor ?? 0;
  let since: number;
  if (!program.analyzedAt && cursor > 0) {
    // Only the old counter: it cannot be trusted once the history was cleared
    // or no longer fits in what is read back.
    const usable = sessions.length >= cursor && sessions.length < SESSION_LIMIT;
    since = usable ? sessions.length - cursor : sessions.length;
  } else {
    const from = Date.parse(program.analyzedAt ?? plan.createdAt);
    since = sessions.filter((s) => !(Date.parse(s.completedAt) <= from)).length;
  }
  return since >= ANALYSIS_INTERVAL;
}

/** Ask the model for an adjustment. Null when it errors or the answer is unusable. */
async function askForAdjustment(request: () => Promise<string>): Promise<PlanAdjustment | null> {
  let raw: string;
  try {
    raw = await request();
  } catch {
    return null; // transport error, or no agreement
  }
  // An answer nobody can read is an answer: nothing to change, and not asked again.
  return parseAdjustment(raw) ?? { summary: "", changes: [] };
}

/** The periodic pass: what recent workouts call for, or null. The caller applies it. */
export async function analyzeRecent(
  program: WorkoutProgram,
  sessions: WorkoutSession[],
  preferences?: string,
): Promise<PlanAdjustment | null> {
  return askForAdjustment(() =>
    completeUnderAgreement({
      system: SYSTEM,
      messages: [{ role: "user", content: buildAnalysisPrompt(program, sessions, preferences) }],
      maxTokens: ADJUST_MAX_TOKENS,
      tier: "capable",
    }),
  );
}

/**
 * Tune a provisional program to the user's just-measured benchmarks. Asked
 * once, right after the assessment sets the baselines — the "THEN prescribe the
 * real workouts" half of the benchmark-first flow. The caller applies it.
 */
export async function calibrateToBenchmark(
  program: WorkoutProgram,
  sessions: WorkoutSession[],
  preferences?: string,
): Promise<PlanAdjustment | null> {
  return askForAdjustment(() =>
    completeUnderAgreement({
      system: CALIBRATION_SYSTEM,
      messages: [
        {
          role: "user",
          content: `${buildAnalysisPrompt(program, sessions, preferences)}\n\nThe benchmark results above are the first ones: they did the assessment, or typed in numbers they already knew. Calibrate the prescribed working sets to them.`,
        },
      ],
      maxTokens: ADJUST_MAX_TOKENS,
      tier: "capable",
    }),
  );
}
