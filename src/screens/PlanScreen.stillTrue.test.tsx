// @vitest-environment jsdom
/** Safety answers an older version dropped when a plan was changed are asked
 *  about once, and never assumed (bug hunt D8 S6). */
import { act, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "../data/repository";
import { refitPlan } from "../features/plan/refit";
import { button, freshDevice, mount, settle, tap, text, unmount } from "../testing/screen";
import { DEFAULT_GOALS, type Plan, type SafetyIntake } from "../types";
import { PlanScreen } from "./PlanScreen";

const SAFETY: SafetyIntake = { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "moderate" };
const plan = (id: string, safety: Partial<SafetyIntake> = {}, more: Partial<Plan> = {}): Plan => ({
  id, mode: "get_fit", durationWeeks: 4, startDate: "2026-12-01", endDate: "2026-12-28", goals: [],
  safety: { ...SAFETY, ...safety }, liability: { acknowledged: true, acceptedAt: "2026-12-01T00:00:00Z" }, createdAt: "2026-12-01T00:00:00Z",
  program: {
    workouts: [{ id: "t1", group: 2, workout: { id: "w1", name: "Legs", exercises: [{ id: "e1", name: "Goblet Squat", sets: [{ reps: 10, durationSec: null, restSec: 60 }] }] } }],
    benchmarks: [], analysisCursor: 0,
  },
  ...more,
});

let files: Map<string, string>;
beforeEach(() => void (files = freshDevice()));
afterEach(unmount);

const onEdit = vi.fn();
function Tab({ from }: { from: Plan }) {
  const [p, setPlan] = useState<Plan | null>(from);
  return (
    <PlanScreen
      profile={null} plan={p} goals={DEFAULT_GOALS} units="metric" onPlanChange={setPlan} onRun={() => {}}
      onAskCoach={() => {}} onEditPlan={onEdit} onChangeAnswers={() => {}} onEditWorkouts={() => {}} onStartPlan={() => {}}
    />
  );
}
async function open(now: Plan, past: Plan[]) {
  onEdit.mockReset();
  files.set("plan-archive.json", JSON.stringify(past));
  await (await getRepository()).savePlan(now);
  await mount(<Tab from={now} />);
}
const answeredAt = expect.any(String) as unknown as string;
/** Each of these answers has its own time. */
const times = (...questions: string[]) => ({ answeredAt, times: Object.fromEntries(questions.map((q) => [q, answeredAt])) });
const stored = async () => (await getRepository()).getPlan();
const KNEE = "Is your knee still something to work around?";

describe("an injury the plan before had", () => {
  it("yes puts it back, and what it rules out waits for an OK", async () => {
    await open(plan("now"), [plan("before", { injuries: ["knee"] })]);
    expect(text()).toContain(KNEE);
    await tap("Yes");
    expect((await stored())!.safety.injuries).toEqual(["knee"]);
    expect((await stored())!.program).toEqual(plan("now").program);
    expect(text()).not.toContain(KNEE);
    expect(text()).toContain(refitPlan(plan("now"), { ...SAFETY, injuries: ["knee"] }).changes[0]);
    await unmount();
    await mount(<Tab from={(await stored())!} />);
    expect(text()).not.toContain(KNEE);
  });

  it("no leaves the plan as it is, and is not asked again", async () => {
    await open(plan("now"), [plan("before", { injuries: ["knee"] })]);
    await tap("No");
    expect(await stored()).toEqual({ ...plan("now"), safety: { ...SAFETY, ...times("injury:knee") }, safetyAsked: true, safetyAskedAt: answeredAt });
    await unmount();
    await mount(<Tab from={(await stored())!} />);
    expect(text()).not.toContain(KNEE);
  });

  it("a double tap answers one question, not the next as well (review 3 S2)", async () => {
    await open(plan("now"), [plan("before", { injuries: ["knee"], pregnant: true })]);
    const tapAt = async () => {
      const no = button("No")!;
      await act(async () => {
        no.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        no.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
      });
      await settle();
    };
    await new Promise((r) => setTimeout(r, 350)); // the card has been read
    await tapAt();
    expect(text()).toContain("Are you pregnant");
    await tapAt();
    expect(text()).toContain("Are you pregnant");
    expect((await stored())!.safetyAsked).toBeUndefined();
  });

  it("each is asked on its own", async () => {
    await open(plan("now"), [plan("before", { injuries: ["knee", "lower_back"] })]);
    await tap("No");
    expect(text()).toContain("Is your lower back still something to work around?");
    expect((await stored())!.safetyAsked).toBeUndefined();
    await tap("Yes");
    expect((await stored())!.safety.injuries).toEqual(["lower_back"]);
  });

  it("is found behind a plan that had lost it too", async () => {
    await open(plan("now"), [plan("between"), plan("before", { injuries: ["knee"] })]);
    expect(text()).toContain(KNEE);
  });
});

const PREGNANT = "Are you pregnant or recently postpartum?";
const HEART = "Do you have a heart condition, or has a doctor told you to be careful with exercise?";

describe("an answer is kept the moment it is tapped (bug hunt D8 review 2 M1)", () => {
  it.each<[string, Partial<SafetyIntake>, string]>([
    ["a pregnancy", { pregnant: true }, PREGNANT],
    ["a heart condition", { cardiacFlag: true }, HEART],
  ])("%s confirmed is saved, and the workouts wait for Edit plan", async (_name, had, ask) => {
    await open(plan("now"), [plan("before", had, { mode: "logging_only" })]);
    expect(text()).toContain(ask);
    await tap("Yes");
    expect(await stored()).toEqual({ ...plan("now"), safety: { ...SAFETY, ...had, ...times(Object.keys(had)[0]!) }, safetyAsked: true, safetyAskedAt: answeredAt });
    expect(text()).toContain("a plan without workouts");
    expect(button(/^Legs/)!.disabled).toBe(true);
    // The app is closed without going on: the answer and the wait are still there.
    await unmount();
    await mount(<Tab from={(await stored())!} />);
    expect(text()).not.toContain(ask);
    expect(text()).toContain("a plan without workouts");
    expect(button(/^Legs/)!.disabled).toBe(true);
    await tap("Edit my plan");
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it("a yes to one is kept when the next one is not answered, and that one is asked again", async () => {
    await open(plan("now"), [plan("before", { injuries: ["knee"], pregnant: true, cardiacFlag: true }, { mode: "logging_only" })]);
    await tap("Yes");
    expect((await stored())!.safety.injuries).toEqual(["knee"]);
    await tap("Yes");
    expect((await stored())!.safety).toEqual({ ...SAFETY, injuries: ["knee"], pregnant: true, ...times("injury:knee", "pregnant") });
    expect((await stored())!.safetyAsked).toBeUndefined();
    await unmount();
    await mount(<Tab from={(await stored())!} />);
    expect(text()).not.toContain(KNEE);
    expect(text()).not.toContain(PREGNANT);
    expect(text()).toContain(HEART);
    await tap("No");
    const last = (await stored())!;
    expect(last.safety).toEqual({ ...SAFETY, injuries: ["knee"], pregnant: true, ...times("injury:knee", "pregnant", "cardiacFlag") });
    expect(last).toMatchObject({ safetyAsked: true });
    expect(last).not.toHaveProperty("safetyOpen");
    expect(text()).not.toContain(HEART);
  });

  it("an answer goes on the plan as stored now", async () => {
    await open(plan("now"), [plan("before", { injuries: ["knee"], pregnant: true }, { mode: "logging_only" })]);
    const ticked = plan("now");
    ticked.program!.workouts[0]!.completedAt = "2026-12-20T10:00:00.000Z";
    await (await getRepository()).savePlan(ticked);
    await tap("Yes");
    expect((await stored())!.program!.workouts[0]!.completedAt).toBe("2026-12-20T10:00:00.000Z");
    expect((await stored())!.safety.injuries).toEqual(["knee"]);
  });
});

it("a no counts when the other device's yes arrived after the question was drawn", async () => {
  await open(plan("now"), [plan("before", { pregnant: true })]);
  await (await getRepository()).savePlan(plan("now", { pregnant: true, answeredAt: "2026-12-20T10:00:00.000Z" }));
  await tap("No");
  expect((await stored())!.safety.pregnant).toBe(false);
});

describe("nothing is asked", () => {
  it.each<[string, Plan, Plan[]]>([
    ["with no past plan", plan("now"), []],
    ["when the plan has its answers", plan("now", { injuries: ["hip"] }), [plan("before", { injuries: ["knee"] })]],
    ["when the person has answered for this plan", plan("now", {}, { safetyAsked: true }), [plan("before", { injuries: ["knee"] })]],
    ["when they said no for the plan before", plan("now"), [plan("no", {}, { safetyAsked: true }), plan("before", { injuries: ["knee"] })]],
    ["when nothing was ever declared", plan("now"), [plan("before")]],
  ])("%s", async (_name, now, past) => {
    await open(now, past);
    expect(button(/^Yes/)).toBeUndefined();
  });
});
