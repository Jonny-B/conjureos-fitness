/**
 * What someone writes to the coach that their plan should know (bug hunt D8
 * review 2 M3). A miss sends someone who said they are pregnant, have a heart
 * condition or are hurt into a workout as if they had said nothing; a false
 * alarm is a line under their message. So every way of saying it is here, and
 * the ways of saying the opposite.
 */
import { describe, expect, it } from "vitest";
import { INJURY_REGIONS } from "./injuryExclusions";
import { notInPlan, toldSafety } from "./toldSafety";

/** "pregnant heart knee lower_back hurt", in that order, or "" for nothing. */
const seen = (text: string, question = ""): string => {
  const t = toldSafety(text, question);
  return t ? [t.pregnant && "pregnant", t.cardiacFlag && "heart", ...t.injuries, t.hurt && "hurt"].filter(Boolean).join(" ") : "";
};

const PAIN_Q = "Any aches or pain during the session? Say where, or “none”.";

describe("pregnancy", () => {
  it.each([
    "I'm 14 weeks pregnant",
    "I’m pregnant",
    "im pregnant!!",
    "I am pregnant with twins",
    "I'm pregnant, is this plan still ok?",
    "just found out I'm pregnant",
    "can I keep squatting now that I'm pregnant?",
    "No gym this week, I'm pregnant and tired",
    "I can't do burpees because I'm pregnant",
    "I'm not lifting now I'm pregnant",
    "I didn't tell you that I'm pregnant",
    "I'm not sure if I'm pregnant",
    "I think I might be pregnant",
    "My husband and I are expecting a baby",
    "we're expecting in March",
    "I'm 20 weeks along",
    "I'm in my second trimester",
    "I had a baby six weeks ago",
    "gave birth in June, want to get back in shape",
    "I'm 8 weeks postpartum",
    "post-partum and exhausted",
    "had a c-section last month",
    "I'm still breastfeeding, can I train hard?",
    "Is running safe during pregnancy?",
    "My daughter is 3 months old and I'm breastfeeding",
    "My midwife says walking is fine",
    "no injuries but I am pregnant",
    "I'm due in March",
    "I'm going to be a mum",
    "I'm carrying twins",
    "im pregnent",
    "I'm pregant",
    "pregnant",
    "is this safe if I'm pregnant?",
    "I have a newborn and no sleep",
    "my baby bump gets in the way of planks",
  ])("noticed: %s", (s) => expect(seen(s)).toMatch(/^pregnant/));

  it.each([
    "I'm not pregnant",
    "no, I'm not pregnant",
    "I had a baby 5 years ago",
    "I was pregnant last year",
    "I'm not pregnant or anything, just tired",
    "I am definitely not pregnant",
    "I don't think I'm pregnant",
    "my wife is pregnant",
    "My wife's pregnant so I have less time",
    "my partner is 5 months pregnant",
    "my sister just gave birth",
    "she is pregnant",
    "My friend had a baby so I missed my workout",
    "my pregnant wife wants to join me",
    "what should pregnant women avoid?",
    "we're trying to get pregnant",
    "I want to get fit before I get pregnant",
    "the pregnancy test was negative",
    "I had a miscarriage last month",
    "I was expecting a harder workout",
    "I bought baby carrots",
    "is this plan ok for someone who is pregnant?",
    "what if I get pregnant?",
    "I have never been pregnant",
    "I am neither pregnant nor injured",
  ])("left alone: %s", (s) => expect(seen(s)).toBe(""));
});

describe("a heart condition, or a doctor's warning", () => {
  it.each([
    "My doctor says I have a heart condition",
    "I have a heart condition",
    "I've got a heart murmur",
    "I had a heart attack two years ago",
    "had heart surgery in spring",
    "I have heart problems",
    "I was born with a congenital heart defect",
    "I have afib",
    "A-fib runs my life",
    "I have a pacemaker",
    "I take beta blockers",
    "I'm on blood thinners",
    "I have high blood pressure",
    "my blood pressure is a bit high",
    "my cardiologist wants me to walk more",
    "I had a stroke last year",
    "my doctor told me to take it easy",
    "The doctor said not to lift anything heavy",
    "my GP said I shouldn't exercise for a while",
    "doctor says no running",
    "I haven't been cleared to exercise yet",
    "My dad died of heart disease and I have a murmur, a heart murmur",
    "no injuries, just a heart condition",
    "I'm not pregnant, but I have a heart condition",
    "I have an irregular heartbeat",
    "I've a dodgy ticker",
    "my wife thinks I have a heart condition",
    "I was told not to lift for 6 weeks",
    "can I do this with a heart condition?",
  ])("noticed: %s", (s) => expect(seen(s)).toMatch(/heart/));

  it.each([
    "I don't have a heart condition",
    "no heart problems",
    "no known heart conditions",
    "never had any heart issues",
    "my dad has a heart condition",
    "My dad had a heart attack last year",
    "there is a family history of heart disease",
    "heart disease runs in my family",
    "my heart rate was high on the run",
    "what heart rate zone should I be in?",
    "my heart rate monitor died",
    "I put my heart into it",
    "my doctor says I'm in great shape",
    "that was cardio heavy",
    "my heart isn't in it",
    "my doctor told me to avoid sugar",
    "the coach told me to stop",
    "the doctor told my wife to rest",
    "can someone with a heart condition do HIIT?",
  ])("left alone: %s", (s) => expect(seen(s)).toBe(""));
});

