/**
 * What someone tells the coach that belongs in their plan's safety answers: that
 * they are pregnant, have a heart condition, or are hurt. The plan is built on
 * those answers and the coach cannot change them, so the app says so under the
 * message (components/NotInPlan.tsx). Plain code, like the stop screen
 * (symptomKeywords.ts), and it only ever leads to a question: nothing here is
 * written anywhere. toldSafety.test.ts holds what is noticed and what is not.
 */

import type { Plan } from "../../types";
import { requiresLoggingOnly } from "./intakeGate";
import { ABOUT_PAIN, OFFER, YES, plain } from "./symptomKeywords";

export interface ToldSafety {
  /** Regions by id (safety/injuryExclusions.ts). */
  injuries: string[];
  /** Hurt, but nowhere the plan has a box for. */
  hurt: boolean;
  pregnant: boolean;
  cardiacFlag: boolean;
}

const PREGNANT = new RegExp(
  "\\b(?:preg(?!am)\\w+|(?:first|second|third|1st|2nd|3rd) trimester|post ?(?:partum|natal)|pre ?natal|" +
    "expecting (?:\\w+ ){0,2}(?:baby|babies|child|twins|triplets|little one)|(?:im|i am|were|we are) expecting(?= *(?:$|,| (?:in|and|soon|at)\\b))|" +
    "(?:im|i am|were|we are) due (?:in|on|any|this|next)|my due date|with child|carrying (?:twins|triplets|a baby)|going to be a (?=m[uo]m|mother)|baby on the way|baby bump|have a (?:\\w+ )?newborn|my baby is (?:\\w+ ){1,2}(?:days|weeks|months) old|" +
    "\\d+ (?:weeks|wks|months) along|(?:gave|given|giving) birth|(?:had|having) (?:a|my|our|another) (?:\\w+ )?baby(?! (?:shower|sister|brother|carrots?))|" +
    "c section|ca?esarean|breast ?feeding|midwife)\\b",
  "g",
);
/** Long over: "I had a baby 5 years ago". */
const LONG_AGO = /^ ?(?:\w+ ){0,3}(?:years? (?:ago|back)|last year|in (?:19|20)\d\d)\b/;
const LOST = /\bmiscarr\w*|\bstill ?b(?:irth|orn)\b|\blost (?:the|my|our|a) (?:baby|pregnancy)\b/;

const NOT_TO =
  "(?:not to (?:\\w+ )?(?:exercis|lift|run|train|work|do|push|strain|over ?do|squat|jump)\\w*|to (?:take (?:it|things) (?:easy|slow)|be careful|stop|avoid(?! (?:\\w+ )?(?:carbs?|sugar|salt|alcohol|dairy|coffee|caffeine|gluten|meat))|rest|hold off|limit|slow down)|" +
  "no (?:\\w+ )?(?:exercise|lifting|running|training|impact|weights|gym|workouts?|squat(?:s|ting)?|deadlift(?:s|ing)?|jump(?:s|ing)?|lunges?|press(?:es|ing)?|push ?ups?)|(?:shouldnt|should not|cant|cannot|must not|mustnt) (?:exercise|lift|run|train|work|do)\\b)";
const HEART = new RegExp(
  "\\b(?:heart (?!rate (?:monitor|zone)|to )(?:\\w+ )?(?:condition|disease|problem|issue|trouble|failure|defect|murmur|surgery|attack|operation|arr?h?yth?mi?a|bypass|valve|disorder|block|meds|medication|transplant|op|thing)s?|heart (?:is|was) (?:\\w+ )?weak|irregular heart ?(?:beat|rhythm)|" +
    "(?:weak|bad|dodgy|enlarged) (?:heart|ticker)|cardiac (?:\\w+ )?(?:condition|arrest|event|patient|issue|problem|rehab|surgery|disease|history|failure)\\w*|cardiologist|" +
    "cardiomyopathy|arr?h?yth?mi\\w*|a ?fib|atrial (?:fib\\w*|flutter)|tachycardi\\w*|bradycardi\\w*|angina|pacemaker|defibrillator|(?:myo|peri|endo)carditis|coronary|aneurysm|long qt|svt|" +
    "(?:have|got|with|called) pots(?! and)|beta ?blockers?|blood thinners?|stents?|(?:high|raised|elevated) blood pressure|blood pressure (?:\\w+ ){0,3}(?:high|raised)|hypertensi\\w*|" +
    "had (?:a |my )?(?:\\w+ )?stroke(?! of)|blood clots?|dvt|(?:not|havent been|wasnt|hasnt) (?:medically )?cleared (?:to|for|by)|" +
    "(?:i was|ive been|been) told (?:not to|no|to (?:avoid|stop)|i (?:cant|shouldnt|must not)) (?:\\w+ ){0,2}(?:exercis|lift|run|train|work|gym)\\w*|not (?:allowed|supposed) to (?:exercise|lift|run|train|work ?out)|" +
    `(?:doctor|doc|dr|gp|consultant|surgeon|specialist|physician|hospital)s? (?:\\w+ ){0,4}${NOT_TO})\\b`,
  "g",
);

