// @vitest-environment jsdom
/** Someone who used the app before is not met as a stranger by the agreement
 *  screen, and can delete what is stored when they say no (bug hunt D8 S1). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Plan, Profile } from "./types";
import type { Unfinished } from "./features/unfinished";

type Screen = typeof import("./testing/screen");
let s: Screen;
let files: Map<string, string>;

const OLD = JSON.stringify({ acceptedAt: "2026-10-01T00:00:00Z", version: 1 });
const PLAN = {
  id: "p", mode: "get_fit", durationWeeks: 4, startDate: "2026-12-01", endDate: "2026-12-28", goals: [],
  safety: { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "moderate" },
  liability: { acknowledged: true, acceptedAt: "2026-12-01T00:00:00Z" }, createdAt: "2026-12-01T00:00:00Z",
} as unknown as Plan;

const HALF_DONE = {
  v: 1, run: { workout: { id: "w", name: "Lift", exercises: [] } }, timed: [], startedAt: 1766000000000,
  stage: { screen: "summary", byExercise: [], elapsedSec: 60, endedAt: 1766000060000 },
} as unknown as Unfinished;

const NOTHING = JSON.stringify({ v: 3, profile: null, goals: null, diary: [], weights: [], plan: null, dayLogs: {}, workoutSessions: [], sleep: [], water: [], symptoms: [] });

beforeEach(async () => {
  vi.resetModules();
  Element.prototype.scrollIntoView = () => {};
  s = await import("./testing/screen");
  files = s.freshDevice();
});
afterEach(() => s.unmount());

const repo = async () => (await import("./data/repository")).getRepository();
async function open() {
  const { App } = await import("./App");
  await s.mount(<App />);
}

describe("the agreement screen", () => {
  it("says why it asks again, and lets someone who says no delete what is stored", async () => {
    files.set("health-consent.json", OLD);
    files.set("coach.json", "{}");
    await (await repo()).savePlan(PLAN);
    files.set("store.json", localStorage.getItem("conjure-fitness:store:v2")!); // the account has it too
    await open();
    expect(s.text()).toContain("You agreed to this before. We now list everything the app sends to the AI");
    expect(s.text()).toContain("so please read it again. What you saved before is still here.");
    expect(s.text()).not.toContain("Delete everything");

    await s.tap("Not now");
    expect(s.text()).not.toContain("Nothing you do here is saved");
    expect(s.text()).toContain("What you saved before is still here");
    await s.tap("Delete");
    expect(s.text()).toContain("This can't be undone.");
    await s.tap("Delete it all");
    // …and nothing is said to be here any more (review 2 nit 2).
    await s.until(() => expect(s.text()).toContain("What you saved before is deleted. You can close the app."));
    expect(s.text()).toContain("You agreed to this before.");
    expect(s.text()).not.toMatch(/still here/);
    expect(await (await repo()).getPlan()).toBeNull();
    expect(files.has("coach.json")).toBe(false);
    expect(files.get("store.json")).not.toContain('"get_fit"');
    // Saying no agreed to nothing.
    expect(files.get("health-consent.json")).toBe(OLD);
    await s.tap("Not now");
    expect(s.text()).toContain("Nothing you do here is saved.");
  });

  // Merge review 2 S3, nit 2.
  it.each<[string, () => Promise<unknown>]>([
    ["a profile", async () => (await repo()).saveProfile({ units: "metric", heightCm: 171, weightKg: 88, sex: "female", age: 41 } as Profile)],
    ["what was ticked on a day", async () => (await repo()).saveDayLog("2026-12-20", { goalsCompleted: ["g"] })],
    ["a workout that was not finished", async () => (await import("./features/unfinished")).saveUnfinished(HALF_DONE)],
    ["a file two devices changed", async () => files.set("coach.json.conflict.1766000000000", "{}")],
  ])("offers to delete %s when that is all there is, and does", async (_name, save) => {
    await save();
    files.set("store.json", localStorage.getItem("conjure-fitness:store:v2") ?? NOTHING); // the account has it too
    await open();
    await s.tap("Not now");
    expect(s.text()).toContain("What you saved before is still here.");
    await s.tap("Delete");
    await s.tap("Delete it all");
    expect(s.text()).toContain("What you saved before is deleted. You can close the app.");
    expect([...files.keys()]).toEqual(["store.json"]);
    expect(JSON.parse(files.get("store.json")!)).toMatchObject({ profile: null, dayLogs: {} });
    expect(localStorage.getItem("conjure-fitness:unfinished:v1")).toBeNull();
    await s.tap("Not now");
    expect(s.text()).toContain("Nothing you do here is saved.");
  });

  it("finds what only the account has, on a new device, and deletes it there", async () => {
    files.set("health-consent.json", OLD);
    await (await repo()).savePlan(PLAN);
    const stored = localStorage.getItem("conjure-fitness:store:v2")!;
    files = s.freshDevice();
    files.set("health-consent.json", OLD);
    files.set("store.json", stored);
    await open();
    await s.tap("Not now");
    expect(s.text()).toContain("What you saved before is still here.");
    await s.tap("Delete");
    await s.tap("Delete it all");
    await s.until(() => expect(s.text()).toContain("What you saved before is deleted. You can close the app."));
    expect(files.get("store.json")).not.toContain('"get_fit"');
  });

  it("does not say deleted while the account may still have it", async () => {
    files.set("health-consent.json", OLD);
    await (await repo()).savePlan(PLAN); // and the account's file has not come
    await open();
    await s.tap("Not now");
    await s.tap("Delete");
    await s.tap("Delete it all");
    await s.until(() => expect(s.text()).toContain("What you saved before is deleted on this device."));
    expect(s.text()).toContain("It leaves your account the next time Conjure Fitness is open and online.");
    expect(s.text()).not.toContain("You can close the app.");
  });

  it("agreed again and then withdrawn: it does not ask as if that had not been (review 2 nit 2)", async () => {
    files.set("health-consent.json", OLD);
    await open();
    expect(s.text()).toContain("You agreed to this before.");
    const { act } = await import("react");
    await act(async () => document.querySelector<HTMLInputElement>(".consent-toggle input")!.click());
    await s.tap("Agree and continue");
    const consent = await import("./features/healthConsent");
    await consent.withdrawHealthConsent();
    expect(consent.agreementBefore()).toBe("none");
  });

  it("says nothing of the kind to someone new", async () => {
    await open();
    expect(s.text()).toContain("Your health data in Conjure Fitness");
    expect(s.text()).not.toContain("before. We now");
    await s.tap("Not now");
    expect(s.text()).toContain("Nothing you do here is saved");
    expect(s.text()).not.toContain("Delete everything");
  });

  it("offers it after a withdrawal in an earlier session too", async () => {
    files.set("health-consent.json", "null");
    await (await repo()).savePlan(PLAN);
    await open();
    expect(s.text()).not.toContain("You agreed to this before");
    await s.tap("Not now");
    expect(s.text()).toContain("Delete everything");
  });
});

describe("the Chat sheet", () => {
  const show = async () => {
    const { ChatConsentSheet } = await import("./components/ChatConsentSheet");
    await s.mount(<ChatConsentSheet asked onAllow={() => {}} onDontAllow={() => {}} onDismiss={() => {}} />);
  };
  it("says why it asks again", async () => {
    files.set("chat-consent.json", OLD);
    await show();
    expect(s.text()).toContain("You allowed this before.");
  });
  it.each([
    ["nobody answered", null],
    ["it was refused", JSON.stringify({ refusedAt: "2026-10-01T00:00:00Z", version: 1 })],
    ["it was withdrawn", "null"],
  ])("does not when %s", async (_name, file) => {
    if (file) files.set("chat-consent.json", file);
    await show();
    expect(s.text()).not.toContain("You allowed this before.");
  });
});
