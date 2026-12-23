/**
 * Safety answers that went missing: up to 0.7.1, changing a plan opened with
 * none of them, so the plan it made could lose an injury, a pregnancy or a heart
 * condition the one before had (bug hunt D8 S6). Asked once, never assumed.
 */
import { readJson } from "../../bridge/vfs";
import type { Plan } from "../../types";
import { PLAN_ARCHIVE_PATH } from "./planService";

export type DroppedAnswers = NonNullable<Plan["safetyOpen"]>;

const answersOf = (s: DroppedAnswers | undefined): DroppedAnswers | null =>
  s && (s.injuries?.length || s.pregnant || s.cardiacFlag)
    ? { injuries: s.injuries ?? [], pregnant: !!s.pregnant, cardiacFlag: !!s.cardiacFlag }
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
