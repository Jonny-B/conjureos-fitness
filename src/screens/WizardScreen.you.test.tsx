// @vitest-environment jsdom
/** "About you" asks: 30 and female are nobody's until someone says so, and what
 *  is chosen is said to a screen reader (bug hunt D8 L25, L27). */
import { act } from "react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "../data/repository";
import { isAssumedWeight } from "../features/calories";
import { mergeBodyIntoProfile, type CommitContext, type PlanEdit, type WizardBody } from "../features/plan/planService";
import { isGiven } from "../features/profile";
import { button, field, freshDevice, mount, tap, text, typeIn, unmount, until } from "../testing/screen";
import { DEFAULT_PROFILE, type Plan, type Profile, type SafetyIntake } from "../types";
import { WizardScreen } from "./WizardScreen";

const PLAN = {
  id: "p", mode: "get_fit", durationWeeks: 4, startDate: "2026-07-01", endDate: "2026-07-28", goalText: "run", goals: [],
  safety: { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "moderate" },
  liability: { acknowledged: true, acceptedAt: "2026-07-01T00:00:00Z" }, createdAt: "2026-07-01T00:00:00Z",
} as unknown as Plan;

const onModify = vi.fn<(body: WizardBody, patch: PlanEdit, seen: CommitContext["seen"]) => void>();
beforeEach(() => void freshDevice());
afterEach(async () => {
  await unmount();
  onModify.mockReset();
});

async function open(profile: Profile | null, editPlan: Plan | null = PLAN) {
  await mount(<WizardScreen profile={profile} editPlan={editPlan} onComplete={() => {}} onModify={onModify} />);
  if (!editPlan) await tap("I understand");
  await tap("Continue");
}
const sex = () => document.querySelector("select")!;
const choose = (v: string) =>
  act(async () => {
    sex().value = v;
    sex().dispatchEvent(new Event("change", { bubbles: true }));
  });
const save = async () => {
  await tap("Continue");
  await tap("Review changes");
  await tap("Save changes");
  return onModify.mock.calls[0]![0];
};

describe("age and sex", () => {
  it("are asked, not filled in, and an age is needed to go on", async () => {
    await open(null, null);
    expect(field("Age").value).toBe("");
    expect(sex().value).toBe("");
    expect(button("Continue")!.disabled).toBe(true);
    expect(text()).toContain("Your age is needed");
    await typeIn(field("Age"), "30");
    expect(button("Continue")!.disabled).toBe(false);
    expect(text()).not.toContain("Your age is needed");
  });

  it("are asked again when the profile only holds what it was filled in with", async () => {
    await open({ ...DEFAULT_PROFILE, weightKg: 82 });
    expect(field("Age").value).toBe("");
    expect(sex().value).toBe("");
    expect(field("Weight").value).toBe("82");
  });

  it("someone who is 30 says so with one tap (review 2 nit 5)", async () => {
    await open({ ...DEFAULT_PROFILE, weightKg: 82 });
    expect(button("Continue")!.disabled).toBe(true);
    await tap("I’m 30");
    expect(field("Age").value).toBe("30");
    expect(button("I’m 30")).toBeUndefined();
    const profile = mergeBodyIntoProfile(DEFAULT_PROFILE, await save());
    expect(isGiven(profile, "age")).toBe(true);
  });

  it("are kept, 30 and female too, once someone gave them", async () => {
    await open(null);
    await typeIn(field("Age"), "30");
    await choose("female");
    const profile = mergeBodyIntoProfile(DEFAULT_PROFILE, await save());
    expect(profile).toMatchObject({ age: 30, sex: "female" });
    expect(isAssumedWeight([], profile)).toBe(true);
    await unmount();
    await open(profile);
    expect(field("Age").value).toBe("30");
    expect(sex().value).toBe("female");
  });

  it("a sex nobody chose is not saved as theirs", async () => {
    await open(null);
    await typeIn(field("Age"), "41");
    const body = await save();
    expect(body.sex).toBeUndefined();
    const profile = mergeBodyIntoProfile(DEFAULT_PROFILE, body);
    expect(isGiven(profile, "sex")).toBe(false);
    // The weight they skipped is still an average, whatever their age.
    expect(isAssumedWeight([], profile)).toBe(true);
  });

  it("what an older profile was given opens as it was", async () => {
    await open({ ...DEFAULT_PROFILE, age: 52, sex: "not_shared" });
    expect(field("Age").value).toBe("52");
    expect(sex().value).toBe("not_shared");
    expect(button("Continue")!.disabled).toBe(false);
  });
});

