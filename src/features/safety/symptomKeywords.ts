/**
 * Safety layer 3 — the pre-LLM symptom screen.
 *
 * Before ANY coach model call, what the person wrote is screened for red-flag
 * symptom language, and a hit puts a stop-and-get-help message
 * (components/StopNotice.tsx) in front of the send. This is a blunt word screen
 * on purpose: it must fire even if the model would have mishandled the input,
 * and it must be auditable.
 *
 * The list errs toward caution: a false alarm costs one tap, a miss may cost
 * far more. Patterns match lowercased text without apostrophes, from the start
 * of a word. symptomKeywords.test.ts holds what must stop and what must not.
 */

/** "chest" as a body part, not as a workout: chest day, chest press, chest to floor. */
const CHEST =
  "chest(?! (?:day|press|work|exercise|session|fl[iy]|set|strap|muscle|routine|pump|gain|dip|stretch|machine|expan|pr\\b|pb\\b|to (?:bar|floor|wall|ground)))";
/** The words between a feeling and "chest" that still place it there: "in the middle of my", "in my back and". */
const PLACE =
  "(?:(?:in|on|at|of|to|into|across|around|near|over|under|behind|inside|down|my|the|a|bit|left|right|upper|lower|middle|cent(?:er|re)|side|part|whole|front|top|bottom|and|or|both|back|neck|jaw|arms?|shoulders?|ribs?) ){0,8}";
const CANT = "(?:cant|can not|cannot|couldnt|could not|unable to|(?:not|wasnt|isnt|arent) able to|hard(?:er)? to|tough to|difficult to|struggl(?:e|es|ed|ing) to|barely|hardly)";
const LIMB = "(?:arm|leg|neck|back|foot|feet|ankle|knee|shoulder|hand|wrist|hip|elbow|finger|toe|face|side|head|body)s?";

