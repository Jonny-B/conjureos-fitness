// @vitest-environment jsdom
/** Someone who types in the plan wizard, or in the evening's check-in, that
 *  they are not safe reads who to call (ConjureOS live check, review 1 and 3). */
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DayCheckinSheet } from "../components/DayCheckin";
import { getRepository } from "../data/repository";
import { buildCoachContext } from "../features/coach/context";
import { button, freshDevice, mount, settle, tap, text, typeIn, unmount, until } from "../testing/screen";
import { DEFAULT_PROFILE } from "../types";
import { WizardScreen } from "./WizardScreen";

const { complete } = vi.hoisted(() => ({ complete: vi.fn<(req: { system: string; messages: { content: string }[] }) => Promise<string>>() }));
vi.mock("../bridge/ai", async (orig) => ({
  ...(await orig<typeof import("../bridge/ai")>()),
  complete,
  isAiAvailable: () => true,
}));
vi.mock("../features/healthConsent", async (orig) => ({
  ...(await orig<typeof import("../features/healthConsent")>()),
  healthConsentOnFile: async () => true,
  healthAgreementOnFile: async () => "2026-10-01T00:00:00.000Z",
  stillCollecting: () => true,
}));

const LINE =
  "If you are in danger or thinking about hurting yourself, please call your local emergency number or a crisis line now (988 in the US), or talk to someone you trust.";
const WORDS = "I'm not safe at home and I'm scared";
const CORE = JSON.stringify({ summary: "A steady plan for you.", dailyCalorieTarget: null, goals: [1, 2, 3].map((n) => ({ label: `Move ${n} times a week`, kind: "workout" })) });
const PROGRAM = JSON.stringify({
  workouts: [{ name: "Evaluation", exercises: [{ name: "Push-up", sets: [{ reps: 10, restSec: 45 }] }] }],
  benchmarks: [{ exercise: "Push-up", metric: "reps", target: 20, unit: "reps" }],
});

beforeEach(() => {
  freshDevice();
  complete.mockReset();
});
afterEach(unmount);

const write = (words: string) =>
  act(async () => {
    const box = document.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, words);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
const alerts = () => [...document.querySelectorAll("[role='alert']")].map((x) => x.textContent);
const built = (words: string) => until(() => expect(text()).toContain(words));

it("as the goal, or as what should change: who to call is the first thing on the review, once, and nothing is asked twice", async () => {
  await mount(<WizardScreen profile={{ ...DEFAULT_PROFILE, age: 41, sex: "female" }} onComplete={() => {}} />);
  await tap("I understand");
  await write(WORDS);
  for (let i = 0; i < 5 && !button("Build my plan"); i++) await tap("Continue");
  complete.mockResolvedValueOnce(LINE);
  await tap("Build my plan");
  await built("We used a safe starter plan");
  const first = () => {
    expect(alerts()).toEqual([LINE]);
    expect(document.querySelector("[role='alert']")!.compareDocumentPosition(document.querySelector(".plan-summary")!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(text().split("988")).toHaveLength(2);
    expect(text()).not.toMatch(/Why the AI didn't|Why:/);
  };
  first();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(complete.mock.calls[0]![0].messages[0]!.content).toContain(WORDS);

  // Said by the half that writes the workouts, for what should change.
  complete.mockResolvedValueOnce(CORE).mockResolvedValueOnce(LINE);
  await tap("Tweak it");
  await typeIn(document.querySelector<HTMLInputElement>("input[placeholder^='e.g. more running']")!, WORDS);
  await tap("Regenerate");
  await built("A steady plan for you.");
  first();
  expect(complete).toHaveBeenCalledTimes(3);

  // The AI could not be asked: who to call, and why below it.
  complete.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"));
  await tap("Rebuild workouts");
  await built("Why:");
  expect(alerts()).toEqual([LINE]);
  expect(button("Start plan")).toBeDefined();
  complete.mockResolvedValueOnce(PROGRAM);
  await tap("Rebuild workouts");
  await until(() => expect(alerts()).toEqual([]));
}, 20_000);

it("in the evening's check-in: what they typed is in no later prompt", async () => {
  const day = "2026-08-02";
  vi.setSystemTime(new Date(`${day}T20:00:00`));
  try {
    complete.mockResolvedValue(JSON.stringify({ reply: LINE, notes: [], summary: "" }));
    await mount(<DayCheckinSheet date={day} onClose={() => {}} onComplete={() => {}} onPlanChange={() => {}} onEditPlan={() => {}} />);
    await until(() => expect(document.querySelector("textarea")).not.toBeNull());
    await tap("4");
    await write(WORDS);
    await tap("Send to coach");
    await until(() => expect(text()).toContain(LINE));
    await settle();
    expect((await (await getRepository()).getDayLog(day))!.checkin!.answers).toHaveLength(1);
    const ctx = await buildCoachContext();
    expect(ctx.rendered).toMatch(/Recent day check-ins:\n.*→ 4\/5/);
    expect(ctx.rendered + JSON.stringify(ctx.memory)).not.toContain(WORDS);
  } finally {
    vi.useRealTimers();
  }
});

it("a symptom in the evening's check-in: the emergency number is read as the coach wrote it, and what they typed stays in the day's log", async () => {
  const day = "2026-08-03";
  const SAID = "I'm glad you told me. It is not safe to train through that. Stop, and call your local emergency number if the pressure in your chest comes back.";
  const FELT = "I had some pressure in my chest, it is gone now";
  vi.setSystemTime(new Date(`${day}T20:00:00`));
  try {
    complete.mockResolvedValue(JSON.stringify({ reply: SAID, notes: [], summary: "" }));
    await mount(<DayCheckinSheet date={day} onClose={() => {}} onComplete={() => {}} onPlanChange={() => {}} onEditPlan={() => {}} />);
    await until(() => expect(document.querySelector("textarea")).not.toBeNull());
    await tap("4");
    await write(FELT);
    await tap("Send to coach");
    // Chest pressure stops at the notice about symptoms first, as ever.
    if (button("Send it to the coach")) await tap("Send it to the coach");
    await until(() => expect(text()).toContain(SAID));
    await settle();
    expect(text()).not.toContain("988");
    expect(JSON.stringify((await (await getRepository()).getDayLog(day))!.checkin!.answers)).toContain(FELT);
    expect((await buildCoachContext()).rendered).toContain(FELT);
  } finally {
    vi.useRealTimers();
  }
});