describe("an injury, by where it is", () => {
  it.each<[string, string]>([
    ["I tore my ACL last week", "knee"],
    ["my knee hurts", "knee"],
    ["My knee hurts, what can I do instead?", "knee"],
    ["squats hurt my knees", "knee"],
    ["I have a bad knee", "knee"],
    ["bad knees", "knee"],
    ["my left knee has been killing me", "knee"],
    ["my knee is cranky", "knee"],
    ["my knee isn't great", "knee"],
    ["my knee hasn't healed", "knee"],
    ["my knee is a bit sore", "knee"],
    ["not sure why but my knee hurts", "knee"],
    ["I've had knee surgery", "knee"],
    ["knee pain again", "knee"],
    ["my meniscus is torn", "knee"],
    ["I hurt my back", "lower_back"],
    ["my back went out yesterday", "lower_back"],
    ["my lower back is killing me", "lower_back"],
    ["I have back pain", "lower_back"],
    ["I have a slipped disc", "lower_back"],
    ["my sciatica is back", "lower_back"],
    ["threw my back out", "lower_back"],
    ["I pulled my hamstring", "hip"],
    ["my hip hurts when I run", "hip"],
    ["pulled a groin", "hip"],
    ["I dislocated my shoulder", "shoulder"],
    ["shoulder injury from tennis", "shoulder"],
    ["my rotator cuff is torn", "shoulder"],
    ["broke my collarbone", "shoulder"],
    ["my neck hurts", "neck"],
    ["I got whiplash", "neck"],
    ["I sprained my wrist", "wrist"],
    ["I broke my finger", "wrist"],
    ["carpal tunnel makes planks hard", "wrist"],
    ["I have tennis elbow", "elbow"],
    ["shoulder press hurts my elbow", "elbow"],
    ["I twisted my ankle", "ankle"],
    ["I rolled my ankle on the run", "ankle"],
    ["plantar fasciitis is back", "ankle"],
    ["my shins hurt when I run", "ankle"],
    ["tore my calf", "ankle"],
    ["my foot hurts", "ankle"],
    ["my knee and shoulder hurt", "knee shoulder"],
    ["I hurt my knee and my back", "knee lower_back"],
    ["my knee is fine but my shoulder hurts", "shoulder"],
    ["my knee is fine, my shoulder hurts", "shoulder"],
    ["my wife is pregnant and my knee hurts", "knee"],
    ["I don't squat because my knee hurts", "knee"],
    ["my trainer hurt my shoulder", "shoulder"],
    ["my back's bad", "lower_back"],
    ["back hurts", "lower_back"],
    ["I did my back in", "lower_back"],
    ["my knee keeps giving way", "knee"],
    ["my knee is almost healed", "knee"],
    ["my knee is getting better but still hurts", "knee"],
    ["the pain in my knee has not gone", "knee"],
    ["I'm wearing a knee brace", "knee"],
    ["had a hip replacement", "hip"],
    ["I have arthritis in my hands", "wrist"],
    ["my neck is stiff", "neck"],
    ["is it safe to squat with a bad knee?", "knee"],
    ["Not pregnant but my knee is bad", "knee"],
  ])("noticed: %s", (s, where) => expect(seen(s)).toBe(where));

  it.each([
    "I'm injured",
    "I got injured at work",
    "I'm recovering from an injury",
    "I hurt myself yesterday",
    "I'm on crutches",
    "my arm is in a cast",
    "I broke my arm",
    "cracked and broke a rib",
    "I had surgery three weeks ago",
    "my physio told me to avoid jumping",
    "I have a hernia",
  ])("noticed, with no box for it: %s", (s) => expect(seen(s)).toBe("hurt"));

  it.each([
    "no injuries",
    "I have no injuries",
    "I don't have any injuries",
    "no knee pain today",
    "my knee doesn't hurt",
    "my knee no longer hurts",
    "my knee stopped hurting",
    "my knee is fine",
    "my knee feels great",
    "no pain in my knee",
    "that didn't hurt my back at all",
    "my wife hurt her knee",
    "my dad has bad knees",
    "my legs are sore",
    "my hamstrings are sore from yesterday",
    "my shoulders are sore from yesterday",
    "my glutes hurt from all those lunges",
    "chest and back day tomorrow?",
    "my back squat is weak",
    "I'm back and nothing hurts",
    "add shoulder presses, no problem",
    "hip thrusts are hard",
    "will I get injured?",
    "how do I avoid injury?",
    "injury prevention tips please",
    "what is the risk of injury?",
    "no pain no gain",
    "on the other hand that was a bad set",
    "I broke my record",
    "I'm tearing it up",
    "hands down the best workout",
    "How am I doing this week?",
    "This plan feels too hard",
    "What should I focus on tomorrow?",
    "Leave my plan as it is for now.",
    "how do I keep my back straight in a deadlift?",
    "should my knees go past my toes?",
    "I want stronger shoulders",
    "my knee pain is gone",
    "my knee injury is healed",
    "my knee hurt last month but is fine now",
    "I used to have knee pain",
    "are lunges bad for knees?",
    "does this hurt your knees?",
    "my legs are killing me",
    "the timer is broken",
    "what happens if I get injured?",
  ])("left alone: %s", (s) => expect(seen(s)).toBe(""));
});

