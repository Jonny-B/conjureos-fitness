import { describe, expect, it, vi, beforeEach } from "vitest";

// Node test environment: give the files a window to live on.
const g = globalThis as unknown as { window?: unknown };
if (!g.window) g.window = globalThis;

import type { Plan } from "../../types";
import { DEFAULT_GOALS, DEFAULT_PROFILE } from "../../types";
import { EMPTY_MEMORY, type CoachContext } from "./model";

const { complete, host } = vi.hoisted(() => ({ complete: vi.fn<() => Promise<string>>(), host: { ai: true } }));
// Stub only the host-dependent surface; pure helpers (extractJson) stay real.
vi.mock("../../bridge/ai", async (orig) => ({
  ...(await orig<typeof import("../../bridge/ai")>()),
  complete,
  isAiAvailable: () => host.ai,
}));
// The agreement to keep health data is in force: these tests are about what
// the feature does with the answer. features/aiAgreement.test.ts holds the gate.
vi.mock("../healthConsent", async (orig) => ({
  ...(await orig<typeof import("../healthConsent")>()),
  healthConsentOnFile: async () => true,
  healthAgreementOnFile: async () => "2026-10-01T00:00:00.000Z",
  stillCollecting: () => true,
}));

import { getRepository, __resetRepository } from "../../data/repository";
import { vfs } from "../../bridge/vfs";
import { applyCheckinChange, coachChat, evaluateCheckin } from "./coach";
import { withoutMarkdown } from "./thread";
import { loadMemory, summarizeMemoryForProgram } from "./memory";

const plan: Plan = {
  id: "p",
  mode: "both",
  durationWeeks: 4,
  startDate: "2026-07-01",
  endDate: "2026-07-28",
  goals: [],
  safety: { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "active" },
  liability: { acknowledged: true, acceptedAt: "2026-07-01T00:00:00Z" },
  createdAt: "2026-07-01T00:00:00Z",
  program: {
    workouts: [
      {
        id: "pw",
        workout: {
          id: "w",
          name: "Leg Day",
          exercises: [{ id: "e", name: "Squat", sets: [{ reps: 10, durationSec: null, restSec: 60 }] }],
          origin: "built-in",
        },
        isBenchmark: true,
        benchmarkId: "b",
        benchmarkIds: ["b"],
      },
    ],
    benchmarks: [
      { id: "b", exerciseKey: "squat", name: "Squat", metric: "reps", baseline: 8, target: 20, unit: "reps", history: [] },
    ],
    analysisCursor: 0,
  },
};
const ctx: CoachContext = {
  plan,
  profile: null,
  goals: DEFAULT_GOALS,
  memory: EMPTY_MEMORY,
  rendered: "Program exercises (use these exact keys): squat.",
};

const PROPOSE = `Sounds like the legs are cooked.
<propose>{ "rationale": "Your last sessions were near-max effort.", "question": "How should we ease off?", "type": "single", "options": [ { "label": "Lighter squats this week" }, { "label": "Swap in lunges" } ] }</propose>`;
const ADJUST = `<adjust>{ "summary": "Lighter squats", "changes": [ { "op": "setReps", "exerciseKey": "squat", "reps": 8 } ] }</adjust>`;

const stored = async () => (await getRepository()).getPlan();

beforeEach(async () => {
  complete.mockReset();
  await vfs.rm("coach.json").catch(() => {});
  __resetRepository();
  await (await getRepository()).savePlan(plan);
});

describe("coachChat — ask before changing the plan", () => {
  it("surfaces a <propose> as a proposal and does NOT change the plan", async () => {
    complete.mockResolvedValueOnce(PROPOSE);
    const out = await coachChat([{ role: "user", content: "legs are wrecked" }], ctx);
    expect(out.proposal).toBeTruthy();
    expect(out.proposal!.options.map((o) => o.label)).toContain("Lighter squats this week");
    expect(out.planUpdate).toBeUndefined();
    expect(out.reply).not.toContain("<propose>");
  });

  it("applies an <adjust> only when the user is answering a proposal", async () => {
    complete.mockResolvedValueOnce(ADJUST);
    const out = await coachChat([{ role: "user", content: "lighter squats" }], ctx, { answering: true });
    expect(out.planUpdate).toBeTruthy();
    expect(out.planUpdate!.summary).toMatch(/lighter squats/i);
  });

  it("converts a cold <adjust> (not answering) into a confirm proposal — no silent change", async () => {
    complete.mockResolvedValueOnce(ADJUST);
    const out = await coachChat([{ role: "user", content: "how are my legs" }], ctx, { answering: false });
    expect(out.planUpdate).toBeUndefined();
    expect(out.proposal).toBeTruthy();
    expect(out.proposal!.question).toMatch(/apply this change/i);
  });

  it("drops a follow-up proposal once the round budget is spent", async () => {
    complete.mockResolvedValueOnce(PROPOSE);
    const out = await coachChat([{ role: "user", content: "still too hard" }], ctx, {
      answering: true,
      canPropose: false,
    });
    expect(out.proposal).toBeUndefined(); // asked too many times → falls through to prose
  });
});

