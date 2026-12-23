// @vitest-environment jsdom
/** The app left open past midnight moves to the new day (bug hunt D8 F24). */
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { getRepository } from "./data/repository";
import { recordHealthConsent } from "./features/healthConsent";
import { field, freshDevice, mount, settle, tap, typeIn, unmount, until } from "./testing/screen";

beforeEach(async () => {
  freshDevice();
  await recordHealthConsent();
  await getRepository();
  vi.stubGlobal("__APP_VERSION__", "test");
});
afterEach(async () => {
  await unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("saves an exercise added after midnight to the new day", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: new Date(2026, 11, 23, 23, 50) });
  await mount(<App />);
  await tap("Workouts");
  await act(async () => void vi.advanceTimersByTime(15 * 60_000));
  await settle();
  await tap("Add exercise");
  await typeIn(field("Exercise name"), "Walk");
  await typeIn(field("Calories burned"), "50");
  await tap(/^Add$/);
  const repo = await getRepository();
  let days: string[] = [];
  await until(() => {
    void repo.listWorkoutSessions().then((s) => (days = s.map((x) => x.date)));
    expect(days).toEqual(["2026-12-24"]);
  });
});
