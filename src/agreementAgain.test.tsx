// @vitest-environment jsdom
/** Someone who used the app before is not met as a stranger by the agreement
 *  screen, and can delete what is stored when they say no (bug hunt D8 S1). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Plan } from "./types";

type Screen = typeof import("./testing/screen");
let s: Screen;
let files: Map<string, string>;

const OLD = JSON.stringify({ acceptedAt: "2026-10-01T00:00:00Z", version: 1 });
const PLAN = {
  id: "p", mode: "get_fit", durationWeeks: 4, startDate: "2026-12-01", endDate: "2026-12-28", goals: [],
  safety: { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "moderate" },
  liability: { acknowledged: true, acceptedAt: "2026-12-01T00:00:00Z" }, createdAt: "2026-12-01T00:00:00Z",
} as unknown as Plan;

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
    expect(s.text()).toContain("Your plan and workouts are still here.");
    expect(s.text()).not.toContain("Reset health data");

    await s.tap("Not now");
    expect(s.text()).not.toContain("Nothing you do here is saved");
    expect(s.text()).toContain("What you saved before is still here");
    const clearAll = () => {
      const row = [...document.querySelectorAll(".reset-row")].find((r) => r.textContent!.includes("Clear all history"))!;
      return row.querySelector("button")!;
    };
    const { act } = await import("react");
    await act(async () => clearAll().click());
    await act(async () => clearAll().click());
    await s.until(() => expect(clearAll().textContent).toBe("Cleared ✓"));
    // …and nothing is said to be here any more (review 2 nit 2).
    await s.until(() => expect(s.text()).toContain("What you saved before is deleted."));
    expect(s.text()).toContain("You agreed to this before.");
    expect(s.text()).not.toMatch(/still here/);
    expect(await (await repo()).getPlan()).toBeNull();
    expect(files.has("coach.json")).toBe(false);
    expect(files.get("store.json")).not.toContain('"get_fit"');
    // Saying no agreed to nothing.
    expect(files.get("health-consent.json")).toBe(OLD);
  });

  it("finds what only the account has, on a new device, and deletes it there", async () => {
    files.set("health-consent.json", OLD);
    await (await repo()).savePlan(PLAN);
    const stored = localStorage.getItem("conjure-fitness:store:v2")!;
    files = s.freshDevice();
    files.set("health-consent.json", OLD);
    files.set("store.json", stored);
    await open();
    expect(s.text()).toContain("Your plan and workouts are still here.");
    await s.tap("Not now");
    expect(s.text()).toContain("What you saved before is still here.");
    const { act } = await import("react");
    const clearAll = () => [...document.querySelectorAll(".reset-row")].find((r) => r.textContent!.includes("Clear all history"))!.querySelector("button")!;
    await act(async () => clearAll().click());
    await act(async () => clearAll().click());
    await s.until(() => expect(s.text()).toContain("What you saved before is deleted. You can close the app."));
    expect(files.get("store.json")).not.toContain('"get_fit"');
  });

  it("does not say deleted while the account may still have it", async () => {
    files.set("health-consent.json", OLD);
    await (await repo()).savePlan(PLAN); // and the account's file has not come
    await open();
    await s.tap("Not now");
    const { act } = await import("react");
    const clearAll = () => [...document.querySelectorAll(".reset-row")].find((r) => r.textContent!.includes("Clear all history"))!.querySelector("button")!;
    await act(async () => clearAll().click());
    await act(async () => clearAll().click());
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
    expect(s.text()).not.toContain("Reset health data");
  });

  it("offers it after a withdrawal in an earlier session too", async () => {
    files.set("health-consent.json", "null");
    await (await repo()).savePlan(PLAN);
    await open();
    expect(s.text()).not.toContain("You agreed to this before");
    await s.tap("Not now");
    expect(s.text()).toContain("Reset health data");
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
