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
  "(?:chest(?! (?:day|press(?:es|ing)?\\b|work|exercise|session|fl[iy]|set|strap|muscle|routine|pump|gain|dip|stretch|machine|expan|pr\\b|pb\\b|to (?:bar|floor|wall|ground)))|breast ?bone|sternum)";
/** The heart itself: not its rate, and not in a saying. */
const HEART = "heart(?! (?:rate|to|and soul|(?:wasnt|isnt|was not|is not) in)\\b)";
/** The words between a feeling and "chest" that still place it there: "in the middle of my", "in my back and". */
const PLACE =
  "(?:(?:in|on|at|of|to|into|across|around|near|over|under|behind|inside|down|my|the|a|bit|left|right|upper|lower|middle|cent(?:er|re)|side|part|whole|front|top|bottom|and|or|both|back|neck|jaw|arms?|shoulders?|ribs?) ){0,8}";
const CANT = "(?:cant|can not|cannot|couldnt|could not|unable to|(?:not|wasnt|isnt|arent) able to|hard(?:er)? to|tough to|difficult to|struggl(?:e|es|ed|ing) to|barely|hardly)";
const LIMB = "(?:arm|leg|neck|back|foot|feet|ankle|knee|shoulder|hand|wrist|hip|elbow|finger|toe|face|side|head|body)s?";

/** What cannot wait in a pregnancy. */
const BELLY = "(?:stomach|belly|tummy|abdomen|abdominal|pelvis|pelvic)";
const CONTRACTIONS =
  "(?<!\\b(?:muscle|muscular|isometric|eccentric|concentric|peak) )contractions?\\b(?!(?: \\w+){0,3} (?:biceps?|triceps?|quads?|glutes?|hamstrings?|calves|calf|lats?|pecs?|chest|abs|core|delts?|traps?|shoulders?|muscles?|curls?|press(?:es)?|rows?|raises?|reps?|sets?|squats?|bridges?|thrusts?)\\b)";
const LABOUR =
  `(?:(?:bleed(?:s|ing)?|bled|blood(?! (?:pressure|sugars?|tests?|type|flow|work|glucose|samples?|thinners?))|spotting|leaking|(?<!\\b(?:legs?|calf|calves|foot|feet|toes?|hamstrings?|muscle) )(?:cramps?|cramping)|` +
  `${BELLY} (?:\\w+ ){0,2}(?:hurt\\w*|ach\\w*|pains?|cramp\\w*)|pains? (?:in|across) (?:my |the )?(?:\\w+ )?${BELLY})\\b|${CONTRACTIONS})`;

export type StopKind = "urgent" | "dizzy" | "vision" | "numb" | "pain" | "injury" | "sick" | "heat";

/**
 * Red-flag wording that puts the message in front of a coach request, by kind.
 * Chest, breathing, heart, fainting, a pregnancy in trouble and what may be a
 * stroke or bleeding are
 * `urgent`: they stop every time.
 */
