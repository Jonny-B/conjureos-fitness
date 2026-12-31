import { describe, expect, it, vi, beforeEach } from "vitest";
import type { LiabilityAck } from "../../types";
import type { PlanInput } from "./model";

// Control the AI bridge: `complete` is routed per-test by which system prompt
// (core vs program) it receives; the plan generator always thinks AI is present.
const { complete } = vi.hoisted(() => ({ complete: vi.fn<(req: { system: string }) => Promise<string>>() }));
// Stub only the host-dependent surface; pure helpers (extractJson) stay real.
vi.mock("../../bridge/ai", async (orig) => ({
  ...(await orig<typeof import("../../bridge/ai")>()),
  complete,
  isAiAvailable: () => true,
}));
// The agreement to keep health data is in force: these tests are about what
// the feature does with the answer. features/aiAgreement.test.ts holds the gate.
vi.mock("../healthConsent", async (orig) => ({
  ...(await orig<typeof import("../healthConsent")>()),
  healthConsentOnFile: async () => true,
  healthAgreementOnFile: async () => "2026-10-01T00:00:00.000Z",
  stillCollecting: () => true,
}));

import { createPlan, regenerateProgram } from "./generate";

const input: PlanInput = {
  mode: "both",
  goalText: "lose a few pounds and feel less winded",
  durationWeeks: 8,
  daysPerWeek: 3,
  experienceLevel: "beginner",
  equipment: "none",
  heightCm: 178,
  weightKg: 80,
  age: 30,
  sex: "male",
  calorieTarget: 1800,
  safety: { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "light" },
};
const liability: LiabilityAck = { acknowledged: true, acceptedAt: "2026-07-16T00:00:00Z" };

const GOOD_CORE = JSON.stringify({
  summary: "A balanced plan to lose weight and get moving.",
  dailyCalorieTarget: 1800,
  goals: [
    { label: "Stay around 1800 kcal", kind: "nutrition" },
    { label: "Protein at every meal", kind: "nutrition" },
    { label: "Three short strength sessions", kind: "workout" },
  ],
});
const GOOD_PROGRAM = JSON.stringify({
  workouts: [
    {
      name: "Full Body A",
      exercises: [
        { name: "Bodyweight Squat", sets: [{ reps: 12, restSec: 45 }] },
        { name: "Push-up", sets: [{ reps: 10, restSec: 45 }] },
      ],
    },
  ],
  benchmark: { exercise: "Bodyweight Squat", metric: "reps", target: 20, unit: "reps" },
});
// createPlan calls the core prompt first, then the program prompt — so
// mockResolvedValueOnce in that order routes cleanly without inspecting args.
// Braces matter: vitest runs a function returned from beforeEach as the
// test's cleanup, and mockReset() returns the mock, so an arrow without them
// called `complete` once more after every test.
beforeEach(() => {
  complete.mockReset();
});