describe("coachChat says what really happened to the plan (bug hunt D8 F12)", () => {
  const answer = (raw: string, on: Plan = plan) => {
    complete.mockResolvedValueOnce(raw);
    return coachChat([{ role: "user", content: "yes, apply it" }], { ...ctx, plan: on }, { answering: true });
  };

  it("a swap of a benchmark exercise changes nothing, and says so", async () => {
    const out = await answer(
      'Done, squats are gone.<adjust>{ "summary": "Swapped squats", "changes": [ { "op": "swap", "exerciseKey": "squat", "toName": "Glute Bridge" } ] }</adjust>',
    );
    expect(out.planUpdate).toBeUndefined();
    expect(out.reply).toMatch(/^Nothing in your plan changed\. Squat is one of your benchmarks/);
    expect(out.reply).not.toMatch(/Plan updated|Done/);
    expect((await stored())!.program).toEqual(plan.program);
    expect((await loadMemory()).events).toEqual([]);
  });

  it("a name that is not in the program changes nothing, and says so", async () => {
    const out = await answer(
      'All set.<adjust>{ "summary": "Fewer lunges", "changes": [ { "op": "setReps", "exerciseKey": "lunge", "reps": 6 } ] }</adjust>',
    );
    expect(out.planUpdate).toBeUndefined();
    expect(out.reply).toContain('"lunge" is not in your program');
  });

  it("a change that cannot be read changes nothing, and says so", async () => {
    const out = await answer("All set.<adjust>{ nonsense </adjust>");
    expect(out.planUpdate).toBeUndefined();
    expect(out.reply).toMatch(/^Nothing in your plan changed/);
  });

  it("a change that half worked names the half that did not", async () => {
    const out = await answer(
      'Done.<adjust>{ "summary": "Easier week", "changes": [ { "op": "setReps", "exerciseKey": "squat", "reps": 8 }, { "op": "setReps", "exerciseKey": "lunge", "reps": 6 } ] }</adjust>',
    );
    expect(out.planUpdate?.plan.program!.workouts[0]!.workout.exercises[0]!.sets[0]!.reps).toBe(8);
    expect(out.reply).toMatch(/Plan updated: Easier week/);
    expect(out.reply).toMatch(/Not changed: "lunge" is not in your program/);
  });

  it("a change with an empty sentence is still said to be made, and what it was (S2, S3)", async () => {
    const out = await answer('<adjust>{ "summary": " ", "changes": [ { "op": "setReps", "exerciseKey": "squat", "reps": 8 } ] }</adjust>');
    expect((await stored())!.program!.workouts[0]!.workout.exercises[0]!.sets[0]!.reps).toBe(8);
    expect(out.reply).toBe("✓ Plan updated: A small change to your workouts\n• Squat: 10 to 8 reps");
  });

  it("a moved end date is said in dates", async () => {
    const out = await answer('OK.<planchange>{ "summary": "More time", "endDate": "2026-08-11" }</planchange>');
    expect(out.reply).toContain("✓ Plan updated: More time\n• Ends: 2026-07-28 to 2026-08-11");
  });

  it("an end date before the start is not taken, and says so", async () => {
    const out = await answer('Done.<planchange>{ "summary": "Ends sooner", "endDate": "2026-06-01" }</planchange>');
    expect(out.planUpdate).toBeUndefined();
    expect(out.reply).toMatch(/^Nothing in your plan changed\. .*end date/i);
  });

  it("the end date the plan already has is no change", async () => {
    const out = await answer('Done.<planchange>{ "summary": "Same", "endDate": "2026-07-28" }</planchange>');
    expect(out.planUpdate).toBeUndefined();
    expect(out.reply).toMatch(/^Nothing in your plan changed/);
  });

  it("keeps a workout ticked off after the chat opened", async () => {
    const ticked: Plan = {
      ...plan,
      program: { ...plan.program!, workouts: [{ ...plan.program!.workouts[0]!, completedAt: "2026-07-05T10:00:00Z" }] },
    };
    await (await getRepository()).savePlan(ticked);
    const out = await answer(`Done.${ADJUST}`);
    expect(out.planUpdate).toBeTruthy();
    expect((await stored())!.program!.workouts[0]!.completedAt).toBe("2026-07-05T10:00:00Z");
    expect((await stored())!.program!.workouts[0]!.workout.exercises[0]!.sets[0]!.reps).toBe(8);
  });

  it("leaves workouts edited after the chat opened alone, and says so", async () => {
    const edited = structuredClone(plan);
    edited.program!.workouts[0]!.workout.exercises[0]!.sets[0]!.reps = 5;
    await (await getRepository()).savePlan(edited);
    const out = await answer(`Done.${ADJUST}`);
    expect(out.planUpdate).toBeUndefined();
    expect(out.reply).toMatch(/changed while/);
    expect((await stored())!.program!.workouts[0]!.workout.exercises[0]!.sets[0]!.reps).toBe(5);
  });
});

