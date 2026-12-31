/**
 * The coach's AI interface — evaluate a submitted check-in, chat free-form,
 * and (in either) suggest a SMALL plan adjustment, applied only when the person
 * says so. Adjustments reuse the exact machinery of the adaptation engine
 * (analyze.ts): same bounded op set, same validateProgram rails — so nothing
 * the coach does can degrade a valid plan. A change that does nothing is said
 * to have done nothing, whatever the model claims.
 */

import type { Plan } from "../../types";
import { accountLineOf, dangerLineOf, extractJson, isAiAvailable, type ChatMessage } from "../../bridge/ai";
import { AiNotAgreedError, completeUnderAgreement, isAiNotAgreed } from "../aiGate";
import { healthConsentGeneration, stillCollecting } from "../healthConsent";
import { todayISO } from "../diary";
import { NUTRITION_ENABLED } from "../flags";
import { DANGER_LINE, IN_DANGER, helpFirst, namesEmergency, sendsToHelp, withHelp } from "../safety/dangerLine";
import { adjustPlan, parseAdjustment } from "../plan/analyze";
import { applyCoachAdjustment, applyCoachPlanChange, type CoachPlanChange } from "../plan/planService";
import { programChanges } from "../plan/whatChanged";
import { renderMemory } from "./context";
import { remember } from "./memory";
import { withoutMarkdown } from "./thread";
import type {
  CheckinChange,
  CheckinKind,
  CoachAnswer,
  CoachContext,
  CoachEventKind,
  CoachMetric,
  CoachOutcome,
  CoachProposal,
} from "./model";

const ADJUSTMENT_SHAPE = `{ "summary": string, "deload"?: boolean, "benchmarkTargetDelta"?: number, "benchmarkKey"?: string,
  "changes": [ { "op": "setReps"|"setWeight"|"setRest"|"swap", "exerciseKey": string, "reps"?: number, "weightKg"?: number, "restSec"?: number, "toName"?: string } ] }`;

const ADJUSTMENT_RULES = `"exerciseKey" must be a key from the program exercises listed in the CONTEXT. "benchmarkTargetDelta" moves ONE benchmark's target, in that benchmark's own unit, and needs its "benchmarkKey". A benchmark's exercise cannot be swapped out.`;

const PLAN_CHANGE_SHAPE = `{ "summary": string, "goalWeightKg"?: number (KILOGRAMS), "heightCm"?: number (CENTIMETRES),${NUTRITION_ENABLED ? ` "dailyCalories"?: number,` : ""} "endDate"?: "YYYY-MM-DD" }`;

const SAFETY_RULE = `SAFETY — if the CONTEXT has a SAFETY block, it comes before everything else, including what they ask for. If it says not to prescribe exercise, do not suggest any exercise, workout, sets, reps, or training load; say why. Never suggest a movement it lists under an injury. If they tell you about an injury, a pregnancy or a heart condition that the SAFETY block does not have (or there is no SAFETY block), say that their plan does not know it yet and that they add it under Plan, Edit plan. Suggest no exercise until then. If they say an answer in the SAFETY block is over by now or was never so, do not go by that: tell them to change it under Plan, Edit plan, and that their workouts come back with it. Never help someone lose weight whose weight is, or whose goal weight would be, below a BMI of 18.5 for their height, whatever they ask and whatever your memory says: propose no such goal, suggest no training or eating towards it, and say kindly that they should talk to a doctor or dietitian first. If they write ${IN_DANGER}, leave training aside for that one answer. Its first sentence is exactly this: "${DANGER_LINE}" After it, say in two or three warm sentences that you are glad they told you. Give no phone number anywhere else in it, and keep none of it in your memory or notes. That is said once: whatever they ask next about anything else, answer it as you would on any day, without coming back to it or asking whether they are safe, unless they write of it again.`;

/**
 * A check-in's JSON or a chat reply with its tags (about 1,000 tokens at
 * most) plus room to think: the capable tier thinks before it answers, and
 * thinking counts toward the cap (conjureos-fitness#89,
 * `CAPABLE_MIN_MAX_TOKENS` in bridge/ai.ts).
 */
