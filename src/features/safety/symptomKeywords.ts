/**
 * Safety layer 3 — the pre-LLM symptom screen.
 *
 * Before ANY coach model call, what the person wrote is screened for red-flag
 * symptom language, and a hit puts a stop-and-get-help message
 * (components/StopNotice.tsx) in front of the send. This is a blunt word screen
 * on purpose: it must fire even if the model would have mishandled the input,
 * and it must be auditable.
 *
 * The list errs toward caution — a false alarm costs one tap, a miss may cost
 * far more. Patterns match lowercased text without apostrophes, from the start
 * of a word.
 */

/** "chest" as a body part, not as a workout: chest day, chest press. */
const CHEST = "chest(?! (?:day|press|work|exercise|session|fl[iy]|set|strap|muscle))";

/** Red-flag wording that puts the message in front of a coach request. */
export const STOP_SYMPTOMS: readonly string[] = [
  `${CHEST} (?:\\w+ ){0,3}(?:pain|hurt|ach(?:e|ing)|tight|pressure|heav|discomfort)\\w*`,
  `(?:pains?|pressure|tight|tightness|ache|discomfort) (?:\\w+ ){0,3}${CHEST}`,
  "short(?:ness)? of breath",
  "(?:cant|cannot|couldnt|could not|hard to|struggling to) (?:breathe|(?:catch|get) my breath)",
  "(?:trouble|difficulty|problems) breathing",
  "dizz(?:y|iness)",
  "light[ -]?headed(?:ness)?",
  "faint(?:s|ed|ing)?\\b",
  "pass(?:ed|es|ing)? out",
  "black(?:ed|ing|s)?[ -]?out",
  "los(?:t|ing) consciousness",
  "palpitations?",
  "heart(?! rate) (?:\\w+ ){0,3}(?:racing|pounding|flutter|skip)\\w*",
  "(?:racing|pounding|fluttering|irregular) heart(?: ?beat)?\\b(?! rate)",
  "heart (?:attack|pain)",
  "left arm (?:\\w+ ){0,2}(?:hurt|pain|ach(?:e|ing))\\w*",
  "pain (?:\\w+ ){0,3}(?:left arm|jaw)",
  "numb(?:ness)?\\b",
  "tingl(?:ing|es|y)",
  "blurr(?:ed|y) vision",
  "vision (?:\\w+ ){0,2}(?:blurr|double)\\w*",
  "slurr(?:ed|ing)",
  "(?:severe|sharp|stabbing|excruciating|unbearable) pain",
  "(?:heard|felt) (?:a|something) pop",
  "popping sound",
  "(?:cant|cannot|couldnt) move (?:my|the) (?:\\w+ )?(?:arm|leg|neck|back|foot|feet|ankle|knee|shoulder|hand|wrist|hip|elbow|finger|toe|face|side|head|body)s?\\b",
  "(?:cant|cannot|couldnt) move(?= *(?:$|[.,;!?\\n]|at all|any ?more))",
  "(?:throwing|threw|throw) up",
  "vomit\\w*",
  "nause(?:a|ous|ated)",
  "cold sweats?",
  "clammy",
];

const ANY = `(?:${STOP_SYMPTOMS.join("|")})`;
const SYMPTOM = new RegExp(`\\b${ANY}`);
/** "no chest pain or dizziness", "not dizzy": said to be absent, right before the words. */
const DENIED = new RegExp(
  `\\b(?:no|not|without|never|isnt|wasnt|didnt (?:have|get|feel)|dont (?:have|get|feel))(?: any| a| feeling| felt| had)* ${ANY}(?: (?:or|nor) (?:any )?${ANY})*`,
  "g",
);

/**
 * Returns the first red-flag wording in `text` as the person put it
 * (lowercased, without apostrophes), or null if none.
 */
export function detectStopSymptom(text: string): string | null {
  const t = text.toLowerCase().replace(/['’‘]/g, "").replace(/[ \t]+/g, " ");
  return SYMPTOM.exec(t.replace(DENIED, "—"))?.[0].trim() ?? null;
}