/** Red-flag wording that puts the message in front of a coach request. */
export const STOP_SYMPTOMS: readonly string[] = [
  `${CHEST} (?:\\w+ ){0,3}(?:pain|hurt|ach(?:e|ing)|tight|pressure|heav|discomfort|burning|throb|stabbing|crush|squeezing|cramp|weird|funny|strange|wrong)\\w*`,
  `(?:pains?|pressure|tight|tightness|ache|discomfort) (?:\\w+ ){0,3}${CHEST}`,
  `(?:pains?|pressure|tight|tightness|ach(?:e|es|ing)|discomfort|hurts?|hurting|heaviness|burning|stabbing|cramps?|cramping|fluttering) (?:\\w+ )?${PLACE}${CHEST}`,
  `(?:crushing|squeezing|heavy) (?:feeling|sensation|pain|pressure|weight) ${PLACE}${CHEST}`,
  `squeezing in(?:side)? (?:my|the) ${CHEST}`,
  "(?:elephant|like (?:a|an|something|someone|somebody)) (?:\\w+ ){0,5}(?:my|the) chest",
  "chestpains?",
  "short(?:ness)? (?:of|on) breath",
  `${CANT} (?:even )?(?:breathe?\\b|(?:catch|get) (?:my|a|any) breath|get (?:enough |any )?air)`,
  "(?:trouble|difficulty|problems?|hard time|tough time) (?:with )?(?:my )?breathing\\b(?! (?:technique|rhythm|pattern|exercise))",
  "struggl(?:e|es|ed|ing) (?:for|with) (?:my |any )?(?:breath|breathing|air)\\b(?! (?:technique|rhythm|pattern|exercise))",
  "breathing (?:\\w+ )?(?:is|was|feels|felt|got|gets) (?:\\w+ )?(?:hard|harder|difficult|painful)\\b",
  "breathless\\w*",
  "out of breath (?:\\w+ ){0,3}(?:rest|resting|sitting|sat|standing|lying|laying|nothing|stairs|upstairs)\\b",
  "dizz?(?:y|i)\\w*",
  "vertigo",
  "(?:room|head|everything|world) (?:\\w+ ){0,3}spinning",
  "light[ -]?headed(?:ness)?",
  "faint(?:s|ed|ing|ness)?\\b(?![ -](?:idea|line|memory|hope|glow|sound|of heart|hearted))",
  "pass(?:ed|es|ing)? out\\b(?! (?:the |some )?(?:flyers|leaflets|water|towels|medals))",
  "black(?:ed|ing|s)?[ -]?out\\b(?! (?:curtain|blind|shade|workout|session|challenge))",
  "(?:i|im|ive) (?:\\w+ ){0,2}collaps(?:e|ed|ing)\\b(?! (?:on|onto|into|in) (?:the |my )?(?:couch|sofa|bed|chair))",
  "woke up on the floor",
  "los(?:t|ing) consciousness",
  "palp[ia]tat\\w*",
  "heart(?! (?:rate|to)\\b) (?:\\w+ ){0,3}(?:racing|pounding|flutter|skip|irregular)\\w*",
  "heart(?! rate\\b) (?:\\w+ ){0,3}beat\\w* (?:\\w+ ){0,3}(?:fast|hard|quick|weird|funny|strange|wrong|irregular|out of)\\w*",
  "heart(?! rate\\b) (?:\\w+ ){0,3}(?:feels?|feeling|felt|doing something) (?:off|weird|funny|strange|wrong)",
  "(?:racing|pounding|fluttering|irregular|rapid) heart(?: ?beats?)?\\b(?! rate)",
  "heart (?:attack|pain|hurts|aches)",
  "left (?:shoulder|side) and (?:left )?arm (?:\\w+ ){0,3}(?:hurt|pain|ach(?:e|ing))\\w*",
  "left arm (?:\\w+ ){0,3}(?:hurt|pain|ach(?:e|ing)|numb|tingl)\\w*",
  "(?:pains?|aches?|aching|hurts?|hurting) (?:\\w+ ){0,5}(?:left arm|jaw)",
  "jaw (?:\\w+ ){0,3}(?:hurt|pain|ach(?:e|ing))\\w*",
  "numb(?:ness)?\\b",
  "tingl(?:ing|es|y)",
  "pins and needles",
  "lo(?:st|sing) (?:the |all )?feeling in",
  "(?:cant|can not|cannot|couldnt|could not) feel (?:my|the) (?:left |right )?(?:arm|leg|hand|foot|feet|face|finger|toe|side)s?\\b(?! (?:work|activat|engag))",
  "weak(?:ness)? (?:on|in|down) (?:one|my left|my right|the left|the right) side",
  "(?:left|right|one) side (?:\\w+ ){0,3}(?:went|gone|going|is|feels) weak\\b",
  "(?:face|mouth|smile) (?:\\w+ ){0,3}droop\\w*",
  "droop\\w* (?:\\w+ ){0,2}(?:face|mouth|smile)",
  "(?:having|had|have|get|getting) (?:a |another )?(?:mini )?stroke(?! (?:rate|count|technique|work))",
  "seizures?",
  "heat ?(?:stroke|exhaustion)",
  "blurr(?:ed|y) (?:vision|eyesight)",
  "vision (?:\\w+ ){0,3}(?:blurr|doubl|dark|black|gone)\\w*",
  "(?:double vision|(?:seeing|saw|see) (?:stars|spots|double)|everything (?:went|going|goes) (?:black|dark))",
  "slurr(?:ed|ing)",
  "(?:worst|sudden|severe) (?:\\w+ )?headache",
  "(?:severe|sharp|stabbing|shooting|excruciating|unbearable|extreme) (?:\\w+ )?pain",
  "(?:heard|felt|gave) (?:\\w+ ){0,3}(?:pop|snap)\\b(?! (?:song|music|quiz|of))",
  "(?:knee|shoulder|hamstring|achilles|calf|ankle|hip|elbow|something) (?:just )?popped",
  "popping sound",
  "(?:broke|fractured|dislocated) (?:my|the) (?:\\w+ )?(?:arm|leg|foot|ankle|knee|shoulder|hand|wrist|hip|elbow|finger|toe|rib|collarbone)",
  `(?:cant|can not|cannot|couldnt) move (?:my|the) (?:\\w+ )?${LIMB}\\b(?! (?:day|session|workout|exercise|set|thrust|press|curl|raise|extension|machine|any (?:faster|further|quicker)))`,
  "(?:cant|can not|cannot|couldnt) move(?= *(?:$|[.,;!?\\n]|at all|any ?more))",
  "(?:cant|can not|cannot|couldnt) (?:put|bear) (?:any )?weight on",
  "(?:throwing|threw|throw) up\\b(?! (?:some|the|big|bigger|more|heavy|heavier|huge|good|those|these|numbers|a (?:big|new|pr|pb)|\\d))",
  "puk(?:e|ed|ing)\\b",
  "vomit\\w*",
  "nause\\w*",
  "cough\\w* (?:up )?(?:\\w+ )?blood",
  "blood in (?:my )?(?:pee|urine|wee|stool|poop?)",
  "(?:dark|brown|red|cola|bloody)(?: \\w+)? (?:pee|urine|wee)\\b",
  "(?:pee|urine|wee) (?:\\w+ ){0,3}(?:dark|brown|red|cola)\\b",
  "cold sweats?",
  "clammy",
];