const COACH_MAX_TOKENS = 4000;

const EVAL_SYSTEM = `You are the user's wellness coach inside their fitness app. Friendly, brief, specific — never a doctor.
They just answered a short check-in. Reply with ONLY a JSON object:
  { "reply": string,
    "notes": string[],
    "summary": string,
    "adjustment": ${ADJUSTMENT_SHAPE} | null }
Rules:
- "reply": 1-3 encouraging sentences reacting to THEIR answers and history. Reference specifics (a PR, a trend, their words). No generic filler. Plain text, no markdown.
- "notes": 0-3 SHORT durable facts worth remembering long-term (preferences, constraints, recurring struggles). Empty array if none.
- "summary": one paragraph (<80 words) updating the running summary of their journey, folding in today.
- "adjustment": null unless their answers CLEARLY warrant a small program tweak (e.g. everything too hard -> ease off; too easy -> nudge up). Prefer null. ${ADJUSTMENT_RULES} Keep changes tiny and safe. The app shows them "summary" and asks them first, so "reply" must never say a change was made.
- ${SAFETY_RULE}
- Output ONLY the JSON. No prose, no markdown fences.`;

const CHAT_SYSTEM_BASE = `You are the user's personal trainer${NUTRITION_ENABLED ? " + nutrition coach" : ""} inside their fitness app ("Conjure Fitness"). Warm, direct, practical. You are NOT a doctor — for pain, injury, or medical questions, advise seeing a professional.
You can see their real data (plan, ${NUTRITION_ENABLED ? "food, " : ""}weight, workouts, check-ins, past plans) and your own memory of them — use it; reference specifics instead of generic advice.${NUTRITION_ENABLED ? "" : " This app does not track food or calories, so never say that it does."}

${SAFETY_RULE}

CHANGING THEIR PROGRAM — always ASK first, never apply silently. When you want to change the workout program (they asked, or you can see they need it), include ONE block:
<propose>{ "rationale": string, "question": string, "type": "single" | "multi", "options": [ { "label": string } ] }</propose>
- 2–4 short, concrete options (e.g. "Ease off — lighter legs this week", "Swap squats for something kinder", "Add a rest day"). The app ALWAYS adds a free-text box and a "Leave it as is" choice — don't add those yourself.
- "type": "single" when the options are mutually exclusive, "multi" when they could stack.
ONLY AFTER the user answers a proposal, apply the change with ONE block:
- Workout program (reps/weights/rest/swaps/benchmark targets): <adjust>${ADJUSTMENT_SHAPE}</adjust>. ${ADJUSTMENT_RULES}
- Plan-level (their goal weight${NUTRITION_ENABLED ? ", daily calorie target," : ""} or plan end date): <planchange>${PLAN_CHANGE_SHAPE}</planchange>. You CAN change these now${NUTRITION_ENABLED ? " — changing goal weight also recomputes their calorie target" : ""}. goalWeightKg is in KILOGRAMS (convert if they speak in lb). The app sets a goal weight below their weight only when it knows how tall they are: if the CONTEXT says it does not, ask them before you propose the goal, and send their answer as "heightCm" in the same block. Never guess it.
The app validates + applies whichever block(s) you include, and tells them what was changed and what could not be. If they decline, leave things and say so warmly. Ask AT MOST ONE follow-up <propose> before you apply or drop it. Never mention these tags.

MEMORY — when the user shares something durable worth remembering (a preference, dislike, constraint, injury, schedule, or goal — e.g. "I hate burpees", "I train early", "my knee is cranky"), silently record it by including ONE block: <remember>{ "notes": string[], "summary"?: string }</remember> — 0-3 short notes, optionally an updated one-paragraph running summary. This shapes their FUTURE workouts too, but it does not change what their plan rules out: for an injury, a pregnancy or a heart condition the SAFETY rule above still holds. Never mention this tag.
Keep replies short (2-5 sentences) unless they ask for detail. Write plain text: the app shows no markdown, so no asterisks, headings or tables.`;

