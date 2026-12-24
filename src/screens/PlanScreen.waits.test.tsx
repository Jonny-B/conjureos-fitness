// @vitest-environment jsdom
/**
 * Bug hunt D8. M1: what an injury rules out in a plan waits on the Plan tab for
 * the person's OK. Nit 6: a sheet opened after "Save results" is not closed by
 * the AI's answer. And a next group is written once, though the tab was left.
 */
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_GOALS, type Plan } from "../types";

const complete = vi.fn(async () => "{}");
vi.mock("../bridge/ai", async (orig) => ({
  ...(await orig<typeof import("../bridge/ai")>()),
  complete: () => complete(),
  isAiAvailable: () => true,
}));

import { getRepository } from "../data/repository";
import { recordHealthConsent } from "../features/healthConsent";
import { button, field, freshDevice, mount, settle, tap, text, typeIn, unmount } from "../testing/screen";
import { HomeScreen } from "./HomeScreen";
import { PlanScreen } from "./PlanScreen";
import { SettingsSheet } from "./SettingsSheet";

const AT = "2026-10-05T10:00:00.000Z";
const set = { reps: 10, durationSec: null, restSec: 60 };
const day = (id: string, group: number, names: string[], over: object = {}) => ({
  id,
  group,
  workout: { id: `w-${id}`, name: id, exercises: names.map((name) => ({ id: `${id}-${name}`, name, sets: [set] })) },
  ...over,
});
const PLAN: Plan = {
  id: "p1", mode: "get_fit", durationWeeks: 4, startDate: "2026-10-01", endDate: "2026-10-28", goals: [],
  safety: { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: ["shoulder"], activityLevel: "active" },
  liability: { acknowledged: true, acceptedAt: AT },
  createdAt: "2026-10-01T00:00:00Z",
  program: {
    workouts: [
      day("Test", 1, ["Squats"], { isBenchmark: true, benchmarkId: "b", benchmarkIds: ["b"], completedAt: AT }),
      day("Upper", 2, ["Pushups", "Rows"]),
      day("Legs", 2, ["Squats"]),
    ],
    benchmarks: [
      { id: "b", exerciseKey: "squats", name: "Squats", metric: "reps", baseline: 12, target: 40, unit: "reps", history: [{ at: AT, value: 12 }] },
    ],
    currentGroup: 2,
  },
};
const started: string[] = [];
let shown: Plan | null = null;

function Tab({ from }: { from: Plan }) {
  const [plan, setPlan] = useState<Plan | null>(from);
  shown = plan;
  return (
    <PlanScreen
      profile={null} plan={plan} goals={DEFAULT_GOALS} units="metric"
      onPlanChange={setPlan} onRun={(r) => started.push(r.workout.name)}
      onAskCoach={() => {}} onEditPlan={() => {}} onChangeAnswers={() => {}} onEditWorkouts={() => {}} onStartPlan={() => {}}
    />
  );
}
const open = async (plan: Plan) => {
  await (await getRepository()).savePlan(structuredClone(plan));
  await mount(<Tab from={plan} />);
};
const stored = async () => (await getRepository()).getPlan();

beforeEach(async () => {
  freshDevice();
  await recordHealthConsent();
  started.length = 0;
  complete.mockReset();
  complete.mockResolvedValue("{}");
});
afterEach(unmount);

describe("a plan that holds what an injury rules out", () => {
  it("says what would change, and changes nothing until OK", async () => {
    await open(PLAN);
    expect(text()).toContain("Upper: Bodyweight Squats instead of Pushups.");
    expect(text()).toContain("(shoulder)");
    expect(button("Edit workouts")).toBeUndefined();
    await tap(/^Upper/);
    expect(started).toEqual([]);
    expect(text()).toContain("Waiting for your OK");
    await tap(/^Legs/);
    expect(started).toEqual(["Legs"]);
    expect(await stored()).toEqual(PLAN);

    await tap("OK, change my plan");
    expect(text()).not.toContain("needs a change");
    expect((await stored())!.program!.workouts[1]!.workout.exercises.map((e) => e.name)).toEqual(["Bodyweight Squats", "Rows"]);
    await tap(/^Upper/);
    expect(started).toEqual(["Legs", "Upper"]);
    expect(button("Edit workouts")).toBeDefined();
  });

  it("the next group waits too", async () => {
    const done = structuredClone(PLAN);
    for (const w of done.program!.workouts) w.completedAt = AT;
    await open(done);
    expect(button("Start your next group")).toBeUndefined();
    await tap("OK, change my plan");
    expect(button("Start your next group")).toBeDefined();
  });

  it("a test on it is neither started nor filled in", async () => {
    const fresh = structuredClone(PLAN);
    fresh.program!.workouts[0] = day("Test", 1, ["Pushups"], { isBenchmark: true, benchmarkIds: ["b"] });
    fresh.program!.benchmarks[0] = { ...fresh.program!.benchmarks[0]!, exerciseKey: "pushups", name: "Pushups", baseline: null, history: [] };
    fresh.program!.currentGroup = 1;
    await open(fresh);
    expect(button("Start the benchmark")).toBeUndefined();
    expect(button("Know your numbers")).toBeUndefined();
    await tap("OK, change my plan");
    expect(button("Start the benchmark")).toBeDefined();
    expect(button("Know your numbers")).toBeDefined();
  });

  it("Home says why its next workout waits, and opens the Plan tab", async () => {
    const onOpenPlan = vi.fn();
    const onOpenWorkouts = vi.fn();
    await mount(<HomeScreen plan={PLAN} units="metric" nonce={0} onOpenPlan={onOpenPlan} onOpenWorkouts={onOpenWorkouts} onAskCoach={() => {}} />);
    await tap("Upper");
    expect(onOpenPlan).toHaveBeenCalled();
    expect(onOpenWorkouts).not.toHaveBeenCalled();
    expect(text()).toContain("Waiting for your OK on the Plan tab");
  });

  it("the workout editor asks for the OK first, instead of refusing to save", async () => {
    await (await getRepository()).savePlan(structuredClone(PLAN));
    await mount(<SettingsSheet goals={DEFAULT_GOALS} profile={null} plan={PLAN} initialView="program" onClose={() => {}} onSave={() => {}} onPlanChange={() => {}} />);
    expect(text()).toContain("Upper: Bodyweight Squats instead of Pushups.");
  });

  it("and then edits the plan as it is after the OK", async () => {
    await (await getRepository()).savePlan(structuredClone(PLAN));
    function Sheet() {
      const [plan, setPlan] = useState<Plan | null>(PLAN);
      return <SettingsSheet goals={DEFAULT_GOALS} profile={null} plan={plan} initialView="program" onClose={() => {}} onSave={() => {}} onPlanChange={setPlan} />;
    }
    await mount(<Sheet />);
    await tap("OK, change my plan");
    const shows = [...document.querySelectorAll("input")].map((i) => i.value).join() + text();
    expect(shows).toContain("Bodyweight Squats");
    expect(shows).not.toContain("Pushups");
  });
});

