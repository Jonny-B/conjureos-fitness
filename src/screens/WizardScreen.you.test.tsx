// @vitest-environment jsdom
/** "About you" asks: 30 and female are nobody's until someone says so, and what
 *  is chosen is said to a screen reader (bug hunt D8 L25, L27). */
import { act } from "react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { isAssumedWeight } from "../features/calories";
import { mergeBodyIntoProfile, type PlanEdit, type WizardBody } from "../features/plan/planService";
import { isGiven } from "../features/profile";
import { button, field, freshDevice, mount, tap, text, typeIn, unmount } from "../testing/screen";
import { DEFAULT_PROFILE, type Plan, type Profile } from "../types";
import { WizardScreen } from "./WizardScreen";

const PLAN = {
  id: "p", mode: "get_fit", durationWeeks: 4, startDate: "2026-07-01", endDate: "2026-07-28", goalText: "run", goals: [],
  safety: { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "moderate" },
  liability: { acknowledged: true, acceptedAt: "2026-07-01T00:00:00Z" }, createdAt: "2026-07-01T00:00:00Z",
} as unknown as Plan;

const onModify = vi.fn<(body: WizardBody, patch: PlanEdit) => void>();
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
