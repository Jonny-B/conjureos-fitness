// @vitest-environment jsdom
/** An interval run shows its intervals and how long they take (bug hunt D8 L12). */
import { afterEach, expect, it } from "vitest";
import { freshDevice, mount, text, unmount } from "../testing/screen";
import type { Workout } from "../types";
import { WorkoutOverview } from "./WorkoutOverview";

afterEach(unmount);

const show = async (w: Partial<Workout>) => {
  freshDevice();
  await mount(
    <WorkoutOverview workout={{ id: "w", name: "Day 1", exercises: [], ...w }} units="metric" onStart={() => {}} onBack={() => {}} />,
  );
};
const timed = (durationSec: number, restSec: number, n: number) => Array(n).fill({ reps: null, durationSec, restSec });

it("lists what a run is made of, and adds up its time", async () => {
  await show({
    kind: "run",
    exercises: [
      { id: "a", name: "Brisk warm-up walk", sets: timed(300, 0, 1) },
      { id: "b", name: "Easy jog", sets: timed(60, 120, 8), notes: "Walk between them." },
      { id: "c", name: "Cool-down walk", sets: timed(300, 0, 1) },
    ],
  });
  expect(text()).toContain("Easy jog8 × 60s, 2:00 rest");
  expect(text()).toContain("Walk between them.");
  expect(text()).toContain("~34 min");
});

it("a run with a distance, or one that gives no times, is judged as before", async () => {
  await show({ kind: "run", cardioTarget: { distanceKm: 5 }, exercises: [{ id: "a", name: "Jog", sets: timed(60, 0, 1) }] });
  expect(text()).toContain("~30 min");
  await unmount();
  await show({ kind: "run", exercises: [{ id: "a", name: "1 mile run", sets: [{ reps: 1, durationSec: null, restSec: 0 }] }] });
  expect(text()).toContain("~20 min");
});
