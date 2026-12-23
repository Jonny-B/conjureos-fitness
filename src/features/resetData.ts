/**
 * "Reset health data" (settings) — itemized, permanent history clears.
 *
 * Each item wipes ONE history: the food diary, weight history, workout history
 * (sessions + daily check-offs), coach conversation + memory, or archived
 * plans. "Everything" runs the lot. Deliberately NOT touched: the profile,
 * settings/units, and the ACTIVE plan — those aren't histories, and the cog
 * already has "Start a new plan" for replacing the plan itself.
 *
 * A clear that did not happen throws, so the row never says it did; clearing
 * everything still tries every store first. Clearing an already-empty history
 * is a no-op.
 */

import { getRepository } from "../data/repository";
import { brokenCopy, vfs } from "../bridge/vfs";
import { clearUnfinished } from "./unfinished";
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

/** Whether the app holds anything to clear, here or in the account's file, which
 *  is not taken in without the agreement. When that cannot be told, it says yes. */
export async function hasHistory({ onlyHere = false } = {}): Promise<boolean> {
  try {
    const repo = await getRepository();
    if ((await repo.getPlan()) || (await repo.listWeights()).length || (await repo.listWorkoutSessions(1)).length) return true;
    if (!onlyHere && (await vfs.exists("store.json"))) {
      const file = JSON.parse(await vfs.read("store.json")) as Partial<Record<"plan" | "weights" | "workoutSessions", { length?: number }>>;
      if (file.plan || file.weights?.length || file.workoutSessions?.length) return true;
    }
    for (const f of ["coach.json", "coach-chat.json", "plan-archive.json"]) if (await vfs.exists(f)) return true;
    return false;
  } catch {
    return true;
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
      // the Plan tab with their old plan intact.
      await repo.clearPlan();
      // The trainer's memory is a narrative ABOUT the plan, so it goes with
      // it — and while the coach is paused its own row is hidden, making this
      // the only way to reach the stale text. The chat thread is deliberately
      // NOT cleared here: those are the user's own food questions, they have
      // their own row in Settings, and they outlive any one plan.
      if (!COACH_AND_WORKOUTS_ENABLED) await rm("coach.json");
      return;
  }
}

/** Clear every history above (plus the food-lookup cache, which is derived
 *  data and pointless to keep once the diary is gone). One that cannot be
 *  cleared does not stop the rest; it rejects at the end. */
export async function clearAllHistories(): Promise<void> {
  const failed: unknown[] = [];
  for (const clear of [...HISTORY_ITEMS.map((i) => () => clearHistory(i.kind)), () => rm("food-cache.json")]) {
    await clear().catch((err) => failed.push(err));
  }
  if (failed.length) throw failed[0];
}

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