/** Where, by the region the plan has a box for. */
const REGIONS: Record<string, string> = {
  knee: "knees?|knee ?caps?|patella\\w*",
  lower_back:
    "(?:my|low|lower|upper|mid|middle|bad|dodgy|sore|stiff|weak) backs?(?! (?:squat|extension|row|day|lever|raise|workout|session|exercise|muscle|routine|at|to|in the)s?\\b)|back(?= (?:pain|injur|problem|issue|trouble|surgery|ache|spasm|hurts|is (?:killing|hurting|bad|sore|out)))|spine|spinal|lumbar|dis[ck]|tail ?bone",
  shoulder: "shoulders?(?! (?:press|raise|fly|flie|shrug|day|workout|back|circle|tap|width|blade)(?:e?s)?\\b)|rotator cuff|labrum|ac joint|collar ?bone",
  neck: "neck",
  wrist: "wrists?(?! curls?)|hands?|fingers?|thumbs?",
  elbow: "elbows?",
  hip: "hips?(?! (?:thrust|flexor stretch|bridge|raise|hinge|circle|opener)s?)|groin|hamstring|glute",
  ankle: "ankles?|foot|feet|toes?|heels?(?! raise)|achilles|calf(?! raise)|shins?",
};
/** Muscles said in the plural ache after a workout: these only count torn or pulled. */
const MUSCLES: Record<string, string> = { hip: "hamstrings|glutes", ankle: "calves" };
/** Where sore is not just a good workout. */
const NOT_MUSCLE = /knee|back|neck|hip$|wrist|elbow|ankle|foot|feet|heel|achilles|shin|spine|dis[ck]|tail/;
const FROM_TRAINING = /\b(?:doms|from (?:yesterday|the|that|those|last|all)|after (?:yesterday|the|that|those|last|all))\b/;
/** Said on their own these are an injury. */
const NAMED: Record<string, string> = {
  knee: "acl|mcl|pcl|meniscus|(?:runners|jumpers) knee|knee brace|new knee",
  lower_back: "sciatica?|(?:slipped|herniated|bulging) dis[ck]|dis[ck] herniation|scoliosis|back brace",
  shoulder: "frozen shoulder|shoulder impingement",
  neck: "whiplash",
  wrist: "carpal tunnel|wrist (?:brace|splint)",
  elbow: "(?:tennis|golfers) elbow",
  hip: "new hip",
  ankle: "plantar fasciitis|shin splints?|ankle brace",
};

const TORN =
  "injur\\w*|tor[en]|tear(?! up)|sprain\\w*|strained|broke|broken|fractur\\w*|ruptur\\w*|dislocat\\w*|surger(?:y|ies)|operation|operated|op|replacement|replaced|twisted|popped|seized up|pulled|tweaked|busted|blew|blown|wrecked|threw|" +
  "knackered|stuffed|(?:messed|screwed|fucked) up|(?:did|done|doing) my (?:\\w+ ){1,2}in|swollen|swelling|inflamed|impinge\\w*|tend[io]n(?:itis|opathy)|bursitis|arthrit\\w*|osteoarthritis|rehab\\w*|healing";
const HURTS =
  "hurts?|hurting|bother\\w*|pains?|painful|aches?|aching|achy|issues?|problems?|trouble|bad(?! (?:for|on) )|dodgy|cranky|iffy|(?:gave|gives?|giving|went|goes|going) (?:out|way)|killing|(?:acting|playing) up|flar\\w*|unstable|niggl\\w*|twinge\\w*|spasm\\w*|cricked|ouch|weak|" +
  "(?:not|isnt|doesnt feel|doesnt look) (?:\\w+ )?(?:great|good|right|ok|okay|happy|healed|100|(?:a )?hundred)|hasnt (?:\\w+ )?healed|(?:almost|nearly|mostly|half) (?:healed|recovered)|(?:is|are|was|feels?|felt) (?:\\w+ ){0,2}(?:off|weird|funny|wrong|unstable)|" +
  "cant (?:bend|straighten|move|put weight on)|strain(?! on)";
