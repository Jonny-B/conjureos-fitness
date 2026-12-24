// @vitest-environment jsdom
/** The Plan tab's number fields take a comma or a point (bug hunt D8 F23). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "../data/repository";
import { recordHealthConsent } from "../features/healthConsent";
import { button, field, freshDevice, mount, tap, text, typeIn, unmount, until } from "../testing/screen";
import { DEFAULT_GOALS, DEFAULT_PROFILE, type Benchmark, type Plan, type Profile, type Workout } from "../types";
import { PlanScreen } from "./PlanScreen";

beforeEach(async () => {
  freshDevice();
  await recordHealthConsent();
});
afterEach(unmount);

const bench = (b: Partial<Benchmark>): Benchmark =>
  ({ id: "b1", exerciseKey: "bench-press", name: "Bench press", metric: "weightKg", baseline: null, target: 100, unit: "kg", history: [], ...b });
const evaluation: Workout = {
  id: "w-eval",
  name: "Evaluation",
  exercises: [{ id: "e1", name: "Bench press", sets: [{ reps: 1, durationSec: null, restSec: 0 }] }],
};
const plan = (benchmarks: Benchmark[]) =>
  ({
    id: "p1",
    mode: "get_fit",
    safety: { injuries: [] },
    program: {
      benchmarks,
      workouts: [
        { id: "pw-eval", workout: evaluation, isBenchmark: true, benchmarkIds: benchmarks.map((b) => b.id), group: 1 },
      ],
      currentGroup: 1,
      groupsPerCycle: 4,
    },
  }) as unknown as Plan;

const show = (p: Plan | null, onPlanChange = vi.fn(), profile: Profile | null = null) =>
  mount(
    <PlanScreen
      profile={profile}
      plan={p}
      goals={DEFAULT_GOALS}
      units="metric"
      onPlanChange={onPlanChange}
      onRun={() => {}}
      onAskCoach={() => {}}
      onEditPlan={() => {}}
      onChangeAnswers={() => {}}
      onEditWorkouts={() => {}}
      onStartPlan={() => {}}
    />,
  );

it("aims for at least the time of a jog without stopping, and at most a mile's (bug hunt D8 L11)", async () => {
  const time = { metric: "durationSec", unit: "sec", lowerIsBetter: true } as const;
  await show(plan([
    bench({ ...time, name: "Continuous easy jog (max time without stopping)", target: 1200 }),
    bench({ ...time, id: "b2", exerciseKey: "mile", name: "1-mile run", target: 480 }),
  ]));
  expect([...document.querySelectorAll(".benchmark-hero-rows .muted")].map((x) => x.textContent)).toEqual(["goal 20:00", "goal ≤ 8:00"]);
});

it("works out a BMI only from a height the person gave (bug hunt D8 S5)", async () => {
  await (await getRepository()).upsertWeight({ date: "2026-12-20", weightKg: 80 });
  for (const [over, bmi] of [
    [{ age: 45, placeholderStats: true }, false],
    [{ age: 45, weightKg: 80, placeholderStats: false }, false],
    [{ age: 45, weightKg: 80, heightCm: 182 }, true],
  ] as const) {
    await show(null, vi.fn(), { ...DEFAULT_PROFILE, ...over });
    await until(() => expect(text()).toContain("80kg"));
    expect(text().includes("BMI")).toBe(bmi);
    await unmount();
  }
});

describe("Plan tab number fields", () => {
  it("logs a weigh-in typed with a comma, then empties the field", async () => {
    await show(null);
    await typeIn(field("Today's weight"), "82,4", true);
    await tap("Log");
    expect((await (await getRepository()).listWeights())[0]!.weightKg).toBe(82.4);
    await until(() => expect(field("Today's weight").value).toBe(""));
  });

  it("saves benchmark results typed with a comma", async () => {
    const onPlanChange = vi.fn();
    await show(plan([bench({}), bench({ id: "b2", exerciseKey: "run", name: "Mile", metric: "durationSec", unit: "sec" })]), onPlanChange);
    await tap("Know your numbers?");
    expect(button("Save results")!.disabled).toBe(true);
    await typeIn(field("Bench press"), "82,5");
    await typeIn(field("Mile minutes"), "7");
    await typeIn(field("Mile seconds"), "45");
    await tap("Save results");
    await until(() => expect(onPlanChange).toHaveBeenCalled());
    const saved = onPlanChange.mock.calls[0]![0] as Plan;
    expect(saved.program!.benchmarks.map((b) => b.baseline)).toEqual([82.5, 465]);
  });
});

it("a daily target under the floor is not saved, and says why (ConjureOS bug hunt D11, SW1)", async () => {
  const p = { ...plan([]), mode: "both", program: undefined, targets: { dailyCalories: 900 } } as unknown as Plan;
  await (await getRepository()).savePlan(p);
  const onPlanChange = vi.fn();
  await show(p, onPlanChange, { ...DEFAULT_PROFILE, given: ["sex"] });
  await tap("Adjust");
  await tap("Save targets");
  expect(document.querySelector("[role=alert]")?.textContent).toMatch(/^The lowest this app sets is 1,200 calories a day/);
  expect(onPlanChange).not.toHaveBeenCalled();
  await typeIn(field("Calories"), "1200");
  expect(document.querySelector("[role=alert]")).toBeNull();
  await tap("Save targets");
  await until(() => onPlanChange.mock.calls.length > 0);
  expect(onPlanChange.mock.calls[0]![0].targets.dailyCalories).toBe(1200);
});