export const STOP_SYMPTOMS: Readonly<Record<StopKind, readonly string[]>> = {
  urgent: [
    `${CHEST} (?:\\w+ ){0,3}(?:pain|hurt|ach(?:e|ing)|tight|pressure|heav|discomfort|burning|throb|stabbing|crush|squeezing|cramp|twinge|weird|funny|strange|wrong)\\w*`,
    `(?:pains?|pressure|tight|tightness|ache|discomfort) (?:\\w+ ){0,3}${CHEST}`,
    `(?:pains?|pressure|tight|tightness|ach(?:e|es|ing)|discomfort|hurts?|hurting|heaviness|burning|stabbing|cramps?|cramping|fluttering) (?:\\w+ )?${PLACE}${CHEST}`,
    `(?:crushing|squeezing|heavy) (?:feeling|sensation|pain|pressure|weight) ${PLACE}${CHEST}`,
    `squeezing in(?:side)? (?:my|the) ${CHEST}`,
    `${CHEST} (?:\\w+ ){0,5}(?:squeezed|crushed)`,
    `${CHEST} (?:\\w+ )?(?:feels?|felt) (?:\\w+ ){0,2}(?:full(?!.*\\bpump)|off|bad|odd)\\b`,
    `(?:twinges?|stitch|pinch\\w*|knife|something (?:is |feels |felt |was )?(?:off|wrong|weird|odd)|uncomfortable) (?:\\w+ ){0,2}(?:in|with) (?:my|the) ${CHEST}`,
    `achy ${CHEST}`,
    "angina",
    "(?:elephant|like (?:a|an|something|someone|somebody)) (?:\\w+ ){0,5}(?:my|the) chest",
    "ches?t? ?p(?:ai|ia)ns?\\b",
    "short(?:nes+)? (?:of|on) breath",
    "(?:hurts?|hurting|pains?|painful) (?:(?:a|bit|lot|little|badly|really|so|much) ){0,3}(?:to|when|whenever|if|while|every time|each time|as|with) (?:(?:i|im|am|try to|take|taking|a|my|each|every|deep) ){0,4}(?:breath(?:e|ing|s)?|inhal\\w*)\\b",
    "gasp(?:s|ed|ing)? (?:\\w+ )?(?:air|breath)\\b",
    `${CANT} (?:even )?(?:breathe?\\b|(?:catch|get) (?:(?:my|a|any) )?breath|get (?:enough |any )?air)`,
    "(?:trouble|difficulty|problems?|hard time|tough time) (?:with )?(?:my )?breathing\\b(?! (?:technique|rhythm|pattern|exercise))",
    "struggl(?:e|es|ed|ing) (?:for|with) (?:my |any )?(?:breath|breathing|air)\\b(?! (?:technique|rhythm|pattern|exercise))",
    "breathing (?:\\w+ )?(?:is|was|feels|felt|got|gets) (?:\\w+ )?(?:hard|harder|difficult|painful)\\b",
    "breathless\\w*",
    "out of breath (?:\\w+ ){0,3}(?:rest|resting|sitting|sat|standing|lying|laying|nothing|stairs|upstairs)\\b",
    "faint(?:s|ed|ing|ness)?\\b(?![ -](?:idea|line|memory|hope|glow|sound|of heart|hearted))",
    "pass(?:ed|es|ing)? out\\b(?! (?:the |some )?(?:flyers|leaflets|water|towels|medals))",
    "black(?:ed|ing|s)?[ -]?out\\b(?! (?:curtain|blind|shade|workout|session|challenge))",
    "(?:i|im|ive) (?:\\w+ ){0,2}collaps(?:e|ed|ing)\\b(?! (?:on|onto|into|in) (?:the |my )?(?:couch|sofa|bed|chair))",
    "(?<!\\b(?:form|knees?|arch(?:es)?|hips?|core|back) )(?:nearly|almost) collapsed",
    "woke up on the floor",
    "(?:everything|vision)(?! was (?:\\w+ )?dark (?:on|at|outside|out)\\b) (?:\\w+ ){0,2}(?:black|dark|gone)\\b",
    "los(?:t|ing) consciousness",
    "palp[ia]tat\\w*",
    "heart(?! (?:rate|to)\\b) (?:\\w+ ){0,3}(?:racing|pounding|flutter|skip|irregular)\\w*",
    "heart(?! rate\\b) (?:\\w+ ){0,3}beat\\w* (?:\\w+ ){0,3}(?:fast|hard|quick|weird|funny|strange|wrong|irregular|out of)\\w*",
    "heart(?! rate\\b) (?:\\w+ ){0,3}(?:feels?|feeling|felt|doing something) (?:off|weird|funny|strange|wrong)",
    "heart (?:rate )?(?:\\w+ )?(?:wont|will not|wouldnt|doesnt|didnt|isnt|not) (?:\\w+ )?(?:(?:com|go|slow|calm|settl|dropp?)(?:e|es|ing)? down|slow|settle|calm|drop)(?= *(?:$|[.,;!?\\n]|after|even|now|for|at all))",
    "heart (?:rate )?(?:is|was|feels|felt|went) (?:\\w+ )?(?:irregular|erratic|all over the place)\\b",
    "heart (?:is|was) (?:\\w+ )?(?:crazy|mad|nuts)\\b",
    "(?:racing|pounding|fluttering|irregular|rapid) heart(?: ?beats?)?\\b(?! rate)",
    "heart (?:attack|pain|hurts|aches)",
    "left (?:shoulder|side) and (?:left )?arm (?:\\w+ ){0,3}(?:hurt|pain|ach(?:e|ing))\\w*",
    "left arm (?:\\w+ ){0,3}(?:hurt|pain|ach(?:e|ing)|numb|tingl)\\w*",
    "left arm (?:feels|felt|is|was|went|goes|going) (?:\\w+ )?heavy\\b",
    "(?:pains?|aches?|aching|hurts?|hurting) (?:\\w+ ){0,3}left (?:shoulder|side) and (?:my |left )?arm\\b",
    "(?:pains?|aches?|aching|hurts?|hurting) (?:\\w+ ){0,5}(?:left arm|jaw)",
    "jaw (?:\\w+ ){0,3}(?:hurt|pain|ach(?:e|ing))\\w*",
    "weak(?:ness)? (?:on|in|down) (?:one|my left|my right|the left|the right) side",
    "(?:left|right|one) side (?:\\w+ ){0,3}(?:went|gone|going|feels|suddenly) (?:\\w+ )?weak\\b",
    "(?:whole|entire) (?:left |right )?side (?:\\w+ ){0,3}weak\\b",
    "(?:face|mouth|lips?|tongue|(?:one|left|right) side) (?:\\w+ ){0,3}(?:numb|tingl)\\w*",
    "(?:face|mouth|smile) (?:\\w+ ){0,3}droop\\w*",
    "droop\\w* (?:\\w+ ){0,2}(?:face|mouth|smile)",
    "(?:having|had|have|get|getting) (?:a |another )?(?:mini )?stroke(?! (?:rate|count|technique|work))",
    "seizures?",
    "slurr(?:ed|ing)",
    "(?:left|right|one) side (?:\\w+ ){0,3}weak (?:\\w+ ){0,3}(?:sudden\\w*|now|today|since|after)\\b",
    "sudden\\w* (?:\\w+ ){0,3}side (?:\\w+ ){0,2}weak\\b",
    "sudden(?:ly)? (?:\\w+ )?(?:weak(?:ness)?|numb(?:ness)?)\\b",
    "(?:cant|can not|cannot|couldnt) (?:speak|talk) (?:properly|right|clearly)",
    "(?:worst|sudden|severe) (?:\\w+ )?headache",
    "cough\\w* (?:up )?(?:\\w+ )?blood",
    `pregnan\\w*\\b[^]{0,200}?\\b${LABOUR}`,
    `${LABOUR}[^]{0,200}?\\bpregnan\\w*`,
    "vaginal bleeding",
    `(?:having|had|got|getting|feel|feeling|started) (?:\\w+ ){0,2}${CONTRACTIONS}`,
    `${CONTRACTIONS} (?:have |are |keep )?(?:started|starting|every|coming|getting)\\b`,
    "in labou?r\\b",
    "waters? (?:has |have |just )?(?:broke|broken)\\b",
    "babys? (?:\\w+ ){0,2}(?:not|isnt|hasnt|stopped|less) (?:\\w+ ){0,2}(?:mov|kick)\\w*\\b(?! (?:to|into|out|house|rooms?)\\b)",
    "(?:havent|have not|hasnt|didnt|did not|cant|cannot|can not|not|dont|stopped) (?:\\w+ ){0,2}(?:felt|feel|feeling) (?:(?:the|my|our|any) )?(?:baby|kicks)\\b",
    "(?:no|less|fewer|reduced) (?:kicks|movements?) (?:\\w+ ){0,3}baby\\b",
    "baby (?:is )?(?:moving|kicking) less\\b",
    "blood in (?:my )?(?:pee|urine|wee|stool|poop?)",
    "(?:dark|brown|red|cola|bloody)(?: \\w+)? (?:pee|urine|wee)\\b",
    "(?:pee|urine|wee) (?:\\w+ ){0,3}(?:dark|brown|red|cola)\\b",
  ],
  dizzy: [
    "diz+(?:y|i)\\w*",
    "woozy",
    "vertigo",
    "(?:room|head|everything|world) (?:\\w+ ){0,3}spinning",
    "light[ -]?headed(?:ness)?",
  ],
  vision: [
    "blurr(?:ed|y) (?:vision|eyesight)",
    "vision (?:\\w+ ){0,3}(?:blurr|doubl|darken|dimm|fad(?:e|ing)|narrow)\\w*",
    "(?:(?:double|tunnel) vision|(?:seeing|saw|see) (?:black )?(?:stars|spots|double))",
  ],
  numb: [
    "numb(?:ness)?\\b",
    "tingl(?:ing|es|y)",
    "pins and needles",
    "lo(?:st|sing) (?:the |all )?feeling in",
    "(?:cant|can not|cannot|couldnt|could not) feel (?:my|the) (?:left |right )?(?:arm|leg|hand|foot|feet|face|finger|toe|side)s?\\b(?! (?:work|activat|engag))",
  ],
  pain: [
    "(?:severe|sharp|stabbing|shooting|excruciating|unbearable|extreme) (?:\\w+ )?pain",
  ],
  injury: [
    "(?:heard|felt|gave) (?:\\w+ ){0,3}(?:pop|snap)\\b(?! (?:song|music|quiz|of))",
    "(?:knee|shoulder|hamstring|achilles|calf|ankle|hip|elbow|something) (?:just )?popped",
    "popping sound",
    "(?:broke|fractured|dislocated) (?:my|the) (?:\\w+ )?(?:arm|leg|foot|ankle|knee|shoulder|hand|wrist|hip|elbow|finger|toe|rib|collarbone)",
    `(?:cant|can not|cannot|couldnt) move (?:my|the) (?:\\w+ )?${LIMB}\\b(?! (?:day|session|workout|exercise|set|thrust|press|curl|raise|extension|machine|any (?:faster|further|quicker)))`,
    "(?:cant|can not|cannot|couldnt) move(?= *(?:$|[.,;!?\\n]|at all|any ?more))",
    "(?:cant|can not|cannot|couldnt) (?:put|bear) (?:any )?(?:weight|pressure) (?:on|through) (?:my|it|that|this|either|one|the (?:left|right|leg|foot|ankle|knee|hip|heel|toes?|arm|wrist|hand))\\b",
    "(?:cant|can not|cannot|couldnt) bear (?:any )?weight\\b",
    `${LIMB} (?:\\w+[, ]+){0,8}(?:cant|can not|cannot|couldnt) put (?:any )?weight on(?= *(?:$|[.,;!?\\n]))`,
  ],
  sick: [
    "(?:throwing|threw|throw) up\\b(?! (?:some|the|big|bigger|more|heavy|heavier|huge|good|those|these|numbers|a (?:big|new|pr|pb)|\\d))",
    "puk(?:e|ed|ing)\\b",
    "vomit\\w*",
    "nause\\w*",
  ],
  heat: [
    "heat ?(?:stroke|exhaustion)",
    "cold sweats?",
    "clammy",
  ],
};

