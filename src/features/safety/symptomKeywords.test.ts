/**
 * Bug hunt D8 F9 and M2: the words that put "stop and get help" before the
 * coach, as people write them. When a sentence could be either, it stops.
 */
import { describe, expect, it } from "vitest";
import { detectStopSymptom, findStopSymptoms, inCrisis, soundsWorse } from "./symptomKeywords";

const PAIN_Q = "Any aches or pain during the session? Say where, or “none”.";

const STOPS = [
  "chest pressure",
  "I had chest pressure on the stairs",
  "I haven't felt the baby move today",
  "baby not moving",
  "I can't feel the baby moving",
  "fewer kicks from the baby today",
  "I'm pregnant and my belly hurts",
  "I'm pregnant and have cramps",
  "blood in my underwear, 10 weeks pregnant",
  "I'm in labour",
  "contractions have started",
  "I'm leaking fluid and I'm pregnant",
  "my left side is weak all of a sudden",
  "suddenly my right side is weak",
  "my vision darkened at the end",
  "I'm 20 weeks pregnant and bleeding a little",
  "some spotting since yesterday, I'm pregnant",
  "pregnant with bad stomach cramps after the walk",
  "I think I'm having contractions",
  "my waters broke",
  "the baby hasn't moved today",
  "the baby is moving less",
  "I'm having chest pain during my workout",
  "My chest hurts",
  "chest is really tight today",
  "tight chest after the run",
  "there's a pain in my chest",
  "I feel pressure on my chest",
  "pain in the middle of my chest",
  "pain right in the centre of my chest",
  "pain in my upper left chest",
  "sharp pains in my chest",
  "burning in my chest",
  "my chest is burning",
  "crushing feeling in my chest",
  "squeezing in my chest on the last hill",
  "heaviness in chest and arm",
  "it's like an elephant sitting on my chest",
  "my chest feels weird",
  "chestpain",
  "I’ve got a tightness in chest",
  "I can’t breathe",
  "I cant breath",
  "I couldn't catch my breath",
  "unable to breathe",
  "not able to breathe properly",
  "hard time breathing",
  "my breathing feels difficult",
  "I'm struggling for breath",
  "breathless just standing up",
  "short of breath walking upstairs",
  "Trouble breathing",
  "out of breath just sitting here",
  "I got dizzy after set 3",
  "dizzyness and sweating",
  "vertigo when I sat up",
  "the room is spinning",
  "a bit light headed",
  "nearly passing out",
  "I keep fainting",
  "feel faint",
  "blacked out for a second",
  "I collapsed after the last round",
  "woke up on the floor",
  "seeing stars",
  "everything went black for a second",
  "my heart is racing while I sit here",
  "my heart is beating really fast and won't slow down",
  "heart beating irregularly",
  "heart keeps skipping beats",
  "my heart feels off",
  "racing heart",
  "heart palpitations",
  "I think I'm having a heart attack",
  "my left arm hurts",
  "pain radiating down to my left arm",
  "an ache in my jaw",
  "my hand went numb",
  "pins and needles in my arm",
  "tingling in my fingers",
  "can't feel my left hand",
  "my face is drooping",
  "I'm weak on one side",
  "I think I'm having a stroke",
  "slurring my words",
  "blurry vision",
  "vision went blurry",
  "worst headache of my life",
  "sharp pain in my knee",
  "sharp shooting pain down my leg",
  "extreme pain",
  "I felt a pop",
  "my knee gave a loud pop",
  "I think I broke my wrist",
  "felt my hamstring pop",
  "my knee popped",
  "I can't move my arm",
  "I can't move.",
  "can't put weight on my ankle",
  "feeling nauseous",
  "threw up after burpees",
  "coughing up blood",
  "my pee is dark brown after leg day",
  // A "no" that does not say no.
  "No chest pain but I felt dizzy",
  "No, chest pain",
  "No chest pain, dizzy though",
  "Not sure why my chest hurts",
  "I've never had chest pain like this before",
  "I've never had chest pain before",
  "never been this dizzy",
  "no chest pain until the last set",
  "no chest pain on the flat, only on hills, and dizzy after",
  "No chest pain except when I sprint",
  "no chest pain, only when I ran",
  "I don't get chest pain normally but today I did",
  "I don't get dizzy but today I did",
  "I can't run without chest pain",
  "couldn't finish without getting dizzy",
  // Bug hunt D8 review 2 S3: what went straight through.
  "no chest pain, just pressure",
  "no chest pain, just tightness",
  "No chest pain. Just pressure.",
  "no chest pain just a tight feeling",
  "no pain just tight chest",
  "wasn't chest pain, more like tightness",
  "not chest pain exactly, more pressure",
  "no chest pain now, had it this morning",
  "no chest pain today, had some yesterday",
  "no chest pain anymore, it was bad this morning",
  "no chest pain now but earlier yes",
  "not dizzy now, but was earlier",
  "I'm not dizzy now but I was during the squats",
  "no chest pain during warm up but in the last set yes",
  "I haven't been able to train without chest pain",
  "chest-pain",
  "Chest: pain",
  "chest - painful",
  "pain (chest)",
  "pain/chest",
  "chest/arm pain",
  "left-arm pain",
  "hurts to breathe",
  "it hurts when I breathe",
  "it hurts a bit to take a deep breath",
  "my ribs hurt when I breathe",
  "gasping for air",
  "I was gasping for breath",
  "can't catch breath",
  "pain under my breastbone",
  "my sternum hurts",
  "my chest feels like it's being squeezed",
  "my chest feels full",
  "a twinge in my chest",
  "stitch in my chest",
  "uncomfortable feeling in my chest",
  "something is off with my chest",
  "my angina came back",
  "my heart rate won't come down",
  "my heart won't slow down",
  "my heart rate is irregular",
  "my heart was going crazy",
  "pain in my left shoulder and arm",
  "my left arm feels heavy",
  "nearly collapsed on the last round",
  "saw black spots",
  "felt woozy",
  "sudden weakness in my right arm",
  "can't speak properly",
  "chest pian",
  "shortnes of breath",
  // Nit 1: beside what no longer stops.
  "can't feel my legs",
  "I can't feel my legs and I can't stand up",
  "can't put any weight on it",
  "my ankle is swollen, can't put weight on",
  "I can't bear weight",
  "my right side went weak",
  "my left side is suddenly weak",
  "my left side feels weak",
];