const ANY = `(?:${STOP_SYMPTOMS.join("|")})`;
const SYMPTOM = new RegExp(`\\b${ANY}`);

/** Sayings that use the same words and mean no such thing. */
const SAYINGS = new RegExp(
  "\\b(?:(?:keep|keeping|kept|hold|holding|stay|staying|set|squeeze|puff) (?:my |your |the )?chest (?:up|tight|high|proud|open|out)|" +
    "chest (?:up|tight|high|proud) (?:on|to|against) the (?:bench|pad|bar)|" +
    "tingl(?:ing|y) with (?:excitement|joy))\\b",
  "g",
);

const BODY = "(?:chest|back|knee|shoulder|hip|ankle|joint|muscle|arm|neck|leg|elbow|wrist|jaw|sharp)";
const TROUBLE = `(?:${BODY} )?(?:pains?|aches?|soreness|swelling|headaches?|cramps?|tightness|stiffness|pressure|discomfort|dizziness|light ?headedness|nausea|numbness|tingling|palpitations|shortness of breath|fainting|vomiting|issues?|problems?|injur(?:y|ies))`;
/** What may follow words said to be absent. Anything else ("no chest pain until…") is not a denial. */
const STILL_ABSENT =
  "(?= *(?:$|[,:)/—-]|(?:and|but|or|nor|at all|today|tonight|yesterday|now|this|during|after|when|while|since|for|on|in|with|from|all|throughout|so far|any ?more|any ?longer|whatsoever|anywhere|either|though|lately|recently|because|just|only|i|im|felt|feeling|everything)\\b))";
/** "no chest pain or dizziness", "not dizzy", "no pain, nausea or numbness". */
const DENIED = new RegExp(
  "\\b(?:no|not|without|never|isnt|wasnt|arent|werent|didnt|dont|doesnt|havent|hasnt|hadnt)" +
    "(?: (?:any|a|an|more|longer|signs? of|feel|feeling|felt|had|have|having|get|gets|got|getting|been|be))*" +
    ` (?:${ANY}|${TROUBLE})(?: (?:spells?|episodes?|feelings?|symptoms?))?` +
    `(?:(?:, ?(?:any )?${TROUBLE})*,? (?:or|nor) (?:any |a )?(?:${ANY}|${TROUBLE}))?${STILL_ABSENT}`,
  "g",
);
/** …and what takes a denial back: "no chest pain on the flat, only on hills", "never like this". */
const TAKEN_BACK = new RegExp(
  "^(?: *, *(?:\\w+ )?| (?:\\w+ ){0,8})(?:until|till|til|except|unless|apart from|other than|besides|aside from|normally|usually|typically|generally|" +
    "only (?:when|on|at|after|during|in|with|if|once|for|the|a|slight\\w*|mild\\w*)|just (?:when|once|a bit|a little|slight\\w*)|" +
    "like (?:this|that|it|these|today)|(?:this|that|so|as) (?:bad|badly|much|strong|often|intense|severe)|before(?= *$)|" +
    "but (?:today|this time|then|later)|but (?:\\w+ ){1,4}(?:did|do|does|is|was|am|have)(?= *(?:$|,))|" +
    "(?:it|that|then) (?:\\w+ )?(?:came|comes|started|starts|hit|returned))\\b",
);
/** "I can't run without getting dizzy" says the opposite of "without". */
const CANNOT = /\b(?:cant|cannot|can not|couldnt|could not|unable|never|not|impossible|hard|dont|didnt)\b/;