/** What cannot wait in a pregnancy the person has already told the app about. */
const LABOUR_ALONE = new RegExp(`\\b${LABOUR}`);

/** Said of something read about before, it is worse now, and that is new. */
const WORSE =
  /\b(?:worse|worst|worsening|cant|cannot|can not|couldnt|so (?:\w+ )?(?:dizzy|numb|sick|bad|badly)|severe|unbearable|both|wont (?:stop|go away)|keeps? (?:coming|happening)|spread(?:s|ing)?|blood)\b/;
export const soundsWorse = (text: string): boolean => WORSE.test(plain(text));

/** Not wanting to live, or hurting oneself on purpose: that is not about a workout at all. */
const CRISIS =
  /\b(?:suicid(?:e|al)\b(?! (?:runs?|sprints?|drills?|push|grip|squats?|shuttles?|ladders?|bench|sets?|circuit|workout|plank))|(?:kill(?:ing)?|harm(?:ing)?) myself\b(?! (?:in|at|on|with|doing|over) (?:the |this |that |my |these )?(?:gym|workouts?|session|squats?|burpees|treadmill|hills?|run|class|training))|self harm\w*|hurt(?:ing)? myself on purpose|(?:end|ending|take|taking) (?:my (?:own )?life|it all)\b(?! (?:back|seriously))|(?:dont|do not|didnt|no longer) want to (?:live|be alive|be here any ?more|wake up)\b(?! (?:like|with|in) )|want(?:ed)? to die\b(?! (?:after|during|on|when|while|doing|every|from|halfway|in the))|better off (?:dead|without me)|no reason to (?:live|go on))\b/;
