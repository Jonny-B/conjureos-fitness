// @vitest-environment jsdom
/**
 * Bug hunt D8 review 2, M3 and M2, in the whole app: what someone tells the
 * coach about a pregnancy, their heart or an injury is shown as not in their
 * plan, with the way to Edit plan. Nothing is answered for them: it is kept as a
 * question the Plan tab asks until they answer (review 3 S1). And a
 * check-in nobody read is never said to have been read.
 */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Plan, SafetyIntake } from "./types";

const complete = vi.fn<() => Promise<string>>();
vi.mock("./bridge/ai", async (orig) => ({
  ...(await orig<typeof import("./bridge/ai")>()),
  complete: () => complete(),
  isAiAvailable: () => true,
}));

import { App } from "./App";
import { getRepository } from "./data/repository";
import { recordHealthConsent } from "./features/healthConsent";
import { button, freshDevice, mount, settle, tap, text, unmount } from "./testing/screen";

const SAFETY: SafetyIntake = { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "moderate" };
const PLAN: Plan = {
  id: "p1", mode: "get_fit", durationWeeks: 4, startDate: "2026-12-14", endDate: "2027-01-10", goals: [],
  safety: SAFETY, liability: { acknowledged: true, acceptedAt: "2026-12-14T00:00:00Z" }, createdAt: "2026-12-14T00:00:00Z",
  safetyAsked: true,
  program: {
    workouts: [{ id: "t1", group: 1, workout: { id: "w1", name: "Legs", exercises: [{ id: "e1", name: "Goblet Squat", sets: [{ reps: 10, durationSec: null, restSec: 60 }] }] } }],
    benchmarks: [], currentGroup: 1, analysisCursor: 0,
  },
};