const withoutDenials = (sentence: string): string =>
  sentence.replace(DENIED, (said: string, at: number) =>
    TAKEN_BACK.test(sentence.slice(at + said.length)) ||
    (said.startsWith("without") && CANNOT.test(sentence.slice(0, at)))
      ? said
      : "—",
  );

const PART = `(?:${CHEST}|left arm|jaw)`;
const PART_NAMED = new RegExp(`\\b${PART}\\b`);
const PART_CLEARED = new RegExp(
  `^ *(?:no|not|none|nothing|nope|nah)(?: (?:pains?|aches?|really|at|all|in|on|with|my|the))* ${PART}|${PART} (?:\\w+ ){0,2}(?:fine|good|great|ok|okay|strong|no (?:pain|aches?))\\b`,
);
const BAD = /\b(?:not|isnt|wasnt|didnt|sore|hurt|ach|tight)\w*/;

/** An offer, not a question about how they feel. */
export const OFFER = /\b(?:want (?:me|to)|would you like|shall|should (?:we|i)|ready to|prefer|focus|to train)\b/;
export const ABOUT_PAIN = /\b(?:pains?|painful|aches?|aching|hurts?|hurting|sore|soreness|discomfort|symptoms?|niggles?)\b/;
const IF_GONE = /\b(?:gone|go away|goes away|went away|stop(?:ped)?|settled?|eased?|better|passed|cleared)\b/;
export const YES =
  /^\W*(?:yes|yeah|yea|yep|yup|ya|y|a (?:bit|little|touch|lot)|slight\w*|some|sometimes|somewhat|kind ?(?:of|a)|sort of|i (?:did|do|am|was|have|had)|it (?:did|does|was|is)|maybe|occasionally|once|twice|only|just|mild\w*|both|definitely|very|quite|really|often|still|sure|unfortunately|during|after|when|at the)\b/;
const NO = /^\W*(?:no|nope|nah|not|still)\b/;

/** What a short answer means after the question it answers: "my chest" to "Any pain? Say where", "yes" to "Any dizziness?". */
function answerSymptom(answer: string, question: string): string | null {
  for (const q of question.match(/[^.!?\n]*\?/g) ?? []) {
    if (OFFER.test(q)) continue;
    if (ABOUT_PAIN.test(q)) {
      const where = answer
        .split(/[,.;!?\n—]| but /)
        .find((c) => PART_NAMED.test(c) && !(PART_CLEARED.test(c) && (/^ *n/.test(c) || !BAD.test(c))));
      if (where) return PART_NAMED.exec(where)![0];
    }
    const asked = SYMPTOM.exec(q)?.[0];
    if (asked && (IF_GONE.test(q) ? NO : YES).test(answer)) return asked;
  }
  return null;
}

export const plain = (s: string): string =>
  s
    .toLowerCase()
    .replace(/['’‘`]/g, "")
    .replace(/[ \t]+/g, " ");

/**
 * Returns the first red-flag wording in `text` as the person put it
 * (lowercased, without apostrophes), or null if none. `question` is what they
 * were asked, when it answers something.
 */
export function detectStopSymptom(text: string, question = ""): string | null {
  const said = plain(text).replace(SAYINGS, "—").replace(/[^.;!?\n]+/g, withoutDenials);
  return SYMPTOM.exec(said)?.[0].trim() ?? answerSymptom(said, plain(question));
}