export const inCrisis = (text: string): boolean => CRISIS.test(plain(text).replace(/([a-z])-(?=[a-z])/g, "$1 "));

const ANY = `(?:${Object.values(STOP_SYMPTOMS).flat().join("|")})`;
const SYMPTOM = new RegExp(`\\b${ANY}`);
const KINDS = Object.entries(STOP_SYMPTOMS).map(
  ([kind, words]) => [kind as StopKind, new RegExp(`\\b(?:${words.join("|")})`)] as const,
);

/** Sayings that use the same words and mean no such thing. */
const SAYINGS = new RegExp(
  "\\b(?:(?:keep|keeping|kept|hold|holding|stay|staying|set|squeeze|puff) (?:my |your |the )?chest (?:up|tight|high|proud|open|out)|" +
    "chest (?:up|tight|high|proud) (?:on|to|against) the (?:bench|pad|bar)|" +
    "tingl(?:ing|y) with (?:excitement|joy)|" +
    "cant feel my legs(?=[^.;?\\n]*\\b(?:(?:great|good|awesome|amazing|best|killer|brutal) (?:session|workout|leg day|day|one)|lol|haha\\w*|love (?:it|this|that))\\b))\\b",
  "g",
);

const BODY = "(?:chest|back|knee|shoulder|hip|ankle|joint|muscle|arm|neck|leg|elbow|wrist|jaw|sharp)";
const TROUBLE = `(?:${BODY} )?(?:pains?|aches?|soreness|swelling|headaches?|cramps?|tightness|stiffness|pressure|discomfort|dizziness|light ?headedness|nausea|numbness|tingling|palpitations|shortness of breath|fainting|vomiting|bleeding|spotting|contractions?|issues?|problems?|injur(?:y|ies))`;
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
const NOT_THE_CHEST = "(?:hips?|legs?|thighs?|calf|calves|quads?|hamstrings?|hammies|glutes?|shoulders?|back|neck|arms?|triceps?|biceps?|core|abs|muscles?|muscle|normal|usual)";
/** …and what takes a denial back: "no chest pain on the flat, only on hills", "never like this". */
const TAKEN_BACK = new RegExp(
  "^(?: *, *(?:\\w+ )?| (?:\\w+,? ){0,8})(?:until|till|til|except|unless|apart from|other than|besides|aside from|normally|usually|typically|generally|" +
    "only (?:when|on|at|after|during|in|with|if|once|for|the|a|slight\\w*|mild\\w*)|just (?:when|once|a bit|a little|slight\\w*)|" +
    "like (?:this|that|it|these|today)|(?:this|that|so|as) (?:bad|badly|much|strong|often|intense|severe)|before(?= *$)|" +
    `(?:just|more|only|rather)(?: like)? (?:an? |some )?(?:(?!${NOT_THE_CHEST}\\b)\\w+ )?(?:pressure|tight\\w*|heav\\w*|squeez\\w*|burn\\w*|weird|odd)(?! (?:\\w+ ){0,2}${NOT_THE_CHEST}\\b)|` +
    "(?:had|did have|got|felt) (?:it|some|one)(?! in)(?= *(?:$|,|yesterday|earlier|this|last|on|during|before|when|while|at|after))|" +
    "(?:it )?was (?:bad|there|awful|earlier|before|during|yesterday|this morning)|(?:but|though|only) earlier|\\w+ (?:\\w+ ){0,5}(?:yes|yeah)(?= *$)|" +
    "but (?:today|this time|then|later)|but (?:\\w+ ){1,4}(?:did|do|does|is|was|am|have)(?= *(?:$|,))|" +
    "(?:it|that|then) (?:\\w+ )?(?:came|comes|started|starts|hit|returned))\\b",
);
/** "I can't run without getting dizzy" says the opposite of "without". */
const CANNOT = /\b(?:havent|hasnt|hadnt|(?:wasnt|werent|isnt|arent) able|cant|cannot|can not|couldnt|could not|unable|never|not|impossible|hard|dont|didnt)\b/;