it("the buttons say what they are and which is chosen", async () => {
  await open({ ...DEFAULT_PROFILE, age: 52 });
  // A <label> around the buttons named each of them "Units".
  expect(button("Imperial")!.closest("label")).toBeNull();
  expect(button("Imperial")!.closest('[role="group"]')!.getAttribute("aria-label")).toBe("Units");
  expect(button("Metric")!.getAttribute("aria-pressed")).toBe("true");
  await tap("Imperial");
  expect(button("Metric")!.getAttribute("aria-pressed")).toBe("false");
  expect(button("Imperial")!.getAttribute("aria-pressed")).toBe("true");
  await tap("Knee");
  expect(button("Knee")!.getAttribute("aria-pressed")).toBe("true");
  await tap("Continue");
  const days = document.querySelector('[role="group"][aria-label="Workout days per week"]')!;
  expect([...days.querySelectorAll("button")].filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent)).toEqual(["3"]);
});

// Merge review 2, M1 and M2: another device may have changed what this one has open.
describe("what was answered before", () => {
  const YES = { ...PLAN.safety, ageBand: "60_plus", pregnant: true, injuries: ["knee"], times: { pregnant: "2026-07-01T00:00:00Z" } } as SafetyIntake;
  const ME: Profile = { ...DEFAULT_PROFILE, age: 71, sex: "female", weightKg: 82, heightCm: 171, experienceLevel: "beginner" };
  const box = (words: string) => [...document.querySelectorAll("label")].find((l) => l.textContent!.includes(words))!.querySelector("input")!;
  /** The plan someone pregnant has. */
  const REST = { ...PLAN, mode: "logging_only", safety: YES } as Plan;
  const plain = (x: unknown) => JSON.parse(JSON.stringify(x)) as unknown;

  it("is in the safety check of a new plan, which passes on what it opened with", async () => {
    const onComplete = vi.fn();
    await mount(<WizardScreen profile={ME} answers={YES} onComplete={onComplete} />);
    await tap("I understand");
    await tap("Continue");
    expect(field("Age").value).toBe("71");
    expect(box("Pregnant").checked).toBe(true);
    expect(box("A heart condition").checked).toBe(false);
    expect(button("Knee")!.getAttribute("aria-pressed")).toBe("true");
    await tap("Continue");
    await tap("Build my plan");
    await until(() => expect(button("Start plan")).toBeDefined());
    await tap("Start plan");
    const [plan, body, seen] = onComplete.mock.calls[0]!;
    expect(plan.safety).toMatchObject({ pregnant: true, injuries: ["knee"] });
    expect(plain(body)).toEqual({ shown: { age: 71, weightKg: 82, activityLevel: "moderate", units: "metric" } });
    expect(seen).toMatchObject({ safety: { pregnant: true, cardiacFlag: false, injuries: ["knee"], ageBand: "60_plus" } });
  });

  it("is not guessed for someone new: every box is empty, and nothing was seen", async () => {
    await open(null, null);
    expect(field("Age").value).toBe("");
    expect([...document.querySelectorAll<HTMLInputElement>(".sheet-body input[type=checkbox], main input[type=checkbox]")].some((b) => b.checked)).toBe(false);
    expect(button("Knee")!.getAttribute("aria-pressed")).toBe("false");
  });

  it("only what was changed here is passed on", async () => {
    await open(ME, REST);
    expect(plain(await save())).toEqual({});
    await unmount();
    onModify.mockReset();
    await open(ME, REST);
    await typeIn(field("Weight"), "80");
    await choose("male");
    expect(plain(await save())).toEqual({ sex: "male", weightKg: 80 });
    expect(onModify.mock.calls[0]![2]).toMatchObject({ safety: { pregnant: true, ageBand: "60_plus" } });
  });

  it("an age that does not fit the answer about it is asked again, and not offered", async () => {
    await open(ME, { ...PLAN, safety: { ...YES, ageBand: "under_18" } });
    expect(field("Age").value).toBe("");
    expect(button("I’m 71")).toBeUndefined();
    await unmount();
    await open({ ...ME, age: 17 }, { ...PLAN, safety: YES });
    expect(field("Age").value).toBe("");
  });

  it("the latest weigh-in is shown, and is no weight typed here", async () => {
    await (await getRepository()).upsertWeight({ date: "2026-07-02", weightKg: 79 });
    await open(ME);
    expect(field("Weight").value).toBe("79");
    expect(plain(await save())).toEqual({ weighedKg: 79 });
  });

  it("a weight typed since the last weigh-in is shown (ConjureOS bug hunt D11, review M1)", async () => {
    await (await getRepository()).upsertWeight({ date: "2026-07-02", weightKg: 79 });
    await open({ ...ME, weightTypedAt: "2026-07-05T12:00:00.000Z" });
    expect(field("Weight").value).toBe(String(ME.weightKg));
    expect(plain(await save())).toEqual({});
  });
});
