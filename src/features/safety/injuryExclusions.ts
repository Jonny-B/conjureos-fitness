/**
 * Safety layer 2 — the injury-region exclusion list.
 *
 * A static map from an injury region the user declared in their SafetyIntake to
 * the movement patterns we must NOT prescribe for that region. Consumed by both
 * the plan-generation validator (P2) and the coach-reprompt validator (P4): any
 * generated or coach-suggested exercise whose name matches an excluded pattern
 * for one of the user's injuries is rejected.
 *
 * Matching is deliberately name-based: the workout library is name-keyed and has
 * no movement taxonomy, so patterns are the pragmatic mechanism. Case, spaces,
 * hyphens and plurals are ignored ("push-up" catches "Pushups"). Keep patterns
 * broad enough to catch naming variants ("squat" catches "Goblet Squat").
 *
 * This ships in the bundle as a typed module (not JSON) so the values are
 * type-checked and there's no loader dependency.
 */

import type { Workout } from "../../types";

/** The regions a user can flag. Ids are the strings stored in SafetyIntake.injuries. */
export interface InjuryRegion {
  id: string;
  label: string;
}

/** The body regions a user can flag as injured during intake. Each maps to a
 *  set of movement patterns the plan generator and validators exclude. */
export const INJURY_REGIONS: readonly InjuryRegion[] = [
  { id: "knee", label: "Knee" },
  { id: "lower_back", label: "Lower back" },
  { id: "shoulder", label: "Shoulder" },
  { id: "neck", label: "Neck" },
  { id: "wrist", label: "Wrist / hand" },
  { id: "elbow", label: "Elbow" },
  { id: "hip", label: "Hip" },
  { id: "ankle", label: "Ankle / foot" },
] as const;

/** region id → movement names to exclude, matched by {@link isExerciseExcluded}. */
export const EXCLUDED_MOVEMENTS: Record<string, readonly string[]> = {
  knee: ["squat", "lunge", "jump", "hop", "plyo", "step-up", "wall sit", "pistol", "burpee", "sprint"],
  lower_back: ["deadlift", "RDL", "good morning", "row", "sit-up", "crunch", "toe touch", "superman", "hyperextension", "back extension", "clean", "snatch"],
  shoulder: ["overhead press", "OHP", "shoulder press", "military press", "arnold press", "push press", "push-up", "press-up", "pull-up", "chin-up", "dip", "handstand", "lateral raise", "side raise", "upright row", "snatch", "clean"],
  neck: ["overhead press", "OHP", "shoulder press", "military press", "arnold press", "push press", "bridge", "neck", "headstand", "handstand", "shrug"],
  wrist: ["push-up", "press-up", "plank", "handstand", "burpee", "front rack", "curl", "wrist"],
  elbow: ["curl", "dip", "push-up", "press-up", "pull-up", "chin-up", "skullcrusher", "tricep extension", "close-grip"],
  hip: ["lunge", "deadlift", "RDL", "squat", "hip thrust", "step-up", "leg raise", "sprint", "jump", "hop"],
  ankle: ["jump", "plyo", "calf raise", "heel raise", "sprint", "lunge", "burpee", "run", "jog", "hop", "skip"],
};

/** The union of excluded patterns for the given declared injuries. */
export function movementsExcludedFor(injuries: readonly string[]): string[] {
  const out = new Set<string>();
  for (const region of injuries) {
    for (const pattern of EXCLUDED_MOVEMENTS[region] ?? []) out.add(pattern);
  }
  return [...out];
}

/** Lowercase words with plurals dropped: "Toe Touches" → ["toe", "touch"]. */
function words(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).map((w) =>
    /(ss|ch|sh|x)es$/.test(w) ? w.slice(0, -2) : /[^s]s$/.test(w) ? w.slice(0, -1) : w,
  );
}

function matches(name: string[], pattern: string): boolean {
  const joined = name.join("");
  const wanted = words(pattern).join("");
  const starts = new Set<number>([0]);
  let at = 0;
  for (const w of name) starts.add((at += w.length));
  for (let i = joined.indexOf(wanted); i >= 0; i = joined.indexOf(wanted, i + 1)) {
    const end = i + wanted.length;
    // "sit-up" is not "sit upright".
    if (wanted.endsWith("up") && !starts.has(end)) continue;
    if (starts.has(i)) return true;
    // Inside one word, "boxjump" is a jump, but "crunch" is no run and "narrow" no row.
    if (wanted.length > 3 && ![...starts].some((s) => s > i && s < end)) return true;
  }
  return false;
}

/**
 * True when `exerciseName` matches any pattern excluded by the declared
 * injuries. Returns false when there are no injuries or no match.
 */
export function isExerciseExcluded(exerciseName: string, injuries: readonly string[]): boolean {
  if (injuries.length === 0) return false;
  const name = words(exerciseName);
  return movementsExcludedFor(injuries).some((pattern) => matches(name, pattern));
}

/** A run workout holds no exercises, so its movement is checked by its kind. */
export function isRunExcluded(workout: Pick<Workout, "kind" | "name">, injuries: readonly string[]): boolean {
  return workout.kind === "run" && isExerciseExcluded(`run ${workout.name}`, injuries);
}