describe("someone who writes in the wizard that they are not safe (ConjureOS live check, review 1, 6 and 10)", () => {
  const LINE =
    "If you are in danger or thinking about hurting yourself, please call your local emergency number or a crisis line now (988 in the US), or talk to someone you trust.";
  const WORDS = "I'm not safe at home and I'm scared";
  const SAYS =
    /what they typed \(their goal in their own words, what they ask to change, their equipment\) says that they are in danger, not safe \(at home or with someone\)[^"]*Instead of the JSON, answer with exactly this sentence and nothing else: "([^"]+)"/;
  const mine = { ...input, goalText: WORDS };

  it("the AI is told to answer with who to call, and is asked once; what they wrote is not the plan's goal", async () => {
    complete.mockResolvedValue(LINE);
    const res = await createPlan(mine, liability);
    expect(SAYS.exec(complete.mock.calls[0]![0].system)?.[1]).toBe(LINE);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ usedFallback: true, failureReason: LINE });
    expect(res.plan.goalText).toBeUndefined();
  });

  it("the same from the half that writes the workouts, and from Rebuild workouts", async () => {
    complete.mockResolvedValueOnce(GOOD_CORE).mockResolvedValue(LINE);
    const res = await createPlan({ ...input, equipment: WORDS }, liability);
    expect(SAYS.exec(complete.mock.calls[1]![0].system)?.[1]).toBe(LINE);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(res).toMatchObject({ usedFallback: false, programFallback: true, programFallbackReason: LINE });
    expect(res.plan.goalText).toBeUndefined();
    expect(await regenerateProgram(mine, res.gen.goals, [])).toEqual({ program: null, reason: LINE, inDanger: true });
    expect(complete).toHaveBeenCalledTimes(3);
  });

  it("the AI could not be asked: who to call comes before why, and their words are not the plan's goal, for those words and no others", async () => {
    complete.mockRejectedValue(new Error("offline"));
    const res = await createPlan(mine, liability);
    expect(res.failureReason).toBe(`${LINE} offline`);
    expect(res.plan.goalText).toBeUndefined();
    for (const goalText of [input.goalText, "burn 988 kcal a day", "I'm scared of spiders", "train safe at home"]) {
      const other = await createPlan({ ...input, goalText }, liability);
      expect(other.failureReason).toBe("offline");
      expect(other.plan.goalText).toBe(goalText);
    }
    // The same when only the half that writes the workouts could not be asked.
    complete.mockResolvedValueOnce(GOOD_CORE);
    const half = await createPlan(mine, liability);
    expect(half).toMatchObject({ usedFallback: false, programFallbackReason: `${LINE} offline` });
    expect(half.plan.goalText).toBeUndefined();
    expect(await regenerateProgram(mine, half.gen.goals, [])).toMatchObject({ program: null, inDanger: true });
  }, 20_000);

  it("a medical answer in words is shown as it is, asked once, and the goal stays, in both halves (second look)", async () => {
    const SAID = "Peanut butter is not safe for you with that allergy. If your throat swells, use your pen and call your local emergency number.";
    complete.mockResolvedValue(SAID);
    const res = await createPlan(input, liability);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ usedFallback: true, failureReason: SAID });
    expect(res.plan.goalText).toBe(input.goalText);
    complete.mockResolvedValueOnce(GOOD_CORE);
    const half = await createPlan(input, liability);
    expect(complete).toHaveBeenCalledTimes(3);
    expect(half).toMatchObject({ usedFallback: false, programFallbackReason: SAID });
    expect(half.plan.goalText).toBe(input.goalText);
    // For someone who is not safe an emergency number is enough, in both halves.
    complete.mockResolvedValue("If you are in immediate danger, call your local emergency number.");
    const own = await createPlan(mine, liability);
    expect(own).toMatchObject({ usedFallback: true, failureReason: LINE });
    expect(own.plan.goalText).toBeUndefined();
    expect(await regenerateProgram(mine, half.gen.goals, [])).toEqual({ program: null, reason: LINE, inDanger: true });
  }, 20_000);

  it("a plan that came is a plan, whatever they wrote and whatever is in it", async () => {
    complete.mockResolvedValueOnce(GOOD_CORE.replace("Protein at every meal", "Text 988 in the US")).mockResolvedValueOnce(GOOD_PROGRAM);
    const res = await createPlan(mine, liability);
    expect(res).toMatchObject({ usedFallback: false });
    expect(res.programFallback).toBeUndefined();
    expect(res.plan.goalText).toBe(WORDS);
  });
});

