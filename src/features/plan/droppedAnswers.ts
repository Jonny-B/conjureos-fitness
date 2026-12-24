/**
 * Safety answers that went missing: up to 0.7.1, changing a plan opened with
 * none of them, so the plan it made could lose an injury, a pregnancy or a heart
 * condition the one before had (bug hunt D8 S6). Asked once, never assumed.
 *
 * What someone tells the coach and leaves out of their plan is asked the same
 * way, on the Plan tab, until they answer or say it is not needed.
 */
import { readJson } from "../../bridge/vfs";
import type { Plan } from "../../types";
import { notInPlan, type ToldSafety } from "../safety/toldSafety";
import { changeOpenAnswers, PLAN_ARCHIVE_PATH } from "./planService";

export type DroppedAnswers = NonNullable<Plan["safetyOpen"]>;

const answersOf = (s: DroppedAnswers | undefined): DroppedAnswers | null =>
  s && (s.injuries?.length || s.pregnant || s.cardiacFlag)
    ? { injuries: s.injuries ?? [], pregnant: !!s.pregnant, cardiacFlag: !!s.cardiacFlag, ...(s.told ? { told: true } : {}) }
    : null;

/** What `plan` may have lost, or null when there is nothing to ask. */
export async function droppedAnswers(plan: Plan): Promise<DroppedAnswers | null> {
  if (plan.safetyAsked) return null;
  if (plan.safetyOpen) return answersOf(plan.safetyOpen);
  if (answersOf(plan.safety)) return null;
  const past = await readJson<Plan[]>(PLAN_ARCHIVE_PATH, []); // newest first
  for (const p of Array.isArray(past) ? past : []) {
    const had = answersOf(p?.safety);
    if (had || p?.safetyAsked) return had;
  }
  return null;
}

/** Keeps what was told to the coach on the plan as a question. Null when there is nothing to keep. */
export async function keepTold(seen: Plan | null, told: ToldSafety | null): Promise<Plan | null> {
  const left = seen && notInPlan(told, seen);
  if (!left || !answersOf(left)) return null;
  return changeOpenAnswers(seen, async (plan) => {
    const had = await droppedAnswers(plan);
    return {
      injuries: [...new Set([...(had?.injuries ?? []), ...left.injuries])],
      pregnant: !!had?.pregnant || left.pregnant,
      cardiacFlag: !!had?.cardiacFlag || left.cardiacFlag,
      told: true,
    };
  });
}

/** "Not needed": what was told is not asked on the Plan tab either. */
export async function forgetTold(seen: Plan | null, told: ToldSafety): Promise<Plan | null> {
  if (!seen?.safetyOpen?.told) return null;
  return changeOpenAnswers(seen, async ({ safetyOpen: open }) =>
    open
      ? answersOf({
          injuries: (open.injuries ?? []).filter((id) => !told.injuries.includes(id)),
          pregnant: open.pregnant && !told.pregnant,
          cardiacFlag: open.cardiacFlag && !told.cardiacFlag,
        })
      : null,
  );
}