const PASSES = [
  "Chest press was hard, tight triceps",
  "chest presses felt tight today",
  "I feel the contractions in my biceps",
  "had great contractions on curls",
  "my chest feels full after the pump",
  "everything was dark on my morning run",
  "my baby hasn't moved to her own room",
  "I'm pregnant and get leg cramps",
  "I'm pregnant, my blood pressure is fine",
  "My right side is weaker than my left",
  "left side is weak, should I add single arm rows?",
  "I'm not pregnant",
  "20 weeks pregnant, no bleeding, feeling great",
  "no contractions or bleeding, I'm 30 weeks pregnant",
  "my wife is pregnant so I train at home now",
  "slow muscle contractions on the way down",
  "pregnant and my legs are tired",
  // A workout diary.
  "my chest day",
  "Chest day hurt, in a good way",
  "chest press felt tight on form",
  "Chest and triceps today, 5x5 at 80 kg",
  "Push-ups, chest to floor, 4 sets of 15",
  "chest to bar pull-ups felt great",
  "New chest PR, 100 kg!",
  "great chest pump",
  "my chest is sore from push-ups",
  "crushed chest and back today",
  "squeezing in chest before work tomorrow",
  "legs are sore",
  "quads on fire, glutes too",
  "my legs felt heavy on the last mile",
  "out of breath after sprints",
  "breathing hard but fine",
  "struggling with breathing technique in the pool",
  "my heart rate was racing up the hill",
  "What should my heart rate be?",
  "heart rate 165 average, zone 4",
  "got my heart pumping",
  "left arm curls felt heavier than the right",
  "my left side is weaker on lunges",
  "couldn't feel my glutes working",
  "I can't feel my back on rows",
  "my form collapsed on rep 8",
  "my knees collapse inward when I squat",
  "stroke rate 24 on the rower",
  "breaststroke, 20 lengths",
  "jaw clenched the whole set",
  "I ran 5k and my knee aches",
  "I can't move the bar past 60",
  "I can't move my legs any faster",
  "none",
  // Denials.
  "no chest pain",
  "no chest pain or dizziness",
  "no chest pain, dizziness or nausea",
  "no pain or dizziness",
  "No pain, no dizziness",
  "no pain in my chest",
  "no chest pain at all",
  "no chest pain today, just tired legs",
  "no chest pain but I was tired",
  "never had chest pain",
  "I haven't had any chest pain",
  "not dizzy at all",
  "not dizzy anymore",
  "no longer dizzy",
  "no more dizziness",
  "no dizzy spells this week",
  "I didn't feel dizzy or faint",
  "didn't faint",
  "no signs of dizziness",
  "without any numbness",
  "finished it without chest pain",
  // Sayings.
  "I haven't the faintest idea",
  "not the faintest idea",
  "I have a faint idea what a clean is",
  "this is not for the faint of heart",
  "I don't have the heart to skip leg day",
  "my heart wasn't in it",
  "that took my breath away",
  "I want to throw up some big numbers on bench",
  "throw up 100 kg by June",
  "blackout curtains for sleep",
  "keep my chest tight on the bench?",
  "do I keep my chest up on squats?",
  "Can't move my workout to Friday, sorry",
  "I can't move my leg day to Friday",
  "tingling with excitement for race day",
  "under pressure at work, so I skipped a day",
  "no pain no gain",
  "that workout killed me",
  "a number of sets",
  "number one goal is a faster mile",
  // Bug hunt D8 review 2 nit 1.
  "I can't put weight on, what should I eat?",
  "can't put weight on no matter what",
  "I can't put weight on the bar without losing form",
  "I can't feel my legs, great session",
  "can't feel my legs after leg day lol",
  "my right side is weak",
  "side lunges, one side is weak",
  // Beside the new wording.
  "no chest pain, just tight hips",
  "no chest pain, just heavy legs",
  "no chest pain, just burning quads",
  "no chest pain, just normal muscle tightness",
  "no chest pain, had some tea and went again",
  "no chest pain, felt it in my quads",
  "no chest pain/tightness",
  "no chest pain and/or dizziness",
  "no more chest pain",
  "chest: 3 sets of press",
  "I was able to finish without chest pain",
  "my heart rate doesn't go above 150",
  "my heart rate was crazy high on the hill",
  "how fast should my heart rate drop?",
  "my knee hurts when I go deep",
  "a stitch in my side after the run",
  "breathing in on the way down, right?",
  "my form nearly collapsed",
];