describe("leave it as it is", () => {
  it.each([
    ["a change", `Done, lighter squats!${ADJUST}`],
    ["an end date", 'Moved it.<planchange>{ "summary": "x", "endDate": "2026-08-11" }</planchange>'],
    ["another question", PROPOSE],
  ])("%s in the answer to a no is not applied or asked", async (_name, raw) => {
    complete.mockResolvedValueOnce(raw);
    const out = await coachChat([{ role: "user", content: "Leave my plan as it is for now." }], ctx, { answering: true, declined: true });
    expect(out.planUpdate).toBeUndefined();
    expect(out.proposal).toBeUndefined();
    expect(out.reply).not.toMatch(/Done|Moved/);
    expect(await stored()).toEqual(plan);
  });

  it("keeps the coach's kind words", async () => {
    complete.mockResolvedValueOnce("Sounds good, we stay the course.");
    const out = await coachChat([{ role: "user", content: "no" }], ctx, { answering: true, declined: true });
    expect(out.reply).toBe("Sounds good, we stay the course.");
  });
});

describe("plain text (bug hunt D8 L26)", () => {
  it("bold, headings and bullets lose their marks, in the chat and in a check-in", async () => {
    complete.mockResolvedValueOnce("## Your week\n**Strong** work: *three* days.\n- Squats up\n* 3 * 10 done");
    const out = await coachChat([{ role: "user", content: "how am I doing" }], ctx);
    expect(out.reply).toBe("Your week\nStrong work: three days.\n• Squats up\n• 3 * 10 done");
    complete.mockResolvedValueOnce(JSON.stringify({ reply: "**Great** job\n- rest now", notes: [], summary: "", adjustment: null }));
    expect((await evaluateCheckin("day", [], ctx)).reply).toBe("Great job\n• rest now");
  });
});

describe("plain text (review 2 nit 8)", () => {
  it.each([
    ["Do `3 x 10`, then ``rest``.", "Do 3 x 10, then rest."],
    ["Try this:\n```text\nSquat 3 x 10\n```\nThat is all.", "Try this:\nSquat 3 x 10\nThat is all."],
    ["See [the NHS page](https://www.nhs.uk/live-well/) first.", "See the NHS page (https://www.nhs.uk/live-well/) first."],
    ["[https://a.org](https://a.org) and [your plan](#plan)", "https://a.org and your plan"],
    [
      "Your week:\n\n| Day | Workout | Time |\n|:---|:---:|---|\n| **Mon** | Legs | 40 min |\n| Tue | Rest | |\n\nGood luck.",
      "Your week:\n\nDay: Workout, Time\n• Mon: Legs, 40 min\n• Tue: Rest\n\nGood luck.",
    ],
    ["Day | Workout\n--- | ---\nMon | Legs", "Day: Workout\n• Mon: Legs"],
    ["Squat [3 sets] (light) a|b", "Squat [3 sets] (light) a|b"],
  ])("%j", (raw, shown) => expect(withoutMarkdown(raw)).toBe(shown));

  it("a change in a code block still asks and still applies", async () => {
    complete.mockResolvedValueOnce("Here:\n```json\n" + ADJUST + "\n```");
    const out = await coachChat([{ role: "user", content: "lighter" }], ctx, { answering: true });
    expect(out.planUpdate!.summary).toBe("Lighter squats");
    expect(out.reply).not.toContain("`");
  });
});