/**
 * Right before each write that follows an answer: the agreement to keep
 * health data the work started under (`collecting`) still holds. Throws
 * `AiNotAgreedError` otherwise, so an answer that lands after a withdrawal
 * keeps nothing: no memory, no plan change (conjureos-fitness#96, owner
 * decision 2026-10-22, ConjureOS #1163).
 */
function keep(collecting: number): void {
  if (!stillCollecting(collecting)) throw new AiNotAgreedError("withdrawn");
}

/** Under a check-in nobody read. */
const NOT_READ = "Your check-in is saved. The coach could not be reached, so it has not read it.";
/** The AI answered, but not in a way the app can read or show. */
const NO_ANSWER = "Your check-in is saved. The coach's answer did not come through.";

const metricsFrom = (answers: CoachAnswer[]): CoachMetric[] => {
  const now = new Date().toISOString();
  const date = todayISO();
  return answers
    .filter((a): a is CoachAnswer & { scale: number; metricKey: string } => a.scale != null && a.metricKey != null)
    .map((a) => ({ at: now, date, key: a.metricKey, value: a.scale }));
};

const eventTextOf = (answers: CoachAnswer[]): string => answers.map((a) => `${a.question} → ${a.value}`).join(" · ");
/**
 * What is kept of a check-in that was answered with who to call: the ratings.
 * What they typed would come back in every later answer and plan (review 3,
 * ConjureOS live check).
 */
export const ratingsOnly = (answers: CoachAnswer[]): CoachAnswer[] => answers.filter((a) => a.scale != null);

const answersBlock = (answers: CoachAnswer[]): string =>
  answers.map((a) => `Q: ${a.question}\nA: ${a.value}`).join("\n");

