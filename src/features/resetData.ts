/**
 * "Reset health data" (settings) — itemized, permanent history clears.
 *
 * Each item wipes ONE history: the food diary, weight history, workout history
 * (sessions + daily check-offs), coach conversation + memory, or archived
 * plans. "Clear all history" runs the lot. The profile, units and the notes on
 * how to do an exercise aren't histories; only "Delete everything" removes those.
 *
 * A failure in one store never blocks the others, and is always reported:
 * nothing says "Cleared" while part of it is still stored. Clearing an
 * already-empty history is a no-op.
 */

import { getRepository } from "../data/repository";
import { brokenCopy, vfs } from "../bridge/vfs";
import { CUSTOM_FOODS_PATH } from "./foods/customFoods";
import { clearUnfinished, readUnfinished } from "./unfinished";
import { COACH_AND_WORKOUTS_ENABLED, NUTRITION_ENABLED } from "./flags";

/** One independently clearable slice of the user's history. */
export type HistoryKind =
  | "diary"
  | "weights"
  | "workouts"
  | "coach"
  | "coachChat"
  | "sleep"
  | "water"
  | "symptoms"
  | "planHistory"
  | "plan";

/** The clearable history slices with their user-facing copy, in the order
 *  Settings lists them. Drives the reset UI so labels live beside the logic. */
export const HISTORY_ITEMS: { kind: HistoryKind; label: string; desc: string }[] = [
  { kind: "diary", label: "Food diary", desc: "Every logged meal and snack" },
  { kind: "weights", label: "Weight history", desc: "All weigh-ins and the trend graph" },
  { kind: "workouts", label: "Workout history", desc: "Completed sessions and daily check-offs" },
  { kind: "sleep", label: "Sleep", desc: "Every night you've recorded" },
  { kind: "water", label: "Water", desc: "Every drink you've logged" },
  { kind: "symptoms", label: "Symptoms", desc: "Everything under \u201cHow you felt\u201d" },
  { kind: "coachChat", label: "Food questions", desc: "Everything you've asked about food, and the answers" },
  { kind: "coach", label: "Coach memory", desc: "What the coach remembers about you" },
  {
    kind: "plan",
    label: "Current plan",
    desc: "Your goal, dates, daily targets, plan notes and safety answers (injuries, pregnancy, heart condition). Weigh-ins and diary are kept.",
  },
  { kind: "planHistory", label: "Past plans", desc: "Only the archive of previous plans" },
];

/** Run every step, past any that fails, then reject if one did. */
async function every(...steps: (() => Promise<void>)[]): Promise<void> {
  const errors: unknown[] = [];
  for (const step of steps) await step().catch((err) => errors.push(err));
  if (errors.length) throw errors[0];
}

/** The same for named steps, giving back the names of what is still stored. */
async function whatIsLeft(steps: [label: string, step: () => Promise<void>][]): Promise<string[]> {
  const left: string[] = [];
  for (const [label, step] of steps) {
    try {
      await step();
    } catch (err) {
      console.error("[conjure-fitness] could not delete:", label, err);
      left.push(label);
    }
  }
  return left;
}

/** Delete a file, and a broken one set aside for it. One that is not there is
 *  cleared already. */
async function rm(path: string): Promise<void> {
  for (const p of [path, brokenCopy(path)]) {
    try {
      await vfs.rm(p);
    } catch (err) {
      if (await vfs.exists(p)) throw err;
    }
  }
}

/**
 * Permanently delete one slice of the user's history. DESTRUCTIVE and not
 * undoable — callers must confirm first. Rejects when it could not be deleted.
 */
export async function clearHistory(kind: HistoryKind): Promise<void> {
  const repo = await getRepository();
  switch (kind) {
    case "diary":
      await repo.clearDiary();
      return;
    case "weights":
      await repo.clearWeights();
      return;
    case "workouts":
      await repo.clearWorkoutHistory();
      clearUnfinished();
      return;
    case "sleep":
      await repo.clearSleep();
      return;
    case "water":
      await repo.clearWater();
      return;
    case "symptoms":
      await repo.clearSymptoms();
      return;
    case "coachChat":
      // The Q&A thread behind the home screen's ask box.
      await rm("coach-chat.json");
      return;
    case "coach":
      // The trainer's long-term memory of the user, separate from the thread.
      await rm("coach.json");
      return;
    case "planHistory":
      await rm("plan-archive.json");
      return;
    case "plan":
      // The ACTIVE plan. Nothing here used to clear it — "Past plans" only ever
      // removed the archive — so a user who cleared everything still landed on
      // the Plan tab with their old plan intact. Its daily targets were copied
      // into the stored goals.
      await every(() => repo.clearPlan(), () => repo.clearGoals());
      // The trainer's memory is a narrative ABOUT the plan, so it goes with
      // it — and while the coach is paused its own row is hidden, making this
      // the only way to reach the stale text. The chat thread is deliberately
      // NOT cleared here: those are the user's own food questions, they have
      // their own row in Settings, and they outlive any one plan.
      if (!COACH_AND_WORKOUTS_ENABLED) await rm("coach.json");
      return;
  }
}