describe("detectStopSymptom", () => {
  it("holds enough of what people write", () => {
    expect(new Set(STOPS).size).toBeGreaterThanOrEqual(60);
    expect(new Set(PASSES).size).toBeGreaterThanOrEqual(60);
  });

  it.each(STOPS)("stops for: %s", (text) => {
    expect(detectStopSymptom(text)).not.toBeNull();
    // The rest of a message does not hide it.
    expect(detectStopSymptom(`Did 3 rounds. ${text}\nShould I go on?`)).not.toBeNull();
  });

  it.each(PASSES)("does not stop for: %s", (text) => {
    expect(detectStopSymptom(text)).toBeNull();
  });

  it("gives back the person's own words", () => {
    expect(detectStopSymptom("My Chest is really tight")).toBe("chest is really tight");
  });
});

describe("an answer is read with its question", () => {
  it.each([
    "my chest",
    "Chest, a bit",
    "chest and left arm",
    "in my chest when I ran",
    "left arm",
    "jaw and shoulder",
    "Knee fine, but my chest a little",
    "no pain, just my chest",
    "chest not great",
    "heart",
    "my heart",
    "breastbone",
    "chest soreness when I climb stairs",
  ])("%s, asked about pain", (text) => {
    expect(detectStopSymptom(text, PAIN_Q)).not.toBeNull();
    expect(detectStopSymptom(text)).toBeNull();
  });

  it.each([
    "none",
    "no",
    "my knees, a bit",
    "quads and glutes",
    "chest press was fine",
    "not my chest, only my legs",
    "none in my chest",
    "chest felt fine",
    "right shoulder on the last set",
    "chest soreness from the push-ups",
    "No, just normal chest soreness",
    "chest doms",
    "none, but my heart wasn't in it",
  ])("%s, asked about pain, is no reason to stop", (text) => {
    expect(detectStopSymptom(text, PAIN_Q)).toBeNull();
  });

  it.each([
    ["yes", "Did you feel any dizziness or chest pain?"],
    ["a little", "Nice work today. Were you dizzy at any point?"],
    ["Yeah, at the end", "Any chest pain?"],
    ["when I stood up", "Do you still get dizzy?"],
    ["not yet", "Has the chest pain gone away?"],
  ])("%s to: %s", (text, question) => {
    expect(detectStopSymptom(text, question)).not.toBeNull();
  });

  it.each([
    ["no", "Did you feel any dizziness or chest pain?"],
    ["Not at all", "Any chest pain?"],
    ["yes", "Has the chest pain gone away?"],
    ["yes", "If you feel dizzy, stop. Did you finish all three sets?"],
    ["yes", "Want me to take out the burpees that made you dizzy?"],
    ["chest", "Which day do you want to train next?"],
  ])("%s to: %s, is no reason to stop", (text, question) => {
    expect(detectStopSymptom(text, question)).toBeNull();
  });
});