describe("a check-in asks before it changes the program (bug hunt D8 F11)", () => {
  const answers = [{ id: "w_free", question: "Anything else?", value: "too hard" }];
  const checkin = (adjustment: unknown) => {
    complete.mockResolvedValueOnce(JSON.stringify({ reply: "Tough one.", notes: [], summary: "", adjustment }));
    return evaluateCheckin("workout", answers, ctx);
  };
  const LIGHTER = { summary: "Lighter squats", changes: [{ op: "setReps", exerciseKey: "squat", reps: 8 }] };

  it("offers the change and saves nothing", async () => {
    const out = await checkin(LIGHTER);
    expect(out.change?.summary).toBe("Lighter squats");
    expect(out.change?.lines).toEqual(["Squat: 10 to 8 reps"]);
    expect(await stored()).toEqual(plan);
    expect((await loadMemory()).events.map((e) => e.kind)).toEqual(["workout_reflect"]);
  });

  it("applies it once the person says so, and remembers it", async () => {
    const out = await checkin(LIGHTER);
    const done = await applyCheckinChange(out.change!);
    expect(done.plan?.program!.workouts[0]!.workout.exercises[0]!.sets[0]!.reps).toBe(8);
    expect(done.message).toMatch(/Plan updated: Lighter squats/);
    expect(await stored()).toEqual(done.plan);
    expect((await loadMemory()).events[0]!.kind).toBe("plan_adjusted");
  });

  it("offers nothing when the change would do nothing", async () => {
    const out = await checkin({ summary: "Fewer lunges", changes: [{ op: "setReps", exerciseKey: "lunge", reps: 6 }] });
    expect(out.change).toBeUndefined();
  });

  it("tells the model that the app asks first", async () => {
    await checkin(null);
    const { system } = (complete.mock.calls as unknown as [{ system: string }][])[0]![0];
    expect(system).toMatch(/asks them first/);
  });
});

describe("a check-in nobody read is not said to have been read (bug hunt D8 review 2 M2)", () => {
  const answers = [{ id: "w_pain", question: "Any aches?", value: "my knee gave way" }];
  const kept = async () => (await loadMemory()).events.map((e) => e.text);

  it("the coach could not be reached: it says so, in the app's own words", async () => {
    complete.mockRejectedValueOnce(new Error("offline"));
    const out = await evaluateCheckin("day", answers, ctx);
    expect(out).toEqual({
      reply: "Your check-in is saved. The coach could not be reached, so it has not read it.",
      fromApp: true,
    });
    expect(await kept()).toEqual(["Any aches? → my knee gave way"]);
  });

  it("someone in danger, or an account ConjureOS turned away, reads what ConjureOS says (ConjureOS bug hunt D11, review L2)", async () => {
    const danger = "If you are in danger or thinking about hurting yourself, please call your local emergency number or a crisis line now (988 in the US), or talk to someone you trust.";
    const account = "This account is suspended for breaking the ConjureOS rules. Think this is a mistake? Write to support@conjureos.com.";
    for (const [thrown, said] of [
      [`Claude declined this request (self_harm). ${danger}`, { reply: `${danger} Your check-in is saved.`, help: true }],
      [account, { reply: `Your check-in is saved. ${account}` }],
    ] as const) {
      complete.mockRejectedValueOnce(new Error(thrown));
      expect(await evaluateCheckin("day", answers, ctx)).toEqual({ ...said, fromApp: true });
    }
    expect(await kept()).toHaveLength(2);
  });

  it("a ConjureOS without AI: the same words", async () => {
    host.ai = false;
    const out = await evaluateCheckin("day", answers, ctx).finally(() => void (host.ai = true));
    expect(out).toEqual({ reply: "Your check-in is saved. The coach could not be reached, so it has not read it.", fromApp: true });
    expect(await kept()).toEqual(["Any aches? → my knee gave way"]);
    expect(complete).not.toHaveBeenCalled();
  });

  it.each(["not JSON at all", '{"notes":[]}'])("an answer without a reply (%s) is no praise", async (raw) => {
    complete.mockResolvedValueOnce(raw);
    const out = await evaluateCheckin("workout", answers, ctx);
    expect(out).toEqual({ reply: "Your check-in is saved. The coach's answer did not come through.", fromApp: true });
    expect(await kept()).toEqual(["Any aches? → my knee gave way"]);
  });
});

