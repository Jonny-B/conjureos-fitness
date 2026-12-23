// @vitest-environment jsdom
/** The guided player, tapped through the way a person uses it. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "../data/repository";
import { button, field, freshDevice, mount, tap, text, typeIn, unmount } from "../testing/screen";
import type { Workout, WorkoutSession } from "../types";
import { WorkoutRunner } from "./WorkoutRunner";

vi.mock("../features/plan/planService", async (orig) => ({
  ...(await orig<typeof import("../features/plan/planService")>()),
  recordSessionAndAdapt: async (plan: unknown, s: WorkoutSession) => {
    await (await getRepository()).saveWorkoutSession(s);
    return plan;
  },
}));

beforeEach(() => void freshDevice());
afterEach(unmount);

const PRESS: Workout = {
  id: "w1",
  name: "Dumbbell Upper",
  kind: "strength",
  exercises: [
    {
      id: "e1",
      name: "Dumbbell Press",
      sets: [
        { reps: 10, durationSec: null, restSec: 0, weightKg: 20 },
        { reps: 10, durationSec: null, restSec: 0, weightKg: 20 },
      ],
    },
  ],
};

const show = (workout: Workout, over: Partial<Parameters<typeof WorkoutRunner>[0]> = {}) =>
  mount(
    <WorkoutRunner workout={workout} plan={null} units="metric" onPlanChange={() => {}} onExit={() => {}} {...over} />,
  );

describe("recording a set", () => {
  it("records the weight that was typed, point or comma (bug hunt D8 F3)", async () => {
    await show(PRESS);
    await tap("Start workout");
    await typeIn(field("Weight"), "17.5", true);
    await tap("Done set");
    await typeIn(field("Weight"), "62,5", true);
    await tap("Finish");
    expect(text()).toContain("10 × 17.5 kg");
    expect(text()).toContain("10 × 62.5 kg");
    expect(text()).toContain("Dumbbell Press: 62.5 kg");
  });

  it("starts each set from its own numbers, not the text left in the field", async () => {
    await show(PRESS);
    await tap("Start workout");
    await typeIn(field("Weight"), "17.5", true);
    await tap("Done set");
    expect(field("Weight").value).toBe("20");
    expect(button("Finish")).toBeDefined();
  });
});

describe("in pounds (bug hunt D8 F15)", () => {
  it("shows, takes and sums pounds, and saves kilograms", async () => {
    const onPlanChange = vi.fn();
    await show(PRESS, { units: "imperial", onPlanChange });
    expect(text()).toContain("2 × 10 @ 44 lb");
    await tap("Start workout");
    expect(text()).toContain("Weight (lb)");
    expect(field("Weight").value).toBe("44");
    await typeIn(field("Weight"), "135", true);
    await tap("Plate calculator");
    expect(text()).toContain("Per side (45 lb bar): 45");
    await tap("Done set");
    await typeIn(field("Weight"), "137.5", true);
    await tap("Finish");
    expect(text()).toContain("10 × 135 lb");
    expect(text()).toContain("10 × 137.5 lb");
    expect(text()).toContain("2725 lb");
    expect(text()).not.toMatch(/\d kg/);
    await tap("Continue");
    await tap("Skip");
    const [saved] = await (await getRepository()).listWorkoutSessions(5);
    expect(saved!.byExercise![0]!.sets[0]!.weightKg).toBeCloseTo(61.235, 3);
  });

  it("suggests the next step up in pounds", async () => {
    await show(PRESS, { units: "imperial" });
    await tap("Start workout");
    await typeIn(field("Weight"), "135", true);
    await tap("Done set");
    await tap("Finish");
    await tap("Continue");
    await tap("Skip");
    await unmount();
    await show({ ...PRESS, exercises: [{ ...PRESS.exercises[0]!, sets: [PRESS.exercises[0]!.sets[0]!] }] }, { units: "imperial" });
    await tap("Start workout");
    expect(text()).toContain("Last time: 10 × 44 lb");
    expect(text()).toContain("Try 49 lb");
  });
});
