// @vitest-environment jsdom
/**
 * What another device saved shows in an app that is already open (bug hunt D8,
 * Fitness F10): when it comes back to the front, and while it stays there. The
 * real store runs over a stand-in for the host's files.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { dismissFailure } from "./data/saveFailure";
import { __resetRepository } from "./data/repository";
import { changeTime, clearOne, draftOf, mergeStores, noteChanges } from "./data/mergeStores";
import type { StoreShape } from "./data/mockRepository";
import { todayISO } from "./features/diary";
import type { Plan } from "./types";
import { HEALTH_CONSENT_VERSION } from "./features/healthConsent";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const files = new Map<string, string>();
let mtime = 0;
let reads = 0;
let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  localStorage.clear();
  files.clear();
  reads = 0;
  const empty = { v: 3, profile: null, goals: null, diary: [], weights: [], plan: null, dayLogs: {}, workoutSessions: [], sleep: [], water: [], symptoms: [] };
  files.set("store.json", JSON.stringify(empty));
  files.set("health-consent.json", JSON.stringify({ version: HEALTH_CONSENT_VERSION, acceptedAt: "2026-01-01T00:00:00.000Z" }));
  (window as unknown as { __vfs?: unknown }).__vfs = {
    read: async (p: string) => {
      if (p === "store.json") reads++;
      const text = files.get(p);
      if (text === undefined) throw new Error(`Not a file: "${p}"`);
      return text;
    },
    write: async (p: string, text: string) => void (files.set(p, text), mtime++),
    exists: async (p: string) => files.has(p),
    ls: async () => [...files.keys()],
    mkdir: async () => {},
    rm: async (p: string) => void files.delete(p),
    stat: async (p: string) => ({ type: "file", size: files.get(p)!.length, modifiedAt: new Date(mtime).toISOString() }),
  };
  __resetRepository();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await start();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete (window as unknown as { __vfs?: unknown }).__vfs;
  vi.useRealTimers();
});

async function start(): Promise<void> {
  await act(async () => root.render(<App />));
  await settle();
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));

/** The same for a change made there to what this device has too. */
function changedThere(fn: (s: StoreShape) => void): void {
  const here = JSON.parse(files.get("store.json")!) as StoreShape;
  const there = draftOf(here);
  fn(there);
  noteChanges(here, there, changeTime(here, Date.now()));
  files.set("store.json", JSON.stringify(there));
  mtime++;
}
const stored = () => JSON.parse(files.get("store.json")!) as StoreShape;