/** Wrong only with these: people roll their shoulders and drop their hips. */
const ALSO: Record<string, string> = { ankle: "|rolled|stubbed|dropped", wrist: "|dropped|jammed" };

const HURT = new RegExp(
  "\\b(?:injur(?:ed|y|ies)(?! (?:free|prevention|proof|risk))|(?:hurt|injured) myself|got hurt|(?:im|i am|ive been) (?:\\w+ )?hurt(?:ing)?|osteoporosis|osteopenia|in a (?:cast|sling|boot|brace)|on crutches|" +
    "(?:broke|broken|fractured|tore|torn|ruptured|sprained|pulled|strained) (?:my |a |an )?(?:\\w+ )?(?:arm|leg|ribs?|muscle|bone|ligament|tendon|quad|bicep|tricep|lat|oblique|ab|pec)|" +
    "(?:had|after|having|recovering from|since|post) (?:\\w+ ){0,3}(?:surgery|operation|op)|limping|(?:car|bike|motorbike) (?:accident|crash)|cant lift my (?:\\w+ )?arm|stress fracture|hernia|concussion|arthritis|" +
    `(?:physio\\w*|physical therapist|chiro\\w*|osteopath) (?:\\w+ ){0,4}${NOT_TO})\\b`,
  "g",
);

const ME = "i|im|ive|id|me|myself|we|weve";
const OTHER = new RegExp(
  "\\b(?:he|she|hes|shes|they|theyre|his|her|their|wifes?|husbands?|girlfriends?|boyfriends?|partners?|fiancee?s?|sisters?|brothers?|daughters?|sons?|moms?|mums?|mothers?|dads?|fathers?|parents?|gran\\w*|nan|aunts?|uncles?|cousins?|friends?|mates?|colleagues?|coworkers?|boss|neighbou?rs?|clients?|kids?|dogs?|cats?|people|someone|somebody)" +
    `\\b(?!.*\\b(?:${ME})\\b)`,
);
const OF_OTHERS = /^ (?:wife|girlfriend|partner|sister|friend|daughter|lady|ladies|wom[ae]n|people|clients?|mums?|moms?|cat|dog)\b|^(?: \w+){0,2} (?:in|on) (?:my|the|our) family\b|^ in others\b/;

const NOT = "(?:no|not|never|without|nor|neither|isnt|arent|wasnt|werent|dont|doesnt|didnt|havent|hasnt|hadnt|aint|avoid(?:ing)?|prevent(?:ing|s)?|instead of|zero|stopped|used to|no longer)";
/** Said to be absent, up to the word itself: "I'm not", "no history of". "Not now I'm" is not. */
const DENIED = new RegExp(
  `\\b(?:${NOT}(?: (?!(?:${ME}|my|you)\\b)\\w+){0,5}|(?:dont|didnt|doubt) (?:think|believe) (?:that )?(?:i|im|ive)(?: (?!my\\b)\\w+){0,4})$`,
);
const NEG_BETWEEN = new RegExp(`\\b${NOT}\\b|\\b(?:fine|great|good|ok|okay|strong|healed|recovered|better)\\b(?! (?:than|until|but))`);
/** A new thought: what was denied before it is not denied after it. */
const TURN = /[,;:()—]| (?:but|because|cause|cos|cuz|since|although|though|so|while|when|as|and|until|till|after|before|if|that|which|who|with|due to) /;
/** Not so, or not yet. */
const NOT_YET =
  /\b(?:(?:trying|try|want|wants|wanting|hoping|hope|planning|plan|like|ready|love) (?:to |for )?(?:get |be |become |fall |a )?|(?:if|when|before|in case|once) (?:i|we) (?:ever )?(?:get |become |fall |have )|if (?:i|we) (?:was |were )|negative |family history of (?:\w+ )?|history of )$/;