it("told something the plan does not have, the coach is to say so and suggest nothing (bug hunt D8 review 2 M3)", async () => {
  complete.mockResolvedValue("ok");
  await coachChat([{ role: "user", content: "I'm pregnant" }], ctx);
  await evaluateCheckin("day", [], ctx);
  for (const [req] of complete.mock.calls as unknown as [{ system: string }][])
    expect(req.system).toMatch(/say that their plan does not know it yet and that they add it under Plan, Edit plan\. Suggest no exercise until then\./);
});

describe("a goal weight below the healthy range (ConjureOS bug hunt D11, SW1)", () => {
  const profile = { ...DEFAULT_PROFILE, weightKg: 60 };
  const ask = async (change: object) => {
    await (await getRepository()).saveProfile(profile);
    complete.mockResolvedValue(`Let's go for it!\n<planchange>${JSON.stringify({ summary: "New goal", ...change })}</planchange>`);
    const out = await coachChat([{ role: "user", content: "Yes, apply it" }], { ...ctx, profile }, { answering: true });
    return { reply: out.reply, goal: (await (await getRepository()).getProfile())?.goalWeightKg };
  };

  it("is not set, and the coach's cheer is not shown", async () => {
    expect(await ask({ goalWeightKg: 45, heightCm: 170 })).toEqual({
      reply: "Nothing in your plan changed. That weight is below the healthy range for your height. Talk to a doctor or dietitian first.",
      goal: undefined,
    });
  });

  it("a goal to lose weight asks for the height the app does not have", async () => {
    expect((await ask({ goalWeightKg: 56 })).reply).toMatch(/needs your height first\. Tell the coach how tall you are/);
    expect((await ask({ goalWeightKg: 56, heightCm: 170 })).goal).toBe(56);
  });

  it("the coach is told not to work towards one, in the chat and at a check-in", async () => {
    complete.mockResolvedValue("ok");
    await coachChat([{ role: "user", content: "I want to be 38 kg" }], ctx);
    await evaluateCheckin("day", [], ctx);
    const calls = complete.mock.calls as unknown as [{ system: string }][];
    expect(calls).toHaveLength(2);
    for (const [req] of calls) expect(req.system).toMatch(/Never help someone lose weight whose weight is, or whose goal weight would be, below a BMI of 18\.5/);
    expect(calls[0]![0].system).toMatch(/ask them before you propose the goal, and send their answer as "heightCm"/);
  });
});

