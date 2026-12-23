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