const withoutDenials = (sentence: string): string =>
  sentence.replace(DENIED, (said: string, at: number) => {
    // "no pain just a tight chest": what comes after "just" is not denied.
    const turn = said.search(/ (?:just|only|but|more like|rather)\b/);
    const rest = turn < 0 ? "" : said.slice(turn);
    return TAKEN_BACK.test(rest + sentence.slice(at + said.length)) ||
      (said.startsWith("without") && CANNOT.test(sentence.slice(0, at)))
      ? said
      : `—${rest}`;
  });

const PART = `(?:${CHEST}|${HEART}|left arm|jaw)`;
const PART_NAMED = new RegExp(`\\b${PART}\\b`);
const PART_CLEARED = new RegExp(
  `^ *(?:no|not|none|nothing|nope|nah)(?: (?:pains?|aches?|really|at|all|in|on|with|my|the))* ${PART}|${PART} (?:\\w+ ){0,2}(?:fine|good|great|ok|okay|strong|no (?:pain|aches?))\\b`,
);
/** What a muscle feels after training, which is not a pain in the chest: not when it came on with effort or a breath. */
const PART_WORKED = /\b(?:soreness|doms)\b(?!.*\b(?:when|while|walk\w*|run\w*|ran|stairs|climb\w*|breath\w*)\b)/;
const BAD = /\b(?:not|isnt|wasnt|didnt|sore|hurt|ach|tight)\w*/;