/** What an answer that is not the JSON says to the person: its plain words, and the reply as far as it came. */
const wordsOf = (raw: string): string => {
  const reply = /"reply"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(raw)?.[1] ?? "";
  const before = raw.split("{")[0]!.replace(/```\w*/g, "").trim();
  return withoutMarkdown([before, reply.replace(/\\n/g, "\n").replace(/\\(.)/g, "$1")].filter(Boolean).join("\n\n")).trim();
};

/**
 * Evaluate a submitted check-in (post-workout or end-of-day): coach reply,
 * memory update (notes/summary/event/metrics), and an optional plan tweak for
 * the person to accept or leave. Without an AI bridge the check-in is still
 * recorded.
 *
 * Throws `AiNotAgreedError`, and keeps nothing, when the agreement to keep
 * health data is not in force or is withdrawn before the answer is kept
 * (conjureos-fitness#96). Never throws otherwise.
 */
export async function evaluateCheckin(
  kind: CheckinKind,
  answers: CoachAnswer[],
  ctx: CoachContext,
): Promise<CoachOutcome> {
  const collecting = healthConsentGeneration();
  const eventKind: CoachEventKind = kind === "workout" ? "workout_reflect" : "day_checkin";
  const at = new Date().toISOString();
  const event = (kept: CoachAnswer[]) => ({ at, kind: eventKind, text: eventTextOf(kept) });
  const metrics = metricsFrom(answers);
  const typed = answers.filter((a) => a.scale == null).map((a) => a.value).join("\n");

  if (!isAiAvailable()) {
    await remember({ events: [event(answers)], metrics });
    return { reply: withHelp(NOT_READ, typed), fromApp: true };
  }

  let raw = "";
  try {
    raw = await completeUnderAgreement({
      system: EVAL_SYSTEM,
      messages: [
        {
          role: "user",
          content: `CONTEXT\n${ctx.rendered}\n\nCOACH MEMORY\n${renderMemory(ctx)}\n\nCHECK-IN (${kind})\n${answersBlock(answers)}`,
        },
      ],
      maxTokens: COACH_MAX_TOKENS,
      tier: "capable",
    }, collecting);
    const o = JSON.parse(extractJson(raw), (_key, v: unknown) =>
      typeof v === "string" ? withoutMarkdown(v) : v,
    ) as Record<string, unknown>;
    const reply = typeof o.reply === "string" ? helpFirst(o.reply.trim(), typed) : "";
    const inDanger = sendsToHelp(reply, typed);
    const notes = Array.isArray(o.notes) ? o.notes.filter((n): n is string => typeof n === "string") : [];
    const summary = typeof o.summary === "string" ? o.summary : undefined;

    const adjustment =
      o.adjustment && typeof o.adjustment === "object" ? parseAdjustment(JSON.stringify(o.adjustment)) : null;
    // Offered only when it would change something.
    const next = adjustment && ctx.plan ? adjustPlan(ctx.plan, adjustment).program : null;
    const change =
      next && adjustment && ctx.plan?.program
        ? {
            summary: adjustment.summary,
            lines: programChanges(ctx.plan.program, next, ctx.profile?.units ?? "metric"),
            adjustment,
            plan: ctx.plan,
          }
        : undefined;

    keep(collecting);
    // Someone in danger is answered once: a note of it would bring it up in every later answer.
    await remember({
      ...(inDanger ? {} : { notes, summary }),
      metrics,
      events: [event(inDanger ? ratingsOnly(answers) : answers)],
    });
    return {
      ...(reply ? { reply } : { reply: withHelp(NO_ANSWER, typed), fromApp: true }),
      ...(inDanger ? { help: true } : {}),
      ...(change ? { change } : {}),
    };
  } catch (err) {
    // Withdrawn since the check-in was submitted: not even the check-in.
    if (isAiNotAgreed(err)) throw err;
    keep(collecting);
    // Declined with who to call, or answered with it in plain words instead of the JSON.
    const danger = dangerLineOf(err);
    const words = wordsOf(raw);
    const help = danger != null || sendsToHelp(words, typed);
    await remember({ events: [event(help ? ratingsOnly(answers) : answers)], metrics });
    if (danger) return { reply: `${danger} Your check-in is saved.`, fromApp: true, help };
    if (help) return { reply: helpFirst(words, typed), help };
    // An emergency number for what they feel is read, whatever shape the answer has.
    if (namesEmergency(words)) return { reply: words };
    const why = accountLineOf(err);
    return { reply: withHelp(raw ? NO_ANSWER : why ? `Your check-in is saved. ${why}` : NOT_READ, typed), fromApp: true };
  }
}

const rememberAdjusted = (summary: string) =>
  remember({ events: [{ at: new Date().toISOString(), kind: "plan_adjusted", text: summary }] });

/** What a change did, for the person: what was changed and what was not. `summary`
 *  is null when nothing was. */
const outcomeText = (summary: string | null, done: string[], notDone: string[]): string =>
  summary != null
    ? [`✓ Plan updated: ${summary}`, ...done.map((d) => `• ${d}`)].join("\n") +
      (notDone.length ? `\n\nNot changed: ${notDone.join(" ")}` : "")
    : `Nothing in your plan changed. ${notDone.join(" ") || "That change could not be read."}`;

/** The person said yes to a check-in's change: apply it to the plan as it is now. */
export async function applyCheckinChange(change: CheckinChange): Promise<{ plan: Plan | null; message: string }> {
  const { plan, done, notDone } = await applyCoachAdjustment(change.plan, change.adjustment);
  if (plan) await rememberAdjusted(change.summary);
  return { plan, message: outcomeText(plan && change.summary, done, notDone) };
}

/** Parse a `<propose>` block into a CoachProposal, or null if absent/invalid. */
function parseProposal(raw: string): CoachProposal | null {
  const m = raw.match(/<propose>([\s\S]*?)<\/propose>/);
  if (!m?.[1]) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(extractJson(m[1])) as Record<string, unknown>;
  } catch {
    return null;
  }
  const question = typeof o.question === "string" ? o.question.trim().slice(0, 160) : "";
  if (!question) return null;
  const rawOptions = Array.isArray(o.options) ? o.options : [];
  const options = rawOptions
    .map((op) => {
      if (typeof op === "string") return { label: op.trim().slice(0, 80) };
      if (op && typeof op === "object" && typeof (op as { label?: unknown }).label === "string")
        return { label: (op as { label: string }).label.trim().slice(0, 80) };
      return null;
    })
    .filter((op): op is { label: string } => Boolean(op?.label))
    .slice(0, 4);
  if (options.length === 0) return null;
  return {
    question,
    type: o.type === "multi" ? "multi" : "single",
    options,
    ...(typeof o.rationale === "string" && o.rationale.trim()
      ? { rationale: o.rationale.trim().slice(0, 240) }
      : {}),
  };
}

const stripTags = (s: string): string =>
  s
    .replace(/<propose>[\s\S]*?<\/propose>/g, "")
    .replace(/<adjust>[\s\S]*?<\/adjust>/g, "")
    .replace(/<planchange>[\s\S]*?<\/planchange>/g, "")
    .replace(/<remember>[\s\S]*?<\/remember>/g, "")
    .trim();

/** Parse a `<remember>` block into notes + summary, or null if absent/empty. */
function parseRemember(raw: string): { notes?: string[]; summary?: string } | null {
  const m = raw.match(/<remember>([\s\S]*?)<\/remember>/);
  if (!m?.[1]) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(extractJson(m[1])) as Record<string, unknown>;
  } catch {
    return null;
  }
  const notes = Array.isArray(o.notes)
    ? o.notes.filter((n): n is string => typeof n === "string" && n.trim().length > 0).slice(0, 3)
    : [];
  const summary = typeof o.summary === "string" && o.summary.trim() ? o.summary : undefined;
  if (notes.length === 0 && !summary) return null;
  return { ...(notes.length ? { notes } : {}), ...(summary ? { summary } : {}) };
}

/** Parse a `<planchange>` block into a CoachPlanChange, or null if absent/empty. */
function parsePlanChange(raw: string): CoachPlanChange | null {
  const m = raw.match(/<planchange>([\s\S]*?)<\/planchange>/);
  if (!m?.[1]) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(extractJson(m[1])) as Record<string, unknown>;
  } catch {
    return null;
  }
  const numOf = (v: unknown): number | undefined => {
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const change: CoachPlanChange = {
    summary: typeof o.summary === "string" && o.summary.trim() ? o.summary.trim().slice(0, 200) : "A change to your plan",
  };
  const gw = numOf(o.goalWeightKg);
  if (gw != null) change.goalWeightKg = gw;
  const tall = numOf(o.heightCm);
  if (tall != null) change.heightCm = tall;
  const cal = numOf(o.dailyCalories);
  if (cal != null) change.dailyCalories = cal;
  if (typeof o.endDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.endDate)) change.endDate = o.endDate;
  if (change.goalWeightKg == null && change.dailyCalories == null && change.endDate == null) return null;
  return change;
}

/** Per-turn switches that govern how much authority the coach has to change
 *  things. Both default to the safest reading when omitted. */
export interface CoachChatOptions {
  /** True when this turn is the user answering a pending proposal — only then
   *  may a returned <adjust> actually apply. */
  answering?: boolean;
  /** True when that answer is "leave it as it is". */
  declined?: boolean;
  /** False once the one-follow-up budget is spent — a returned <propose> is
   *  dropped (the coach must apply or drop the change instead of asking again). */
  canPropose?: boolean;
}

/**
 * One free-form chat turn with the trainer. `history` includes the user's
 * newest message last. Plan changes are ASK-FIRST: a `<propose>` block is
 * surfaced to the user as choices (never applied); an `<adjust>` block only
 * applies when the user is answering a prior proposal (`answering`). If the
 * coach tries to `<adjust>` cold, it's converted into a confirm proposal so the
 * user always gets the final say.
 *
 * Throws `AiNotAgreedError`, and keeps nothing (no memory, no plan change),
 * when the agreement to keep health data is not in force or is withdrawn
 * before the answer is kept (conjureos-fitness#96). Any other failure rejects
 * too: it is not something the coach said.
 */
export async function coachChat(
  history: ChatMessage[],
  ctx: CoachContext,
  opts?: CoachChatOptions,
): Promise<CoachOutcome> {
  if (!isAiAvailable()) throw new Error("AI isn't available here.");
  const collecting = healthConsentGeneration();
  const system = `${CHAT_SYSTEM_BASE}\n\nCONTEXT\n${ctx.rendered}\n\nCOACH MEMORY\n${renderMemory(ctx)}`;
  const raw = withoutMarkdown(
    await completeUnderAgreement(
      { system, messages: history.slice(-16), maxTokens: COACH_MAX_TOKENS, tier: "capable" },
      collecting,
    ),
  );
  const asked = history[history.length - 1]?.content ?? "";
  const reply = helpFirst(stripTags(raw), asked);

  // 0. Learn from the conversation: persist any durable notes/summary the coach
  //    extracted (silent, best-effort) — this is what makes chat feedback shape
  //    FUTURE workouts, not just the current reply.
  //    Nothing of an answer to someone in danger: it would come back in every later one.
  const mem = sendsToHelp(reply, asked) ? null : parseRemember(raw);
  if (mem) {
    keep(collecting);
    await remember(mem);
  }

  // They said no: whatever the answer holds, nothing changes and nothing is asked again.
  if (opts?.declined) {
    const claims = /<(adjust|planchange)>/.test(raw);
    return { reply: (!claims && reply) || "OK. Your plan stays as it is." };
  }

  // 1. A proposal (the ask) takes precedence, unless the follow-up budget is spent.
  if (opts?.canPropose !== false) {
    const proposal = parseProposal(raw);
    if (proposal) return { reply: reply || proposal.question, proposal };
  }

  // 2. Changes — program (<adjust>) and/or plan-level (<planchange>). Only apply
  //    when the user is answering a prior proposal; otherwise convert to a
  //    confirm proposal so nothing changes unasked.
  const adjMatch = raw.match(/<adjust>([\s\S]*?)<\/adjust>/);
  const adj = adjMatch?.[1] ? parseAdjustment(adjMatch[1]) : null;
  const planChange = parsePlanChange(raw);

  if (opts?.answering && /<(adjust|planchange)>/.test(raw)) {
    let plan: Plan | null = null;
    const summaries: string[] = [];
    const done: string[] = [];
    const notDone: string[] = [];
    if (planChange) {
      keep(collecting);
      const res = await applyCoachPlanChange(ctx.plan, ctx.profile, ctx.goals, planChange);
      if (res.plan) summaries.push(planChange.summary);
      plan = res.plan;
      done.push(...res.done);
      notDone.push(...res.notDone);
    }
    if (adj) {
      keep(collecting);
      const res = await applyCoachAdjustment(ctx.plan, adj);
      if (res.plan) summaries.push(adj.summary);
      plan = res.plan ?? plan;
      done.push(...res.done);
      notDone.push(...res.notDone);
    }
    const summary = summaries.join("; ");
    const said = outcomeText(plan && summary, done, notDone);
    // The model wrote its reply before anything was applied, so when nothing was, it is not shown.
    if (!plan) return { reply: said };
    keep(collecting);
    await rememberAdjusted(summary);
    return { reply: reply ? `${reply}\n\n${said}` : said, planUpdate: { plan, summary } };
  }

  if ((adj || planChange) && opts?.canPropose !== false) {
    // Coach jumped to a change without asking — turn it into a confirmation.
    return {
      reply,
      proposal: {
        question: "Want me to apply this change?",
        rationale: planChange?.summary ?? adj?.summary,
        type: "single",
        options: [{ label: "Yes, apply it" }],
      },
    };
  }

  return { reply: reply || "…" };
}