describe("a plan with workouts whose answers mean none (review 2 M1)", () => {
  const gated: Plan = { ...PLAN, safety: { ...PLAN.safety, injuries: ["shoulder"], pregnant: true } };

  it("holds every workout, and offers Edit plan instead of an OK", async () => {
    await open(gated);
    expect(text()).toContain("a plan without workouts");
    expect(button("OK, change my plan")).toBeUndefined();
    expect(button("Edit my plan")).toBeDefined();
    for (const name of [/^Upper/, /^Legs/]) await tap(name);
    expect(started).toEqual([]);
  });

  it("shows no daily targets, though it was made with some (merge review 2 M1)", async () => {
    const targets = { dailyCalories: 1800, proteinG: 120, carbsG: 180, fatG: 60 };
    await open({ ...PLAN, mode: "both", targets });
    expect(text()).toContain("Daily targets");
    await unmount();
    await open({ ...gated, mode: "both", targets });
    expect(text()).not.toContain("Daily targets");
  });

  it("has no next group to start", async () => {
    const done = structuredClone(gated);
    for (const w of done.program!.workouts) w.completedAt = AT;
    await open(done);
    expect(button("Start your next")).toBeUndefined();
    expect(text()).not.toContain("your OK");
  });

  it("is not started from Home, which says why", async () => {
    await mount(<HomeScreen plan={gated} units="metric" nonce={0} onOpenPlan={() => {}} onOpenWorkouts={() => {}} onAskCoach={() => {}} />);
    expect(button("Upper")).toBeUndefined();
    expect(text()).not.toContain("Next workout");
    expect(text()).toContain("a plan without workouts");
  });

  it("goes to Edit plan from the workout editor too", async () => {
    const onEditPlan = vi.fn();
    await mount(<SettingsSheet goals={DEFAULT_GOALS} profile={null} plan={gated} initialView="program" onClose={() => {}} onSave={() => {}} onPlanChange={() => {}} onEditPlan={onEditPlan} />);
    await tap("Edit my plan");
    expect(onEditPlan).toHaveBeenCalled();
  });
});

describe("what goes on after the tab or the sheet is left", () => {
  const fits: Plan = { ...PLAN, safety: { ...PLAN.safety, injuries: [] } };

  it("a next group is written once", async () => {
    const done = structuredClone(fits);
    for (const w of done.program!.workouts) w.completedAt = AT;
    let answer = (_: string) => {};
    complete.mockImplementation(() => new Promise<string>((r) => (answer = r)));
    await open(done);
    await tap("Start your next group");
    expect(text()).toContain("Building your next workouts");
    await unmount();
    await mount(<Tab from={done} />);
    expect(button("Building your next workouts")!.disabled).toBe(true);
    answer("{}");
    await settle();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(shown!.program!.currentGroup).toBe(3);
    expect((await stored())!.program!.currentGroup).toBe(3);
  });

  it("the AI's answer does not close a sheet opened since (nit 6)", async () => {
    const fresh = structuredClone(fits);
    const b = fresh.program!.benchmarks[0]!;
    fresh.program!.benchmarks = [
      { ...b, baseline: null, history: [] },
      { ...b, id: "b2", exerciseKey: "plank", name: "Plank", metric: "durationSec", unit: "sec", baseline: null, history: [] },
    ];
    fresh.program!.workouts = [
      day("First test", 1, ["Squats"], { isBenchmark: true, benchmarkIds: ["b"] }),
      day("Second test", 1, ["Plank"], { isBenchmark: true, benchmarkIds: ["b2"] }),
      ...fresh.program!.workouts.slice(1),
    ];
    fresh.program!.currentGroup = 1;
    let answer = (_: string) => {};
    complete.mockImplementation(() => new Promise<string>((r) => (answer = r)));
    await open(fresh);
    await tap("Know your numbers");
    await typeIn(field("Squats"), "20");
    await tap("Save results");
    expect(text()).not.toContain("Enter your results");
    await tap("Know your numbers");
    await typeIn(field("Plank seconds"), "45");
    answer("{}");
    await settle();
    expect(text()).toContain("Enter your results");
    expect(field("Plank seconds").value).toBe("45");
    expect(await (await getRepository()).listWorkoutSessions()).toEqual([]);
  });
});