/** An offer, not a question about how they feel. */
export const OFFER = /\b(?:want (?:me|to)|would you like|shall|should (?:we|i)|ready to|prefer|focus|to train)\b/;
export const ABOUT_PAIN = /\b(?:pains?|painful|aches?|aching|hurts?|hurting|sore|soreness|discomfort|symptoms?|niggles?)\b/;
const IF_GONE = /\b(?:gone|go away|goes away|went away|stop(?:ped)?|settled?|eased?|better|passed|cleared)\b/;
export const YES =
  /^\W*(?:yes|yeah|yea|yep|yup|ya|y|a (?:bit|little|touch|lot)|slight\w*|some|sometimes|somewhat|kind ?(?:of|a)|sort of|i (?:did|do|am|was|have|had)|it (?:did|does|was|is)|maybe|occasionally|once|twice|only|just|mild\w*|both|definitely|very|quite|really|often|still|sure|unfortunately|during|after|when|at the)\b/;
const NO = /^\W*(?:no|nope|nah|not|still)\b/;

/** What stopped a message: the person's own words, and every kind of symptom in it. */
export interface StopFound {
  words: string;
  kinds: StopKind[];
}

const kindsIn = (s: string): StopKind[] => KINDS.filter(([, re]) => re.test(s)).map(([kind]) => kind);

/** What a short answer means after the question it answers: "my chest" to "Any pain? Say where", "yes" to "Any dizziness?". */
function answerSymptom(answer: string, question: string): StopFound | null {
  for (const q of question.match(/[^.!?\n]*\?/g) ?? []) {
    if (OFFER.test(q)) continue;
    if (ABOUT_PAIN.test(q)) {
      const where = answer
        .split(/[,.;!?\n—]| but /)
        .find((c) => PART_NAMED.test(c) && !PART_WORKED.test(c) && !(PART_CLEARED.test(c) && (/^ *n/.test(c) || !BAD.test(c))));
      if (where) return { words: PART_NAMED.exec(where)![0], kinds: ["urgent"] };
    }
    const asked = SYMPTOM.exec(q)?.[0];
    if (asked && (IF_GONE.test(q) ? NO : YES).test(answer)) return { words: asked, kinds: kindsIn(q) };
  }
  return null;
}

export const plain = (s: string): string =>
  s
    .toLowerCase()
    .replace(/['’‘`]/g, "")
    .replace(/[ \t]+/g, " ");

/** One spelling for what is written several ways: "chest-pain", "Chest: pain", "chest/arm", "No chest pain. Just pressure." */
const joined = (s: string): string =>
  plain(s)
    .replace(/\band ?\/ ?or\b/g, "or")
    .replace(/([a-z])\/(?=[a-z])/g, "$1 or ")
    .replace(/([a-z])-(?=[a-z])/g, "$1 ")
    .replace(/\bchest ?[:-] ?(?=\w*(?:pain|ach|tight|pressure|hurt))/g, "chest ")
    .replace(/\((?=(?:my |the )?chest\b)/g, "")
    .replace(/[.;!]+(?= (?:just|only|more|rather|but)\b)/g, ",");

/**
 * The red-flag wording in `text`, or null if none. `question` is what they were
 * asked, when it answers something. `pregnant` is what their plan says: someone
 * who told the app will not say it again beside "I'm bleeding a little". `words` is the first of it as the person put
 * it (lowercased, without apostrophes).
 */
export function findStopSymptoms(text: string, question = "", pregnant = false): StopFound | null {
  const said = joined(text).replace(SAYINGS, "—").replace(/[^.;!?\n]+/g, withoutDenials);
  const first = SYMPTOM.exec(said)?.[0].trim();
  const answered = answerSymptom(said, joined(question));
  const cannotWait = pregnant ? LABOUR_ALONE.exec(said)?.[0] : undefined;
  if (cannotWait) return { words: first ?? cannotWait, kinds: [...new Set<StopKind>(["urgent", ...kindsIn(said), ...(answered?.kinds ?? [])])] };
  if (first == null) return answered;
  return { words: first, kinds: [...new Set([...kindsIn(said), ...(answered?.kinds ?? [])])] };
}

export const detectStopSymptom = (text: string, question = "", pregnant = false): string | null =>
  findStopSymptoms(text, question, pregnant)?.words ?? null;