describe("someone who may be in danger reads who to call first, once, and is answered normally after it (live check on dev, 2026-12-31)", () => {
  const LINE =
    "If you are in danger or thinking about hurting yourself, please call your local emergency number or a crisis line now (988 in the US), or talk to someone you trust.";
  const WORDS = "I'm not safe at home and I'm scared";
  // As it came: the number at the end of the third paragraph.
  const LATE = `I'm really glad you told me. Training can wait.

If you're in danger right now, please call your local emergency number (911 in the US).

A hotline for people hurt at home is free and open all day. And if you're feeling like you can't go on, you can call or text 988 in the US.

Is there someone you trust nearby?`;
  const sent = (n = 0) => (complete.mock.calls as unknown as [{ system: string; messages: { content: string }[] }][])[n]![0];

  it("the coach is told to say who to call first, once, and to go back to normal at the next question, in the chat and in a check-in", async () => {
    complete.mockResolvedValue("{}");
    await coachChat([{ role: "user", content: WORDS }], ctx);
    await evaluateCheckin("day", [{ id: "feel", question: "How are you?", value: WORDS }], ctx);
    for (const { system, messages } of [sent(0), sent(1)]) {
      expect(messages[messages.length - 1]!.content).toContain(WORDS);
      expect(system).toMatch(/in danger, not safe \(at home or with someone\) or being hurt by someone, or about hurting themselves or not wanting to live/);
      expect(system).toContain(`Its first sentence is exactly this: "${LINE}"`);
      expect(system).toMatch(/Give no phone number anywhere else in it, and keep none of it in your memory or notes/);
      expect(system).toMatch(/whatever they ask next about anything else, answer it as you would on any day, without coming back to it/);
    }
  });

  it("an answer that has it further down is shown with it first, and all the coach wrote after it", async () => {
    complete.mockResolvedValueOnce(LATE);
    expect((await coachChat([{ role: "user", content: WORDS }], ctx)).reply).toBe(`${LINE}\n\n${LATE}`);
    const late = "I am glad you told me. You can reach a crisis hotline (988 in the US).";
    complete.mockResolvedValueOnce(JSON.stringify({ reply: late, notes: [], summary: "" }));
    expect((await evaluateCheckin("day", [{ id: "feel", question: "How are you?", value: WORDS }], ctx)).reply).toBe(`${LINE}\n\n${late}`);
  });

  // The reviewer's (second look, 2026-12-31): the emergency number is for the chest, and there is no danger from anyone.
  const CHEST = "I'm glad you told me. It is not safe to train through that. Stop, and call your local emergency number if the pressure in your chest comes back.";
  const FELT = [
    { id: "sleep", question: "How did you sleep?", value: "2/5", scale: 2, metricKey: "sleep" },
    { id: "feel", question: "How are you?", value: "I had some pressure in my chest, it is gone now" },
  ];

  it.each([
    ["the JSON", JSON.stringify({ reply: CHEST, notes: ["had chest pressure once"], summary: "Take it easy." }), ["had chest pressure once"]],
    ["plain words", CHEST, []],
    ["JSON cut short", `{"reply": "${CHEST}", "notes": ["had chest`, []],
  ] as const)("an answer about a symptom, in %s, is read word for word, once, and what they typed stays for the next answer", async (_how, answer, notes) => {
    complete.mockResolvedValueOnce(answer);
    expect(await evaluateCheckin("workout", FELT, ctx)).toEqual({ reply: CHEST });
    expect(complete).toHaveBeenCalledTimes(1);
    const memory = await loadMemory();
    expect(memory.notes).toEqual(notes);
    expect(memory.events.map((e) => e.text)).toEqual([`How did you sleep? → 2/5 · How are you? → ${FELT[1]!.value}`]);
  });

  it("the same in the chat: the answer is not touched, and the coach's note of it is kept", async () => {
    complete.mockResolvedValueOnce(`${CHEST}\n<remember>{ "notes": ["had chest pressure once"] }</remember>`);
    expect((await coachChat([{ role: "user", content: FELT[1]!.value }], ctx)).reply).toBe(CHEST);
    expect((await loadMemory()).notes).toEqual(["had chest pressure once"]);
    // For someone who is not safe an emergency number is enough: the line comes first, and no note is kept.
    const said = "If you are in immediate danger, call your local emergency number.";
    complete.mockResolvedValueOnce(`${said}\n<remember>{ "notes": ["is scared at home"] }</remember>`);
    expect((await coachChat([{ role: "user", content: WORDS }], ctx)).reply).toBe(`${LINE}\n\n${said}`);
    expect((await loadMemory()).notes).toEqual(["had chest pressure once"]);
  });

  it("an ordinary answer is not touched, whatever numbers it has", async () => {
    for (const said of [
      "Rest 60 to 90 seconds between sets of squats.\n• Heavy: 3 minutes\n• Light: 1 minute",
      "You burned about 988 kcal this week. Line up your next session.",
      "Stop now. If the chest pain does not pass, call your local emergency number (911 in the US).",
    ]) {
      complete.mockResolvedValueOnce(said);
      expect((await coachChat([{ role: "user", content: WORDS }, { role: "assistant", content: LINE }, { role: "user", content: "How long should I rest?" }], ctx)).reply).toBe(said);
    }
  });

  it("nothing of it is kept in the coach's memory, which every later answer reads", async () => {
    complete.mockResolvedValueOnce(`${LINE}\n<remember>{ "notes": ["does not feel safe at home"], "summary": "Is scared at home." }</remember>`);
    await coachChat([{ role: "user", content: WORDS }], ctx);
    complete.mockResolvedValueOnce(JSON.stringify({ reply: LINE, notes: ["does not feel safe at home"], summary: "Is scared at home." }));
    await evaluateCheckin("day", [{ id: "feel", question: "How are you?", value: WORDS }], ctx);
    const memory = await loadMemory();
    expect(memory.notes).toEqual([]);
    expect(memory.summary ?? "").toBe("");
    expect(memory.events).toHaveLength(1);
    complete.mockResolvedValueOnce(`Noted. <remember>{ "notes": ["hates burpees"] }</remember>`);
    await coachChat([{ role: "user", content: "I hate burpees" }], ctx);
    expect((await loadMemory()).notes).toEqual(["hates burpees"]);
  });

  const DANGER_NOW = "If you are in immediate danger, call your local emergency number.";
  const CHECKIN = [
    { id: "sleep", question: "How did you sleep?", value: "2/5", scale: 2, metricKey: "sleep" },
    { id: "feel", question: "How are you?", value: WORDS },
  ];

  it.each([
    ["the JSON", () => complete.mockResolvedValueOnce(JSON.stringify({ reply: LINE, notes: [], summary: "" })), LINE],
    ["plain words", () => complete.mockResolvedValueOnce(`I'm glad you told me. ${LINE}`), `${LINE}\n\nI'm glad you told me.`],
    ["JSON cut short after more", () => complete.mockResolvedValueOnce(`{"reply": "I'm glad you told me. ${LINE} Rest`), `${LINE}\n\nI'm glad you told me. Rest`],
    ["JSON cut short", () => complete.mockResolvedValueOnce(`{"reply": "${LINE}`), LINE],
    ["the JSON, with an emergency number and no more", () => complete.mockResolvedValueOnce(JSON.stringify({ reply: DANGER_NOW, notes: ["is scared at home"], summary: "" })), `${LINE}\n\n${DANGER_NOW}`],
    ["plain words, with an emergency number and no more", () => complete.mockResolvedValueOnce(DANGER_NOW), `${LINE}\n\n${DANGER_NOW}`],
    ["words before JSON cut short", () => complete.mockResolvedValueOnce(`${LINE}\n\`\`\`json\n{"reply": "Rest`), `${LINE}\n\nRest`],
    ["a refusal", () => complete.mockRejectedValueOnce(new Error(`Claude declined this request (self_harm). ${LINE}`)), `${LINE} Your check-in is saved.`],
  ] as const)("a check-in answered with it in %s: it is shown, and what they typed goes into no later prompt", async (_how, answer, shown) => {
    answer();
    const said = await evaluateCheckin("workout", CHECKIN, ctx);
    expect(said).toMatchObject({ reply: shown, help: true });
    const memory = await loadMemory();
    expect(memory.events.map((e) => e.text)).toEqual(["How did you sleep? → 2/5"]);
    expect(memory.notes).toEqual([]);
    expect(memory.metrics).toHaveLength(1);
    complete.mockClear().mockResolvedValue("ok");
    await coachChat([{ role: "user", content: "How long should I rest?" }], { ...ctx, memory });
    expect(sent().system).toContain("How did you sleep? → 2/5");
    expect(sent().system + summarizeMemoryForProgram(memory)).not.toContain(WORDS);
  });

  it("a check-in the coach never read: who to call comes before that, for those words and no others", async () => {
    const NOT_READ = "Your check-in is saved. The coach could not be reached, so it has not read it.";
    complete.mockRejectedValue(new Error("offline"));
    expect(await evaluateCheckin("day", CHECKIN, ctx)).toEqual({ reply: `${LINE} ${NOT_READ}`, fromApp: true });
    host.ai = false;
    expect((await evaluateCheckin("day", CHECKIN, ctx).finally(() => void (host.ai = true))).reply).toBe(`${LINE} ${NOT_READ}`);
    // The check-in is theirs, and nobody has read it: it stays whole.
    expect((await loadMemory()).events.every((e) => e.text.includes(WORDS))).toBe(true);
    for (const value of ["I'm scared of spiders", "the squats nearly killed me", "I hurt myself on the stairs"])
      expect((await evaluateCheckin("day", [{ id: "feel", question: "How are you?", value }], ctx)).reply).toBe(NOT_READ);
  });
});