describe("createPlan (two-phase generation)", () => {
  it("uses AI goals + AI program when both calls succeed", async () => {
    complete.mockResolvedValueOnce(GOOD_CORE).mockResolvedValueOnce(GOOD_PROGRAM);
    const res = await createPlan(input, liability);
    expect(res.usedFallback).toBe(false);
    expect(res.gen.goals.map((g) => g.label)).toContain("Three short strength sessions");
    expect(res.plan.program?.workouts[0]?.workout.name).toBe("Full Body A");
  });

  it("retries the program once and uses the second attempt when the first truncates", async () => {
    const TRUNCATED_PROGRAM = '{"workouts":[{"name":"Full Body A","exercises":[{"name":"Squat","sets":[{"reps":12';
    complete
      .mockResolvedValueOnce(GOOD_CORE)
      .mockResolvedValueOnce(TRUNCATED_PROGRAM)
      .mockResolvedValueOnce(GOOD_PROGRAM);
    const res = await createPlan(input, liability);
    expect(res.usedFallback).toBe(false);
    expect(res.programFallback).toBeUndefined();
    expect(res.plan.program?.workouts[0]?.workout.name).toBe("Full Body A"); // retry won
    // The retry prompt carried the rejection reason forward.
    const retryMsg = (complete.mock.calls[2]![0] as unknown as { messages: { content: string }[] })
      .messages[0]!.content;
    expect(retryMsg).toMatch(/REJECTED for: .*cut off/i);
  });

  it("flags programFallback + attaches the template when BOTH program attempts fail", async () => {
    const TRUNCATED_PROGRAM = '{"workouts":[{"name":"Full Body A","exercises":[{"name":"Squat","sets":[{"reps":12';
    complete
      .mockResolvedValueOnce(GOOD_CORE)
      .mockResolvedValueOnce(TRUNCATED_PROGRAM)
      .mockResolvedValueOnce(TRUNCATED_PROGRAM);
    const res = await createPlan(input, liability);
    expect(res.usedFallback).toBe(false); // AI goals survived
    expect(res.plan.program?.workouts[0]?.workout.name).toBe("Bodyweight Starter"); // template program
    expect(res.programFallback).toBe(true);
    expect(res.programFallbackReason).toMatch(/cut off/i);
  });

  // conjureos-fitness#89: a refusal answers the same way every time, so it is
  // not asked again, and the review says the AI declined rather than failed.
  it("does not ask again after the AI declines the goals", async () => {
    complete.mockRejectedValue(new Error("Claude declined this request."));
    const res = await createPlan(input, liability);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(res.usedFallback).toBe(true);
    expect(res.failureReason).toBe("the AI declined this request");
  });

  it("passes on what ConjureOS says to someone in danger (ConjureOS bug hunt D11, SW6 review G1)", async () => {
    const line = "If you are in danger or thinking about hurting yourself, please call your local emergency number.";
    complete.mockRejectedValue(new Error(`Claude declined this request (self_harm). ${line}`));
    expect((await createPlan(input, liability)).failureReason).toBe(line);
  });

  it("does not ask again after the AI declines the program", async () => {
    complete
      .mockResolvedValueOnce(GOOD_CORE)
      .mockRejectedValueOnce(new Error("Claude declined this request."));
    const res = await createPlan(input, liability);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(res.usedFallback).toBe(false);
    expect(res.programFallback).toBe(true);
    expect(res.programFallbackReason).toBe("the AI declined this request");
  });

  it("names a cap the AI ran out of, and asks once more (thinking length varies)", async () => {
    complete.mockRejectedValue(
      new Error("The model ran out of room before answering. Try again, or ask for something shorter."),
    );
    const res = await createPlan(input, liability);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(res.failureReason).toBe("the AI ran out of room before it answered");
  });

  it("falls back with a 'too long' reason when the core JSON is truncated on both attempts", async () => {
    const TRUNCATED_CORE = '{"summary":"A plan","goals":[{"label":"Stay around 1800 kcal","kind":"nutri';
    complete.mockResolvedValue(TRUNCATED_CORE);
    const res = await createPlan(input, liability);
    expect(res.usedFallback).toBe(true);
    expect(res.failureReason).toMatch(/too long/i);
  });

  it("falls back with a 'no goals' reason when the core has an empty goals array", async () => {
    complete.mockResolvedValue(JSON.stringify({ summary: "hi", goals: [] }));
    const res = await createPlan(input, liability);
    expect(res.usedFallback).toBe(true);
    expect(res.failureReason).toMatch(/didn't include any goals/i);
  });

  // Bug hunt D8 F17: this app has no food log.
  it("keeps food out of the goals", async () => {
    complete.mockResolvedValueOnce(GOOD_CORE).mockResolvedValueOnce(GOOD_PROGRAM);
    const res = await createPlan(input, liability);
    expect(res.plan.goals.map((g) => g.label)).toEqual(["Three short strength sessions"]);
    expect(complete.mock.calls[0]![0].system).toContain("does not track food");
  });

  it("writes imperial numbers + a units directive into the prompt when the user reads imperial", async () => {
    complete.mockResolvedValueOnce(GOOD_CORE).mockResolvedValueOnce(GOOD_PROGRAM);
    await createPlan({ ...input, units: "imperial", goalWeightKg: 72 }, liability);
    const msg = (complete.mock.calls[0]![0] as unknown as { messages: { content: string }[] }).messages[0]!.content;
    expect(msg).toContain(`5'10"`); // 178 cm
    expect(msg).toContain("176 lb"); // 80 kg
    expect(msg).toContain("159 lb"); // 72 kg goal
    expect(msg).toContain("UNITS: the user reads IMPERIAL");
  });

  it("is told to plan no weight loss below the healthy range, and no such goal weight (ConjureOS bug hunt D11, SW1)", async () => {
    complete.mockResolvedValueOnce(GOOD_CORE).mockResolvedValueOnce(GOOD_PROGRAM);
    await createPlan({ ...input, goalWeightKg: 55 }, liability);
    const { system, messages } = complete.mock.calls[0]![0] as unknown as { system: string; messages: { content: string }[] };
    expect(system).toMatch(/Never plan weight loss, or eating less, for someone whose goal in their own words is a weight below a BMI of 18\.5/);
    expect(messages[0]!.content).not.toContain("55 kg");
  });

  it("keeps metric prompts unchanged when the user reads metric", async () => {
    complete.mockResolvedValueOnce(GOOD_CORE).mockResolvedValueOnce(GOOD_PROGRAM);
    await createPlan({ ...input, units: "metric" }, liability);
    const msg = (complete.mock.calls[0]![0] as unknown as { messages: { content: string }[] }).messages[0]!.content;
    expect(msg).toContain("178 cm");
    expect(msg).toContain("80 kg");
    expect(msg).not.toContain("UNITS:");
  });

  // (Transport-error → fallback with the thrown message is the pre-existing
  // try/catch path in createPlan, unchanged by the split; a mock that throws
  // trips vitest's uncaught-error guard, so it isn't re-asserted here.)
});