const MIGHT = /\b(?:any |(?:risk|chance|fear|scared|afraid|worried) (?:of|about) (?:\w+ )?|(?:will|would|could|can|might|may) (?:i |it )?(?:\w+ )?|(?:reduce|prevent|avoid|cause|causes) (?:\w+ )?|to (?:get|be|become) )$/;

/** Words that only look like it, and "not" that does not deny. */
const SAYINGS =
  /\bon the (?:other|one) hand\b|\b(?:first|second)hand\b|\bhands? (?:on|to)\b|\bno pain,? no gain\b|\bback pain ?relief\b|\b(?:not|dont|didnt|havent|never|cant) (?:even )?(?:just|only|sure|certain|know|tell|told|mention\w*|say|said|forget|remember)\b/g;

const compiled = new Map<string, RegExp>();
const word = (words: string): RegExp => {
  let re = compiled.get(words);
  if (!re) compiled.set(words, (re = new RegExp(`\\b(?:${words})\\b`, "g")));
  return re;
};
const every = (re: string | RegExp, s: string): RegExpMatchArray[] => [...s.matchAll(typeof re === "string" ? word(re) : re)];

/** Whether what `m` says in `s` is about the person themselves, and so. */
function own(s: string, m: RegExpMatchArray, self = false): boolean {
  const before = s.slice(0, m.index);
  const after = s.slice(m.index! + m[0].length);
  if (!self && OTHER.test(`${before}${m[0]}`)) return false;
  if (OF_OTHERS.test(after) || NOT_YET.test(before)) return false;
  return !DENIED.test(` ${before}`.split(TURN).pop()!.trim());
}

/** Over by now: "is healed", "but it's fine now". */
const OVER = /^(?:,? (?!(?:not|isnt|hasnt|almost|nearly|mostly|half|still)\b)\w+){0,5} (?:gone|healed|recovered|cleared up|went away|sorted|(?:fine|ok|okay|better|good) now)\b/;

const ANYWHERE = Object.values(REGIONS).join("|");

/** Regions named in `s` with something wrong with them. */
function hurtRegions(s: string): string[] {
  const list = /^(?:[ ,]|and|or|my|left|right|both|the|a|bit|in|lower|upper)*$/;
  const near = (from: number, to: number) => {
    const between = s.slice(from, to);
    const next = between.search(word(ANYWHERE));
    return (
      (between.match(/\w+/g) ?? []).length <= 5 &&
      !/\b(?:but(?! (?:it |its |is )?still)|because|although|though|while)\b|[;:()—]/.test(between) &&
      (next < 0 || list.test(between.slice(0, next))) &&
      !NEG_BETWEEN.test(between)
    );
  };
  const found = new Set<string>();
  const look = (id: string, where: string, wrong: string) => {
    for (const r of every(where, s)) {
      const start = r.index!;
      const end = start + r[0].length;
      const mine = /\bmy (?:\w+ )?$/.test(s.slice(0, start)) || r[0].startsWith("my ");
      if (/\b(?:your|her|his|their|its) (?:\w+ )?$/.test(s.slice(0, start))) continue;
      const sore = NOT_MUSCLE.test(r[0]) && !FROM_TRAINING.test(s) ? "|sore|stiff" : "";
      for (const w of every(wrong + sore, s)) {
        const at = w.index!;
        const past = at + w[0].length;
        const overlaps = at < end && past > start;
        if (!overlaps && !(at >= end ? near(end, at) : near(past, start))) continue;
        const first = at < start ? w : r;
        if (own(s, first, mine) && !OVER.test(s.slice(Math.max(end, past)))) found.add(id);
      }
    }
  };
  for (const [id, where] of Object.entries(REGIONS)) look(id, where, `${TORN}|${HURTS}${ALSO[id] ?? ""}`);
  for (const [id, where] of Object.entries(MUSCLES)) look(id, where, TORN);
  for (const [id, name] of Object.entries(NAMED)) if (every(name, s).some((m) => own(s, m))) found.add(id);
  return [...found];
}

const sentences = (s: string): string[] => s.split(/[.!?\n]+/).map((x) => x.trim()).filter(Boolean);

