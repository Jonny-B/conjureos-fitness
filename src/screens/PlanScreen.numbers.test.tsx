// @vitest-environment jsdom
/** The Plan tab's number fields take a comma or a point (bug hunt D8 F23). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "../data/repository";
import { recordHealthConsent } from "../features/healthConsent";
import { button, field, freshDevice, mount, tap, typeIn, unmount, until } from "../testing/screen";
import { DEFAULT_GOALS, type Benchmark, type Plan, type Workout } from "../types";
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

const show = (p: Plan | null, onPlanChange = vi.fn()) =>
  mount(
    <PlanScreen
      profile={null}
      plan={p}
      goals={DEFAULT_GOALS}
      units="metric"
      onPlanChange={onPlanChange}
      onRun={() => {}}
      onAskCoach={() => {}}
      onEditPlan={() => {}} onRebuildPlan={() => {}}
      onEditWorkouts={() => {}}
      onStartPlan={() => {}}
    />,
  );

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