/** Clear every history above, with the foods looked up. Returns the names of
 *  what could not be cleared. */
export function clearAllHistories(): Promise<string[]> {
  return whatIsLeft([...historySteps(), ["Foods you looked up", () => rm(FOOD_CACHE)]]);
}

/**
 * Delete everything the app keeps about the person: every history, the profile
 * and units, and their notes on exercises. Returns the names of what could not
 * be deleted.
 *
 * The records of what the person agreed to stay as they are. They hold no
 * health data, and without them the app would ask again as if it had never been
 * answered.
 */
export async function deleteEverything(): Promise<string[]> {
  const repo = await getRepository();
  return whatIsLeft([
    ...historySteps(),
    ["Profile and units", () => every(() => repo.clearProfile(), () => repo.clearGoals())],
    ["Notes on exercises", async () => every(...(await explainers()).map((path) => () => rm(path)))],
    // From before Conjure Fitness and Conjure Health were two apps.
    ["Saved foods", () => every(() => rm(CUSTOM_FOODS_PATH), () => rm(FOOD_CACHE))],
    ["Older copies of your files", async () => every(...(await conflictCopies()).map((name) => () => rm(name)))],
  ]);
}

const FOOD_CACHE = "food-cache.json";

/** ConjureOS keeps the losing copy of a file two devices changed beside it, as
 *  `coach.json.conflict.<ms>` (`.conflict-<ms>` from older phones). */
const conflictCopies = async (): Promise<string[]> =>
  (await vfs.ls("")).filter((name) => /\.conflict[.-]\d+$/.test(name));

/** What `features/explainers/resolve.ts` keeps: the person's own notes on how to
 *  do an exercise, and the AI's answers. */
async function explainers(): Promise<string[]> {
  if (!(await vfs.ls("")).includes("explainers")) return [];
  const paths: string[] = [];
  for (const kind of await vfs.ls("explainers"))
    for (const name of await vfs.ls(`explainers/${kind}`)) paths.push(`explainers/${kind}/${name}`);
  return paths;
}

/** Whether the app keeps anything about the person, here or in the account's
 *  files. When that cannot be told, it says yes. */
export async function anythingStored(): Promise<boolean> {
  try {
    if (readUnfinished() || (await (await getRepository()).holdsAnything())) return true;
    for (const f of ["coach.json", "coach-chat.json", "plan-archive.json", CUSTOM_FOODS_PATH, FOOD_CACHE])
      if ((await vfs.exists(f)) || (await vfs.exists(brokenCopy(f)))) return true;
    if ((await explainers()).length) return true;
    // The store's copies it has looked into, and an agreement is not about them.
    return (await conflictCopies()).some((name) => !/^store\.json|-consent\.json/.test(name));
  } catch {
    return true;
  }
}

const historySteps = (): [string, () => Promise<void>][] =>
  HISTORY_ITEMS.map(({ kind, label }) => [
    visibleHistoryItems().find((i) => i.kind === kind)?.label ?? label,
    () => clearHistory(kind),
  ]);

/** Slices belonging to the paused coach + workout features (see features/flags). */
const PAUSED_KINDS: ReadonlySet<HistoryKind> = new Set<HistoryKind>(["workouts", "coach"]);
/** Slices only the nutrition features write (see NUTRITION_ENABLED). */
const NUTRITION_KINDS: ReadonlySet<HistoryKind> = new Set<HistoryKind>(["diary", "sleep", "water", "symptoms"]);
// "coachChat" is deliberately NOT paused: the home screen's ask box writes to
// it, so the user must be able to clear what they can see.

/**
 * The history rows Settings should actually offer. While the coach and workout
 * program are paused there is no visible feature producing that data, so
 * offering to clear it just raises questions — the rows are hidden and the data
 * is left intact for revival. "Clear all history" still wipes everything,
 * including the hidden slices, so it keeps meaning all.
 */
export function visibleHistoryItems(): typeof HISTORY_ITEMS {
  let items = HISTORY_ITEMS;
  if (!COACH_AND_WORKOUTS_ENABLED) items = items.filter((i) => !PAUSED_KINDS.has(i.kind));
  if (!NUTRITION_ENABLED) {
    // Conjure Fitness has no food diary, sleep, water or symptom logging, so
    // those rows would offer to clear data it never keeps. The only thread left
    // is the coach's chat, so it is named for that.
    items = items
      .filter((i) => !NUTRITION_KINDS.has(i.kind))
      .map((i) =>
        i.kind === "coachChat"
          ? { ...i, label: "Coach chat", desc: "Everything you've asked your coach, and the answers" }
          : i,
      );
  }
  return items;
}