function read(said: string): ToldSafety {
  const told: ToldSafety = { injuries: [], hurt: false, pregnant: false, cardiacFlag: false };
  for (const s of sentences(said)) {
    if (!LOST.test(said) && every(PREGNANT, s).some((m) => own(s, m) && !/^ test (?:\w+ ){0,3}negative/.test(s.slice(m.index! + m[0].length)) && !LONG_AGO.test(s.slice(m.index! + m[0].length)))) told.pregnant = true;
    if (every(HEART, s).some((m) => own(s, m))) told.cardiacFlag = true;
    for (const id of hurtRegions(s)) if (!told.injuries.includes(id)) told.injuries.push(id);
    if (every(HURT, s).some((m) => own(s, m) && !MIGHT.test(s.slice(0, m.index)) && !OVER.test(s.slice(m.index! + m[0].length)))) told.hurt = true;
  }
  // "Heart surgery" and "a C-section" are operations too, and "my knee is injured" says where.
  if (told.injuries.length || told.pregnant || told.cardiacFlag) told.hurt = false;
  return told;
}

const nothing = (t: ToldSafety): boolean => !t.pregnant && !t.cardiacFlag && !t.hurt && t.injuries.length === 0;

const JUST_SORE = /\b(?:doms|sore|soreness|stiff\w*|tight\w*|legs?|arms?|quads?|glutes|hamstrings|calves|chest|abs|core|biceps?|triceps?|muscles?|muscular|normal|usual)\b/;
const NOTHING = /^\W*(?:no|none|nope|nah|nothing|not)\b(?!.*\b(?:just|only|but|except|apart from|bar)\b)/;

/** What a short answer means after its question: "my left knee" to "Any pain? Say where", "yes" to "Are you pregnant?". */
function readAnswer(said: string, question: string): ToldSafety {
  const told: ToldSafety = { injuries: [], hurt: false, pregnant: false, cardiacFlag: false };
  for (const q of question.match(/[^.!?\n]*\?/g) ?? []) {
    if (OFFER.test(q) || NOTHING.test(said)) continue;
    if (ABOUT_PAIN.test(q) || /\binjur/.test(q)) {
      for (const [id, where] of Object.entries(REGIONS))
        if (
          every(id === "lower_back" ? `${where}|back` : where, said).some((m) => {
            const rest = said.slice(m.index! + m[0].length).split(/[,.;]/)[0]!;
            return !NEG_BETWEEN.test(rest) && own(said, m, true);
          }) &&
          !/\b(?:doms|normal|usual)\b/.test(said)
        )
          told.injuries.push(id);
    }
    if (told.injuries.length || !YES.test(said)) continue;
    const asked = read(q.replace(/\bare you\b/g, "i am").replace(/\byour\b/g, "my").replace(/\byou\b/g, "i"));
    if (!nothing(asked)) return asked;
    if ((ABOUT_PAIN.test(q) || /\binjur/.test(q)) && !JUST_SORE.test(said)) told.hurt = true;
  }
  return told;
}

/**
 * What `text` tells about the person's own pregnancy, heart or injuries, or null.
 * `question` is what they were asked, when it answers something.
 */
export function toldSafety(text: string, question = ""): ToldSafety | null {
  const clean = (s: string) => plain(s).replace(/(\w)[-/](?=\w)/g, "$1 ").replace(SAYINGS, "—");
  const said = clean(text);
  const told = read(said);
  if (!nothing(told)) return told;
  const answered = readAnswer(said, clean(question));
  return nothing(answered) ? null : answered;
}

/** The part of `told` that `plan` does not have in its safety answers, or null. */
export function notInPlan(told: ToldSafety | null, plan: Pick<Plan, "safety"> | null): ToldSafety | null {
  if (!told) return null;
  const has = plan?.safety;
  // A plan without workouts loads nothing.
  const noWorkouts = has != null && requiresLoggingOnly(has);
  const left: ToldSafety = {
    injuries: noWorkouts ? [] : told.injuries.filter((id) => !has?.injuries?.includes(id)),
    hurt: told.hurt && !noWorkouts && !has?.injuries?.length,
    pregnant: told.pregnant && !has?.pregnant,
    cardiacFlag: told.cardiacFlag && !has?.cardiacFlag,
  };
  return nothing(left) ? null : left;
}

/** Two of them as one. */
export const alsoTold = (a: ToldSafety | null, b: ToldSafety | null): ToldSafety | null =>
  a && b
    ? {
        injuries: [...new Set([...a.injuries, ...b.injuries])],
        hurt: a.hurt || b.hurt,
        pregnant: a.pregnant || b.pregnant,
        cardiacFlag: a.cardiacFlag || b.cardiacFlag,
      }
    : (a ?? b);
