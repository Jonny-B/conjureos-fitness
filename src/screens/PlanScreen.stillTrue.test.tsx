// @vitest-environment jsdom
/** Safety answers an older version dropped when a plan was changed are asked
 *  about once, and never assumed (bug hunt D8 S6). */
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "../data/repository";
import { refitPlan } from "../features/plan/refit";
import { button, freshDevice, mount, tap, text, unmount } from "../testing/screen";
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

const onRebuild = vi.fn<(p: Plan) => void>();
function Tab({ from }: { from: Plan }) {
  const [p, setPlan] = useState<Plan | null>(from);
  return (
    <PlanScreen
      profile={null} plan={p} goals={DEFAULT_GOALS} units="metric" onPlanChange={setPlan} onRun={() => {}}
      onAskCoach={() => {}} onEditPlan={() => {}} onRebuildPlan={onRebuild} onEditWorkouts={() => {}} onStartPlan={() => {}}
    />
  );
}
async function open(now: Plan, past: Plan[]) {
  onRebuild.mockReset();
  files.set("plan-archive.json", JSON.stringify(past));
  await (await getRepository()).savePlan(now);
  await mount(<Tab from={now} />);
}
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
    expect(await stored()).toEqual({ ...plan("now"), safetyAsked: true });
    await unmount();
    await mount(<Tab from={(await stored())!} />);
    expect(text()).not.toContain(KNEE);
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

it("a pregnancy confirmed opens Edit plan with it filled in, and saves nothing by itself", async () => {
  await open(plan("now"), [plan("before", { pregnant: true }, { mode: "logging_only" })]);
  expect(text()).toContain("Are you pregnant or recently postpartum?");
  await tap("Yes");
  expect(text()).toContain("a plan without workouts");
  expect(await stored()).toEqual(plan("now"));
  await tap("Edit my plan");
  expect(onRebuild.mock.calls[0]![0]).toEqual({ ...plan("now"), safety: { ...SAFETY, pregnant: true } });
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
