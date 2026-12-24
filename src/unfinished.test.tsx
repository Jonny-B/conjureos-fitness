// @vitest-environment jsdom
/** A workout or run in progress is not lost (bug hunt D8 F6). */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocationSample } from "./bridge/location";
import { mergeStores } from "./data/mergeStores";
import { __resetRepository, getRepository } from "./data/repository";
import { simulate } from "./features/cardio/simulate";
import { recordHealthConsent } from "./features/healthConsent";
import type { Plan } from "./types";
import { readUnfinished, sessionIdFor, type Unfinished } from "./features/unfinished";
import { button, field, freshDevice, mount, settle, tap, text, typeIn, unmount } from "./testing/screen";

let fix: ((s: LocationSample) => void) | null = null;
vi.mock("./bridge/location", async (orig) => ({
  ...(await orig<typeof import("./bridge/location")>()),
  isLocationAvailable: () => true,
  watchLocation: (on: (s: LocationSample) => void) => {
    fix = on;
    return () => void (fix = null);
  },
}));

import { App } from "./App";

let files: Map<string, string>;
beforeEach(async () => {
  files = freshDevice();
  await recordHealthConsent();
  vi.stubGlobal("__APP_VERSION__", "test");
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: new Date(2026, 11, 23, 10, 0) });
});
afterEach(async () => {
  await unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const pass = (sec: number) => act(async () => void vi.advanceTimersByTime(sec * 1000));
/** The page is closed, and opened again `sec` later. */
async function reopen(sec: number) {
  await unmount();
  __resetRepository();
  await pass(sec);
  await mount(<App />);
}
const saved = async () => (await getRepository()).listWorkoutSessions(10);

/** The upper-body workout, with its first set done and the rest running. */
async function oneSetIn() {
  await mount(<App />);
  await tap("Workouts");
  await tap("Dumbbell Upper");
  await tap("Start workout");
  await tap("Done set");
}

async function walk(minutes: number, east = 0) {
  const { fixes } = simulate({ legs: [{ kmh: 5, sec: minutes * 60 }], every: 2.5, accuracy: 5, noise: 0 });
  await act(async () => {
    for (const f of fixes) {
      vi.advanceTimersByTime(2500);
      fix!({ ...f, lon: f.lon + east });
    }
  });
}
const shownKm = () => Number(/(\d+\.\d\d)km/.exec(text())![1]);

describe("a workout in progress", () => {
  it("is still there after a tap on another tab, paused meanwhile", async () => {
    await oneSetIn();
    await pass(10); // of a 60 s rest
    await tap("Home");
    expect(text()).toContain("Not finished");
    expect(text()).toContain("Dumbbell Upper");
    expect(text()).toContain("1 set done");
    await pass(300);
    expect(text()).toContain("5 min ago");
    await tap("Resume");
    expect(text()).toContain("REST");
    expect(text()).toContain("0:50");
  });

  it("is offered after the app was closed, and finishes with every set", async () => {
    await oneSetIn();
    await pass(10);
    await reopen(3 * 3600);
    expect(text()).toContain("Started 3 hours ago, 1 set done");
    await tap("Resume");
    await tap("Skip"); // the rest
    await tap("Done set");
    await tap(/^Pause/);
    await act(async () => void button("Hold to finish")!.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    await act(async () => void (await new Promise((r) => setTimeout(r, 900))));
    await tap("Continue");
    await tap("Skip");
    const [s] = await saved();
    expect(s!.byExercise![0]!.sets).toHaveLength(2);
    expect(s!.durationSec).toBe(10); // not the three hours it was closed
    expect(readUnfinished()).toBeNull();
  });

  it("is thrown away only after asking", async () => {
    await oneSetIn();
    await tap("Home");
    await tap("Discard");
    expect(text()).toContain("1 set will not be saved.");
    await tap("Keep it");
    expect(text()).toContain("Not finished");
    await tap("Discard");
    await tap("Discard workout");
    expect(text()).not.toContain("Not finished");
    await reopen(10);
    expect(text()).not.toContain("Not finished");
  });

  it("says when a safety answer given since rules it out (D8 review 2)", async () => {
    let answers = 0;
    const plan = (pregnant: boolean, injuries: string[] = []) => {
      const at = `2026-12-14T00:0${answers++}:00.000Z`;
      return {
        id: "p", mode: "get_fit", durationWeeks: 4, startDate: "2026-12-14", endDate: "2027-01-10", goals: [], safetyAsked: true,
        safety: { ageBand: "18_39", pregnant, cardiacFlag: false, injuries, activityLevel: "moderate", answeredAt: at, times: { pregnant: at } },
        liability: { acknowledged: true, acceptedAt: "2026-12-14T00:00:00Z" }, createdAt: "2026-12-14T00:00:00Z",
      } as Plan;
    };
    await (await getRepository()).savePlan(plan(false));
    await oneSetIn();
    await tap("Home");
    expect(text()).toContain("Not finished");
    expect(text()).not.toContain("does not fit your safety answers");
    await (await getRepository()).savePlan(plan(true));
    await reopen(10);
    expect(text()).toContain("This does not fit your safety answers any more. Open it only to save what you did.");
    expect(button("Resume")).toBeDefined();
    // Hurt halfway: the plan may have been put right already, the workout they are in was not (review 3 M1).
    await (await getRepository()).savePlan(plan(false, ["ankle"]));
    await reopen(10);
    expect(text()).not.toContain("does not fit your safety answers");
    await (await getRepository()).savePlan(plan(false, ["shoulder"]));
    await reopen(10);
    expect(text()).toContain("This does not fit your safety answers any more.");
  });

  it("asks before another workout takes its place", async () => {
    await oneSetIn();
    await tap("Workouts");
    await tap("Core Finisher");
    expect(text()).toContain("Dumbbell Upper is not finished");
    await tap("Resume Dumbbell Upper");
    expect(text()).toContain("REST");
    await tap("Workouts");
    await tap("Core Finisher");
    await tap("Discard it and start");
    expect(text()).toContain("Start workout");
    expect(readUnfinished()).toBeNull();
  });

  it("asks before Discard on the summary", async () => {
    await oneSetIn();
    await tap(/^Pause/);
    await tap("Discard workout");
    expect(text()).toContain("1 set will not be saved.");
    await tap("Keep it");
    await tap("Resume");
    expect(text()).toContain("REST");
  });

  it("goes when nothing was started", async () => {
    await mount(<App />);
    await tap("Workouts");
    await tap("Dumbbell Upper");
    await tap("Home");
    expect(text()).not.toContain("Not finished");
  });

  it("is not offered once it was saved", async () => {
    await oneSetIn();
    await tap(/^Pause/);
    await act(async () => void button("Hold to finish")!.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    await act(async () => void (await new Promise((r) => setTimeout(r, 900))));
    await tap("Continue");
    const left = localStorage.getItem("conjure-fitness:unfinished:v1")!;
    await tap("Skip");
    expect(await saved()).toHaveLength(1);
    // Closed before it could be forgotten.
    localStorage.setItem("conjure-fitness:unfinished:v1", left);
    await reopen(10);
    expect(text()).not.toContain("Finished, not saved");
    expect(readUnfinished()).toBeNull();
  });

  it("is not disturbed by what another device saves meanwhile", async () => {
    const empty = { v: 3, profile: null, goals: null, diary: [], weights: [], plan: null, dayLogs: {}, workoutSessions: [], sleep: [], water: [], symptoms: [] };
    files.set("store.json", JSON.stringify(empty));
    __resetRepository();
    await oneSetIn();
    await tap("Skip");
    await typeIn(field("Weight"), "17,5", true);
    const here = JSON.parse(files.get("store.json")!);
    const at = new Date().toISOString();
    const hills = { id: "h", date: "2026-12-23", workoutName: "Hill repeats", planned: [], actual: [], reprompts: [], completedAt: at };
    files.set("store.json", JSON.stringify(mergeStores(here, { ...here, sync: undefined, updatedAt: at, workoutSessions: [hills] })));
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await settle();
    expect((await saved()).map((s) => s.workoutName)).toContain("Hill repeats");
    expect(field("Weight").value).toBe("17,5");
    await tap("Done set");
    await tap("Home");
    expect(text()).toContain("2 sets done");
    expect(text()).toContain("Hill repeats");
  });

  it("goes with the workout history", async () => {
    await oneSetIn();
    await tap("Home");
    await tap("Settings");
    const row = () => [...document.querySelectorAll(".reset-row")].find((r) => r.textContent!.includes("Workout history"))!;
    for (let i = 0; i < 2; i++) {
      await act(async () => row().querySelector("button")!.click());
      await settle();
    }
    expect(readUnfinished()).toBeNull();
    expect(text()).not.toContain("Not finished");
  });
});

const KEY = "conjure-fitness:unfinished:v1";
const finish = async () => {
  await tap(/^Pause/);
  await act(async () => void button("Hold to finish")!.dispatchEvent(new Event("pointerdown", { bubbles: true })));
  await act(async () => void (await new Promise((r) => setTimeout(r, 900))));
};

describe("the same workout in two tabs (bug hunt D8 S3)", () => {
  /** The other tab: it saves this workout and forgets it, or writes `copy`. */
  async function otherTab(copy: string | null, tellsThisOne: boolean) {
    if (copy) localStorage.setItem(KEY, copy);
    else {
      const { run, startedAt } = readUnfinished()!;
      const id = sessionIdFor(startedAt);
      const done = { id, date: "2026-12-23", workoutName: run.workout.name, planned: [], actual: [], reprompts: [], completedAt: new Date().toISOString() };
      await (await getRepository()).saveWorkoutSession(done);
      localStorage.removeItem(KEY);
    }
    if (tellsThisOne) await act(async () => void window.dispatchEvent(new StorageEvent("storage", { key: KEY })));
    await settle();
  }
  const other = () => JSON.stringify({ ...readUnfinished()!, startedAt: Date.now() - 1000 });

  for (const own of [true, false]) {
    const where = own ? "left here" : "found on opening";
    it(`is no longer offered, ${where}, once the other tab has saved it`, async () => {
      await oneSetIn();
      if (own) await tap("Home");
      else await reopen(10);
      expect(text()).toContain("Not finished");
      await pass(60); // nothing here writes over what the other tab does
      await otherTab(null, true);
      expect(text()).not.toContain("Not finished");
      await pass(60);
      expect(readUnfinished()).toBeNull();
      expect(await saved()).toHaveLength(1);
    });

    it(`does not go on from an old card, ${where}`, async () => {
      await oneSetIn();
      if (own) await tap("Home");
      else await reopen(10);
      await otherTab(null, false);
      await tap("Resume");
      expect(text()).not.toContain("Not finished");
      expect(button(/^Pause/)).toBeUndefined();
      expect(await saved()).toHaveLength(1);
    });
  }

  it("goes on from where the other tab got to", async () => {
    await oneSetIn();
    await tap("Home");
    const u = readUnfinished()!;
    const player = (u.stage as Extract<Unfinished["stage"], { screen: "player" }>).player;
    const further = { ...u, stage: { screen: "player", player: { ...player, sets: { ...player.sets, 2: player.sets[0] } } } };
    await otherTab(JSON.stringify(further), true);
    expect(text()).toContain("2 sets done");
    await tap("Resume");
    await finish();
    expect(document.querySelectorAll(".summary-set")).toHaveLength(2);
  });

  it("does not throw away the other tab's own workout", async () => {
    await oneSetIn();
    await reopen(10);
    const theirs = other();
    await otherTab(theirs, false);
    await tap("Discard");
    expect(text()).not.toContain("will not be saved");
    expect(localStorage.getItem(KEY)).toBe(theirs);
  });

  it("is one workout in History, however often it is finished", async () => {
    await oneSetIn();
    const copy = localStorage.getItem(KEY)!;
    await finish();
    await tap("Continue");
    await tap("Skip");
    localStorage.setItem(KEY, copy);
    await unmount();
    await mount(<App />);
    expect(text()).not.toContain("Not finished");
    expect((await saved()).map((s) => s.id)).toEqual([sessionIdFor((JSON.parse(copy) as Unfinished).startedAt)]);
  });
});

it("is kept, to try again, when nothing would save it (bug hunt D8 nit 5)", async () => {
  await oneSetIn();
  await finish();
  await tap("Continue");
  const write = window.__vfs!.write;
  window.__vfs!.write = async () => Promise.reject(new Error("full"));
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  await tap("Skip");
  expect(text()).toContain("We couldn't save this workout. Please try again.");
  expect(text()).toContain("Calories burned");
  await tap("Home");
  expect(text()).toContain("Finished, not saved");
  await tap("Resume");
  window.__vfs!.write = write;
  full.mockRestore();
  await tap("Skip");
  expect(await saved()).toHaveLength(1);
  expect(readUnfinished()).toBeNull();
});

it("a withdrawn agreement to keep health data takes the workout in progress with it", async () => {
  await oneSetIn();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await tap("Settings");
  await tap("Withdraw consent to collect health data");
  expect(text()).toContain("Agree and continue");
  await pass(30);
  expect(readUnfinished()).toBeNull();
});

describe("a GPS run in progress", () => {
  async function running() {
    await mount(<App />);
    await tap("Workouts");
    await tap("Morning Run");
    await tap("Start workout");
    await tap("Start");
    await walk(6);
  }

  it("goes on recording behind another tab", async () => {
    await running();
    const before = shownKm();
    expect(before).toBeGreaterThan(0.47);
    await tap("Home");
    expect(text()).toContain("Still going");
    await walk(6, 0.0059);
    await tap("Resume");
    expect(shownKm()).toBeGreaterThan(before + 0.45);
    expect(text()).not.toContain("Nothing was recorded");
  });

  it("picks up after the app was closed, says there is a gap, and draws no line across it", async () => {
    await running();
    const before = shownKm();
    await reopen(20 * 60);
    expect(fix).toBeNull(); // nothing is recorded until the person says so
    await tap("Resume");
    expect(text()).toContain("Nothing was recorded for 20 min");
    await walk(6, 0.05); // 4 km away
    expect(shownKm()).toBeGreaterThan(before + 0.45);
    expect(shownKm()).toBeLessThan(before + 0.55);
    await tap("Finish");
    await tap("Skip");
    const [s] = await saved();
    expect(s!.durationSec! / 60).toBeGreaterThan(11);
    expect(s!.durationSec! / 60).toBeLessThan(12.2);
    expect(s!.cardio!.track!.filter((p) => p.gap)).toHaveLength(1);
  });

  it("asks before End, and comes back from entering it by hand", async () => {
    await running();
    await tap("End");
    expect(text()).toMatch(/Discard this run\?0\.\d\d km in \d:\d\d will not be saved/);
    await tap("Keep going");
    await tap("Enter manually");
    await tap("Cancel");
    expect(shownKm()).toBeGreaterThan(0.47);
    await tap("End");
    await tap("Discard run");
    expect(readUnfinished()).toBeNull();
    expect(await saved()).toHaveLength(0);
  });
});