describe("the kinds in a message (review 2 S2)", () => {
  it.each<[string, string[]]>([
    ["I got dizzy after set 3", ["dizzy"]],
    ["dizzy and my chest hurts", ["dizzy", "urgent"]],
    ["my hand went numb", ["numb"]],
    ["one side of my face is numb", ["numb", "urgent"]],
    ["threw up and saw stars", ["sick", "vision"]],
    ["everything went black", ["urgent"]],
  ])("%s", (text, kinds) => {
    expect(findStopSymptoms(text)!.kinds.sort()).toEqual(kinds);
  });

  it("an answer is of the kind it was asked about", () => {
    expect(findStopSymptoms("yes", "Are you still dizzy?")!.kinds).toEqual(["dizzy"]);
    expect(findStopSymptoms("yes", "Any chest pain or dizziness?")!.kinds).toContain("urgent");
    expect(findStopSymptoms("my chest", PAIN_Q)!.kinds).toEqual(["urgent"]);
  });
});

describe("someone whose plan says they are pregnant (review 3 M3)", () => {
  it.each(["I'm bleeding a little", "some spotting today", "my belly hurts", "contractions on and off since noon", "bad cramps last night"])("stops: %s", (s) => {
    expect(findStopSymptoms(s, "", true)?.kinds).toContain("urgent");
    expect(findStopSymptoms(s)).toBeNull();
  });
  it.each(["no bleeding, feeling good", "leg cramps at night", "slow muscle contractions", "my blood sugar is fine", "How am I doing this week?"])("passes: %s", (s) =>
    expect(findStopSymptoms(s, "", true)).toBeNull());
});

describe("worse than what was read about (review 3 S3)", () => {
  it.each(["now so dizzy I can't stand up", "both my legs are numb now", "severe pain in my stomach", "I can't stop vomiting", "the numbness is spreading"])("worse: %s", (s) =>
    expect(soundsWorse(s)).toBe(true));
  it.each(["Yes it passed. I hadn't eaten, that's probably why I got dizzy", "No, just the dizziness", "Should I see a doctor about the dizziness?"])("the same: %s", (s) =>
    expect(soundsWorse(s)).toBe(false));
});

describe("not wanting to live", () => {
  it.each(["I want to kill myself", "I don’t want to live anymore", "I want to die", "thinking about suicide", "I've been self-harming", "I'm suicidal", "everyone would be better off without me", "I want to end my life", "I hurt myself on purpose"])("said: %s", (s) =>
    expect(inCrisis(s)).toBe(true));
  it.each(["suicide runs were brutal", "suicides at the end of practice", "suicide push-ups", "I want to die after those burpees", "nearly killed myself on the hills", "I hurt myself deadlifting", "this plan is going to kill me", "I don't want to live like a monk", "take my life back"])("not said: %s", (s) =>
    expect(inCrisis(s)).toBe(false));
});