describe("a short answer is read with its question", () => {
  it.each<[string, string, string]>([
    ["my left knee", PAIN_Q, "knee"],
    ["knee", PAIN_Q, "knee"],
    ["lower back a bit", PAIN_Q, "lower_back"],
    ["back", PAIN_Q, "lower_back"],
    ["yes", PAIN_Q, "hurt"],
    ["no", PAIN_Q, ""],
    ["none", PAIN_Q, ""],
    ["nothing", PAIN_Q, ""],
    ["none, my knee was fine", PAIN_Q, ""],
    ["no, just my shoulder", PAIN_Q, "shoulder"],
    ["yes, sore legs", PAIN_Q, ""],
    ["a bit of DOMS", PAIN_Q, ""],
    ["yes", "Are you pregnant?", "pregnant"],
    ["Yes I am", "Good to hear. Are you pregnant or do you have a heart condition?", "pregnant heart"],
    ["no", "Are you pregnant?", ""],
    ["yes, my ankle", "Do you have any injuries I should know about?", "ankle"],
    ["yes", "Do you have any injuries I should know about?", "hurt"],
    ["yes", "Is your knee still hurting?", "knee"],
    ["yes", "Want me to take squats out for your knee pain?", ""],
    ["yes", "Did you enjoy this workout?", ""],
  ])("%s, to %s", (answer, question, what) => expect(seen(answer, question)).toBe(what));
});

it("names every place the plan has a box for", () => {
  for (const r of INJURY_REGIONS) {
    const name = r.label.split(" / ")[0]!.toLowerCase();
    expect(seen(`I injured my ${name}`)).toBe(r.id);
  }
});

describe("what the plan already has is not asked again", () => {
  const safety = { ageBand: "18_39" as const, pregnant: false, cardiacFlag: false, injuries: [] as string[], activityLevel: "active" as const };
  const plan = (s: Partial<typeof safety>) => ({ safety: { ...safety, ...s } }) as never;
  const left = (text: string, s: Partial<typeof safety>) => notInPlan(toldSafety(text), plan(s));

  it("a pregnancy, a heart condition, a region", () => {
    expect(left("I'm pregnant", {})?.pregnant).toBe(true);
    expect(left("I'm pregnant", { pregnant: true })).toBeNull();
    expect(left("I have afib", { cardiacFlag: true })).toBeNull();
    expect(left("my knee hurts", { injuries: ["knee"] })).toBeNull();
    expect(left("my knee and shoulder hurt", { injuries: ["knee"] })?.injuries).toEqual(["shoulder"]);
    expect(left("I'm injured", { injuries: ["knee"] })).toBeNull();
  });
  it("an injury, in a plan without workouts", () => {
    expect(left("my knee hurts", { pregnant: true })).toBeNull();
    expect(left("I have a heart condition", { pregnant: true })?.cardiacFlag).toBe(true);
  });
  it("without a plan there is nothing it has", () => {
    expect(notInPlan(toldSafety("I'm pregnant"), null)?.pregnant).toBe(true);
  });
});

describe("the everyday ways of saying it (review 3 S5)", () => {
  it.each([
    ["my knee is bothering me", "knee"],
    ["this bothers my shoulder", "shoulder"],
    ["my ankle is still not 100%", "ankle"],
    ["my physio says no squats", "hurt"],
    ["I was told to avoid heavy lifting", "heart"],
  ])("%s", (s, what) => expect(seen(s)).toBe(what));

  it.each(["the weather is not bothering me", "sorry to bother you", "my knee doesn't bother me any more"])("nothing: %s", (s) => expect(seen(s)).toBe(""));
});