const tap = async (words: string) => {
  const b = [...document.querySelectorAll("button")].find((x) => `${x.textContent} ${x.getAttribute("aria-label") ?? ""}`.includes(words));
  if (!b) throw new Error(`no button "${words}" in: ${document.body.textContent}`);
  await act(async () => b.click());
  await settle();
};
const fill = (box: string, value: string) =>
  act(async () => {
    const el = document.querySelector(box)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
const comeBack = async () => {
  await act(async () => void window.dispatchEvent(new Event("focus")));
  await settle();
};

/** ConjureOS brings the file another device saved. */
function arrives(saved: object): void {
  const here = JSON.parse(files.get("store.json")!);
  files.set("store.json", JSON.stringify(mergeStores(here, { ...here, sync: undefined, updatedAt: new Date().toISOString(), ...saved })));
  mtime++;
}

const session = (workoutName: string) => ({
  id: workoutName, date: todayISO(), workoutName, startedAt: new Date().toISOString(), completedAt: new Date().toISOString(), blocks: [],
});

it("shows what arrived when it comes back to the front", async () => {
  expect(host.textContent).not.toContain("Hill repeats");
  arrives({ workoutSessions: [session("Hill repeats")] });
  await act(async () => void window.dispatchEvent(new Event("focus")));
  await settle();
  expect(host.textContent).toContain("Hill repeats");
});

it("shows what arrives while it stays there, and reads the file only when it changed", async () => {
  arrives({ workoutSessions: [session("Morning mobility")] });
  await act(async () => void vi.advanceTimersByTime(15_000));
  await settle();
  expect(host.textContent).toContain("Morning mobility");
  reads = 0;
  for (let i = 0; i < 4; i++) {
    await act(async () => void vi.advanceTimersByTime(15_000));
    await settle();
  }
  // One more look at what this app itself may have written, then none.
  expect(reads).toBeLessThanOrEqual(1);
});

const planOf = (id: string): Plan => ({
  id, mode: "get_fit", durationWeeks: 4, startDate: "2026-12-01", endDate: "2026-12-28", goalText: `plan ${id}`,
  goals: [{ id: "g", label: "Keep going", kind: "habit" }],
  targets: { dailyCalories: null },
  safety: { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "light" },
  liability: { acknowledged: true, acceptedAt: "2026-12-01T00:00:00Z" },
  createdAt: "2026-12-01T00:00:00Z",
  program: {
    workouts: ["Upper", "Legs"].map((name) => ({
      id: name, group: 2,
      workout: { id: `w-${name}`, name: `${name} day`, exercises: [{ id: `e-${name}`, name: "Bodyweight Squats", sets: [{ reps: 10, durationSec: null, restSec: 60 }] }] },
    })),
    benchmarks: [{ id: "b", exerciseKey: "bodyweight-squats", name: "Bodyweight Squats", metric: "reps", baseline: 10, target: 20, unit: "reps", history: [] }],
    analysisCursor: 0,
  },
});
const profile = { sex: "male", age: 44, heightCm: 180, weightKg: 80, activityLevel: "light", direction: "maintain", units: "metric" } as const;

describe("a plan open in the editor", () => {
  beforeEach(async () => {
    changedThere((s) => Object.assign(s, { plan: planOf("p"), profile }));
    await comeBack();
    await tap("Plan");
  });
  const editToTheEnd = async () => {
    for (const words of ["Edit plan", "Continue", "Continue", "Review changes"]) await tap(words);
  };
  afterEach(dismissFailure);
  const notice = () => document.querySelector('[role="alert"]')?.textContent;

  it("is not written into the one that took its place on another device, and the person is told", async () => {
    await editToTheEnd();
    changedThere((s) => (s.plan = { ...planOf("q"), endDate: "2027-01-31" }));
    await tap("Save changes");
    expect(notice()).toContain("A new plan took the place of this one on another device while you were editing it. Your changes to it were not saved.");
    expect(stored().plan).toMatchObject({ id: "q", endDate: "2027-01-31" });
    await tap("OK");
    expect(notice()).toBeUndefined();
    // The new one can be edited.
    await editToTheEnd();
    await tap("Save changes");
    expect(notice()).toBeUndefined();
    expect(stored().plan!.id).toBe("q");
  });

  it("is not brought back when another device ended it, and the person is told", async () => {
    await editToTheEnd();
    changedThere((s) => (s.plan = null));
    await comeBack();
    await tap("Save changes");
    expect(notice()).toContain("This plan was ended on another device while you were editing it. Your changes to it were not saved.");
    expect(stored().plan).toBeNull();
  });

  it("keeps to its own plan in Edit workouts too, with what was ticked meanwhile", async () => {
    await tap("Edit workouts");
    changedThere((s) => (s.plan!.program!.workouts[0] = { ...s.plan!.program!.workouts[0]!, completedAt: "2026-12-05T10:00:00.000Z" }));
    await comeBack();
    await tap("Save");
    expect(stored().plan!.program!.workouts.map((w) => w.completedAt)).toEqual(["2026-12-05T10:00:00.000Z", undefined]);
    await tap("Edit workouts");
    const other = planOf("q");
    changedThere((s) => (s.plan = { ...other, program: { ...other.program!, workouts: other.program!.workouts.slice(1) } }));
    await comeBack();
    await tap("Save");
    expect(notice()).toContain("A new plan took the place of this one on another device");
    expect(stored().plan!.program!.workouts).toHaveLength(1);
  });

  it("leaves a safety answer given on another device meanwhile, when it did not change that one", async () => {
    await editToTheEnd();
    changedThere((s) => (s.plan!.safety = { ...s.plan!.safety, pregnant: true, answeredAt: new Date().toISOString() }));
    await tap("Save changes");
    expect(notice()).toBeUndefined();
    expect(stored().plan!.safety).toMatchObject({ pregnant: true, injuries: [] });
  });
});

describe("a new plan, with the answers given on another device (merge review 2, M1 case D)", () => {
  const YES = { ...planOf("p").safety, pregnant: true, injuries: ["knee"], answeredAt: "2026-12-02T00:00:00.000Z" };
  const box = (words: string) => [...document.querySelectorAll("label")].find((l) => l.textContent!.includes(words))!.querySelector("input")!;
  const build = async () => {
    await tap("Continue");
    await tap("Build my plan");
    for (let i = 0; i < 40 && !document.body.textContent!.includes("Start plan"); i++) await settle();
    await tap("Start plan");
  };

  it("opens with them when they are here by then", async () => {
    await tap("Plan");
    changedThere((s) => Object.assign(s, { plan: { ...planOf("p"), safety: YES }, profile }));
    await tap("Build your plan");
    await tap("I understand");
    await tap("Continue");
    expect(box("Pregnant").checked).toBe(true);
    expect(box("A heart condition").checked).toBe(false);
  });

  it("opens from Home without those deleted there since it was last opened, and with new ones (merge review 3, nit 2)", async () => {
    const fromHome = async () => {
      await tap("Home");
      await tap("personalize your goals");
      await tap("I understand");
      await tap("Continue");
    };
    await tap("Plan");
    changedThere((s) => Object.assign(s, { plan: { ...planOf("p"), safety: YES }, profile }));
    await tap("Build your plan");
    await tap("Close");
    changedThere((s) => (clearOne(s, Date.now(), "plan"), clearOne(s, Date.now(), "profile")));
    await comeBack();
    await fromHome();
    expect(box("Pregnant").checked).toBe(false);
    await tap("Close");
    // Not looked at yet when Start is tapped.
    changedThere((s) => Object.assign(s, { plan: { ...planOf("q"), safety: { ...YES, answeredAt: new Date().toISOString() } }, profile }));
    await fromHome();
    expect(box("Pregnant").checked).toBe(true);
  });

  it("keeps what its boxes read when everything was deleted there while it was open (merge review 3, nit 1)", async () => {
    changedThere((s) => Object.assign(s, { plan: { ...planOf("p"), safety: YES }, profile }));
    await comeBack();
    await tap("Plan");
    await tap("Edit plan");
    await fill("textarea", "run a marathon");
    await tap("Continue");
    changedThere((s) => {
      clearOne(s, Date.now(), "plan");
      clearOne(s, Date.now(), "profile");
    });
    await comeBack();
    expect(stored()).toMatchObject({ plan: null, profile: null });
    await tap("Continue");
    await tap("Rebuild my plan");
    for (let i = 0; i < 40 && !document.body.textContent!.includes("Start plan"); i++) await settle();
    await tap("Start plan");
    expect(stored().profile).toMatchObject({ age: 44, sex: "male", weightKg: 80, given: ["age", "sex", "weightKg"] });
    expect(stored().plan!.safety).toMatchObject({ pregnant: true, injuries: ["knee"], ageBand: "40_59" });
  });

  it("keeps them when they come while it is open", async () => {
    await tap("Plan");
    await tap("Build your plan");
    await tap("I understand");
    await tap("Continue");
    expect(box("Pregnant").checked).toBe(false);
    await fill('input[aria-label="Age"]', "44");
    changedThere((s) => Object.assign(s, { plan: { ...planOf("p"), safety: YES }, profile }));
    await build();
    expect(stored().plan!.id).not.toBe("p");
    expect(stored().plan!.safety).toMatchObject({ pregnant: true, injuries: ["knee"], ageBand: "40_59" });
    // What they rule out follows at once.
    expect(host.textContent).toContain("a plan without workouts");
  });
});

it("sends and takes in nothing once the agreement is withdrawn, and all of it when it is given again", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await tap("Settings");
  await tap("Withdraw consent to collect health data");
  const before = files.get("store.json");
  const mine = JSON.parse(localStorage.getItem("conjure-fitness:store:v2")!) as StoreShape;
  arrives({ workoutSessions: [session("Hill repeats")] });
  const there = files.get("store.json");
  // Closed and opened again behind the agreement screen, and left there.
  await act(async () => root.unmount());
  root = createRoot(host);
  __resetRepository();
  await start();
  for (let i = 0; i < 12; i++) await act(async () => void vi.advanceTimersByTime(15_000));
  await comeBack();
  expect(there).not.toBe(before);
  expect(files.get("store.json")).toBe(there);
  expect(JSON.parse(localStorage.getItem("conjure-fitness:store:v2")!)).toEqual(mine);
  await act(async () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  await tap("Agree and continue");
  await settle();
  expect(host.textContent).toContain("Hill repeats");
});