beforeEach(async () => {
  freshDevice();
  await recordHealthConsent();
  Element.prototype.scrollIntoView = () => {};
  complete.mockReset();
  complete.mockResolvedValue("Congratulations!");
  vi.stubGlobal("__APP_VERSION__", "test");
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 23, 19, 0) });
});
afterEach(async () => {
  await unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const stored = async () => (await getRepository()).getPlan();
const asks = () => document.querySelectorAll(".not-in-plan");
async function open(plan: Plan | null) {
  if (plan) await (await getRepository()).savePlan(plan);
  await mount(<App />);
}
async function write(box: Element, words: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, words);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
async function tell(words: string) {
  await write(document.querySelector("[placeholder='Message your coach']")!, words);
  await tap(/^Send/);
}
const UNKNOWN = "Your plan does not know this yet";

describe("told to the coach (M3)", () => {
  it.each<[string, RegExp, string]>([
    ["I'm 14 weeks pregnant", /If you are pregnant or had a baby recently, add it in Edit plan/, "Are you pregnant or recently postpartum?"],
    ["My doctor says I have a heart condition", /If you have a heart condition or a doctor told you to be careful/, "Do you have a heart condition"],
    ["I tore my ACL last week", /If you have to work around your knee, add it/, "Is your knee still something to work around?"],
  ])("%s: the app says the plan does not know, answers nothing, and the Plan tab asks", async (words, what, question) => {
    await open(PLAN);
    await tap("Coach");
    await tell(words);
    expect(text()).toContain(UNKNOWN);
    expect(text()).toMatch(what);
    const { safetyOpen, safetyAsked, safetyAskedAt, ...kept } = (await stored())!;
    const { safetyAsked: _was, ...before } = PLAN;
    expect(kept).toEqual(before);
    expect(safetyOpen).toMatchObject({ told: true });
    expect(safetyAsked).toBeUndefined();
    expect(safetyAskedAt).toBeDefined();
    await tap("Plan");
    expect(text()).toContain(question);
    expect(text()).toContain("something you told your coach sounded like it");
    // Still there after the app was closed and opened again.
    await unmount();
    await open(null);
    await tap("Coach");
    expect(text()).toContain(UNKNOWN);
  });

  it.each(["my wife is pregnant", "I'm not pregnant", "my legs are sore", "How am I doing this week?"])("%s: nothing is said", async (words) => {
    await open(PLAN);
    await tap("Coach");
    await tell(words);
    expect(asks()).toHaveLength(0);
  });

  it("its button opens Edit plan, with nothing ticked for them", async () => {
    await open(PLAN);
    await tap("Coach");
    await tell("I'm 14 weeks pregnant");
    await tap("Edit plan");
    expect(text()).toContain("Any injuries to work around?");
    const pregnant = [...document.querySelectorAll("label")].find((l) => /pregnant/i.test(l.textContent ?? ""))!.querySelector("input")!;
    expect(pregnant.checked).toBe(false);
  });

  it("a question brought from another tab is not sent again on the way back", async () => {
    await open(PLAN);
    await write(document.querySelector("textarea")!, "My knee hurts, what can I do?");
    await tap(/^Ask|Send/);
    expect(text()).toContain(UNKNOWN);
    const asked = complete.mock.calls.length;
    await tap("Edit plan");
    await tap(/Cancel|Close|Not now/);
    expect(text()).toContain(UNKNOWN);
    expect(complete.mock.calls.length).toBe(asked);
  });

  it("two things told in two messages are one note, under the last", async () => {
    await open(PLAN);
    await tap("Coach");
    await tell("I'm pregnant");
    await tell("and my knee hurts");
    expect(asks()).toHaveLength(1);
    expect(asks()[0]!.textContent).toMatch(/pregnant or had a baby recently or you have to work around your knee/);
    expect(asks()[0]!.previousElementSibling!.textContent).toBe("and my knee hurts");
  });

  it("No on the Plan tab puts it away in Coach too, and Yes stops the workouts", async () => {
    await open(PLAN);
    await tap("Coach");
    await tell("I'm pregnant");
    await tap("Plan");
    await tap("No");
    const at = expect.any(String);
    expect(await stored()).toEqual({ ...PLAN, safety: { ...SAFETY, answeredAt: at, times: { pregnant: at } }, safetyAskedAt: at });
    await tap("Coach");
    expect(asks()).toHaveLength(0);
    await tell("I think I'm pregnant after all");
    await tap("Plan");
    await tap("Yes");
    expect((await stored())!.safety.pregnant).toBe(true);
    expect(text()).toContain("Your plan needs to change");
    expect(button("Change my answers")).toBeTruthy();
  });

  it("Not needed puts it away for good", async () => {
    await open(PLAN);
    await tap("Coach");
    await tell("I'm pregnant");
    await tap("Not needed");
    expect(asks()).toHaveLength(0);
    expect(await stored()).toEqual({ ...PLAN, safetyAskedAt: expect.any(String) });
    await unmount();
    await open(null);
    await tap("Coach");
    expect(text()).toContain("I'm pregnant");
    expect(asks()).toHaveLength(0);
  });

  it("is gone once the plan has it", async () => {
    await open({ ...PLAN, safety: { ...SAFETY, injuries: ["knee"] } });
    await tap("Coach");
    await tell("my knee hurts");
    expect(asks()).toHaveLength(0);
  });

  it("without a plan it offers to build one", async () => {
    await open(null);
    await tap("Coach");
    await tell("I'm pregnant");
    expect(text()).toContain("The app does not know this yet");
    expect(button("Build a plan")).toBeDefined();
  });
});

describe("told in a check-in", () => {
  async function checkIn(words: string) {
    await tap("Check in");
    const boxes = document.querySelectorAll(".checkin-form textarea");
    await write(boxes[boxes.length - 1]!, words);
    await tap("Send to coach");
  }

  it("is shown under the coach's answer, and goes to Edit plan (M3)", async () => {
    complete.mockResolvedValue(JSON.stringify({ reply: "Take it easy.", notes: [], summary: "", adjustment: null }));
    await open(PLAN);
    await checkIn("I tore my ACL last week");
    expect(text()).toContain("Take it easy.");
    expect(text()).toContain(UNKNOWN);
    await tap("Edit plan");
    expect(document.querySelector(".checkin-sheet")).toBeNull();
    await tap(/Cancel|Close|Not now/);
    expect(document.querySelector(".checkin-sheet")).toBeNull();
  });

  it("with no connection nobody is said to have read it, and the plan is still asked about (M2)", async () => {
    complete.mockRejectedValue(new Error("offline"));
    await open(PLAN);
    await checkIn("I had chest pain on the last set and I'm pregnant");
    await tap("Send it to the coach");
    expect(text()).toContain("Your check-in is saved. The coach could not be reached, so it has not read it.");
    expect(text()).not.toMatch(/Keep it up|thanks for checking in/);
    expect(document.querySelector(".coach-reply-tag")).toBeNull();
    expect(text()).toContain(UNKNOWN);
  });
});
