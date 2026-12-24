// @vitest-environment jsdom
/**
 * Bug hunt D8 F4, F17 and F32: Edit plan opens with the safety answers the
 * person gave, a change to them is saved and the workouts are checked against
 * it, and a plan made without workouts can become a training plan.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PROFILE, type Plan, type Profile, type SafetyIntake } from "../types";
import type { PlanEdit } from "../features/plan/planService";
import { dismissFailure, standingFailure } from "../data/saveFailure";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../data/repository", () => ({
  getRepository: async () => ({ listWeights: async () => [] }),
}));

import { WizardScreen } from "./WizardScreen";

const SAFETY: SafetyIntake = { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "moderate" };
const set = { reps: 10, durationSec: null, restSec: 60 };
const TRAINING: Plan = {
  id: "p1", mode: "get_fit", durationWeeks: 4, startDate: "2026-07-01", endDate: "2026-07-28", goalText: "get stronger",
  goals: [{ id: "g1", label: "Train three times a week", kind: "workout" }],
  safety: SAFETY, liability: { acknowledged: true, acceptedAt: "2026-07-01T00:00:00Z" }, createdAt: "2026-07-01T00:00:00Z",
  daysPerWeek: 4,
  program: {
    workouts: [
      { id: "t1", group: 2, workout: { id: "w1", name: "Upper", exercises: [{ id: "e1", name: "Shoulder Press", sets: [set] }] } },
      { id: "t2", group: 2, workout: { id: "w2", name: "Legs", exercises: [{ id: "e2", name: "Bodyweight Squats", sets: [set] }] } },
    ],
    benchmarks: [{ id: "b1", exerciseKey: "bodyweight-squats", name: "Bodyweight Squats", metric: "reps", baseline: 10, target: 20, unit: "reps", history: [] }],
    analysisCursor: 0,
  },
};
const GATED: Plan = {
  ...TRAINING, id: "p2", mode: "logging_only", program: undefined, daysPerWeek: undefined, weeklyExerciseDays: 3,
  goals: [{ id: "g1", label: "Log everything you eat", kind: "nutrition" }],
  safety: { ...SAFETY, pregnant: true },
};

let root: Root;
let host: HTMLDivElement;
const onComplete = vi.fn<(plan: Plan) => void>();
const onModify = vi.fn<(body: unknown, patch: PlanEdit) => void>();
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  onComplete.mockReset();
  onModify.mockReset();
});

const ME: Profile = { ...DEFAULT_PROFILE, age: 34, sex: "male" };

async function open(editPlan: Plan | null, profile: Profile | null = ME) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<WizardScreen editPlan={editPlan} profile={profile} onComplete={onComplete} onModify={onModify} />));
  if (!editPlan) await tap("I understand");
  await tap("Continue");
}
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;
const tap = async (text: string) => act(async () => button(text).click());
const box = (text: string) =>
  [...host.querySelectorAll("label")].find((l) => l.textContent?.includes(text))!.querySelector("input")!;
const waitForPlan = async () => {
  for (let i = 0; i < 40 && !button("Start plan"); i++) await act(async () => new Promise((r) => setTimeout(r, 100)));
};

describe("editing a plan keeps the safety answers", () => {
  it("opens with the injuries that were declared", async () => {
    await open({ ...TRAINING, safety: { ...SAFETY, injuries: ["knee"] } });
    expect(button("Knee").className).toContain("active");
    expect(button("Shoulder").className).not.toContain("active");
  });

  it("opens with pregnancy and the heart condition ticked", async () => {
    await open({ ...GATED, safety: { ...SAFETY, pregnant: true, cardiacFlag: true } });
    expect(box("Pregnant").checked).toBe(true);
    expect(box("A heart condition").checked).toBe(true);
  });

  it("keeps the notice of a plan for someone under 18, and asks their age", async () => {
    await open({ ...GATED, safety: { ...SAFETY, ageBand: "under_18" } }, null);
    expect(host.textContent).toContain("this plan has no workouts");
    expect(button("Continue").disabled).toBe(true);
  });

  it("opens an old plan that holds no safety answers", async () => {
    await open({ ...TRAINING, safety: undefined as never });
    expect(box("Pregnant").checked).toBe(false);
  });

  it("says which exercises a new injury replaces, and saves it", async () => {
    await open(TRAINING);
    await tap("Shoulder");
    await tap("Continue");
    await tap("Review changes");
    expect(host.textContent).toContain("Upper: Bodyweight Squats instead of Shoulder Press.");
    expect(host.textContent).not.toContain("exactly where they are");
    await tap("Save changes");
    expect(onModify.mock.calls[0]![1]).toMatchObject({ safety: { injuries: ["shoulder"] }, daysPerWeek: 4 });
  });

  it("is saved once however often the button is pressed, and a failure is said", async () => {
    dismissFailure();
    let fail!: (e: Error) => void;
    onModify.mockReturnValue(new Promise((_, no) => (fail = no)) as never);
    await open(TRAINING);
    await tap("Continue");
    await tap("Review changes");
    await act(async () => {
      button("Save changes").click();
      button("Save changes").click();
    });
    expect(onModify).toHaveBeenCalledTimes(1);
    await act(async () => fail(new Error("disk full")));
    expect(standingFailure()).toBe("We couldn't save your plan. Please try again.");
    await tap("Save changes");
    expect(onModify).toHaveBeenCalledTimes(2);
  });

  it("still says nothing moves when nothing does", async () => {
    await open(TRAINING);
    await tap("Continue");
    await tap("Review changes");
    expect(host.textContent).toContain("exactly where they are");
  });
});

describe("a plan made without workouts", () => {
  it("stays one while the answer stands, and says nothing about food", async () => {
    await open(GATED);
    expect(host.textContent).not.toMatch(/food/i);
    await tap("Continue");
    expect(host.textContent).not.toMatch(/calories|typical day/i);
    await tap("Review changes");
    await tap("Save changes");
    expect(onModify.mock.calls[0]![1]).toMatchObject({ safety: { pregnant: true }, weeklyExerciseDays: 3 });
    expect(onModify.mock.calls[0]![1]).not.toHaveProperty("daysPerWeek");
  });

  it("becomes a training plan once pregnancy is unticked", async () => {
    await open(GATED);
    await act(async () => box("Pregnant").click());
    await tap("Continue");
    expect(host.textContent).toContain("Workout days per week");
    await tap("4");
    await tap("Rebuild my plan");
    await waitForPlan();
    await tap("Start plan");
    const plan = onComplete.mock.calls[0]![0];
    expect(plan.mode).toBe("get_fit");
    expect(plan.program!.workouts.length).toBeGreaterThan(0);
    expect(plan.daysPerWeek).toBe(4);
    // They have just seen the safety answers: the Plan tab does not ask about them.
    expect(plan.safetyAsked).toBe(true);
    // The old plan's "days I move" goal belongs to a plan without workouts.
    expect(plan.weeklyExerciseDays).toBeUndefined();
  });

  it("gets goals this app can do", async () => {
    await open(null);
    await act(async () => box("A heart condition").click());
    await tap("Continue");
    await tap("Build my plan");
    await waitForPlan();
    expect(host.textContent).not.toMatch(/food|eat|calor/i);
    await tap("Start plan");
    const plan = onComplete.mock.calls[0]![0];
    expect(plan.mode).toBe("logging_only");
    expect(plan.goals.length).toBeGreaterThan(0);
    expect(plan.goals.some((g) => g.kind === "nutrition")).toBe(false);
    expect(plan.daysPerWeek).toBeUndefined();
  });
});

describe("safety words written in their own words (bug hunt D8 review 2 M3)", () => {
  const write = (el: HTMLInputElement | HTMLTextAreaElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("the goal says pregnant: the safety answers ask, and tick nothing", async () => {
    await open(null);
    await tap("Back");
    await write(host.querySelector("textarea")!, "Stay strong, I'm 14 weeks pregnant");
    await tap("Continue");
    expect(host.textContent).toContain("If you are pregnant or had a baby recently, tick it here");
    expect(box("Pregnant").checked).toBe(false);
    await act(async () => box("Pregnant").click());
    expect(host.textContent).not.toContain("tick it here");
  });

  it("a tweak says a knee: the way back to the answers stays there after the rebuild", async () => {
    await open(null);
    await tap("Continue");
    await tap("Build my plan");
    await waitForPlan();
    expect(host.textContent).not.toContain("does not know this yet");
    await tap("Tweak it");
    await write(host.querySelector<HTMLInputElement>("input[placeholder^='e.g. more running']")!, "easier, my knee hurts");
    await tap("Regenerate");
    await waitForPlan();
    expect(host.textContent).toContain("If you have to work around your knee, say so under About you.");
    await tap("Change my answers");
    expect(button("Knee").className).not.toContain("active");
    await tap("Knee");
    expect(host.textContent).not.toContain("tick it here");
  });
});
