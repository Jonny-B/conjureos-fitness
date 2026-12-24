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
 * hyphens and plurals are ignored ("push-up" catches "Pushups"), and so is a word
 * inside a press, raise, row or extension ("Overhead Dumbbell Press"). Keep patterns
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

/** An injury in a sentence: "lower back". */
export const injuryName = (id: string): string =>
  INJURY_REGIONS.find((r) => r.id === id)?.label.toLowerCase() ?? id;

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

/** Plain words that only read like a movement: "skip none", "3 days in a row". */
const PLAIN_WORDS =
  /\b(?:(?:never|dont|do not|not|no|without) skip(?:ping)?(?! rope)|skip (?:none|no|nothing|any|a|the|my|days?|workouts?|sessions?)|in a row|(?:in|over) the long run|run(?:ning)? (?:through|out of)|jump ?-?start|dip (?:in|into)|clean (?:eating|up|diet|food|meals?)|eat(?:ing)? clean)\b/g;

/** Movements whose name often has a word in the middle: "overhead dumbbell press". */
const OPENS = /^(?:press|raise|row|extension)$/;
/** …but not one of these, which makes it another movement: "side leg raise". */
const ANOTHER = new Set(["leg", "bench", "chest", "calf", "hip", "knee", "to", "and", "or", "with", "then"]);

/** In a note only these may stand in the middle: "overhead dumbbell press", never "shoulders down, press". */
const EQUIPMENT = /^(?:dumbbell|db|barbell|kettlebell|kb|band|banded|cable|machine|plate|landmine|seated|standing|single|one|arm|strict|light)$/;

function matchesApart(name: string[], pattern: string, inNote: boolean): boolean {
  const [first, last, more] = words(pattern);
  if (!first || !last || more || !OPENS.test(last)) return false;
  return name.some((w, i) => {
    if (w !== first) return false;
    const end = name.indexOf(last, i + 1);
    return end > 0 && end - i <= 3 && !name.slice(i + 1, end).some((between) => (inNote ? !EQUIPMENT.test(between) : ANOTHER.has(between)));
  });
}

/** A run that does not say so, unless it says it is something else. */
const RUNS = new Set(["treadmill", "5k", "10k", "parkrun", "marathon"]);
const NOT_A_RUN = /^(?:walk|hike|row|bike|bicycle|cycle|cycl|ride|rid|spin|swim|ski|elliptical|erg)/;

function matches(name: string[], pattern: string, inNote = false): boolean {
  if (matchesApart(name, pattern, inNote)) return true;
  if (pattern === "run" && name.some((w) => RUNS.has(w)) && !name.some((w) => NOT_A_RUN.test(w))) return true;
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
  const name = words(exerciseName.toLowerCase().replace(/['’]/g, "").replace(PLAIN_WORDS, " , "));
  return movementsExcludedFor(injuries).some((pattern) => matches(name, pattern));
}

/** How to do an exercise, in words that are also movements: "press up through your heels",
 *  "sit up tall", "keep your neck long", "keep it clean". Written "push-up" or "3 push up", it is the movement. */
const CUES =
  /(?<!\b(?:a|an|one|each|every|per|\d+) )\b(?:press|push|pull|sit|step|chin) up\b|\b(?:necks?|wrists?)\b(?! (?:curl|extension|flexion|bridge|roll|circle))|\b(?:keep|stay|keeping|staying) (?:\w+ ){0,3}clean\b|\bclean (?:form|reps?|lines?|technique|movement)\b|\brun your (?:hands?|fingers?|palms?)\b|\bcurl (?:your|the) (?:toes?|fingers?|pelvis|hips?|tailbone|spine|ribs?|shoulders?)\b/g;
/** …and what it says to leave out: "no jumping", "don't let your hips dip". */
const LEFT_OUT =
  /\b(?:no|not|avoid(?:ing)?|without|never|dont|do not|instead of|rather than)(?! (?:rest|break|paus|stop)\w*)(?: (?!(?:and|but|then)\b)[\w-]+){1,4}/g;

/** True when a note (or a workout's description) names a movement the injuries rule out. */
export function isNoteExcluded(note: string, injuries: readonly string[]): boolean {
  if (injuries.length === 0) return false;
  let text = note.toLowerCase().replace(/['’]/g, "");
  for (const plain of [PLAIN_WORDS, CUES, LEFT_OUT]) text = text.replace(plain, " , ");
  // Phrase by phrase: "lie on your side, raise the top knee" is no side raise.
  const phrases = text.split(/[.,;:!?()\n]+/).map(words);
  return movementsExcludedFor(injuries).some((pattern) => phrases.some((p) => matches(p, pattern, true)));
}

/** A run workout holds no exercises, so its movement is checked by its kind. */
export function isRunExcluded(workout: Pick<Workout, "kind" | "name">, injuries: readonly string[]): boolean {
  return workout.kind === "run" && isExerciseExcluded(`run ${workout.name}`, injuries);
}
